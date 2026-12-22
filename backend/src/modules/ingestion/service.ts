import { Types } from 'mongoose';
import { logger } from '../../config/logger.js';
import type { DataSource, MediaType } from '../../shared/contracts.js';
import { AppError } from '../../shared/errors.js';
import { COOL_DOWN_MS } from '../../utils/http.js';
import { chunk, KeyedMutex, normalizeTitle, unique } from '../../utils/misc.js';
import { Episode, mediaModel, Season, type MediaDoc } from '../catalogue/models.js';
import { Embedding, vectorCache } from '../embeddings/store.js';
import { FeedbackEvent } from '../feedback/model.js';
import { bayesianQuality } from '../recommendations/engine/quality.js';
import { WatchHistory } from '../watch-history/model.js';
import { Watchlist } from '../watchlist/model.js';
import { canonicalKey, expireTmdb, mergeTitle, tmdbExpiredBefore, tmdbRefreshBefore } from './merge.js';
import { OmdbProvider } from './providers/omdb.js';
import { TmdbProvider } from './providers/tmdb.js';
import { fromPassingId, passingId } from './passing.js';
import type { DiscoverQuery, ExternalIds, MetadataProvider, NormalizedTitle } from './providers/types.js';
import { WikimediaProvider } from './providers/wikimedia.js';

export const wikimedia = new WikimediaProvider();
export const tmdb = new TmdbProvider();
export const omdb = new OmdbProvider();
const providers: MetadataProvider[] = [wikimedia, tmdb];
export const configuredProviders = () => providers.filter((p) => p.isConfigured());

const locks = new KeyedMutex();

function idFilter(ids: ExternalIds): Record<string, unknown>[] {
  return [
    ...(ids.tmdbId ? [{ 'externalIds.tmdbId': ids.tmdbId }] : []),
    ...(ids.imdbId ? [{ 'externalIds.imdbId': ids.imdbId }] : []),
    ...(ids.wikidataId ? [{ 'externalIds.wikidataId': ids.wikidataId }] : []),
  ];
}

/** Two records can turn out to be one title once a shared id is learned. Keeps the older and moves user data to it. */
async function absorb(keep: MediaDoc, lose: MediaDoc): Promise<void> {
  const from = { mediaType: lose.mediaType, mediaId: lose._id };
  for (const model of [WatchHistory, Watchlist] as unknown as (typeof WatchHistory)[]) {
    for (const row of await model.find(from).select('userId').lean<{ _id: Types.ObjectId; userId: Types.ObjectId }[]>()) {
      const clash = await model.exists({ ...from, mediaId: keep._id, userId: row.userId });
      if (clash) await model.deleteOne({ _id: row._id });
      else await model.updateOne({ _id: row._id }, { $set: { mediaId: keep._id } });
    }
  }
  await FeedbackEvent.updateMany(
    { 'target.mediaId': lose._id },
    { $set: { 'target.mediaId': keep._id, 'features.mediaId': String(keep._id) } },
  );
  await Season.deleteMany({ seriesId: lose._id });
  await Episode.deleteMany({ seriesId: lose._id });
  await Embedding.deleteMany({ entityType: lose.mediaType, entityId: lose._id });
  await mediaModel(lose.mediaType).deleteOne({ _id: lose._id });
  vectorCache.invalidate();
  logger.info({ keep: String(keep._id), merged: String(lose._id) }, 'Merged duplicate titles');
}

/**
 * Inserts or merges one title. Safe to call concurrently for the same title.
 * `passing` is for titles fetched to be looked at: they are forgotten again unless someone uses them.
 */
export async function upsertTitle(incoming: NormalizedTitle, now = new Date(), passing = false): Promise<MediaDoc> {
  const Model = mediaModel(incoming.mediaType);
  const ids = idFilter(incoming.externalIds);
  if (!ids.length || !incoming.fields.title) throw new AppError('VALIDATION_ERROR', 'Title record has no id or name');

  for (let attempt = 0; ; attempt++) {
    const matches = await Model.find({ $or: ids }).sort({ _id: 1 }).lean<MediaDoc[]>();
    const [existing, ...duplicates] = matches;
    for (const d of duplicates) await absorb(existing!, d);
    const { _id, createdAt: _c, updatedAt, ...draft } = existing ?? ({} as MediaDoc);
    const merged = mergeTitle(existing ? draft : null, incoming, now);
    if (passing && (!existing || existing.passingSince)) merged.passingSince = now;
    const { tmdbId } = incoming.externalIds;
    try {
      const saved = existing
        ? // Matching updatedAt makes this a compare-and-swap, so concurrent merges cannot drop each other's fields.
          await Model.findOneAndUpdate({ _id, updatedAt }, { $set: merged }, { returnDocument: 'after' }).lean<MediaDoc>()
        : (await Model.create({ ...merged, ...(passing && tmdbId && { _id: passingId(incoming.mediaType, tmdbId) }) })).toObject<MediaDoc>();
      if (saved) {
        if (incoming.seasons) await saveSeasons(saved._id, incoming.seasons);
        return saved;
      }
    } catch (err) {
      if ((err as { code?: number }).code !== 11000) throw err;
    }
    if (attempt >= 5) throw new AppError('CONFLICT', `Could not save ${canonicalKey(incoming.externalIds)} after repeated conflicts`);
    await new Promise((r) => setTimeout(r, 10 * (attempt + 1) * Math.random()));
  }
}

async function saveSeasons(seriesId: Types.ObjectId, seasons: NonNullable<NormalizedTitle['seasons']>): Promise<void> {
  await Season.bulkWrite(
    seasons.map(({ seasonNumber, ...rest }) => ({
      updateOne: { filter: { seriesId, seasonNumber }, update: { $set: rest }, upsert: true },
    })),
  );
}

export async function upsertMany(titles: NormalizedTitle[], passing = false): Promise<{ saved: MediaDoc[]; failed: number }> {
  const saved: MediaDoc[] = [];
  let failed = 0;
  for (const t of titles) {
    try {
      saved.push(await upsertTitle(t, new Date(), passing));
    } catch (err) {
      failed++;
      logger.warn({ err: err instanceof Error ? err.message : err, title: t.fields.title }, 'Could not save title');
    }
  }
  return { saved, failed };
}

/** A stored title, or one fetched again from TMDB if it has been forgotten since its link was made. */
export async function bringTitle(mediaType: MediaType, id: string): Promise<MediaDoc | null> {
  if (!Types.ObjectId.isValid(id) || id.length !== 24) return null;
  const doc = await mediaModel(mediaType).findById(id).lean<MediaDoc>();
  if (doc) return doc;
  const from = fromPassingId(id);
  if (from?.mediaType !== mediaType || !tmdb.isConfigured()) return null;
  try {
    const title = await tmdb.getTitle(mediaType, { tmdbId: from.tmdbId });
    return title && (await upsertTitle(title, new Date(), true));
  } catch (err) {
    if (err instanceof AppError && err.code === 'NOT_FOUND') return null;
    throw err;
  }
}

/** How long an unused title from a search or a list of picks is kept. Its link keeps working after that. */
const PASSING_DAYS = 3;
/** Removes titles that were only looked at. Anything rated, saved, watched or turned down stays for good. */
export async function forgetPassing(now = new Date()): Promise<{ kept: number; removed: number }> {
  const out = { kept: 0, removed: 0 };
  for (const mediaType of ['movie', 'series'] as const) {
    const Model = mediaModel(mediaType);
    const due = (await Model.find({ passingSince: { $lt: new Date(now.getTime() - PASSING_DAYS * 86_400_000) } }).select('_id').lean()).map((d) => d._id);
    for (const ids of chunk(due, 500)) {
      const used = new Set(
        (
          await Promise.all([
            WatchHistory.distinct('mediaId', { mediaId: { $in: ids } }),
            Watchlist.distinct('mediaId', { mediaId: { $in: ids } }),
            FeedbackEvent.distinct('target.mediaId', { 'target.mediaId': { $in: ids }, eventType: { $nin: ['rec_clicked', 'rec_ignored'] } }),
          ])
        ).flat().map(String),
      );
      const keep = ids.filter((id) => used.has(String(id)));
      const drop = ids.filter((id) => !used.has(String(id)));
      await Model.updateMany({ _id: { $in: keep } }, { $set: { passingSince: null } });
      await Model.deleteMany({ _id: { $in: drop } });
      await Embedding.deleteMany({ entityType: mediaType, entityId: { $in: drop } });
      if (mediaType === 'series') await Promise.all([Season.deleteMany({ seriesId: { $in: drop } }), Episode.deleteMany({ seriesId: { $in: drop } })]);
      out.kept += keep.length;
      out.removed += drop.length;
    }
  }
  if (out.removed) vectorCache.invalidate();
  return out;
}

/** Fetches full details from every configured source and merges them. */
export async function enrichTitle(mediaType: MediaType, id: string): Promise<MediaDoc | null> {
  return locks.run(`${mediaType}:${id}`, async () => {
    const Model = mediaModel(mediaType);
    let doc = await Model.findById(id).lean<MediaDoc>();
    if (!doc) return null;
    // Wikimedia first: it often supplies the TMDB id that the TMDB lookup needs.
    for (const p of configuredProviders()) {
      try {
        const full: NormalizedTitle | null = await p.getTitle(mediaType, doc.externalIds);
        if (full) doc = await upsertTitle(full);
      } catch (err) {
        logger.warn({ provider: p.name, err: err instanceof Error ? err.message : err }, 'Enrichment source failed');
      }
    }
    if (omdb.isConfigured() && doc.externalIds.imdbId) {
      try {
        const ratings = await omdb.ratings(doc.externalIds.imdbId);
        if (Object.keys(ratings).length) {
          // Ratings only. Never routed through mergeTitle, which would treat the rest as openly licensed.
          const all = { ...doc.ratings, ...ratings };
          await Model.updateOne({ _id: doc._id }, { $set: { ratings: all, quality: bayesianQuality(all).quality } });
          doc = { ...doc, ratings: all };
        }
      } catch (err) {
        logger.warn({ err: err instanceof Error ? err.message : err }, 'OMDb lookup failed');
      }
    }
    return doc;
  });
}

export const needsEnrichment = (m: MediaDoc, now = new Date()): boolean =>
  m.provenance.detailLevel === 'summary' ||
  (m.provenance.tmdbFetchedAt !== null && m.provenance.tmdbFetchedAt < tmdbRefreshBefore(now)) ||
  (tmdb.isConfigured() && !m.provenance.tmdbDetailed && m.externalIds.tmdbId !== undefined);

const reason = (err: unknown) => (err instanceof Error ? err.message : err);
const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function activeProviders(): MetadataProvider[] {
  const active = configuredProviders();
  if (!active.length) throw new AppError('PROVIDER_KEY_MISSING', 'No metadata source is enabled. Set WIKIMEDIA_ENABLED=true or add a TMDB key.');
  return active;
}

export interface ImportSummary {
  found: number;
  saved: number;
  failed: number;
  failedQueries: number;
}

async function importFrom(p: MetadataProvider, q: DiscoverQuery, sum: ImportSummary): Promise<void> {
  const titles = await p.discover(q);
  const r = await upsertMany(titles);
  sum.found += titles.length;
  sum.saved += r.saved.length;
  sum.failed += r.failed;
}

/** One query against every source. A source being down does not cost the others' titles. */
export async function importDiscovery(q: DiscoverQuery): Promise<ImportSummary> {
  const active = activeProviders();
  const sum: ImportSummary = { found: 0, saved: 0, failed: 0, failedQueries: 0 };
  const results = await Promise.allSettled(active.map((p) => importFrom(p, q, sum)));
  const errors = results.flatMap((r, i) => (r.status === 'rejected' ? [{ provider: active[i]!.name, err: r.reason as unknown }] : []));
  for (const { provider, err } of errors) logger.warn({ provider, ...q, err: reason(err) }, 'Discovery source failed');
  if (errors.length === active.length) throw errors[0]!.err;
  sum.failedQueries = errors.length;
  return sum;
}

/** Works through many queries. Each source goes at its own pace, so a slow one never holds up the rest. */
export async function runImport(
  plan: DiscoverQuery[],
  onStep: (step: { provider: DataSource; query: DiscoverQuery; done: number; total: number; error?: unknown; sum: ImportSummary }) => Promise<void> | void = () => undefined,
  retryDelayMs = COOL_DOWN_MS + 5_000,
): Promise<ImportSummary> {
  const active = activeProviders();
  const sum: ImportSummary = { found: 0, saved: 0, failed: 0, failedQueries: 0 };
  const total = plan.length * active.length;
  let done = 0;
  await Promise.all(
    active.map(async (p) => {
      let givenUp = false;
      let failuresInARow = 0;
      for (const query of plan) {
        let error: unknown;
        for (let attempt = 0; !givenUp && attempt < 3; attempt++) {
          try {
            await importFrom(p, query, sum);
            error = undefined;
            break;
          } catch (err) {
            error = err;
            if (attempt < 2) await pause(retryDelayMs);
          }
        }
        if (givenUp) error = new Error('Skipped: the source stopped answering');
        if (error) {
          sum.failedQueries++;
          givenUp = ++failuresInARow >= 2;
        } else failuresInARow = 0;
        await onStep({ provider: p.name, query, done: ++done, total, error, sum });
      }
    }),
  );
  return sum;
}

/**
 * Completes titles that an import saved from a summary: full TMDB details, and open data fetched 50 at a time.
 * Best-known titles first. Titles only passing through are left alone. Safe to run again.
 */
export async function enrichBacklog(limit = 1_000): Promise<{ detailed: number; opened: number; failed: number }> {
  const out = { detailed: 0, opened: 0, failed: 0 };
  for (const mediaType of ['movie', 'series'] as const) {
    const Model = mediaModel(mediaType);
    const next = (filter: Record<string, unknown>) =>
      Model.find({ ...filter, passingSince: null }).sort({ popularity: -1 }).limit(limit).select('externalIds').lean<Pick<MediaDoc, '_id' | 'externalIds'>[]>();

    if (tmdb.isConfigured()) {
      const due = await next({ 'externalIds.tmdbId': { $type: 'number' }, 'provenance.tmdbDetailed': { $ne: true } });
      for (const group of chunk(due, 20)) {
        const results = await Promise.allSettled(
          group.map(async (d) => {
            try {
              const full = await tmdb.getTitle(mediaType, d.externalIds);
              if (full) await upsertTitle(full);
            } catch (err) {
              // TMDB deleted the record, so asking again would never succeed.
              if (!(err instanceof AppError && err.code === 'NOT_FOUND')) throw err;
              await Model.updateOne({ _id: d._id }, { $set: { 'provenance.tmdbDetailed': true } });
            }
          }),
        );
        const failed = results.filter((r) => r.status === 'rejected').length;
        out.detailed += results.length - failed;
        out.failed += failed;
        if (failed === results.length) break;
      }
    }
    if (wikimedia.isConfigured()) {
      const due = await next({ 'externalIds.wikidataId': { $type: 'string' }, openData: null, 'provenance.openCheckedAt': null });
      for (const group of chunk(due, 50)) {
        try {
          const { saved, failed } = await upsertMany(await wikimedia.fetchTitles(group.map((d) => d.externalIds.wikidataId!)));
          await Model.updateMany({ _id: { $in: group.map((d) => d._id) } }, { $set: { 'provenance.openCheckedAt': new Date() } });
          out.opened += saved.length;
          out.failed += failed;
        } catch (err) {
          out.failed += group.length;
          logger.warn({ err: reason(err) }, 'Open data lookup failed; the next run continues from here');
          break;
        }
      }
    }
  }
  return out;
}

const recentSearches = new Map<string, number>();
const SEARCH_MEMORY_MS = 6 * 3_600_000;
/** Someone is waiting on the page, so a slow or rate-limited source is skipped rather than waited out. */
const LIVE_SEARCH_MS = 8_000;
/** Once one source has found something, how much longer the others are waited for. */
const GRACE_MS = 1_500;

/**
 * Bounded live lookup for titles missing from the local catalogue. Repeats within six hours are skipped.
 * `quick` asks only TMDB, which is fast enough to follow someone's typing. Wikimedia's allowance is far too small for that.
 */
export async function liveSearch(query: string, mediaType: MediaType | null, { limit = 8, quick = false }: { limit?: number; quick?: boolean } = {}): Promise<MediaDoc[]> {
  const sources = quick && tmdb.isConfigured() ? [tmdb] : configuredProviders();
  const key = `${sources.length}:${mediaType}:${normalizeTitle(query)}`;
  let foundSome = (): unknown => undefined;
  const last = recentSearches.get(key);
  if (last && Date.now() - last < SEARCH_MEMORY_MS) return [];
  const deadline = new Promise<never>((_, reject) => {
    const giveUpIn = (ms: number) => setTimeout(() => reject(new Error('timed out')), ms).unref();
    giveUpIn(LIVE_SEARCH_MS);
    foundSome = () => giveUpIn(GRACE_MS);
  });
  deadline.catch(() => undefined);
  // Each source saves its own results, so a late answer still reaches the catalogue for next time.
  const results = await Promise.allSettled(
    sources.map((p) =>
      Promise.race([
        p.search(query, mediaType, limit).then(async (titles) => {
          const { saved } = await upsertMany(titles, true);
          if (saved.length) foundSome();
          return saved;
        }),
        deadline,
      ]),
    ),
  );
  if (results.length > 0 && results.every((r) => r.status === 'rejected')) {
    throw new AppError('PROVIDER_UNAVAILABLE', 'Live search is unavailable right now.');
  }
  // Remembered only when every source answered; otherwise the next attempt should ask again.
  if (results.every((r) => r.status === 'fulfilled')) {
    if (recentSearches.size > 5_000) recentSearches.clear();
    recentSearches.set(key, Date.now());
  }
  const found = results.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
  // Re-read: two sources can have merged into one record while saving in parallel.
  const docs = await Promise.all((['movie', 'series'] as const).map((t) => mediaModel(t).find({ _id: { $in: found.filter((d) => d.mediaType === t).map((d) => d._id) } }).lean<MediaDoc[]>()));
  const byId = new Map(docs.flat().map((d) => [String(d._id), d]));
  return unique(found.map((d) => String(d._id))).flatMap((id) => byId.get(id) ?? []);
}

/** Keeps TMDB data within its permitted lifetime: refresh at 150 days, remove at 180. */
export async function enforceTmdbLifetime(now = new Date(), batch = 100): Promise<{ refreshed: number; expired: number; removed: number }> {
  const out = { refreshed: 0, expired: 0, removed: 0 };
  for (const mediaType of ['movie', 'series'] as const) {
    const Model = mediaModel(mediaType);
    if (tmdb.isConfigured()) {
      const due = await Model.find({ 'provenance.tmdbFetchedAt': { $ne: null, $lt: tmdbRefreshBefore(now) } }).select('_id').limit(batch).lean();
      for (const { _id } of due) {
        const doc = await enrichTitle(mediaType, String(_id));
        if (doc?.provenance.tmdbFetchedAt && doc.provenance.tmdbFetchedAt >= tmdbRefreshBefore(now)) out.refreshed++;
      }
    }
    const old = await Model.find({ 'provenance.tmdbFetchedAt': { $ne: null, $lt: tmdbExpiredBefore(now) } }).lean<MediaDoc[]>();
    for (const doc of old) {
      const { _id, createdAt: _c, updatedAt: _u, ...draft } = doc;
      const open = expireTmdb(draft);
      if (open) {
        await Model.updateOne({ _id }, { $set: open });
        out.expired++;
      } else {
        await Model.deleteOne({ _id });
        await Embedding.deleteMany({ entityType: mediaType, entityId: _id });
        out.removed++;
      }
      await Season.deleteMany({ seriesId: _id });
      await Episode.deleteMany({ seriesId: _id });
    }
  }
  return out;
}
