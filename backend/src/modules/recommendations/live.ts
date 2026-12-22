import { logger } from '../../config/logger.js';
import type { MediaType } from '../../shared/contracts.js';
import { unique } from '../../utils/misc.js';
import type { MediaDoc } from '../catalogue/models.js';
import { mergeTitle } from '../ingestion/merge.js';
import { fromPassingId, passingId } from '../ingestion/passing.js';
import type { BrowseQuery } from '../ingestion/providers/tmdb.js';
import type { NormalizedTitle } from '../ingestion/providers/types.js';
import { tmdb } from '../ingestion/service.js';
import type { RequestConstraints, ScoringProfile } from './engine/types.js';

/**
 * Titles to choose from, asked of TMDB as they are needed, so the catalogue can stay small.
 * Nothing here scores or stores anything: the engine ranks these beside the saved titles by the same rules.
 */
const HOUR = 3_600_000;
const BROWSE_MS = 2_000;
const DETAILS_MS = 2_000;
const MAX_QUERIES = 22;

/** Answers are kept in memory for a while, so turning a page or asking again costs nothing. */
const memory = new Map<string, { until: number; value: Promise<unknown> }>();
const MAX_REMEMBERED = 800;
function remember<T>(key: string, ms: number, load: () => Promise<T>): Promise<T> {
  const now = Date.now();
  const hit = memory.get(key);
  if (hit && hit.until > now) return hit.value as Promise<T>;
  const value = load();
  memory.delete(key);
  memory.set(key, { until: now + ms, value });
  value.catch(() => memory.delete(key));
  if (memory.size > MAX_REMEMBERED) memory.delete(memory.keys().next().value!);
  return value;
}
export const forgetLiveAnswers = () => memory.clear();

/** Whatever has arrived when the time is up. A slow or failed request costs its own titles and nothing else. */
async function gather<T>(work: Promise<T>[], ms: number): Promise<T[]> {
  const done: T[] = [];
  let timer: NodeJS.Timeout | undefined;
  const settled = Promise.all(work.map((w) => w.then((v) => void done.push(v), (err: unknown) => logger.debug({ err: err instanceof Error ? err.message : err }, 'A live lookup failed'))));
  await Promise.race([settled, new Promise((r) => (timer = setTimeout(r, ms)))]);
  clearTimeout(timer);
  return [...done];
}

export interface LiveRequest {
  profile: ScoringProfile;
  request: RequestConstraints;
  hidden: ScoringProfile['exclusions'];
  mediaTypes: MediaType[];
  /** Titles to look around: what was asked about, or recent favourites. */
  near: { mediaType: MediaType; tmdbId: number }[];
  gemsOnly: boolean;
  /** Moves on to other pages of the same questions, so a new day or a refresh brings new titles. */
  turn: number;
}
export interface LiveTitle {
  title: NormalizedTitle;
  sources: string[];
}

const strongest = (prefs: Record<string, { affinity: number; confidence: number }>, n: number) =>
  Object.entries(prefs).filter(([, p]) => p.affinity > 0.05).sort((a, b) => b[1].affinity * b[1].confidence - a[1].affinity * a[1].confidence).slice(0, n).map(([k]) => k);

/** The questions worth asking for this taste and this request. */
export function planQueries({ profile, request: r, hidden, mediaTypes, gemsOnly, turn }: Omit<LiveRequest, 'near'>): [string, BrowseQuery][] {
  const page = (i: number) => 1 + ((turn + i) % 4);
  const loved = strongest(profile.preferences.genre, 4).filter((g) => !hidden.genres.includes(g));
  const genres = r.genres.length ? r.genres.slice(0, 4) : loved;
  const asked = r.languages.slice(0, 3);
  const narrowed = asked.length > 0 || r.countries.length > 0;
  const familiar = narrowed ? [] : strongest(profile.preferences.language, 3).filter((l) => !hidden.languages.includes(l));
  const plan: [string, BrowseQuery][] = [];
  for (const mediaType of mediaTypes) {
    const ask = (source: string, q: Partial<BrowseQuery> & Pick<BrowseQuery, 'order' | 'page'>) =>
      plan.push([source, { mediaType, countries: r.countries, yearFrom: r.yearFrom, yearTo: r.yearTo, runtimeMax: r.runtimeMax, withoutGenres: [...hidden.genres, ...r.excludeGenres], ...q }]);
    const each = asked.length ? asked : [undefined];
    if (!gemsOnly) {
      for (const language of each) {
        // A narrow request may fit on a page or two, so later pages could be empty.
        if (narrowed) ask('live_request', { language, genres: r.genres, order: 'loved', page: 1 });
        genres.forEach((g, i) => ask('live_genre', { language, genres: [g], order: 'loved', page: narrowed ? 1 + (i % 2) : page(i) }));
        if (!narrowed) ask('live_genre', { genres, order: 'loved', page: 1 });
        ask('live_current', { language, genres, order: 'current', page: narrowed ? 1 : page(0) });
      }
      familiar.forEach((language, i) => ask('live_language', { language, genres, order: 'loved', page: 1 + ((turn + i) % 2) }));
    }
    for (const language of each) {
      ask('live_gems', { language, genres, order: 'gems', page: narrowed ? 1 : page(1) });
      if (gemsOnly) genres.forEach((g, i) => ask('live_gems', { language, genres: [g], order: 'gems', page: narrowed ? 1 : page(i + 2) }));
    }
  }
  return plan;
}

export async function browseLive(req: LiveRequest): Promise<LiveTitle[]> {
  if (!tmdb.isConfigured()) return [];
  const around = req.near.map(({ mediaType, tmdbId }) => ['live_related', mediaType, tmdbId] as const);
  const plan = planQueries(req);
  const found = await gather(
    [
      ...around.map(async ([source, mediaType, id]) => ({ source, titles: await remember(`related:${mediaType}:${id}`, 6 * HOUR, () => tmdb.related(mediaType, id)) })),
      ...plan.slice(0, MAX_QUERIES - around.length).map(async ([source, q]) => ({ source, titles: await remember(`browse:${JSON.stringify(q)}`, 6 * HOUR, () => tmdb.browse(q)) })),
    ],
    BROWSE_MS,
  );
  const byId = new Map<string, LiveTitle>();
  for (const { source, titles } of found) {
    for (const title of titles) {
      if (title.isAdult || !title.externalIds.tmdbId || !req.mediaTypes.includes(title.mediaType)) continue;
      const key = `${title.mediaType}:${title.externalIds.tmdbId}`;
      const seen = byId.get(key);
      if (seen) seen.sources = unique([...seen.sources, source]);
      else byId.set(key, { title, sources: [source] });
    }
  }
  return [...byId.values()];
}

/** Credits, keywords, runtime and countries, which is what the engine compares with someone's taste. */
export const detailsLive = async (titles: { mediaType: MediaType; tmdbId: number }[]): Promise<NormalizedTitle[]> =>
  (await gather(titles.map(({ mediaType, tmdbId }) => remember(`title:${mediaType}:${tmdbId}`, HOUR, () => tmdb.getTitle(mediaType, { tmdbId }))), DETAILS_MS)).filter((t) => t !== null);

/** The same record that saving the title would produce, without saving it. */
export function asMedia(t: NormalizedTitle, now = new Date()): MediaDoc {
  return { ...mergeTitle(null, t, now), _id: passingId(t.mediaType, t.externalIds.tmdbId!), createdAt: now, updatedAt: now };
}

/** Records for titles that an older list still names but that are no longer stored. */
export async function reviveLive(ids: string[]): Promise<Map<string, MediaDoc>> {
  const from = tmdb.isConfigured() ? ids.flatMap((id) => fromPassingId(id) ?? []) : [];
  return new Map((from.length ? await detailsLive(from) : []).map((t) => asMedia(t)).map((m) => [String(m._id), m]));
}
