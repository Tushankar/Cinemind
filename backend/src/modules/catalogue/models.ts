import { Schema, model, type Types } from 'mongoose';
import type { DataSource, MediaType, Pacing, RatingsDto } from '../../shared/contracts.js';

export interface Genre {
  slug: string;
  name: string;
  source: DataSource;
}
export interface StoryTag {
  key: string;
  value: number;
  confidence: number;
  source: 'metadata' | 'llm';
}
export interface SeriesInfo {
  status: string | null;
  seriesType: 'tv_series' | 'miniseries' | 'documentary_series' | 'anthology' | 'animation';
  firstAirDate: Date | null;
  lastAirDate: Date | null;
  numberOfSeasons: number | null;
  numberOfEpisodes: number | null;
  creators: string[];
  networks: string[];
}
export interface WatchProvider {
  region: string;
  flatrate: string[];
  rent: string[];
  buy: string[];
}

/** Values that exactly one source supplies. `fieldSources` records which. */
export interface SourcedFields {
  title: string;
  originalTitle: string;
  alternativeTitles: string[];
  overview: string;
  tagline: string;
  releaseDate: Date | null;
  runtimeMinutes: number | null;
  originalLanguage: string | null;
  spokenLanguages: string[];
  originCountries: string[];
  cast: { name: string; character: string | null }[];
  crew: { name: string; job: string }[];
  collectionName: string | null;
  posterPath: string | null;
  backdropPath: string | null;
  trailerKey: string | null;
  watchProviders: WatchProvider[];
  series: SeriesInfo | null;
}

/**
 * The openly licensed slice of a record: Wikidata (CC0) and Wikipedia (CC BY-SA 4.0). This is the only
 * title data an AI provider ever sees unless TMDB_AI_USE_PERMITTED is set. It is also what a record falls
 * back to when its TMDB data expires.
 */
export interface OpenData {
  fields: Partial<SourcedFields>;
  genres: { slug: string; name: string }[];
  keywords: string[];
  articleUrl: string | null;
  sitelinks: number;
  fetchedAt: Date;
}

export interface MediaDoc extends SourcedFields {
  _id: Types.ObjectId;
  mediaType: MediaType;
  canonicalKey: string;
  externalIds: { tmdbId?: number; imdbId?: string; wikidataId?: string };
  /** Accent-free lowercase titles in every known language, for search. */
  searchTitles: string[];
  releaseYear: number | null;
  genres: Genre[];
  keywords: string[];
  themes: string[];
  storyTraits: {
    tags: StoryTag[];
    pacing: Pacing;
    endingType: string;
    extractedAt: Date | null;
    promptVersion: string | null;
  };
  ratings: RatingsDto;
  popularity: number;
  quality: number;
  isAdult: boolean;
  openData: OpenData | null;
  provenance: {
    fieldSources: Partial<Record<keyof SourcedFields, DataSource>>;
    detailLevel: 'summary' | 'full';
    lastSyncedAt: Date;
    tmdbFetchedAt: Date | null;
    /** False while only TMDB's search summary is held, without credits, trailer or watch providers. */
    tmdbDetailed: boolean;
    /** When Wikimedia was last asked about a title that has no open data. */
    openCheckedAt: Date | null;
    schemaVersion: number;
  };
  embeddingStatus: { state: 'pending' | 'ready' | 'unavailable' | 'failed'; contentHash: string | null };
  /** Set while a title is only here because a search or a list of picks showed it. Unused ones are removed. */
  passingSince?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const sub = { _id: false } as const;
const seriesInfoSchema = new Schema<SeriesInfo>(
  {
    status: { type: String, default: null },
    seriesType: { type: String, default: 'tv_series' },
    firstAirDate: { type: Date, default: null },
    lastAirDate: { type: Date, default: null },
    numberOfSeasons: { type: Number, default: null },
    numberOfEpisodes: { type: Number, default: null },
    creators: [String],
    networks: [String],
  },
  sub,
);

function mediaSchema(mediaType: MediaType) {
  const schema = new Schema<MediaDoc>(
    {
      mediaType: { type: String, default: mediaType, enum: [mediaType] },
      canonicalKey: { type: String, required: true },
      externalIds: { type: new Schema({ tmdbId: Number, imdbId: String, wikidataId: String }, sub), required: true },
      title: { type: String, required: true },
      originalTitle: { type: String, default: '' },
      alternativeTitles: [String],
      searchTitles: [String],
      overview: { type: String, default: '' },
      tagline: { type: String, default: '' },
      releaseDate: { type: Date, default: null },
      releaseYear: { type: Number, default: null },
      runtimeMinutes: { type: Number, default: null },
      originalLanguage: { type: String, default: null },
      spokenLanguages: [String],
      originCountries: [String],
      genres: [new Schema<Genre>({ slug: String, name: String, source: String }, sub)],
      keywords: [String],
      themes: [String],
      storyTraits: {
        type: new Schema(
          {
            tags: [new Schema<StoryTag>({ key: String, value: Number, confidence: Number, source: String }, sub)],
            pacing: { type: String, default: 'unknown' },
            endingType: { type: String, default: 'unknown' },
            extractedAt: { type: Date, default: null },
            promptVersion: { type: String, default: null },
          },
          sub,
        ),
        default: () => ({}),
      },
      cast: [new Schema({ name: String, character: { type: String, default: null } }, sub)],
      crew: [new Schema({ name: String, job: String }, sub)],
      collectionName: { type: String, default: null },
      posterPath: { type: String, default: null },
      backdropPath: { type: String, default: null },
      trailerKey: { type: String, default: null },
      watchProviders: [new Schema<WatchProvider>({ region: String, flatrate: [String], rent: [String], buy: [String] }, sub)],
      series: { type: seriesInfoSchema, default: null },
      ratings: { type: Schema.Types.Mixed, default: () => ({}) },
      popularity: { type: Number, default: 0 },
      quality: { type: Number, default: 0.63 },
      isAdult: { type: Boolean, default: false },
      openData: { type: Schema.Types.Mixed, default: null },
      provenance: {
        type: new Schema(
          {
            fieldSources: { type: Schema.Types.Mixed, default: () => ({}) },
            detailLevel: { type: String, default: 'summary' },
            lastSyncedAt: Date,
            tmdbFetchedAt: { type: Date, default: null },
            tmdbDetailed: { type: Boolean, default: false },
            openCheckedAt: { type: Date, default: null },
            schemaVersion: { type: Number, default: 1 },
          },
          sub,
        ),
        required: true,
      },
      embeddingStatus: {
        type: new Schema({ state: { type: String, default: 'pending' }, contentHash: { type: String, default: null } }, sub),
        default: () => ({}),
      },
      passingSince: { type: Date, default: null },
    },
    { timestamps: true, minimize: false, collection: mediaType === 'movie' ? 'movies' : 'series' },
  );
  schema.index({ canonicalKey: 1 }, { unique: true });
  for (const [field, type] of [
    ['externalIds.tmdbId', 'number'],
    ['externalIds.imdbId', 'string'],
    ['externalIds.wikidataId', 'string'],
  ] as const) {
    schema.index({ [field]: 1 }, { unique: true, partialFilterExpression: { [field]: { $type: type } } });
  }
  schema.index({ originalLanguage: 1, releaseYear: -1 });
  schema.index({ originCountries: 1, releaseYear: -1 });
  schema.index({ 'genres.slug': 1, quality: -1 });
  schema.index({ 'storyTraits.tags.key': 1, quality: -1 });
  schema.index({ quality: -1, _id: 1 });
  schema.index({ releaseYear: -1, _id: 1 });
  schema.index({ searchTitles: 1 });
  schema.index({ 'embeddingStatus.state': 1 });
  schema.index({ 'provenance.tmdbFetchedAt': 1 });
  schema.index({ passingSince: 1 }, { partialFilterExpression: { passingSince: { $type: 'date' } } });
  return schema;
}

export const Movie = model<MediaDoc>('Movie', mediaSchema('movie'));
export const Series = model<MediaDoc>('Series', mediaSchema('series'));
export const mediaModel = (t: MediaType) => (t === 'movie' ? Movie : Series);

export interface SeasonDoc {
  _id: Types.ObjectId;
  seriesId: Types.ObjectId;
  seasonNumber: number;
  name: string;
  overview: string;
  airDate: Date | null;
  episodeCount: number;
  fetchedAt: Date | null;
}
const seasonSchema = new Schema<SeasonDoc>(
  {
    seriesId: { type: Schema.Types.ObjectId, required: true },
    seasonNumber: { type: Number, required: true },
    name: String,
    overview: { type: String, default: '' },
    airDate: { type: Date, default: null },
    episodeCount: { type: Number, default: 0 },
    fetchedAt: { type: Date, default: null },
  },
  { collection: 'seasons' },
);
seasonSchema.index({ seriesId: 1, seasonNumber: 1 }, { unique: true });
export const Season = model<SeasonDoc>('Season', seasonSchema);

export interface EpisodeDoc {
  seriesId: Types.ObjectId;
  seasonNumber: number;
  episodeNumber: number;
  name: string;
  overview: string;
  airDate: Date | null;
  runtimeMinutes: number | null;
  voteAverage: number | null;
}
const episodeSchema = new Schema<EpisodeDoc>(
  {
    seriesId: { type: Schema.Types.ObjectId, required: true },
    seasonNumber: { type: Number, required: true },
    episodeNumber: { type: Number, required: true },
    name: String,
    overview: { type: String, default: '' },
    airDate: { type: Date, default: null },
    runtimeMinutes: { type: Number, default: null },
    voteAverage: { type: Number, default: null },
  },
  { collection: 'episodes' },
);
episodeSchema.index({ seriesId: 1, seasonNumber: 1, episodeNumber: 1 }, { unique: true });
export const Episode = model<EpisodeDoc>('Episode', episodeSchema);
