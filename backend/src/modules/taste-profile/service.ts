import { Types } from 'mongoose';
import { STORY_TRAITS } from '../../shared/constants.js';
import type { PreferenceChange, PreferenceDto, TasteProfileDto } from '../../shared/contracts.js';
import { labelFor } from '../../shared/labels.js';
import { KeyedMutex } from '../../utils/misc.js';
import { currentSpace, Embedding, packVector, unpackVector, vectorsFor, type EmbeddingDoc } from '../embeddings/store.js';
import { FeedbackEvent, type FeedbackEventDoc } from '../feedback/model.js';
import type { ScoringProfile } from '../recommendations/engine/types.js';
import { applyEvent, buildCentroids, confidenceAt, confidenceFrom, decay, diffProfiles, replay } from './learning/engine.js';
import { effectiveEvents, type RawEvent } from './learning/events.js';
import { DEFAULT_POLICY } from './learning/policy.js';
import type { Change, LearningEvent, ProfileState } from './learning/types.js';
import { fromState, TasteProfile, TasteSnapshot, toState, type Mood, type SnapshotDoc, type TasteProfileDoc } from './model.js';

/** All profile writes for one user run one at a time. */
export const profileLocks = new KeyedMutex();

export const toRawEvent = (e: FeedbackEventDoc): RawEvent => ({
  id: String(e._id),
  eventType: e.eventType,
  occurredAt: e.occurredAt.getTime(),
  supersedesEventId: e.supersedesEventId ? String(e.supersedesEventId) : null,
  payload: e.payload,
  ...(e.features && { features: e.features }),
  ...(e.extracted && { sentiments: e.extracted.sentiments }),
});

const loadEvents = (userId: string, filter: object = {}) =>
  FeedbackEvent.find({ userId, ...filter }).sort({ occurredAt: 1, _id: 1 }).lean<FeedbackEventDoc[]>();

export const labelChange = (c: Change): PreferenceChange => ({ ...c, label: labelFor(c.group, c.key) });

/** Smaller moves are kept in the log's numbers but are not worth a sentence. */
const WORTH_SAYING = 0.03;
const joined = new Intl.ListFormat('en');

function inWords({ group, key }: Pick<Change, 'group' | 'key'>): string {
  const label = labelFor(group, key);
  if (group === 'country') return `titles from ${label}`;
  if (group === 'language') return `${label}-language titles`;
  if (group === 'person') return `work by ${label}`;
  if (group === 'pacing') return `${label.toLowerCase()} pacing`;
  return label.toLowerCase().replace(/^tv /, 'TV ');
}

/** What was learned, as a person would say it. The numbers behind it are stored beside this sentence. */
export function describeChanges(changes: Change[], cause: string): string {
  if (!changes.length) return `No preferences changed ${cause}.`;
  const moved = changes.filter((c) => c.group !== 'format').map((c) => ({ c, by: c.affinityAfter - c.affinityBefore }));
  const names = (sign: 1 | -1) => moved.filter((x) => x.by * sign >= WORTH_SAYING).slice(0, 3).map((x) => inWords(x.c));
  const [more, less] = [names(1), names(-1)];
  const parts = [...(more.length ? [`more towards ${joined.format(more)}`] : []), ...(less.length ? [`${more.length ? 'and ' : ''}less towards ${joined.format(less)}`] : [])];
  if (!parts.length) return `Nothing new, but CineMind is a little surer of your taste ${cause}.`;
  return `Your picks now lean ${parts.join(', ')} ${cause}.`;
}

export interface LearnResult {
  version: number;
  changes: Change[];
  summary: string;
}

/**
 * Brings a profile up to date with the event log. A single new, in-order event is applied incrementally.
 * Anything else (a correction, a late event, or leftovers from a crash) triggers a replay, which gives the
 * same answer and is safe to repeat. Call while holding the user's profile lock.
 */
export async function learn(
  userId: string,
  opts: { event?: FeedbackEventDoc; cause: string; triggerType: SnapshotDoc['triggerType'] },
): Promise<LearnResult> {
  const doc = await TasteProfile.findOne({ userId }).lean<TasteProfileDoc>();
  const before = toState(doc);
  const version = doc?.version ?? 0;
  const { event } = opts;

  const pending = await FeedbackEvent.find({ userId, 'processing.state': 'pending' }).select('_id').lean();
  const onlyThisPending = pending.length === 1 && event !== undefined && String(pending[0]!._id) === String(event._id);
  const inOrder = event !== undefined && event.occurredAt.getTime() >= before.lastEventAt;
  const incremental = onlyThisPending && inOrder && event.supersedesEventId === null && event.extracted === null;

  let after: ProfileState;
  if (incremental) {
    const [own] = effectiveEvents([toRawEvent(event)]);
    const prior: LearningEvent[] = event.target
      ? effectiveEvents(
          (await loadEvents(userId, { 'target.mediaId': event.target.mediaId, _id: { $ne: event._id } })).map(toRawEvent),
        )
      : [];
    after = own ? applyEvent(before, own, prior) : before;
  } else {
    after = replay(effectiveEvents((await loadEvents(userId)).map(toRawEvent)));
  }

  const now = Date.now();
  const changes = diffProfiles(before, after, now);
  const settingsChanged = JSON.stringify([before.exclusions, before.runtime.min, before.runtime.max, before.hiddenGemAffinity]) !==
    JSON.stringify([after.exclusions, after.runtime.min, after.runtime.max, after.hiddenGemAffinity]);
  const bump = changes.length > 0 || settingsChanged;
  const nextVersion = bump ? version + 1 : version;
  const summary = changes.length || !settingsChanged ? describeChanges(changes, opts.cause) : `Updated your settings ${opts.cause}.`;

  const fields = fromState(after);
  await TasteProfile.updateOne({ userId, version }, { $set: { ...fields, version: nextVersion } }, { upsert: doc === null });
  if (bump) {
    // Upserted so that recovery after a crash between these two writes does not fail on the unique version.
    await TasteSnapshot.updateOne(
      { userId, version: nextVersion },
      { $set: { triggerEventId: event?._id ?? null, triggerType: opts.triggerType, summary, changes: changes.slice(0, 40), profile: fields } },
      { upsert: true },
    );
  }
  await FeedbackEvent.updateMany(
    { _id: { $in: pending.map((p) => p._id) } },
    { $set: { processing: { state: 'processed', processedAt: new Date(now), appliedProfileVersion: nextVersion } } },
  );
  await refreshCentroids(userId);
  return { version: nextVersion, changes, summary };
}

/** Rebuilds the liked/disliked vectors. Also called when titles the user has judged gain an embedding. */
export async function refreshCentroids(userId: string): Promise<void> {
  const events = effectiveEvents((await loadEvents(userId, { features: { $ne: null } })).map(toRawEvent));
  const vectors = await vectorsFor(events.map((e) => e.features!.mediaId));
  const { positive, negative } = buildCentroids(events, vectors);
  const id = new Types.ObjectId(userId);
  for (const [entityType, c] of [['user_taste_positive', positive], ['user_taste_negative', negative]] as const) {
    const key = { entityType, entityId: id, ...currentSpace() };
    if (!c) await Embedding.deleteOne(key);
    else {
      await Embedding.updateOne(key, { $set: { userId: id, vector: packVector(c.vector), weight: c.weight, sampleCount: c.sampleCount } }, { upsert: true });
    }
  }
}

export async function loadProfile(userId: string): Promise<{ state: ProfileState; version: number; mood: Mood | null }> {
  const doc = await TasteProfile.findOne({ userId }).lean<TasteProfileDoc>();
  const mood = doc?.activeMood && new Date(doc.activeMood.expiresAt).getTime() > Date.now() ? doc.activeMood : null;
  return { state: toState(doc), version: doc?.version ?? 0, mood };
}

/** Mean of the five best-supported genre and trait beliefs, so one film cannot look like a mature profile. */
export function overallConfidence(state: ProfileState, now: number): number {
  const top = [...Object.values(state.preferences.genre), ...Object.values(state.preferences.trait)]
    .map((p) => confidenceAt(p, now))
    .sort((a, b) => b - a)
    .slice(0, 5);
  return top.reduce((s, x) => s + x, 0) / 5;
}

export function toScoringProfile(
  state: ProfileState,
  now: number,
  vectors: { positive: ArrayLike<number> | null; negative: ArrayLike<number> | null },
): ScoringProfile {
  const preferences = Object.fromEntries(
    Object.entries(state.preferences).map(([g, bucket]) => [
      g,
      Object.fromEntries(Object.entries(bucket).map(([k, p]) => [k, { affinity: p.affinity, confidence: confidenceAt(p, now) }])),
    ]),
  ) as ScoringProfile['preferences'];
  const { mean, min, max, weight, lastUpdatedAt } = state.runtime;
  return {
    preferences,
    exclusions: state.exclusions,
    runtime: { mean, min, max, confidence: confidenceFrom(decay(weight, lastUpdatedAt, now, DEFAULT_POLICY.halfLifeDays), DEFAULT_POLICY.kappa) },
    hiddenGemAffinity: state.hiddenGemAffinity,
    positiveVector: vectors.positive,
    negativeVector: vectors.negative,
    overallConfidence: overallConfidence(state, now),
  };
}

export async function tasteVectors(userId: string): Promise<{ positive: Float32Array | null; negative: Float32Array | null }> {
  const docs = await Embedding.find({ userId, ...currentSpace() }).select('entityType vector').lean<EmbeddingDoc[]>();
  const find = (t: string) => {
    const doc = docs.find((d) => d.entityType === t);
    return doc ? unpackVector(doc.vector) : null;
  };
  return { positive: find('user_taste_positive'), negative: find('user_taste_negative') };
}

export function preferenceDtos(state: ProfileState, now: number): PreferenceDto[] {
  return Object.entries(state.preferences).flatMap(([g, bucket]) =>
    Object.entries(bucket).map(([key, p]) => ({
      group: g as PreferenceDto['group'],
      key,
      label: labelFor(g as PreferenceDto['group'], key),
      affinity: p.affinity,
      confidence: confidenceAt(p, now),
      evidenceCount: p.evidenceCount,
      locked: p.locked,
      updatedAt: p.lastUpdatedAt ? new Date(p.lastUpdatedAt).toISOString() : null,
    })),
  );
}

export async function profileDto(userId: string): Promise<TasteProfileDto> {
  const { state, version, mood } = await loadProfile(userId);
  const now = Date.now();
  const scoring = toScoringProfile(state, now, { positive: null, negative: null });
  const semantic = await Embedding.exists({ userId, entityType: 'user_taste_positive', ...currentSpace() });
  return {
    version,
    preferences: preferenceDtos(state, now),
    runtime: { min: state.runtime.min, max: state.runtime.max, learnedMean: state.runtime.mean, confidence: scoring.runtime.confidence },
    exclusions: state.exclusions,
    hiddenGemAffinity: state.hiddenGemAffinity,
    mood: mood && { text: mood.text, pacing: mood.pacing, expiresAt: new Date(mood.expiresAt).toISOString() },
    stats: state.stats,
    overallConfidence: scoring.overallConfidence,
    hasSemanticProfile: semantic !== null,
  };
}

export const traitKeys = () => Object.keys(STORY_TRAITS);
