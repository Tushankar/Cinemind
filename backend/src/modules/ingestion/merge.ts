import type { DataSource } from '../../shared/contracts.js';
import { normalizeTitle, unique } from '../../utils/misc.js';
import type { MediaDoc, SourcedFields } from '../catalogue/models.js';
import { aiContentHash } from '../rag/ai-content.js';
import { bayesianQuality } from '../recommendations/engine/quality.js';
import { deriveEnding, derivePacing, deriveTraits, popularityIndex } from './normalize.js';
import type { ExternalIds, NormalizedTitle } from './providers/types.js';

export type MediaDraft = Omit<MediaDoc, '_id' | 'createdAt' | 'updatedAt'>;

/** TMDB's display metadata is richer, so it wins where both sources have a value. */
const PRIORITY: Record<DataSource, number> = { wikimedia: 1, tmdb: 2 };
const TMDB_REFRESH_DAYS = 150;
/** TMDB terms: do not cache for longer than 6 months. */
export const TMDB_MAX_AGE_DAYS = 180;
export const tmdbRefreshBefore = (now: Date) => new Date(now.getTime() - TMDB_REFRESH_DAYS * 86_400_000);
export const tmdbExpiredBefore = (now: Date) => new Date(now.getTime() - TMDB_MAX_AGE_DAYS * 86_400_000);

const EMPTY: SourcedFields = {
  title: '',
  originalTitle: '',
  alternativeTitles: [],
  overview: '',
  tagline: '',
  releaseDate: null,
  runtimeMinutes: null,
  originalLanguage: null,
  spokenLanguages: [],
  originCountries: [],
  cast: [],
  crew: [],
  collectionName: null,
  posterPath: null,
  backdropPath: null,
  trailerKey: null,
  watchProviders: [],
  series: null,
};
const FIELDS = Object.keys(EMPTY) as (keyof SourcedFields)[];
const isEmpty = (v: unknown) => v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0);

export const canonicalKey = (ids: ExternalIds): string => {
  if (ids.imdbId) return `imdb:${ids.imdbId}`;
  if (ids.tmdbId) return `tmdb:${ids.tmdbId}`;
  if (ids.wikidataId) return `wikidata:${ids.wikidataId}`;
  throw new Error('A title needs at least one external id');
};

/** Recomputes everything derived from the sourced fields, so it can never drift from them. */
function finalize(d: MediaDraft): MediaDraft {
  d.canonicalKey = canonicalKey(d.externalIds);
  d.releaseYear = d.releaseDate ? new Date(d.releaseDate).getUTCFullYear() : null;
  d.searchTitles = unique([d.title, d.originalTitle, ...d.alternativeTitles].map(normalizeTitle).filter(Boolean)).slice(0, 30);
  const text = `${d.overview} ${d.openData?.fields.overview ?? ''}`;
  const slugs = d.genres.map((g) => g.slug);
  const llm = d.storyTraits.tags.filter((t) => t.source === 'llm');
  const covered = new Set(llm.map((t) => t.key));
  d.storyTraits = {
    ...d.storyTraits,
    tags: [...llm, ...deriveTraits(d.keywords, text).filter((t) => !covered.has(t.key))],
    // A model's reading of the plot beats keyword matching; keep it once it exists.
    pacing: d.storyTraits.extractedAt ? d.storyTraits.pacing : derivePacing(slugs, d.keywords, text),
    endingType: d.storyTraits.extractedAt ? d.storyTraits.endingType : deriveEnding(d.keywords),
  };
  d.themes = d.keywords.slice(0, 12);
  d.popularity = popularityIndex(d.openData?.sitelinks ?? 0, d.ratings.tmdb?.voteCount ?? 0);
  d.quality = bayesianQuality(d.ratings).quality;
  const hash = aiContentHash(d);
  if (hash === null) d.embeddingStatus = { state: 'unavailable', contentHash: null };
  else if (hash !== d.embeddingStatus.contentHash || d.embeddingStatus.state === 'unavailable') {
    d.embeddingStatus = { state: 'pending', contentHash: d.embeddingStatus.contentHash };
  }
  return d;
}

/** Merges one provider's view of a title into the stored record, field by field, keeping provenance. */
export function mergeTitle(existing: MediaDraft | null, incoming: NormalizedTitle, now: Date): MediaDraft {
  const d: MediaDraft = existing
    ? structuredClone(existing)
    : {
        ...structuredClone(EMPTY),
        mediaType: incoming.mediaType,
        canonicalKey: '',
        externalIds: {},
        searchTitles: [],
        releaseYear: null,
        genres: [],
        keywords: [],
        themes: [],
        storyTraits: { tags: [], pacing: 'unknown', endingType: 'unknown', extractedAt: null, promptVersion: null },
        ratings: {},
        popularity: 0,
        quality: 0.63,
        isAdult: false,
        openData: null,
        provenance: { fieldSources: {}, detailLevel: 'summary', lastSyncedAt: now, tmdbFetchedAt: null, tmdbDetailed: false, openCheckedAt: null, schemaVersion: 1 },
        embeddingStatus: { state: 'pending', contentHash: null },
      };

  const from = incoming.source;
  const sources = d.provenance.fieldSources;
  const target = d as unknown as Record<string, unknown>;
  for (const field of FIELDS) {
    const value = incoming.fields[field];
    if (isEmpty(value)) continue;
    const owner = sources[field];
    if (isEmpty(target[field]) || !owner || PRIORITY[from] >= PRIORITY[owner]) {
      target[field] = value;
      sources[field] = from;
    }
  }

  d.externalIds = { ...incoming.externalIds, ...d.externalIds };
  if (from === 'wikimedia') {
    d.openData = {
      fields: incoming.fields,
      genres: incoming.genres,
      keywords: incoming.keywords,
      articleUrl: incoming.open?.articleUrl ?? null,
      sitelinks: incoming.open?.sitelinks ?? 0,
      fetchedAt: now,
    };
  } else {
    // A summary does not renew the details fetched earlier, so it must not extend their permitted lifetime.
    if (incoming.detailLevel === 'full' || !d.provenance.tmdbDetailed) d.provenance.tmdbFetchedAt = now;
    d.provenance.tmdbDetailed ||= incoming.detailLevel === 'full';
  }
  const tmdbGenres = from === 'tmdb' ? incoming.genres : d.genres.filter((g) => g.source === 'tmdb');
  const openGenres = d.openData?.genres ?? [];
  d.genres = [
    ...tmdbGenres.map((g) => ({ slug: g.slug, name: g.name, source: 'tmdb' as const })),
    ...openGenres.filter((g) => !tmdbGenres.some((t) => t.slug === g.slug)).map((g) => ({ ...g, source: 'wikimedia' as const })),
  ];
  d.keywords = unique([...(from === 'tmdb' && incoming.keywords.length ? incoming.keywords : d.keywords), ...(d.openData?.keywords ?? [])]);
  d.ratings = { ...d.ratings, ...incoming.ratings };
  d.isAdult ||= incoming.isAdult;
  if (incoming.detailLevel === 'full') d.provenance.detailLevel = 'full';
  d.provenance.lastSyncedAt = now;
  return finalize(d);
}

/** Removes every TMDB-sourced value. Returns null when nothing openly licensed remains to show. */
export function expireTmdb(existing: MediaDraft): MediaDraft | null {
  const open = existing.openData;
  if (!open?.fields.title) return null;
  const d = structuredClone(existing);
  const target = d as unknown as Record<string, unknown>;
  for (const field of FIELDS) {
    if (d.provenance.fieldSources[field] !== 'tmdb') continue;
    const fallback = open.fields[field];
    target[field] = isEmpty(fallback) ? structuredClone(EMPTY[field]) : fallback;
    if (isEmpty(fallback)) delete d.provenance.fieldSources[field];
    else d.provenance.fieldSources[field] = 'wikimedia';
  }
  d.genres = open.genres.map((g) => ({ ...g, source: 'wikimedia' as const }));
  d.keywords = [...open.keywords];
  delete d.ratings.tmdb;
  d.provenance.tmdbFetchedAt = null;
  d.provenance.tmdbDetailed = false;
  return finalize(d);
}
