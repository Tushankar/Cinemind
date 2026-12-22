import { emptyProfile } from '../../src/modules/taste-profile/learning/engine.js';
import type { LearningEvent, TitleFeatures } from '../../src/modules/taste-profile/learning/types.js';
import { emptyRequest, type EngineCandidate, type ScoringContext, type ScoringProfile } from '../../src/modules/recommendations/engine/types.js';

export const DAY = 86_400_000;
export const T0 = Date.UTC(2026, 0, 1);

export const features = (over: Partial<TitleFeatures> = {}): TitleFeatures => ({
  mediaId: 'm1',
  genres: ['thriller'],
  traits: [{ key: 'plot_twists', value: 1, confidence: 1 }],
  pacing: 'moderate',
  ending: null,
  runtimeMinutes: 110,
  countries: ['ES'],
  language: 'es',
  people: ['Director A'],
  formats: ['movie'],
  ...over,
});

let n = 0;
export const event = (over: Partial<LearningEvent> = {}): LearningEvent => ({
  id: `e${String(++n).padStart(5, '0')}`,
  type: 'rating',
  occurredAt: T0,
  features: features(),
  ...over,
});

let c = 0;
export const candidate = (over: Partial<EngineCandidate> = {}): EngineCandidate => {
  const id = over.id ?? `c${String(++c).padStart(4, '0')}`;
  return {
    id,
    mediaType: 'movie',
    canonicalKey: `wikidata:${id}`,
    title: `Title ${id}`,
    year: 2015,
    genres: ['drama'],
    traits: [],
    keywords: [],
    pacing: 'moderate',
    ending: null,
    runtimeMinutes: 110,
    countries: ['FR'],
    language: 'fr',
    people: [],
    formats: ['movie'],
    collection: null,
    hasOverview: true,
    hasPoster: true,
    isAdult: false,
    popularity: 0.3,
    quality: 0.65,
    hasRatings: true,
    sources: ['test'],
    ...over,
  };
};

export const scoringProfile = (over: Partial<ScoringProfile> = {}): ScoringProfile => ({
  preferences: emptyProfile().preferences as unknown as ScoringProfile['preferences'],
  exclusions: { genres: [], languages: [], countries: [] },
  runtime: { mean: null, min: null, max: null, confidence: 0 },
  hiddenGemAffinity: 0,
  positiveVector: null,
  negativeVector: null,
  overallConfidence: 0.8,
  ...over,
});

export const context = (over: Partial<ScoringContext> = {}): ScoringContext => ({
  profile: scoringProfile(),
  request: emptyRequest(),
  anchors: [],
  rated: [],
  shownBefore: new Set(),
  mode: 'feed',
  ...over,
});
