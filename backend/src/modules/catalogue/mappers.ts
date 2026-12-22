import type { MediaCardDto, MediaDetailDto, UserStateDto } from '../../shared/contracts.js';
import { labelFor } from '../../shared/labels.js';
import type { EngineCandidate } from '../recommendations/engine/types.js';
import type { TitleFeatures } from '../taste-profile/learning/types.js';
import type { MediaDoc, SeasonDoc } from './models.js';

const mainLanguage = new Map<string, string | null>();
function languageOf(country: string): string | null {
  if (!mainLanguage.has(country)) {
    let language: string | null = null;
    try {
      language = new Intl.Locale(`und-${country}`).maximize().language ?? null;
    } catch {
      // Not a country code. Leave it where it is.
    }
    mainLanguage.set(country, language);
  }
  return mainLanguage.get(country)!;
}
/** Sources list co-producing countries alphabetically. The one whose language the title is in is where it is really from. */
export const homeFirst = (countries: string[], language: string | null): string[] =>
  language && countries.length > 1 ? [...countries].sort((a, b) => Number(languageOf(b) === language) - Number(languageOf(a) === language)) : countries;

const known = (s: string) => (s === 'unknown' ? null : s);

export function formatsOf(m: Pick<MediaDoc, 'mediaType' | 'genres' | 'series' | 'collectionName' | 'provenance'>): string[] {
  const out: string[] = [];
  if (m.mediaType === 'movie') {
    out.push('movie');
    // A summary record has not been checked for a franchise, so it is not evidence of being standalone.
    if (m.collectionName) out.push('franchise');
    else if (m.provenance.detailLevel === 'full') out.push('standalone');
  } else out.push(m.series?.seriesType === 'miniseries' ? 'miniseries' : 'tv_series');
  if (m.genres.some((g) => g.slug === 'documentary') || m.series?.seriesType === 'documentary_series') out.push('documentary');
  return out;
}

const peopleOf = (m: MediaDoc) =>
  [...new Set([...m.crew.filter((c) => c.job === 'Director' || c.job === 'Writer').map((c) => c.name), ...(m.series?.creators ?? [])])].slice(0, 6);

export function toFeatures(m: MediaDoc): TitleFeatures {
  return {
    mediaId: String(m._id),
    genres: m.genres.map((g) => g.slug),
    traits: m.storyTraits.tags.map(({ key, value, confidence }) => ({ key, value, confidence })),
    pacing: known(m.storyTraits.pacing),
    ending: known(m.storyTraits.endingType),
    runtimeMinutes: m.mediaType === 'movie' ? m.runtimeMinutes : null,
    countries: m.originCountries.slice(0, 3),
    language: m.originalLanguage,
    people: peopleOf(m),
    formats: formatsOf(m),
  };
}

export function toCandidate(m: MediaDoc, vector: ArrayLike<number> | undefined, sources: string[]): EngineCandidate {
  const f = toFeatures(m);
  return {
    id: f.mediaId,
    mediaType: m.mediaType,
    canonicalKey: `${m.mediaType}:${m.canonicalKey}`,
    title: m.title,
    year: m.releaseYear,
    genres: f.genres,
    traits: f.traits,
    keywords: m.keywords,
    pacing: f.pacing,
    ending: f.ending,
    runtimeMinutes: m.runtimeMinutes,
    countries: m.originCountries,
    language: m.originalLanguage,
    people: f.people,
    formats: f.formats,
    collection: m.collectionName,
    hasOverview: m.overview.length > 0,
    hasPoster: m.posterPath !== null,
    isAdult: m.isAdult,
    popularity: m.popularity,
    quality: m.quality,
    hasRatings: Object.keys(m.ratings).length > 0,
    ...(vector && { vector }),
    sources,
  };
}

export function toCard(m: MediaDoc, user?: UserStateDto): MediaCardDto {
  return {
    id: String(m._id),
    mediaType: m.mediaType,
    title: m.title,
    originalTitle: m.originalTitle || m.title,
    year: m.releaseYear,
    overview: m.overview.length > 320 ? `${m.overview.slice(0, 317).replace(/\s+\S*$/, '')}...` : m.overview,
    posterPath: m.posterPath,
    backdropPath: m.backdropPath,
    genres: m.genres.map(({ slug, name }) => ({ slug, name })),
    countries: homeFirst(m.originCountries, m.originalLanguage),
    language: m.originalLanguage,
    runtimeMinutes: m.runtimeMinutes,
    ratings: m.ratings,
    pacing: m.storyTraits.pacing,
    ...(user && { user }),
  };
}

const iso = (d: Date | null | undefined) => (d ? new Date(d).toISOString().slice(0, 10) : null);

export function toDetail(
  m: MediaDoc,
  seasons: Pick<SeasonDoc, 'seasonNumber' | 'name' | 'episodeCount' | 'airDate'>[],
  user: UserStateDto,
  region: string,
  refreshing: boolean,
): MediaDetailDto {
  const sources: MediaDetailDto['sources'] = [];
  if (m.openData) sources.push({ name: 'wikimedia', url: m.openData.articleUrl, licence: 'CC BY-SA 4.0 (Wikipedia), CC0 (Wikidata)' });
  if (m.provenance.tmdbFetchedAt) {
    const kind = m.mediaType === 'movie' ? 'movie' : 'tv';
    sources.push({ name: 'tmdb', url: `https://www.themoviedb.org/${kind}/${m.externalIds.tmdbId}`, licence: 'TMDB API terms' });
  }
  return {
    ...toCard(m, user),
    overview: m.overview,
    tagline: m.tagline,
    releaseDate: iso(m.releaseDate),
    spokenLanguages: m.spokenLanguages,
    alternativeTitles: m.alternativeTitles,
    themes: m.themes,
    keywords: m.keywords,
    storyTraits: m.storyTraits.tags.map((t) => ({ key: t.key, label: labelFor('trait', t.key), value: t.value, confidence: t.confidence, source: t.source })),
    ending: m.storyTraits.endingType,
    cast: m.cast.map(({ name, character }) => ({ name, character })),
    crew: m.crew.map(({ name, job }) => ({ name, job })),
    collection: m.collectionName,
    trailerKey: m.trailerKey,
    externalIds: { tmdbId: m.externalIds.tmdbId ?? null, imdbId: m.externalIds.imdbId ?? null, wikidataId: m.externalIds.wikidataId ?? null },
    watchProviders: m.watchProviders.filter((p) => p.region === region).map(({ region: r, flatrate, rent, buy }) => ({ region: r, flatrate, rent, buy })),
    sources,
    detailLevel: m.provenance.detailLevel,
    refreshing,
    series: m.series
      ? {
          status: m.series.status,
          seriesType: m.series.seriesType,
          firstAirDate: iso(m.series.firstAirDate),
          lastAirDate: iso(m.series.lastAirDate),
          numberOfSeasons: m.series.numberOfSeasons,
          numberOfEpisodes: m.series.numberOfEpisodes,
          creators: m.series.creators,
          networks: m.series.networks,
          seasons: seasons.map((s) => ({ seasonNumber: s.seasonNumber, name: s.name, episodeCount: s.episodeCount, airDate: iso(s.airDate) })),
        }
      : null,
  };
}
