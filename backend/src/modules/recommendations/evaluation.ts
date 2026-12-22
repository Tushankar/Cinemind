import type { EvaluationDto } from '../../shared/contracts.js';
import { mulberry32 } from '../../utils/misc.js';
import { toCandidate } from '../catalogue/mappers.js';
import { Movie, Series, type MediaDoc } from '../catalogue/models.js';
import { vectorsFor } from '../embeddings/store.js';
import { FeedbackEvent, type FeedbackEventDoc } from '../feedback/model.js';
import { buildCentroids, replay } from '../taste-profile/learning/engine.js';
import { effectiveEvents, type RawEvent } from '../taste-profile/learning/events.js';
import { signalFor } from '../taste-profile/learning/policy.js';
import { toRawEvent, toScoringProfile } from '../taste-profile/service.js';
import { scoringConfig } from './config-store.js';
import { chronologicalSplit, intraListDiversity, MIN_HOLDOUT_POSITIVES, ndcgAtK, novelty, precisionAtK, recallAtK } from './engine/evaluate.js';
import { runPipeline } from './engine/pipeline.js';
import { emptyRequest, type EngineCandidate, type ScoringConfig } from './engine/types.js';

const LIKE_GAIN = 8;

function meanOf(vectors: ArrayLike<number>[]): number[] | null {
  if (vectors.length < 50) return null;
  const sum = new Array<number>(vectors[0]!.length).fill(0);
  for (const v of vectors) for (let i = 0; i < sum.length; i++) sum[i]! += v[i]!;
  return sum.map((x) => x / vectors.length);
}

/**
 * Trains on the past, tests on the future. Corrections are resolved separately on each side, so an opinion
 * revised after the cutoff is still seen in its original form during training, as it would have been.
 */
export function evaluateHoldout(raw: RawEvent[], catalogue: EngineCandidate[], config: ScoringConfig): EvaluationDto {
  const { train, test, cutoff } = chronologicalSplit(raw);
  const past = effectiveEvents(train);
  const known = new Set(past.map((e) => e.features?.mediaId).filter((x): x is string => !!x));
  const inCatalogue = new Set(catalogue.map((c) => c.id));

  const relevant = new Map<string, number>();
  for (const e of effectiveEvents(test)) {
    const id = e.features?.mediaId;
    if (!id || known.has(id) || !inCatalogue.has(id)) continue;
    if (e.type === 'rating' && e.rating! >= 7) relevant.set(id, e.rating!);
    else if (e.type === 'like' && !relevant.has(id)) relevant.set(id, LIKE_GAIN);
  }
  if (relevant.size < MIN_HOLDOUT_POSITIVES) {
    return { status: 'insufficient_data', holdoutPositives: relevant.size, required: MIN_HOLDOUT_POSITIVES, trainEvents: train.length };
  }

  const vectors = new Map(catalogue.filter((c) => c.vector).map((c) => [c.id, c.vector!]));
  const centroids = buildCentroids(past, vectors);
  const profile = toScoringProfile(replay(past), cutoff, { positive: centroids.positive?.vector ?? null, negative: centroids.negative?.vector ?? null });
  const polarity = new Map<string, number>();
  for (const e of past) {
    const s = signalFor(e);
    if (s?.explicit && e.features) polarity.set(e.features.mediaId, s.polarity);
  }
  const commonVector = meanOf([...vectors.values()]);
  const { items } = runPipeline({
    candidates: catalogue,
    context: {
      profile,
      request: emptyRequest(),
      anchors: [],
      rated: catalogue
        .filter((c) => polarity.has(c.id))
        .map((c) => ({ candidate: c, polarity: polarity.get(c.id)! }))
        .sort((a, b) => Math.abs(b.polarity) - Math.abs(a.polarity))
        .slice(0, 300),
      ...(commonVector && { commonVector }),
      shownBefore: new Set(),
      mode: 'feed',
    },
    filters: { watched: known, rejected: new Set(), cooldown: new Set(), anchors: new Set() },
    config,
    k: 20,
    exploreRatio: 0,
    rng: mulberry32(1),
  });
  const ranked = items.map((i) => i.candidate.id);
  const top = items.map((i) => i.candidate);
  const metrics: Record<string, number> = {};
  for (const k of [5, 10, 20]) {
    metrics[`precision@${k}`] = precisionAtK(ranked, relevant, k);
    metrics[`recall@${k}`] = recallAtK(ranked, relevant, k);
    metrics[`ndcg@${k}`] = ndcgAtK(ranked, relevant, k);
  }
  const eligible = catalogue.length - known.size;
  // What random picks would score, so the numbers above can be judged.
  metrics['randomPrecision'] = eligible > 0 ? relevant.size / eligible : 0;
  metrics['diversity'] = intraListDiversity(top);
  metrics['novelty'] = novelty(top);
  return { status: 'ok', cutoff: new Date(cutoff).toISOString(), trainEvents: train.length, holdoutPositives: relevant.size, catalogueSize: catalogue.length, metrics };
}

export async function loadCatalogue(): Promise<EngineCandidate[]> {
  const skip = '-openData -cast -alternativeTitles -searchTitles -watchProviders -tagline';
  const docs = (await Promise.all([Movie.find({ isAdult: false }).select(skip).lean<MediaDoc[]>(), Series.find({ isAdult: false }).select(skip).lean<MediaDoc[]>()])).flat();
  const vectors = await vectorsFor(docs.map((d) => String(d._id)));
  return docs.map((d) => toCandidate(d, vectors.get(String(d._id)), []));
}

export async function evaluateUser(userId: string): Promise<EvaluationDto> {
  const events = await FeedbackEvent.find({ userId, features: { $ne: null } }).sort({ occurredAt: 1, _id: 1 }).lean<FeedbackEventDoc[]>();
  const [catalogue, { config }] = await Promise.all([loadCatalogue(), scoringConfig()]);
  return evaluateHoldout(events.map(toRawEvent), catalogue, config);
}
