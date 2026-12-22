import type { ScoringConfig } from './types.js';

/** Bump when the defaults change, so databases still running an older built-in set move to the new one. */
export const SCORING_VERSION = 'v2';

/**
 * Seeded into `modelConfigurations`. The database copy is what runs.
 * Chosen by replaying 200 people's rating histories (MovieLens) and checked on 200 others: see docs/RECOMMENDATION_ENGINE.md.
 */
export const DEFAULT_SCORING_CONFIG: ScoringConfig = {
  weights: {
    predictedEnjoyment: 0.53,
    semanticSimilarity: 0.1,
    negativeCompatibility: -0.12,
    genreMatch: 0.06,
    narrativeMatch: 0.06,
    pacingMatch: 0.02,
    historicalFeedback: 0.06,
    sessionIntentMatch: 0.14,
    metadataConfidence: 0.01,
    qualitySignal: 0, // already the starting point of predictedEnjoyment
    noveltyBonus: 0.02,
  },
  assistantIntentWeight: 0.32,
  coldStartBelow: 0.35,
  cosineFloor: 0.15,
  cosineCeiling: 0.75,
  minRatedForKnn: 5,
  mmr: {
    poolSize: 120,
    lambda: { feed: 0.8, assistant: 0.8, similar: 0.85 },
    maxPerFranchise: 2,
    maxCountryShare: 0.5,
  },
  explorationQualityFloor: 0.5,
};
