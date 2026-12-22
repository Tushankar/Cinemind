import type { MediaType } from '../../shared/contracts.js';
import { labelFor } from '../../shared/labels.js';
import { clamp, cosine, normalizeTitle } from '../../utils/misc.js';
import { mediaModel, type MediaDoc } from '../catalogue/models.js';
import { vectorsFor } from '../embeddings/store.js';
import { FeedbackEvent, type FeedbackEventDoc } from '../feedback/model.js';
import { effectiveEvents } from '../taste-profile/learning/events.js';
import { signalFor } from '../taste-profile/learning/policy.js';
import type { LearningEvent } from '../taste-profile/learning/types.js';
import { loadProfile, preferenceDtos, toRawEvent } from '../taste-profile/service.js';
import { aiView } from './ai-content.js';

/** Everything the viewer has said about one title, in a form a model can read. */
export interface Opinion {
  mediaId: string;
  mediaType: MediaType;
  title: string;
  /** Year, origin, genres and themes, from openly licensed data only. */
  facts: string;
  /** "rated 9/10", "passed on it: too slow" */
  verdict: string;
  notes: string[];
  /** -1 disliked to 1 loved. */
  polarity: number;
  at: number;
}

const REASONS: Record<string, string> = {
  not_interested: 'not interested',
  too_slow: 'too slow',
  too_long: 'too long',
  wrong_genre: 'wrong genre',
  wrong_language: 'wrong language',
  predictable: 'predictable',
  weak_ending: 'weak ending',
};

function verdictOf(e: LearningEvent): string | null {
  switch (e.type) {
    case 'rating':
      return `rated ${e.rating}/10`;
    case 'like':
      return 'liked it';
    case 'dislike':
      return 'disliked it';
    case 'onboarding_seed':
      return e.liked === false ? 'said it is not for them' : 'picked it as a favourite';
    case 'abandoned':
      return e.progressPercent === undefined ? 'stopped watching it' : `stopped watching at ${Math.round(e.progressPercent)}%`;
    case 'rejected': {
      const why = (e.reasons ?? []).flatMap((r) => REASONS[r] ?? []);
      // "Seen it" and "not tonight" say nothing about the title.
      return e.reasons?.length && !why.length ? null : `passed on it${why.length ? `: ${why.join(', ')}` : ''}`;
    }
    default:
      return null;
  }
}

/** The viewer's live opinions, one entry per title. Titles without open data are left out: their text may not go to a model. */
export async function loadOpinions(userId: string): Promise<Opinion[]> {
  const events = await FeedbackEvent.find({ userId, target: { $ne: null } }).sort({ occurredAt: 1, _id: 1 }).lean<FeedbackEventDoc[]>();
  const byId = new Map(events.map((e) => [String(e._id), e]));
  type Draft = Pick<Opinion, 'mediaType' | 'notes' | 'polarity' | 'at'> & { verdicts: Map<string, string> };
  const drafts = new Map<string, Draft>();
  for (const e of effectiveEvents(events.map(toRawEvent))) {
    const raw = byId.get(e.id)!;
    const verdict = verdictOf(e);
    const note = e.type === 'written_feedback' ? raw.payload.text : undefined;
    if (!verdict && !note) continue;
    const id = String(raw.target!.mediaId);
    const d = drafts.get(id) ?? { mediaType: raw.target!.mediaType, notes: [], polarity: 0, at: 0, verdicts: new Map<string, string>() };
    if (verdict) {
      d.verdicts.set(e.type === 'dislike' ? 'like' : e.type, verdict);
      d.polarity = signalFor(e)?.polarity ?? d.polarity;
    }
    if (note) d.notes.push(note.slice(0, 280));
    d.at = Math.max(d.at, e.occurredAt);
    drafts.set(id, d);
  }

  const docs = (
    await Promise.all(
      (['movie', 'series'] as const).map((t) =>
        mediaModel(t).find({ _id: { $in: [...drafts].filter(([, d]) => d.mediaType === t).map(([id]) => id) } }).select('mediaType title openData genres keywords storyTraits').lean<MediaDoc[]>(),
      ),
    )
  ).flat();
  return docs.flatMap((doc) => {
    const mediaId = String(doc._id);
    const { verdicts, ...d } = drafts.get(mediaId)!;
    const view = aiView(doc);
    if (!view) return [];
    const facts = [view.year ? String(view.year) : '', doc.mediaType === 'series' ? 'series' : 'film', ...view.countries, view.language ?? '', ...view.genres.slice(0, 3), ...view.themes.slice(0, 3)].filter(Boolean).join(', ');
    return [{ ...d, mediaId, title: view.title, facts, verdict: [...verdicts.values()].join(', ') || 'wrote a note', notes: d.notes.slice(-3) }];
  });
}

const STOP = new Set('the and for with that this from have like something about film films movie movies series show shows watch want one but not are was you your what which more less very really would tonight please give find recommend similar any some'.split(' '));
const words = (s: string) => normalizeTitle(s).split(' ').filter((w) => w.length >= 3 && !STOP.has(w));

/**
 * Picks the opinions that matter for a message: close in meaning, sharing its words, strongly held or recent.
 * Meaning needs embeddings; without them the other three still work.
 */
export async function retrieveOpinions(opinions: Opinion[], query: string, vector: ArrayLike<number> | null, k: number): Promise<Opinion[]> {
  if (opinions.length <= k) return [...opinions].sort((a, b) => b.at - a.at);
  const vectors = vector ? await vectorsFor(opinions.map((o) => o.mediaId)) : new Map<string, Float32Array>();
  const near = opinions.map((o) => (vector && vectors.has(o.mediaId) ? cosine(vector, vectors.get(o.mediaId)!) : 0));
  const top = Math.max(...near, 1e-6);
  const asked = [...new Set(words(query))];
  const now = Date.now();
  const ranked = opinions
    .map((o, i) => {
      const text = new Set(words(`${o.title} ${o.facts} ${o.notes.join(' ')}`));
      const shared = asked.length ? asked.filter((w) => text.has(w)).length / asked.length : 0;
      const recency = 2 ** (-(now - o.at) / 86_400_000 / 180);
      return { o, score: 0.5 * clamp(near[i]! / top, 0, 1) + 0.3 * Math.min(1, shared * 2) + 0.12 * Math.abs(o.polarity) + 0.08 * recency };
    })
    .sort((a, b) => b.score - a.score)
    .map((x) => x.o);
  const picked = ranked.slice(0, k);
  // Knowing only what someone loves, or only what they hate, misleads. Keep at least one of each when there is one.
  for (const sign of [1, -1]) {
    if (picked.some((o) => o.polarity * sign > 0)) continue;
    const other = ranked.find((o) => o.polarity * sign > 0);
    if (other) picked[picked.length - 1] = other;
  }
  return picked;
}

export const opinionLine = (o: Opinion) => ({ title: o.title, facts: o.facts, viewer: o.verdict, ...(o.notes.length && { theirWords: o.notes }) });

export interface TasteSummary {
  enjoys: string[];
  dislikes: string[];
  neverShow: string[];
  usualRuntimeMinutes: number | null;
  opinionsGiven: number;
}

/** The learned profile in words. People are left out: their names may come from sources a model must not see. */
export async function tasteSummary(userId: string): Promise<TasteSummary> {
  const { state } = await loadProfile(userId);
  const strength = (p: { affinity: number; confidence: number }) => Math.abs(p.affinity) * p.confidence;
  const prefs = preferenceDtos(state, Date.now())
    .filter((p) => p.group !== 'person' && p.group !== 'format' && strength(p) > 0.03)
    .sort((a, b) => strength(b) - strength(a));
  const { exclusions: x, stats, runtime } = state;
  return {
    enjoys: prefs.filter((p) => p.affinity > 0).slice(0, 10).map((p) => p.label),
    dislikes: prefs.filter((p) => p.affinity < 0).slice(0, 8).map((p) => p.label),
    neverShow: [...x.languages.map((k) => labelFor('language', k)), ...x.genres.map((k) => labelFor('genre', k)), ...x.countries.map((k) => labelFor('country', k))],
    usualRuntimeMinutes: runtime.mean === null ? null : Math.round(runtime.mean),
    opinionsGiven: stats.ratings + stats.likes + stats.dislikes,
  };
}
