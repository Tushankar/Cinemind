import { PREFERENCE_GROUPS, type PreferenceGroup } from '../../../shared/constants.js';
import { clamp, unique } from '../../../utils/misc.js';
import { DEFAULT_POLICY, signalFor, WRITTEN_FEEDBACK_WEIGHT, type Signal } from './policy.js';
import type { Change, LearningEvent, LearningPolicy, Preference, ProfileState, TitleFeatures } from './types.js';

const DAY_MS = 86_400_000;
/** Evidence behind a value the user set by hand (about 0.80 confidence) or chose in onboarding (about 0.49). */
const MANUAL_EVIDENCE = 4.5;
const ONBOARDING_EVIDENCE = 1.9;

export function emptyProfile(): ProfileState {
  return {
    preferences: Object.fromEntries(PREFERENCE_GROUPS.map((g) => [g, {}])) as ProfileState['preferences'],
    runtime: { mean: null, weight: 0, lastUpdatedAt: 0, min: null, max: null },
    exclusions: { genres: [], languages: [], countries: [] },
    hiddenGemAffinity: 0,
    stats: { ratings: 0, likes: 0, dislikes: 0, completions: 0, events: 0 },
    lastEventAt: 0,
  };
}

export function decay(value: number, fromMs: number, toMs: number, halfLifeDays: number): number {
  if (toMs <= fromMs) return value;
  return value * 2 ** (-(toMs - fromMs) / DAY_MS / halfLifeDays);
}

export const confidenceFrom = (evidence: number, kappa: number) => 1 - Math.exp(-evidence / kappa);

/** Confidence as of `now`. Locked values do not fade: the user stated them. */
export function confidenceAt(p: Preference, now: number, policy: LearningPolicy = DEFAULT_POLICY): number {
  const evidence = p.locked ? p.evidence : decay(p.evidence, p.lastUpdatedAt, now, policy.halfLifeDays);
  return confidenceFrom(evidence, policy.kappa);
}

/** Evidence each title has already contributed, so repeated events about one title cannot inflate confidence. */
export type TitleLedger = Map<string, number>;

interface Target {
  group: PreferenceGroup;
  key: string;
  strength: number;
  signal: Signal;
}

function titleTargets(f: TitleFeatures, signal: Signal, policy: LearningPolicy): Target[] {
  const out: Target[] = [];
  const add = (group: PreferenceGroup, key: string | null, strength = 1) => {
    if (key && key !== 'unknown') out.push({ group, key, signal, strength: strength * policy.attribution[group] });
  };
  for (const g of unique(f.genres)) add('genre', g);
  for (const t of f.traits) add('trait', t.key, t.value * t.confidence);
  add('pacing', f.pacing);
  add('ending', f.ending);
  for (const x of unique(f.formats)) add('format', x);
  for (const c of unique(f.countries)) add('country', c);
  add('language', f.language);
  for (const p of unique(f.people)) add('person', p);
  return out;
}

/** Named rejection reasons target what was named rather than everything about the title. */
function reasonTargets(event: LearningEvent, signal: Signal): Target[] | null {
  const f = event.features;
  const out: Target[] = [];
  for (const reason of event.reasons ?? []) {
    if (reason === 'too_slow') out.push({ group: 'pacing', key: 'slow_burn', strength: 1, signal });
    if (reason === 'predictable') out.push({ group: 'trait', key: 'predictable_plot', strength: 1, signal });
    if (reason === 'weak_ending') out.push({ group: 'trait', key: 'weak_ending', strength: 1, signal });
    if (reason === 'wrong_genre') f?.genres.forEach((key) => out.push({ group: 'genre', key, strength: 1, signal }));
    if (reason === 'wrong_language' && f?.language) out.push({ group: 'language', key: f.language, strength: 1, signal });
  }
  const targeted = event.reasons?.some((r) => r !== 'not_interested');
  return targeted ? out : null;
}

/** `titleSignal` carries the already-budgeted weight, so whole-title targets cannot bypass the per-title cap. */
function targetsFor(event: LearningEvent, titleSignal: Signal | null, policy: LearningPolicy): Target[] {
  const out: Target[] = [];
  if (titleSignal && event.features) {
    out.push(
      ...((event.type === 'rejected' && reasonTargets(event, titleSignal)) || titleTargets(event.features, titleSignal, policy)),
    );
  }
  for (const s of event.sentiments ?? []) {
    out.push({
      group: s.group,
      key: s.key,
      strength: clamp(s.confidence, 0, 1),
      signal: { weight: WRITTEN_FEEDBACK_WEIGHT, polarity: clamp(s.polarity, -1, 1), explicit: true },
    });
  }
  return out;
}

function updatePreference(prev: Preference | undefined, t: Target, at: number, policy: LearningPolicy): Preference {
  const base = prev ?? { affinity: 0, evidence: 0, evidenceCount: 0, lastUpdatedAt: at, locked: false };
  if (base.locked) return base;
  const effective = t.signal.weight * t.strength;
  if (effective <= 0) return base;

  const { polarity, explicit } = t.signal;
  const alpha = Math.min(policy.baseRate * effective, policy.maxStep);
  // "Saved" (+0.5) must not drag a well-established +0.9 down toward 0.5.
  const alreadyStronger = Math.sign(base.affinity) === Math.sign(polarity) && Math.abs(base.affinity) >= Math.abs(polarity);
  const affinity =
    !explicit && alreadyStronger ? base.affinity : clamp(base.affinity + alpha * (polarity - base.affinity), -1, 1);

  return {
    affinity,
    evidence: decay(base.evidence, base.lastUpdatedAt, at, policy.halfLifeDays) + effective,
    evidenceCount: base.evidenceCount + 1,
    lastUpdatedAt: Math.max(at, base.lastUpdatedAt),
    locked: false,
  };
}

function applyEdits(state: ProfileState, event: LearningEvent): void {
  const e = event.edits;
  if (!e) return;
  const evidence = e.origin === 'onboarding' ? ONBOARDING_EVIDENCE : MANUAL_EVIDENCE;
  for (const edit of e.set ?? []) {
    const bucket = state.preferences[edit.group];
    const prev = bucket[edit.key];
    if (edit.affinity === null) {
      delete bucket[edit.key];
      continue;
    }
    bucket[edit.key] = {
      affinity: clamp(edit.affinity ?? prev?.affinity ?? 0, -1, 1),
      evidence: edit.affinity === undefined ? (prev?.evidence ?? 0) : Math.max(prev?.evidence ?? 0, evidence),
      evidenceCount: (prev?.evidenceCount ?? 0) + (edit.affinity === undefined ? 0 : 1),
      lastUpdatedAt: Math.max(event.occurredAt, prev?.lastUpdatedAt ?? 0),
      locked: edit.locked ?? prev?.locked ?? false,
    };
  }
  if (e.exclusions) state.exclusions = { ...state.exclusions, ...e.exclusions };
  if (e.runtime) state.runtime = { ...state.runtime, ...e.runtime };
  if (e.hiddenGemAffinity !== undefined) state.hiddenGemAffinity = clamp(e.hiddenGemAffinity, -1, 1);
}

function cloneState(s: ProfileState): ProfileState {
  return structuredClone(s);
}

/**
 * Applies one event in place. Evidence is stored as a decayed running total, so folding events one at a
 * time and replaying the whole log give the same profile regardless of when either happens.
 */
function applyInPlace(state: ProfileState, event: LearningEvent, ledger: TitleLedger, policy: LearningPolicy): void {
  state.stats.events++;
  if (event.type === 'rating') state.stats.ratings++;
  if (event.type === 'like') state.stats.likes++;
  if (event.type === 'dislike') state.stats.dislikes++;
  if (event.type === 'completed') state.stats.completions++;
  state.lastEventAt = Math.max(state.lastEventAt, event.occurredAt);

  applyEdits(state, event);

  const titleSignal = signalFor(event);
  const weight = budgetedWeight(event, titleSignal, ledger, policy);

  for (const t of targetsFor(event, titleSignal && { ...titleSignal, weight }, policy)) {
    const updated = updatePreference(state.preferences[t.group][t.key], t, event.occurredAt, policy);
    if (updated.evidenceCount > 0) state.preferences[t.group][t.key] = updated;
  }

  const runtime = event.features?.runtimeMinutes;
  if (titleSignal && titleSignal.polarity > 0.1 && runtime && weight > 0) {
    const r = state.runtime;
    const carried = decay(r.weight, r.lastUpdatedAt, event.occurredAt, policy.halfLifeDays);
    const total = carried + weight;
    state.runtime = {
      ...r,
      mean: ((r.mean ?? 0) * carried + runtime * weight) / total,
      weight: total,
      lastUpdatedAt: Math.max(event.occurredAt, r.lastUpdatedAt),
    };
  }
}

function budgetedWeight(event: LearningEvent, signal: Signal | null, ledger: TitleLedger, policy: LearningPolicy): number {
  if (!signal) return 0;
  const id = event.features?.mediaId;
  if (!id) return signal.weight;
  const used = ledger.get(id) ?? 0;
  const weight = Math.max(0, Math.min(signal.weight, policy.perTitleEvidenceCap - used));
  ledger.set(id, used + weight);
  return weight;
}

/** Rebuilds the ledger entry for one title from the events already applied for it. */
export function ledgerFrom(events: LearningEvent[], policy: LearningPolicy = DEFAULT_POLICY): TitleLedger {
  const ledger: TitleLedger = new Map();
  for (const e of sortEvents(events)) budgetedWeight(e, signalFor(e), ledger, policy);
  return ledger;
}

export function applyEvent(
  state: ProfileState,
  event: LearningEvent,
  priorEventsForTitle: LearningEvent[] = [],
  policy: LearningPolicy = DEFAULT_POLICY,
): ProfileState {
  const next = cloneState(state);
  applyInPlace(next, event, ledgerFrom(priorEventsForTitle, policy), policy);
  return next;
}

export const sortEvents = (events: LearningEvent[]) =>
  [...events].sort((a, b) => a.occurredAt - b.occurredAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

/** Rebuilds a profile from scratch. Used for corrections, late-arriving events, recovery and evaluation. */
export function replay(events: LearningEvent[], policy: LearningPolicy = DEFAULT_POLICY): ProfileState {
  const state = emptyProfile();
  const ledger: TitleLedger = new Map();
  for (const e of sortEvents(events)) applyInPlace(state, e, ledger, policy);
  return state;
}

export function diffProfiles(
  before: ProfileState,
  after: ProfileState,
  now: number,
  policy: LearningPolicy = DEFAULT_POLICY,
): Change[] {
  const changes: Change[] = [];
  for (const group of PREFERENCE_GROUPS) {
    for (const key of unique([...Object.keys(before.preferences[group]), ...Object.keys(after.preferences[group])])) {
      const a = before.preferences[group][key];
      const b = after.preferences[group][key];
      const change = {
        group,
        key,
        affinityBefore: a?.affinity ?? 0,
        affinityAfter: b?.affinity ?? 0,
        confidenceBefore: a ? confidenceAt(a, now, policy) : 0,
        confidenceAfter: b ? confidenceAt(b, now, policy) : 0,
      };
      const moved =
        Math.abs(change.affinityAfter - change.affinityBefore) > 0.0005 ||
        Math.abs(change.confidenceAfter - change.confidenceBefore) > 0.0005 ||
        (a?.locked ?? false) !== (b?.locked ?? false);
      if (moved) changes.push(change);
    }
  }
  return changes.sort(
    (x, y) => Math.abs(y.affinityAfter - y.affinityBefore) - Math.abs(x.affinityAfter - x.affinityBefore),
  );
}

export interface Centroid {
  vector: number[];
  weight: number;
  sampleCount: number;
  lastUpdatedAt: number;
}

/** Decayed running mean. Left unnormalised so the update stays exact; cosine search ignores magnitude. */
export function updateCentroid(
  prev: Centroid | null,
  vector: ArrayLike<number>,
  weight: number,
  at: number,
  policy: LearningPolicy = DEFAULT_POLICY,
): Centroid {
  if (!prev) return { vector: Array.from(vector), weight, sampleCount: 1, lastUpdatedAt: at };
  if (prev.vector.length !== vector.length) throw new Error('Centroid dimension mismatch');
  const carried = decay(prev.weight, prev.lastUpdatedAt, at, policy.halfLifeDays);
  const total = carried + weight;
  return {
    vector: prev.vector.map((v, i) => (v * carried + vector[i]! * weight) / total),
    weight: total,
    sampleCount: prev.sampleCount + 1,
    lastUpdatedAt: Math.max(at, prev.lastUpdatedAt),
  };
}

/** Builds the liked and disliked centroids. Events whose titles have no embedding yet are skipped. */
export function buildCentroids(
  events: LearningEvent[],
  vectors: ReadonlyMap<string, ArrayLike<number>>,
  policy: LearningPolicy = DEFAULT_POLICY,
): { positive: Centroid | null; negative: Centroid | null } {
  let positive: Centroid | null = null;
  let negative: Centroid | null = null;
  const ledger: TitleLedger = new Map();
  for (const e of sortEvents(events)) {
    const signal = signalFor(e);
    const weight = budgetedWeight(e, signal, ledger, policy);
    const vector = e.features && vectors.get(e.features.mediaId);
    if (!signal || !vector || weight <= 0) continue;
    const w = weight * Math.abs(signal.polarity);
    if (signal.polarity > 0.1) positive = updateCentroid(positive, vector, w, e.occurredAt, policy);
    else if (signal.polarity < -0.1) negative = updateCentroid(negative, vector, w, e.occurredAt, policy);
  }
  return { positive, negative };
}
