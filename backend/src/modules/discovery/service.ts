import { Types } from 'mongoose';
import type { DiscoverSectionDto, FacetDto, FacetsDto, MediaCardDto, MediaType, PaceExampleDto, PaceExamplesDto } from '../../shared/contracts.js';
import { countryLabel, labelFor, languageLabel } from '../../shared/labels.js';
import { escapeRegex, normalizeTitle } from '../../utils/misc.js';
import { homeFirst, toCard } from '../catalogue/mappers.js';
import { mediaModel, Movie, type MediaDoc } from '../catalogue/models.js';
import { userStates } from '../catalogue/user-state.js';
import { liveSearch } from '../ingestion/service.js';
import type { ProfileState } from '../taste-profile/learning/types.js';

/** What a poster card needs. Leaves out credits, open data and provider lists. */
const CARD_FIELDS =
  'mediaType title originalTitle releaseYear overview posterPath backdropPath genres originCountries originalLanguage runtimeMinutes ratings storyTraits.pacing popularity quality searchTitles';

export async function cards(userId: string, docs: MediaDoc[]): Promise<MediaCardDto[]> {
  const states = await userStates(userId, docs.map((d) => String(d._id)));
  return docs.map((d) => toCard(d, states.get(String(d._id))));
}

export type Exclusions = ProfileState['exclusions'];
const NOTHING_EXCLUDED: Exclusions = { genres: [], languages: [], countries: [] };

/** Leaves out what the viewer never wants to see, except what they are asking for by name right now. */
function withoutExcluded(x: Exclusions, asked: Partial<Exclusions> = {}): Record<string, unknown> {
  const rule = (path: string, hidden: string[], wanted: string[] = []) => {
    const left = hidden.filter((k) => !wanted.includes(k));
    return left.length ? [{ [path]: { $nin: left } }] : [];
  };
  const rules = [...rule('originalLanguage', x.languages, asked.languages), ...rule('genres.slug', x.genres, asked.genres), ...rule('originCountries', x.countries, asked.countries)];
  return rules.length ? { $and: rules } : {};
}

const homeOf = (d: MediaDoc) => homeFirst(d.originCountries, d.originalLanguage)[0] ?? '?';
/** Aggregations do not convert ids the way queries do, so they are converted here for both. */
const except = (ids: ReadonlySet<string>) => (ids.size ? { _id: { $nin: [...ids].map((id) => new Types.ObjectId(id)) } } : {});

export interface ExploreQuery {
  mediaType: 'all' | 'movie' | 'series' | 'miniseries' | 'documentary';
  genres: string[];
  countries: string[];
  languages: string[];
  traits: string[];
  yearFrom?: number | undefined;
  yearTo?: number | undefined;
  runtimeMax?: number | undefined;
  minRating?: number | undefined;
  sort: 'relevance' | 'rating' | 'newest' | 'hidden_gems';
  page: number;
  limit: number;
}

export async function explore(q: ExploreQuery, hidden: Exclusions = NOTHING_EXCLUDED, settled: ReadonlySet<string> = new Set()): Promise<{ docs: MediaDoc[]; total: number }> {
  const match: Record<string, unknown> = {
    isAdult: false,
    ...except(settled),
    ...withoutExcluded(hidden, { ...q, genres: q.mediaType === 'documentary' ? [...q.genres, 'documentary'] : q.genres }),
    ...(q.genres.length && { 'genres.slug': { $in: q.genres } }),
    ...(q.countries.length && { originCountries: { $in: q.countries } }),
    ...(q.languages.length && { originalLanguage: { $in: q.languages } }),
    ...(q.traits.length && { 'storyTraits.tags.key': { $in: q.traits } }),
    ...((q.yearFrom || q.yearTo) && { releaseYear: { ...(q.yearFrom && { $gte: q.yearFrom }), ...(q.yearTo && { $lte: q.yearTo }) } }),
    ...(q.runtimeMax && { runtimeMinutes: { $lte: q.runtimeMax, $ne: null } }),
    // Quality defaults to a neutral prior, so an unrated title must not pass a rating filter on it.
    ...((q.minRating || q.sort === 'rating') && { ratings: { $ne: {} } }),
    ...(q.minRating && { quality: { $gte: q.minRating / 10 } }),
    ...(q.sort === 'hidden_gems' && { popularity: { $lt: 0.6 }, ratings: { $ne: {} } }),
    ...(q.mediaType === 'miniseries' && { 'series.seriesType': 'miniseries' }),
    ...(q.mediaType === 'documentary' && { 'genres.slug': q.genres.length ? { $all: ['documentary'], $in: q.genres } : 'documentary' }),
  };
  const sort: Record<string, 1 | -1> =
    q.sort === 'newest' ? { releaseYear: -1, _id: 1 } : q.sort === 'relevance' ? { popularity: -1, _id: 1 } : { quality: -1, _id: 1 };
  const types: MediaType[] = q.mediaType === 'movie' ? ['movie'] : q.mediaType === 'series' || q.mediaType === 'miniseries' ? ['series'] : ['movie', 'series'];
  const skip = (q.page - 1) * q.limit;
  const project = Object.fromEntries(CARD_FIELDS.split(' ').map((f) => [f, 1]));

  const total = (await Promise.all(types.map((t) => mediaModel(t).countDocuments(match)))).reduce((a, b) => a + b, 0);
  if (types.length === 1) {
    return { total, docs: await mediaModel(types[0]!).find(match).sort(sort).skip(skip).limit(q.limit).select(CARD_FIELDS).lean<MediaDoc[]>() };
  }
  const head = [{ $match: match }, { $sort: sort }, { $limit: skip + q.limit }, { $project: project }];
  const docs = await Movie.aggregate<MediaDoc>([...head, { $unionWith: { coll: 'series', pipeline: head } }, { $sort: sort }, { $skip: skip }, { $limit: q.limit }]);
  return { total, docs };
}

export interface OnboardingQuery {
  genres: string[];
  languages: string[];
  excludeLanguages: string[];
}
/**
 * Titles to ask a new viewer about: mostly what they just said they like, because those are the ones they will
 * have seen, then well-known titles from elsewhere so that taste outside those choices can show too.
 * `known` holds titles the viewer has already answered for, so the same deck keeps bringing new ones later.
 */
export async function onboardingTitles(q: OnboardingQuery, known: ReadonlySet<string> = new Set(), limit = 48): Promise<MediaDoc[]> {
  const pool = async (genres: string[], languages: string[]) => {
    const query: ExploreQuery = { mediaType: 'all', genres, languages, countries: [], traits: [], sort: 'relevance', page: 1, limit: 250 };
    return (await explore(query, { ...NOTHING_EXCLUDED, languages: q.excludeLanguages }, known)).docs.filter((d) => d.posterPath);
  };
  const { genres, languages } = q;
  const pools = await Promise.all([
    genres.length && languages.length ? pool(genres, languages) : [],
    languages.length ? pool([], languages) : [],
    genres.length ? pool(genres, []) : [],
    pool([], []),
  ]);
  const picks = new Map<string, MediaDoc>();
  // Each pool may fill the list up to its own mark. Counts restart per pool, so one country cannot fill any of them.
  [0.45, 0.65, 0.85, 1].forEach((mark, i) => {
    const seen = new Map<string, number>();
    const perCountry = i < 2 ? 12 : 4;
    for (const d of pools[i]!) {
      if (picks.size >= limit * mark) break;
      const country = homeOf(d);
      const caps: [string, number][] = [[country, perCountry], [`${country}:${Math.floor((d.releaseYear ?? 0) / 10)}`, Math.ceil(perCountry / 3)]];
      if (picks.has(String(d._id)) || caps.some(([k, max]) => (seen.get(k) ?? 0) >= max)) continue;
      caps.forEach(([k]) => seen.set(k, (seen.get(k) ?? 0) + 1));
      picks.set(String(d._id), d);
    }
  });
  return [...picks.values()];
}

/**
 * Chosen by hand, best known first. The catalogue's own pacing is worked out from genres and keywords, which is
 * good enough to rank by but not to explain to someone what "slow burn" means.
 */
const PACE_EXAMPLES: Record<keyof PaceExamplesDto, [MediaType, number][]> = {
  slow_burn: [['movie', 11423], ['series', 70523], ['movie', 843], ['movie', 491584], ['movie', 62215], ['movie', 191714]],
  moderate: [['movie', 496243], ['series', 1396], ['movie', 278], ['movie', 77338], ['movie', 129], ['movie', 20453]],
  fast_paced: [['movie', 76341], ['movie', 396535], ['movie', 339403], ['series', 71446], ['movie', 94329], ['movie', 579974]],
};
export async function paceExamples(): Promise<PaceExamplesDto> {
  const wanted = Object.values(PACE_EXAMPLES).flat();
  const docs = await Promise.all((['movie', 'series'] as const).map((t) =>
    mediaModel(t).find({ 'externalIds.tmdbId': { $in: wanted.filter(([type]) => type === t).map(([, id]) => id) }, backdropPath: { $ne: null } })
      .select('mediaType title backdropPath originalLanguage genres externalIds.tmdbId').lean<MediaDoc[]>()));
  const found = new Map(docs.flat().map((d) => [`${d.mediaType}:${d.externalIds.tmdbId}`, d]));
  const list = (ids: [MediaType, number][]): PaceExampleDto[] => ids.flatMap(([type, id]) => {
    const d = found.get(`${type}:${id}`);
    return d?.backdropPath ? [{ title: d.title, backdropPath: d.backdropPath, language: d.originalLanguage, genres: d.genres.map((g) => g.slug) }] : [];
  });
  return { slow_burn: list(PACE_EXAMPLES.slow_burn), moderate: list(PACE_EXAMPLES.moderate), fast_paced: list(PACE_EXAMPLES.fast_paced) };
}

const facetCache = new Map<string, { at: number; value: FacetsDto }>();

/** Live counts from the catalogue. Nothing here is a fixed list of countries or languages. */
export async function facets(mediaType: 'all' | MediaType): Promise<FacetsDto> {
  const cached = facetCache.get(mediaType);
  if (cached && Date.now() - cached.at < 60_000) return cached.value;
  const types: MediaType[] = mediaType === 'all' ? ['movie', 'series'] : [mediaType];
  const group = (path: string, unwind = true) => [
    ...(unwind ? [{ $unwind: `$${path.split('.')[0] === 'storyTraits' ? 'storyTraits.tags' : path.split('.')[0]}` }] : []),
    { $match: { [path]: { $ne: null } } },
    { $group: { _id: `$${path}`, count: { $sum: 1 } } },
  ];
  type Bucket = { _id: string | number; count: number };
  const rows = await Promise.all(
    types.map((t) =>
      mediaModel(t).aggregate<Record<'genres' | 'countries' | 'languages' | 'decades' | 'traits', Bucket[]>>([
        { $match: { isAdult: false } },
        {
          $facet: {
            genres: group('genres.slug'),
            countries: group('originCountries'),
            languages: group('originalLanguage', false),
            traits: group('storyTraits.tags.key'),
            decades: [
              { $match: { releaseYear: { $ne: null } } },
              { $group: { _id: { $subtract: ['$releaseYear', { $mod: ['$releaseYear', 10] }] }, count: { $sum: 1 } } },
            ],
          },
        },
      ]),
    ),
  );
  const collect = (name: 'genres' | 'countries' | 'languages' | 'decades' | 'traits', label: (k: string) => string): FacetDto[] => {
    const counts = new Map<string, number>();
    for (const [r] of rows) for (const b of r?.[name] ?? []) counts.set(String(b._id), (counts.get(String(b._id)) ?? 0) + b.count);
    return [...counts].map(([key, count]) => ({ key, label: label(key), count })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  };
  const total = (await Promise.all(types.map((t) => mediaModel(t).countDocuments({ isAdult: false })))).reduce((a, b) => a + b, 0);
  const value: FacetsDto = {
    genres: collect('genres', (k) => labelFor('genre', k)),
    countries: collect('countries', countryLabel),
    languages: collect('languages', languageLabel),
    traits: collect('traits', (k) => labelFor('trait', k)),
    decades: collect('decades', (k) => `${k}s`).sort((a, b) => Number(b.key) - Number(a.key)),
    total,
  };
  facetCache.set(mediaType, { at: Date.now(), value });
  return value;
}
export const clearFacetCache = () => facetCache.clear();

/** Takes the best titles while letting no single country dominate the row. */
function spread(docs: MediaDoc[], limit: number, perCountry: number): MediaDoc[] {
  const counts = new Map<string, number>();
  const out: MediaDoc[] = [];
  for (const d of docs) {
    const c = homeOf(d);
    if ((counts.get(c) ?? 0) >= perCountry) continue;
    counts.set(c, (counts.get(c) ?? 0) + 1);
    out.push(d);
    if (out.length === limit) break;
  }
  return out;
}

export async function discoverSections(userId: string, opts: { region: string; language?: string | undefined; hidden: Exclusions; settled: ReadonlySet<string> }): Promise<DiscoverSectionDto[]> {
  const base = {
    isAdult: false,
    ...except(opts.settled),
    overview: { $ne: '' },
    ...(opts.language && { originalLanguage: opts.language }),
    ...withoutExcluded(opts.hidden, opts.language ? { languages: [opts.language] } : {}),
  };
  const find = (t: MediaType, filter: object, sort: Record<string, 1 | -1>, limit = 150) =>
    mediaModel(t).find({ ...base, ...filter }).sort(sort).limit(limit).select(CARD_FIELDS).lean<MediaDoc[]>();
  const year = new Date().getUTCFullYear();
  const day = Math.floor(Date.now() / 86_400_000);

  const { countries } = await facets('all');
  const travel = countries.filter((c) => c.count >= 8 && c.key !== opts.region && c.key !== 'US' && !opts.hidden.countries.includes(c.key));
  const spotlight = travel[day % Math.max(1, travel.length)];

  const [acclaimed, gems, recent, series, away, local] = await Promise.all([
    find('movie', { ratings: { $ne: {} } }, { quality: -1, _id: 1 }),
    find('movie', { ratings: { $ne: {} }, popularity: { $lt: 0.6 }, quality: { $gte: 0.64 } }, { quality: -1, _id: 1 }),
    find('movie', { releaseYear: { $gte: year - 3, $lte: year } }, { releaseYear: -1, popularity: -1 }),
    find('series', {}, { quality: -1, popularity: -1 }),
    spotlight ? find('movie', { originCountries: spotlight.key }, { quality: -1, popularity: -1 }, 16) : [],
    find('movie', { originCountries: opts.region }, { quality: -1, popularity: -1 }, 16),
  ]);
  const rows: { id: string; title: string; description: string; docs: MediaDoc[] }[] = [
    { id: 'acclaimed', title: 'Acclaimed around the world', description: 'The best reviewed films in the catalogue, at most two from any country.', docs: spread(acclaimed, 16, 2) },
    { id: 'hidden_gems', title: 'Hidden gems', description: 'Well reviewed, less widely known.', docs: spread(gems, 16, 3) },
    ...(spotlight ? [{ id: 'spotlight', title: `Today: ${spotlight.label}`, description: 'A different country every day.', docs: away }] : []),
    { id: 'recent', title: 'Recent releases', description: 'From the last three years.', docs: spread(recent, 16, 4) },
    { id: 'series', title: 'Series worth starting', description: 'Long-form stories from many countries.', docs: spread(series, 16, 4) },
    { id: 'local', title: `From ${countryLabel(opts.region)}`, description: 'Set your region in Settings.', docs: local },
  ];
  const seen = new Set<string>();
  const sections: DiscoverSectionDto[] = [];
  for (const { docs, ...row } of rows) {
    const fresh = docs.filter((d) => !seen.has(String(d._id)));
    if (fresh.length < 4) continue;
    fresh.forEach((d) => seen.add(String(d._id)));
    sections.push({ ...row, items: await cards(userId, fresh) });
  }
  return sections;
}

let wall: { at: number; paths: string[] } | null = null;
/** Posters for the sign-in page. The same for everyone and says nothing about any account. */
export async function posterWall(): Promise<string[]> {
  if (wall && wall.paths.length && Date.now() - wall.at < 3_600_000) return wall.paths;
  const docs = await Movie.find({ isAdult: false, posterPath: { $ne: null }, quality: { $gte: 0.66 } }).sort({ popularity: -1, _id: 1 }).limit(400).select('posterPath originCountries originalLanguage').lean<MediaDoc[]>();
  wall = { at: Date.now(), paths: spread(docs, 40, 4).map((d) => d.posterPath!) };
  return wall.paths;
}

export interface SearchQuery {
  q: string;
  mediaType: 'all' | MediaType;
  language?: string | undefined;
  country?: string | undefined;
  year?: number | undefined;
  page: number;
  limit: number;
}

export async function searchLocal(s: SearchQuery): Promise<{ docs: MediaDoc[]; total: number; exact: boolean }> {
  const text = normalizeTitle(s.q);
  if (!text) return { docs: [], total: 0, exact: false };
  const filter = {
    isAdult: false,
    ...(s.language && { originalLanguage: s.language }),
    ...(s.country && { originCountries: s.country }),
    ...(s.year && { releaseYear: s.year }),
  };
  const anywhere = new RegExp(escapeRegex(text));
  const types: MediaType[] = s.mediaType === 'all' ? ['movie', 'series'] : [s.mediaType];
  const found = (
    await Promise.all(types.map((t) => mediaModel(t).find({ ...filter, searchTitles: anywhere }).sort({ popularity: -1 }).limit(200).select(CARD_FIELDS).lean<MediaDoc[]>()))
  ).flat();
  const rank = (d: MediaDoc) => {
    if (d.searchTitles.includes(text)) return 0;
    if (d.searchTitles.some((t) => t.startsWith(`${text} `) || t.startsWith(text))) return 1;
    return d.searchTitles.some((t) => t.includes(` ${text}`)) ? 2 : 3;
  };
  const docs = found.map((d) => ({ d, r: rank(d) })).sort((a, b) => a.r - b.r || b.d.popularity - a.d.popularity);
  const exact = docs[0]?.r === 0;

  if (text.length >= 4) {
    const name = new RegExp(escapeRegex(s.q.trim()), 'i');
    const have = new Set(docs.map((x) => String(x.d._id)));
    const byPerson = (
      await Promise.all(types.map((t) => mediaModel(t).find({ ...filter, $or: [{ 'crew.name': name }, { 'cast.name': name }] }).sort({ quality: -1 }).limit(60).select(CARD_FIELDS).lean<MediaDoc[]>()))
    ).flat();
    docs.push(...byPerson.filter((d) => !have.has(String(d._id))).map((d) => ({ d, r: 4 })));
  }
  const start = (s.page - 1) * s.limit;
  return { docs: docs.slice(start, start + s.limit).map((x) => x.d), total: docs.length, exact };
}

/** Adds titles a source matched under another spelling, which a second local lookup would miss. */
function append(local: Awaited<ReturnType<typeof searchLocal>>, found: MediaDoc[], s: SearchQuery): Awaited<ReturnType<typeof searchLocal>> {
  const have = new Set(local.docs.map((d) => String(d._id)));
  const extra = found.filter(
    (d) =>
      !have.has(String(d._id)) &&
      !d.isAdult &&
      (s.mediaType === 'all' || d.mediaType === s.mediaType) &&
      (!s.language || d.originalLanguage === s.language) &&
      (!s.country || d.originCountries.includes(s.country)) &&
      (!s.year || d.releaseYear === s.year),
  );
  return { ...local, docs: [...local.docs, ...extra].slice(0, s.limit), total: local.total + extra.length };
}

/** Fewer matches than this and the metadata providers are asked as well. */
const FEW = 12;
/** Local catalogue first, then the metadata providers if it fell short. */
export async function search(s: SearchQuery, quick = false): Promise<{ docs: MediaDoc[]; total: number; liveError: string | null }> {
  let local = await searchLocal(s);
  let liveError: string | null = null;
  const type = s.mediaType === 'all' ? null : s.mediaType;
  if (s.page === 1 && normalizeTitle(s.q).length >= 2 && (!local.exact || local.total < FEW)) {
    try {
      local = append(await searchLocal(s), await liveSearch(s.q, type, { limit: 20, quick }), s);
    } catch (err) {
      liveError = err instanceof Error ? err.message : 'Live search is unavailable right now.';
    }
  }
  return { docs: local.docs, total: local.total, liveError };
}
