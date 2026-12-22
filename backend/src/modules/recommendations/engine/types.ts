import type { MediaType } from '../../../shared/contracts.js';
import type { EnjoymentModel } from './enjoyment.js';
import type { PreferenceGroup } from '../../../shared/constants.js';

export interface EngineCandidate {
  id: string;
  mediaType: MediaType;
  canonicalKey: string;
  title: string;
  year: number | null;
  genres: string[];
  traits: { key: string; value: number; confidence: number }[];
  keywords: string[];
  pacing: string | null;
  ending: string | null;
  runtimeMinutes: number | null;
  countries: string[];
  language: string | null;
  people: string[];
  formats: string[];
  collection: string | null;
  hasOverview: boolean;
  hasPoster: boolean;
  isAdult: boolean;
  /** 0 = obscure, 1 = global blockbuster. Used for novelty only, never as a reason to rank higher. */
  popularity: number;
  /** Vote-smoothed quality, 0..1. */
  quality: number;
  /** False when quality is only the prior because nobody has rated the title. */
  hasRatings: boolean;
  vector?: ArrayLike<number>;
  /** Which generators proposed this title. */
  sources: string[];
}

export interface ScoringPreference {
  affinity: number;
  confidence: number;
}
export interface ScoringProfile {
  preferences: Record<PreferenceGroup, Record<string, ScoringPreference>>;
  exclusions: { genres: string[]; languages: string[]; countries: string[] };
  runtime: { mean: number | null; min: number | null; max: number | null; confidence: number };
  hiddenGemAffinity: number;
  positiveVector: ArrayLike<number> | null;
  negativeVector: ArrayLike<number> | null;
  /** 0 for a brand-new user, approaching 1 as evidence builds. */
  overallConfidence: number;
}

export interface RequestConstraints {
  mediaTypes: string[];
  genres: string[];
  excludeGenres: string[];
  countries: string[];
  languages: string[];
  excludeCountries: string[];
  excludeLanguages: string[];
  yearFrom: number | null;
  yearTo: number | null;
  runtimeMax: number | null;
  pacing: string | null;
  traits: string[];
  avoidTraits: string[];
  includeWatched: boolean;
}

export interface RatedTitle {
  candidate: EngineCandidate;
  /** -1..+1 */
  polarity: number;
  /** How firm the opinion is, 0..1. A rating is 1; a like or a rejection says a little less. */
  weight?: number;
}

export interface ScoringContext {
  profile: ScoringProfile;
  request: RequestConstraints;
  /** Embeddings of titles the user asked to match ("like Mirage"). */
  anchors: EngineCandidate[];
  /** Closeness of each candidate to the anchors, 0..1. Worked out over all candidates by scoreAll. */
  closeness?: ReadonlyMap<string, number>;
  /** Embedding of a free-text subject the user asked for. */
  subjectVector?: ArrayLike<number>;
  /** Strongest opinions first. */
  rated: RatedTitle[];
  /** Average of every title's embedding: what all descriptions share, which says nothing about taste. */
  commonVector?: ArrayLike<number>;
  /** Fitted from `rated` when absent. Pass it in to reuse the fit. */
  enjoyment?: EnjoymentModel;
  shownBefore: ReadonlySet<string>;
  mode: 'feed' | 'assistant' | 'similar';
}

export const COMPONENTS = [
  'predictedEnjoyment',
  'semanticSimilarity',
  'negativeCompatibility',
  'genreMatch',
  'narrativeMatch',
  'pacingMatch',
  'historicalFeedback',
  'sessionIntentMatch',
  'metadataConfidence',
  'qualitySignal',
  'noveltyBonus',
] as const;
export type Component = (typeof COMPONENTS)[number];
export type Breakdown = Record<Component, number>;

export interface ScoringConfig {
  weights: Breakdown;
  assistantIntentWeight: number;
  coldStartBelow: number;
  /** Cosine range that maps to 0..1. Depends on the embedding model. */
  cosineFloor: number;
  cosineCeiling: number;
  minRatedForKnn: number;
  mmr: { poolSize: number; lambda: Record<ScoringContext['mode'], number>; maxPerFranchise: number; maxCountryShare: number };
  explorationQualityFloor: number;
}

export interface Scored {
  candidate: EngineCandidate;
  score: number;
  breakdown: Breakdown;
}
export interface Ranked extends Scored {
  exploration: boolean;
  bucket: string | null;
  diversityPenalty: number;
}

export const emptyRequest = (): RequestConstraints => ({
  mediaTypes: [],
  genres: [],
  excludeGenres: [],
  countries: [],
  languages: [],
  excludeCountries: [],
  excludeLanguages: [],
  yearFrom: null,
  yearTo: null,
  runtimeMax: null,
  pacing: null,
  traits: [],
  avoidTraits: [],
  includeWatched: false,
});
