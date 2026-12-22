import { hardFilter, type FilterSets } from './filter.js';
import { pickExploration, type BucketStats } from './explore.js';
import { blendLearnedScores, type LearnedRanker } from './ltr.js';
import { mmrRerank } from './mmr.js';
import { scoreAll } from './score.js';
import type { EngineCandidate, Ranked, ScoringConfig, ScoringContext } from './types.js';

export interface PipelineInput {
  candidates: EngineCandidate[];
  context: ScoringContext;
  filters: FilterSets;
  config: ScoringConfig;
  k: number;
  /** 0 = safest picks only, 1 = most varied. Defaults to the configured lambda for the mode. */
  diversity?: number;
  exploreRatio: number;
  bucketStats?: BucketStats;
  ranker?: LearnedRanker | null;
  rng: () => number;
}

export interface PipelineOutput {
  items: Ranked[];
  candidates: number;
  dropped: Record<string, number>;
}

/** Stages B to E. Same input and seed, same output. */
export function runPipeline(input: PipelineInput): PipelineOutput {
  const { context, config, k } = input;
  const { kept, dropped } = hardFilter(input.candidates, context.profile, context.request, input.filters);
  let scored = scoreAll(kept, context, config);
  // The learned order comes from the feed and knows nothing about a title someone just named.
  if (input.ranker && !context.anchors.length) scored = blendLearnedScores(scored, input.ranker);

  // A specific request ("like Mirage") is not the moment for wildcards.
  const wildcards = context.mode === 'feed' ? Math.min(Math.round(k * input.exploreRatio), Math.floor(k / 2)) : 0;
  const exploration = pickExploration(
    scored.slice(Math.min(k, Math.floor(scored.length / 2))),
    context.profile,
    input.bucketStats ?? {},
    wildcards,
    config,
    input.rng,
  );

  // diversity 0..1 maps to lambda 0.95..0.45
  const lambda = input.diversity === undefined ? config.mmr.lambda[context.mode] : 0.95 - 0.5 * input.diversity;
  const main = mmrRerank(
    scored,
    { k: k - exploration.length, lambda, config: config.mmr, request: context.request },
    exploration.map((e) => e.scored),
  );

  const items = [...main];
  exploration.forEach((e, i) => {
    // Spread through the slate, never in first place.
    const position = Math.min(items.length, Math.max(1, Math.round(((i + 1) * (k + 1)) / (exploration.length + 1)) - 1));
    items.splice(position, 0, { ...e.scored, exploration: true, bucket: e.bucket, diversityPenalty: 0 });
  });
  return { items: items.slice(0, k), candidates: input.candidates.length, dropped };
}
