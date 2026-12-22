/**
 * Wire types shared by the API and the web app. The frontend imports these with
 * `import type`, so nothing here reaches the browser bundle.
 */
export type MediaType = 'movie' | 'series';
export type Pacing = 'slow_burn' | 'moderate' | 'fast_paced' | 'unknown';
export type DataSource = 'tmdb' | 'wikimedia';
export type PreferenceGroupName = 'genre' | 'trait' | 'pacing' | 'format' | 'ending' | 'country' | 'language' | 'person';

export interface Envelope<T> {
  data: T;
  meta?: { page?: number; limit?: number; total?: number; requestId?: string };
}
export interface ErrorEnvelope {
  error: { code: string; message: string; details?: unknown };
  requestId: string;
}

export interface RatingsDto {
  tmdb?: { average: number; voteCount: number };
  imdb?: { average: number; voteCount: number };
  rottenTomatoes?: { criticsScore?: number };
  metacritic?: { score?: number };
}

export interface UserStateDto {
  inWatchlist: boolean;
  watchStatus: 'completed' | 'in_progress' | 'abandoned' | 'rewatched' | null;
  progressPercent: number | null;
  rating: number | null;
  reaction: 'like' | 'dislike' | null;
}

export interface MediaCardDto {
  id: string;
  mediaType: MediaType;
  title: string;
  originalTitle: string;
  year: number | null;
  overview: string;
  posterPath: string | null;
  backdropPath: string | null;
  genres: { slug: string; name: string }[];
  countries: string[];
  language: string | null;
  runtimeMinutes: number | null;
  ratings: RatingsDto;
  pacing: Pacing;
  user?: UserStateDto;
}

/** A film or series that shows what a pace means, with the still that stands for it. */
export interface PaceExampleDto {
  title: string;
  backdropPath: string;
  language: string | null;
  genres: string[];
}
export type PaceExamplesDto = Record<Exclude<Pacing, 'unknown'>, PaceExampleDto[]>;

export interface MediaDetailDto extends MediaCardDto {
  tagline: string;
  releaseDate: string | null;
  spokenLanguages: string[];
  alternativeTitles: string[];
  themes: string[];
  keywords: string[];
  storyTraits: { key: string; label: string; value: number; confidence: number; source: string }[];
  ending: string;
  cast: { name: string; character: string | null }[];
  crew: { name: string; job: string }[];
  collection: string | null;
  trailerKey: string | null;
  externalIds: { tmdbId: number | null; imdbId: string | null; wikidataId: string | null };
  watchProviders: { region: string; flatrate: string[]; rent: string[]; buy: string[] }[];
  sources: { name: DataSource; url: string | null; licence: string }[];
  detailLevel: 'summary' | 'full';
  refreshing: boolean;
  series: {
    status: string | null;
    seriesType: string;
    firstAirDate: string | null;
    lastAirDate: string | null;
    numberOfSeasons: number | null;
    numberOfEpisodes: number | null;
    creators: string[];
    networks: string[];
    seasons: { seasonNumber: number; name: string; episodeCount: number; airDate: string | null }[];
  } | null;
}

export interface EpisodeDto {
  episodeNumber: number;
  name: string;
  overview: string;
  airDate: string | null;
  runtimeMinutes: number | null;
  voteAverage: number | null;
}
export interface SeasonDto {
  seasonNumber: number;
  name: string;
  overview: string;
  airDate: string | null;
  episodes: EpisodeDto[];
}

export interface FacetDto {
  key: string;
  label: string;
  count: number;
}
export interface FacetsDto {
  genres: FacetDto[];
  countries: FacetDto[];
  languages: FacetDto[];
  decades: FacetDto[];
  traits: FacetDto[];
  total: number;
}
export interface DiscoverSectionDto {
  id: string;
  title: string;
  description: string;
  items: MediaCardDto[];
}

export interface SearchResultDto {
  items: MediaCardDto[];
  liveError: string | null;
}

/** Ways to sign in that this server has been set up for, besides email and password. */
export interface AuthOptionsDto {
  google: boolean;
}
export interface UserDto {
  id: string;
  email: string;
  displayName: string;
  role: 'user' | 'admin';
  onboardingStatus: 'not_started' | 'in_progress' | 'completed' | 'skipped';
  preferences: {
    defaultLanguage: string;
    region: string;
    excludeWatchedByDefault: boolean;
    defaultExploreRatio: number;
  };
}

export interface PreferenceDto {
  group: PreferenceGroupName;
  key: string;
  label: string;
  affinity: number;
  confidence: number;
  evidenceCount: number;
  locked: boolean;
  updatedAt: string | null;
}
export interface TasteProfileDto {
  version: number;
  preferences: PreferenceDto[];
  runtime: { min: number | null; max: number | null; learnedMean: number | null; confidence: number };
  exclusions: { genres: string[]; languages: string[]; countries: string[] };
  hiddenGemAffinity: number;
  mood: { text: string; pacing: Pacing | null; expiresAt: string } | null;
  stats: { ratings: number; likes: number; dislikes: number; completions: number; events: number };
  overallConfidence: number;
  hasSemanticProfile: boolean;
}

export interface PreferenceChange {
  group: PreferenceGroupName;
  key: string;
  label: string;
  affinityBefore: number;
  affinityAfter: number;
  confidenceBefore: number;
  confidenceAfter: number;
}
export interface LearningEntryDto {
  id: string;
  version: number;
  triggerType: string;
  summary: string;
  changes: PreferenceChange[];
  createdAt: string;
}

export interface FeedbackResultDto {
  eventId: string;
  duplicate: boolean;
  profileVersion: number;
  summary: string;
  changes: PreferenceChange[];
}
export interface FeedbackEntryDto {
  id: string;
  eventType: string;
  title: string | null;
  mediaType: MediaType | null;
  mediaId: string | null;
  rating: number | null;
  text: string | null;
  reasonCodes: string[];
  superseded: boolean;
  occurredAt: string;
}

export interface WatchlistItemDto {
  media: MediaCardDto;
  priority: 'high' | 'normal' | 'low';
  addedAt: string;
}
export interface HistoryItemDto {
  media: MediaCardDto;
  status: 'completed' | 'in_progress' | 'abandoned' | 'rewatched';
  progressPercent: number;
  watchCount: number;
  lastWatchedAt: string;
}

export interface RecommendationDto {
  rank: number;
  media: MediaCardDto;
  score: number;
  scoreBreakdown: Record<string, number>;
  exploration: boolean;
  confidence: 'low' | 'medium' | 'high';
  explanation: { text: string; matched: string[]; caveat: string | null; source: 'template' | 'llm'; basedOn?: TitleRef[] };
}
export interface RecommendationSetDto {
  id: string | null;
  items: RecommendationDto[];
  profileVersion: number;
  coldStart: boolean;
  diagnostics: { candidates: number; dropped: Record<string, number>; semantic: boolean; learnedRanker: boolean };
}
export interface RecommendationHistoryDto {
  id: string;
  source: string;
  createdAt: string;
  items: { rank: number; title: string; mediaType: MediaType; mediaId: string; score: number; exploration: boolean; outcome: string }[];
}

export type EvaluationDto =
  | { status: 'insufficient_data'; holdoutPositives: number; required: number; trainEvents: number }
  | {
      status: 'ok';
      cutoff: string;
      trainEvents: number;
      holdoutPositives: number;
      catalogueSize: number;
      metrics: Record<string, number>;
    };
/** A title the viewer has judged, with the preferences ("trait:plot_twists") it speaks for. */
export interface JudgedFilmDto {
  id: string;
  mediaType: MediaType;
  title: string;
  posterPath: string | null;
  liked: boolean;
  keys: string[];
}
/** The still that stands for a preference: from a title the viewer judged where there is one, otherwise from a well-known title like it. */
export interface SceneDto {
  title: string;
  backdropPath: string;
  yours: boolean;
}
export interface AnalyticsDto {
  /** Favourites first. */
  films: JudgedFilmDto[];
  /** By preference ("trait:plot_twists"). No still is used twice. */
  scenes: Record<string, SceneDto>;
  ratingDistribution: { rating: number; count: number }[];
  countries: FacetDto[];
  languages: FacetDto[];
  decades: FacetDto[];
  genres: FacetDto[];
  strongestPositive: PreferenceDto[];
  strongestNegative: PreferenceDto[];
  acceptance: { shown: number; withOutcome: number; positive: number; rate: number | null };
  exploration: { shown: number; positive: number };
  readiness: { key: string; label: string; have: number; need: number; active: boolean; note: string }[];
}

export interface IntentDto {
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
  pacing: Pacing | null;
  traits: string[];
  avoidTraits: string[];
  anchorTitles: string[];
  subject: string | null;
  includeWatched: boolean;
}
export interface TitleRef {
  mediaType: MediaType;
  mediaId: string;
  title: string;
}
/** Something lasting the viewer said in passing. Nothing is learned until they accept it. */
export type MemorySuggestionDto =
  | { kind: 'reaction'; label: string; target: TitleRef; reaction: 'like' | 'dislike' }
  | { kind: 'preference'; label: string; group: PreferenceGroupName; key: string; affinity: number }
  | { kind: 'exclusion'; label: string; list: 'genres' | 'languages' | 'countries'; key: string };
export interface AssistantMessageDto {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  /** Titles the viewer judged earlier that this answer relies on. */
  basedOn: TitleRef[];
  suggestions: MemorySuggestionDto[];
  intent: IntentDto | null;
  recommendations: RecommendationDto[];
  recommendationSetId: string | null;
  createdAt: string;
}
export interface ConversationDto {
  id: string;
  title: string;
  updatedAt: string;
  messages: AssistantMessageDto[];
}

export interface JobDto {
  id: string;
  jobType: string;
  status: string;
  progress: { total: number; completed: number; failed: number };
  attempts: number;
  lastError: string | null;
  createdAt: string;
  finishedAt: string | null;
}
export interface AiUsageDto {
  /** 0 means no limit. */
  dailyBudgetUsd: number;
  todayUsd: number;
  totalUsd: number;
  rows: { day: string; purpose: string; model: string; calls: number; inputTokens: number; cachedTokens: number; outputTokens: number; costUsd: number }[];
}
export interface HealthDto {
  status: 'ok' | 'degraded';
  database: { state: string; name: string };
  vectorSearch: { mode: 'atlas' | 'memory_fallback'; reason: string | null };
  providers: {
    wikimedia: boolean;
    tmdb: boolean;
    omdb: boolean;
    openai: boolean;
    tmdbAiUsePermitted: boolean;
  };
  catalogue: { movies: number; series: number };
}
