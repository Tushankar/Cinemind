import { env } from '../../../config/env.js';
import { AppError } from '../../../shared/errors.js';
import type { MediaType } from '../../../shared/contracts.js';
import { HttpClient } from '../../../utils/http.js';
import type { SeriesInfo, SourcedFields } from '../../catalogue/models.js';
import { genreSlugs, toGenres } from '../normalize.js';
import type { DiscoverQuery, ExternalIds, MetadataProvider, NormalizedTitle } from './types.js';

interface Named {
  name: string;
}
interface TmdbTitle {
  id: number;
  media_type?: string;
  title?: string;
  name?: string;
  original_title?: string;
  original_name?: string;
  overview?: string;
  tagline?: string;
  release_date?: string;
  first_air_date?: string;
  last_air_date?: string;
  runtime?: number;
  episode_run_time?: number[];
  original_language?: string;
  origin_country?: string[];
  spoken_languages?: { iso_639_1: string }[];
  production_countries?: { iso_3166_1: string }[];
  genres?: Named[];
  genre_ids?: number[];
  adult?: boolean;
  vote_average?: number;
  vote_count?: number;
  poster_path?: string | null;
  backdrop_path?: string | null;
  belongs_to_collection?: Named | null;
  status?: string;
  type?: string;
  number_of_seasons?: number;
  number_of_episodes?: number;
  created_by?: Named[];
  networks?: Named[];
  seasons?: { season_number: number; name: string; overview: string; episode_count: number; air_date: string | null }[];
  credits?: { cast: { name: string; character?: string }[]; crew: { name: string; job: string }[] };
  keywords?: { keywords?: Named[]; results?: Named[] };
  external_ids?: { imdb_id?: string | null; wikidata_id?: string | null };
  alternative_titles?: { titles?: { title: string }[]; results?: { title: string }[] };
  videos?: { results: { key: string; site: string; type: string }[] };
  'watch/providers'?: {
    results: Record<string, { flatrate?: { provider_name: string }[]; rent?: { provider_name: string }[]; buy?: { provider_name: string }[] }>;
  };
}

/** Search and discover results carry genre ids only. These ids are stable and published by TMDB. */
const GENRE_IDS: Record<number, string> = {
  28: 'Action', 12: 'Adventure', 16: 'Animation', 35: 'Comedy', 80: 'Crime', 99: 'Documentary', 18: 'Drama', 10751: 'Family',
  14: 'Fantasy', 36: 'History', 27: 'Horror', 10402: 'Music', 9648: 'Mystery', 10749: 'Romance', 878: 'Science Fiction',
  53: 'Thriller', 10752: 'War', 37: 'Western', 10759: 'Action & Adventure', 10762: 'Kids', 10765: 'Sci-Fi & Fantasy',
  10768: 'War & Politics',
};
const SERIES_GENRES = new Set([16, 35, 80, 99, 18, 10751, 9648, 37, 10759, 10762, 10765, 10768]);
/** TMDB's ids for one of our genres. Films and series use different lists, and some genres exist in only one. */
const genreIds = (mediaType: MediaType, slug: string): number[] =>
  Object.entries(GENRE_IDS).filter(([id, label]) => (mediaType === 'movie' ? Number(id) < 10759 : SERIES_GENRES.has(Number(id))) && genreSlugs(label).includes(slug)).map(([id]) => Number(id));

export interface BrowseQuery {
  mediaType: MediaType;
  /** Any of these. */
  genres?: string[];
  withoutGenres?: string[];
  language?: string | undefined;
  /** Any of these. */
  countries?: string[];
  yearFrom?: number | null;
  yearTo?: number | null;
  runtimeMax?: number | null;
  /** Best rated, most talked about now, or well rated by few. */
  order: 'loved' | 'current' | 'gems';
  page: number;
}

const KEEP_JOBS = new Set(['Director', 'Screenplay', 'Writer', 'Director of Photography', 'Original Music Composer']);
const date = (s?: string | null) => (s && !Number.isNaN(Date.parse(s)) ? new Date(s) : null);
const language = (code?: string) => (code === 'cn' ? 'yue' : (code ?? null));

export class TmdbProvider implements MetadataProvider {
  readonly name = 'tmdb' as const;
  // TMDB's guidance is roughly 40 requests a second and to respect 429.
  private readonly http = new HttpClient({ name: 'TMDB', concurrency: 16, retries: 5 });

  isConfigured(): boolean {
    return Boolean(env().TMDB_API_READ_ACCESS_TOKEN || env().TMDB_API_KEY);
  }

  private get<T>(path: string, params: Record<string, string> = {}): Promise<T> {
    const { TMDB_API_READ_ACCESS_TOKEN: token, TMDB_API_KEY: key, TMDB_API_URL } = env();
    if (!token && !key) {
      throw new AppError('PROVIDER_KEY_MISSING', 'TMDB is not configured. Set TMDB_API_READ_ACCESS_TOKEN in backend/.env.');
    }
    const url = new URL(`${TMDB_API_URL.replace(/\/$/, '')}/${path}`);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    if (!token && key) url.searchParams.set('api_key', key);
    return this.http.getJson<T>(url, token ? { authorization: `Bearer ${token}` } : {});
  }

  async search(query: string, mediaType: MediaType | null, limit: number): Promise<NormalizedTitle[]> {
    const path = mediaType === 'movie' ? 'search/movie' : mediaType === 'series' ? 'search/tv' : 'search/multi';
    const res = await this.get<{ results: TmdbTitle[] }>(path, { query, include_adult: 'false' });
    return res.results
      .filter((r) => mediaType || r.media_type === 'movie' || r.media_type === 'tv')
      // Entries nobody has voted on and nobody has given a poster are mostly stubs.
      .filter((r) => r.poster_path || r.vote_count)
      .slice(0, limit)
      .map((r) => this.toTitle(r, mediaType ?? (r.media_type === 'tv' ? 'series' : 'movie'), 'summary'));
  }

  async getTitle(mediaType: MediaType, ids: ExternalIds): Promise<NormalizedTitle | null> {
    if (!ids.tmdbId) return null;
    const append = 'credits,keywords,external_ids,alternative_titles,videos,watch/providers';
    const raw = await this.get<TmdbTitle>(`${mediaType === 'movie' ? 'movie' : 'tv'}/${ids.tmdbId}`, { append_to_response: append });
    return this.toTitle(raw, mediaType, 'full');
  }

  async discover(q: DiscoverQuery): Promise<NormalizedTitle[]> {
    const out: NormalizedTitle[] = [];
    for (let page = 1; out.length < q.limit && page <= 10; page++) {
      const res = await this.get<{ results: TmdbTitle[]; total_pages: number }>(`discover/${q.mediaType === 'movie' ? 'movie' : 'tv'}`, {
        page: String(page),
        include_adult: 'false',
        sort_by: q.tier === 'well_known' ? 'vote_count.desc' : 'vote_average.desc',
        'vote_count.gte': q.tier === 'well_known' ? '100' : '30',
        ...(q.tier === 'hidden_gems' && { 'vote_count.lte': '600' }),
        ...(q.country && { with_origin_country: q.country }),
      });
      out.push(...res.results.map((r) => this.toTitle(r, q.mediaType, 'summary')));
      if (page >= res.total_pages) break;
    }
    return out.slice(0, q.limit);
  }

  /** One page of titles that fit. Empty when TMDB has no such genre for this type. */
  async browse(q: BrowseQuery): Promise<NormalizedTitle[]> {
    const wanted = (q.genres ?? []).flatMap((g) => genreIds(q.mediaType, g));
    if (q.genres?.length && !wanted.length) return [];
    const unwanted = (q.withoutGenres ?? []).flatMap((g) => genreIds(q.mediaType, g)).filter((id) => !wanted.includes(id));
    const released = q.mediaType === 'movie' ? 'primary_release_date' : 'first_air_date';
    // Outside English few titles gather thousands of votes, so the bar is lower there.
    const wellKnown = q.language || q.countries?.length ? '60' : '400';
    const res = await this.get<{ results: TmdbTitle[] }>(`discover/${q.mediaType === 'movie' ? 'movie' : 'tv'}`, {
      page: String(q.page),
      include_adult: 'false',
      sort_by: q.order === 'current' ? 'popularity.desc' : 'vote_average.desc',
      'vote_count.gte': q.order === 'gems' ? '40' : q.order === 'current' ? '20' : wellKnown,
      ...(q.order === 'gems' && { 'vote_count.lte': '600' }),
      ...(wanted.length && { with_genres: wanted.join('|') }),
      ...(unwanted.length && { without_genres: unwanted.join(',') }),
      ...(q.language && { with_original_language: q.language === 'yue' ? 'cn' : q.language }),
      ...(q.countries?.length && { with_origin_country: q.countries.join('|') }),
      ...(q.yearFrom && { [`${released}.gte`]: `${q.yearFrom}-01-01` }),
      ...(q.yearTo && { [`${released}.lte`]: `${q.yearTo}-12-31` }),
      ...(q.runtimeMax && q.mediaType === 'movie' && { 'with_runtime.lte': String(q.runtimeMax) }),
    });
    return res.results.map((r) => this.toTitle(r, q.mediaType, 'summary'));
  }

  /** What people who liked this title also liked. */
  async related(mediaType: MediaType, tmdbId: number, page = 1): Promise<NormalizedTitle[]> {
    const res = await this.get<{ results: TmdbTitle[] }>(`${mediaType === 'movie' ? 'movie' : 'tv'}/${tmdbId}/recommendations`, { page: String(page) });
    return res.results.map((r) => this.toTitle(r, mediaType, 'summary'));
  }

  async season(tmdbId: number, seasonNumber: number) {
    const s = await this.get<{
      name: string;
      overview: string;
      air_date: string | null;
      episodes: { episode_number: number; name: string; overview: string; air_date: string | null; runtime: number | null; vote_average: number }[];
    }>(`tv/${tmdbId}/season/${seasonNumber}`);
    return {
      name: s.name,
      overview: s.overview,
      airDate: date(s.air_date),
      episodes: s.episodes.map((e) => ({
        episodeNumber: e.episode_number,
        name: e.name,
        overview: e.overview,
        airDate: date(e.air_date),
        runtimeMinutes: e.runtime,
        voteAverage: e.vote_average || null,
      })),
    };
  }

  private toTitle(r: TmdbTitle, mediaType: MediaType, detailLevel: 'summary' | 'full'): NormalizedTitle {
    const labels = r.genres?.map((g) => g.name) ?? r.genre_ids?.map((id) => GENRE_IDS[id]).filter((x): x is string => !!x) ?? [];
    const countries = r.origin_country?.length ? r.origin_country : r.production_countries?.map((c) => c.iso_3166_1);
    const fields: Partial<SourcedFields> = {
      title: r.title ?? r.name ?? '',
      originalTitle: r.original_title ?? r.original_name ?? '',
      overview: r.overview ?? '',
      releaseDate: date(r.release_date ?? r.first_air_date),
      originalLanguage: language(r.original_language),
      originCountries: countries ?? [],
      posterPath: r.poster_path ?? null,
      backdropPath: r.backdrop_path ?? null,
    };
    if (detailLevel === 'full') {
      Object.assign(fields, {
        tagline: r.tagline ?? '',
        runtimeMinutes: r.runtime || r.episode_run_time?.[0] || null,
        spokenLanguages: (r.spoken_languages ?? []).map((l) => language(l.iso_639_1)!),
        alternativeTitles: (r.alternative_titles?.titles ?? r.alternative_titles?.results ?? []).map((t) => t.title).slice(0, 20),
        cast: (r.credits?.cast ?? []).slice(0, 15).map((c) => ({ name: c.name, character: c.character || null })),
        crew: (r.credits?.crew ?? [])
          .filter((c) => KEEP_JOBS.has(c.job))
          .map((c) => ({ name: c.name, job: c.job === 'Screenplay' ? 'Writer' : c.job })),
        collectionName: r.belongs_to_collection?.name ?? null,
        trailerKey: r.videos?.results.find((v) => v.site === 'YouTube' && v.type === 'Trailer')?.key ?? null,
        watchProviders: Object.entries(r['watch/providers']?.results ?? {}).map(([region, p]) => ({
          region,
          flatrate: (p.flatrate ?? []).map((x) => x.provider_name),
          rent: (p.rent ?? []).map((x) => x.provider_name),
          buy: (p.buy ?? []).map((x) => x.provider_name),
        })),
      } satisfies Partial<SourcedFields>);
    }
    if (mediaType === 'series') {
      const seriesType: SeriesInfo['seriesType'] =
        r.type === 'Miniseries'
          ? 'miniseries'
          : r.type === 'Documentary' || labels.includes('Documentary')
            ? 'documentary_series'
            : labels.includes('Animation')
              ? 'animation'
              : 'tv_series';
      fields.series = {
        status: r.status ?? null,
        seriesType,
        firstAirDate: date(r.first_air_date),
        lastAirDate: date(r.last_air_date),
        numberOfSeasons: r.number_of_seasons ?? null,
        numberOfEpisodes: r.number_of_episodes ?? null,
        creators: (r.created_by ?? []).map((c) => c.name),
        networks: (r.networks ?? []).map((n) => n.name),
      };
    }
    const imdbId = r.external_ids?.imdb_id;
    const wikidataId = r.external_ids?.wikidata_id;
    return {
      source: 'tmdb',
      mediaType,
      externalIds: { tmdbId: r.id, ...(imdbId && { imdbId }), ...(wikidataId && { wikidataId }) },
      fields,
      genres: toGenres(labels),
      keywords: (r.keywords?.keywords ?? r.keywords?.results ?? []).map((k) => k.name.toLowerCase()),
      ratings: r.vote_count ? { tmdb: { average: r.vote_average ?? 0, voteCount: r.vote_count } } : {},
      isAdult: r.adult ?? false,
      detailLevel,
      ...(r.seasons && {
        seasons: r.seasons.map((s) => ({
          seasonNumber: s.season_number,
          name: s.name,
          overview: s.overview,
          episodeCount: s.episode_count,
          airDate: date(s.air_date),
        })),
      }),
    };
  }
}
