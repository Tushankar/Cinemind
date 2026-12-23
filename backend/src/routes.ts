import { Router } from 'express';
import { Types, type QueryFilter } from 'mongoose';
import { z } from 'zod';
import { env } from './config/env.js';
import { dbState } from './config/db.js';
import { logger } from './config/logger.js';
import { enqueue, IngestionJob, LearningJob, type JobRecord } from './jobs/runner.js';
import { auth, limiter, ok, parse, requireAdmin, requireAuth } from './middleware/index.js';
import * as assistant from './modules/ai-assistant/service.js';
import { analytics } from './modules/analytics/service.js';
import { authRoutes } from './modules/auth/routes.js';
import { toDetail } from './modules/catalogue/mappers.js';
import { Episode, mediaModel, Movie, Season, Series, type EpisodeDoc, type MediaDoc, type SeasonDoc } from './modules/catalogue/models.js';
import { userStates } from './modules/catalogue/user-state.js';
import * as discovery from './modules/discovery/service.js';
import { openaiConfigured } from './modules/embeddings/openai.js';
import { embedTitles } from './modules/embeddings/service.js';
import { vectorSearchStatus } from './modules/embeddings/store.js';
import { usageReport } from './modules/embeddings/usage.js';
import { FeedbackEvent, type FeedbackEventDoc } from './modules/feedback/model.js';
import { REACTIONS, recordEvent, retract } from './modules/feedback/service.js';
import { bringTitle, configuredProviders, needsEnrichment, omdb, tmdb, upsertTitle, wikimedia } from './modules/ingestion/service.js';
import { evaluateUser } from './modules/recommendations/evaluation.js';
import { trainForUser } from './modules/recommendations/jobs.js';
import { emptyRequest } from './modules/recommendations/engine/types.js';
import { RecommendationHistory, type RecommendationHistoryDoc } from './modules/recommendations/model.js';
import { recommend } from './modules/recommendations/service.js';
import { settledTitles } from './modules/recommendations/settled.js';
import { TasteProfile, TasteSnapshot, type SnapshotDoc } from './modules/taste-profile/model.js';
import { labelChange, loadProfile, profileDto } from './modules/taste-profile/service.js';
import type { ProfileEdits } from './modules/taste-profile/learning/types.js';
import { User, type UserDoc } from './modules/users/model.js';
import { WATCHED, WatchHistory, type WatchHistoryDoc } from './modules/watch-history/model.js';
import { Watchlist, type WatchlistDoc } from './modules/watchlist/model.js';
import { PACINGS, PREFERENCE_GROUPS, REJECT_REASONS, type EventType } from './shared/constants.js';
import type { FeedbackEntryDto, HealthDto, HistoryItemDto, JobDto, LearningEntryDto, MediaCardDto, MediaType, RecommendationHistoryDto, SearchResultDto, SeasonDto, WatchlistItemDto } from './shared/contracts.js';
import { AppError, notFound } from './shared/errors.js';
import { normalizeTitle } from './utils/misc.js';

// --- shared request pieces ---------------------------------------------------------------------------
const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'must be a valid id');
const mediaType = z.enum(['movie', 'series']);
const target = z.object({ mediaType, mediaId: objectId });
const idempotencyKey = z.string().min(8).max(100);
const page = z.coerce.number().int().min(1).max(500).default(1);
const limit = (fallback: number, max = 60) => z.coerce.number().int().min(1).max(max).default(fallback);
const bool = z.enum(['true', 'false']).transform((v) => v === 'true');
const csv = (item: z.ZodString) =>
  z
    .string()
    .max(400)
    .default('')
    .transform((s) => s.split(',').map((x) => x.trim()).filter(Boolean))
    .pipe(z.array(item).max(20));
const slug = z.string().regex(/^[a-z0-9_-]{1,60}$/);
const country = z.string().regex(/^[A-Z]{2}$/);
const language = z.string().regex(/^[a-z]{2,3}$/);
/** Preference keys become object property names, so names on Object.prototype are refused. */
const preferenceKey = z.string().min(1).max(80).refine((k) => !(k in Object.prototype), 'is not a valid key');

const mediaLookup = async (ids: { mediaType: MediaType; mediaId: Types.ObjectId }[]) => {
  const of = (t: MediaType) => ids.filter((i) => i.mediaType === t).map((i) => i.mediaId);
  const docs = (await Promise.all([Movie.find({ _id: { $in: of('movie') } }).lean<MediaDoc[]>(), Series.find({ _id: { $in: of('series') } }).lean<MediaDoc[]>()])).flat();
  return new Map(docs.map((d) => [String(d._id), d]));
};
const cardMap = async (userId: string, docs: Iterable<MediaDoc>) => new Map((await discovery.cards(userId, [...docs])).map((c): [string, MediaCardDto] => [c.id, c]));

/** What to leave out of anything CineMind suggests. Settings can allow titles already seen, never ones turned down. */
const skipFor = async (userId: string, includeWatched?: boolean) => {
  const user = await User.findById(userId).select('preferences').lean<UserDoc>();
  const include = includeWatched ?? !(user?.preferences.excludeWatchedByDefault ?? true);
  return { user, includeWatched: include, settled: await settledTitles(userId, { includeWatched: include }) };
};

export const api = Router();

// --- health ------------------------------------------------------------------------------------------
api.get('/health', limiter(120), async (_req, res) => {
  const connected = dbState() === 'connected';
  const vector = vectorSearchStatus();
  const [movies, series] = connected ? await Promise.all([Movie.estimatedDocumentCount(), Series.estimatedDocumentCount()]) : [0, 0];
  const body: HealthDto = {
    status: connected && configuredProviders().length ? 'ok' : 'degraded',
    database: { state: dbState(), name: env().MONGODB_DB_NAME },
    vectorSearch: vector,
    providers: { wikimedia: wikimedia.isConfigured(), tmdb: tmdb.isConfigured(), omdb: omdb.isConfigured(), openai: openaiConfigured(), tmdbAiUsePermitted: env().TMDB_AI_USE_PERMITTED },
    catalogue: { movies, series },
  };
  ok(res, body, {}, connected ? 200 : 503);
});

api.get('/posters', limiter(60), async (_req, res) => ok(res, await discovery.posterWall()));

api.use('/auth', authRoutes);
api.use(requireAuth);
api.use(limiter(300, 'user'));

// --- discovery and search ----------------------------------------------------------------------------
api.get('/discover', async (req, res) => {
  const q = parse(z.object({ region: country.optional(), language: language.optional() }), req.query);
  const { userId } = auth(res);
  const [{ user, settled }, { state }] = await Promise.all([skipFor(userId), loadProfile(userId)]);
  ok(res, await discovery.discoverSections(userId, { region: q.region ?? user?.preferences.region ?? 'US', language: q.language, hidden: state.exclusions, settled }));
});

const exploreQuery = z.object({
  mediaType: z.enum(['all', 'movie', 'series', 'miniseries', 'documentary']).default('all'),
  genres: csv(slug),
  countries: csv(country),
  languages: csv(language),
  traits: csv(slug),
  yearFrom: z.coerce.number().int().min(1870).max(2100).optional(),
  yearTo: z.coerce.number().int().min(1870).max(2100).optional(),
  runtimeMax: z.coerce.number().int().min(1).max(1000).optional(),
  minRating: z.coerce.number().min(0).max(10).optional(),
  sort: z.enum(['relevance', 'rating', 'newest', 'hidden_gems']).default('relevance'),
  includeWatched: bool.optional(),
  page,
  limit: limit(24),
});
api.get('/discover/explore', async (req, res) => {
  const { includeWatched, ...q } = parse(exploreQuery, req.query);
  const { userId } = auth(res);
  const [{ settled }, { state }] = await Promise.all([skipFor(userId, includeWatched), loadProfile(userId)]);
  const { docs, total } = await discovery.explore(q, state.exclusions, settled);
  ok(res, await discovery.cards(userId, docs), { page: q.page, limit: q.limit, total });
});
api.get('/discover/facets', async (req, res) => {
  ok(res, await discovery.facets(parse(z.object({ mediaType: z.enum(['all', 'movie', 'series']).default('all') }), req.query).mediaType));
});

const searchQuery = z.object({
  q: z.string().trim().min(1).max(120),
  mediaType: z.enum(['all', 'movie', 'series']).default('all'),
  language: language.optional(),
  country: country.optional(),
  year: z.coerce.number().int().min(1870).max(2100).optional(),
  page,
  limit: limit(24),
  /** Sent when typing pauses and the catalogue has little to show: also asks the fast outside source. */
  wide: bool.default(false),
  /** Sent when the user submits. Every outside source is asked, and the search is kept as context. */
  submit: bool.default(false),
});
api.get('/search', limiter(90, 'user'), async (req, res) => {
  const { submit, wide, ...q } = parse(searchQuery, req.query);
  const { userId } = auth(res);
  const found = submit || wide ? await discovery.search(q, !submit) : { ...(await discovery.searchLocal(q)), liveError: null };
  if (submit) {
    const at = new Date();
    // Context only: recorded once per query per day and never learned from.
    await FeedbackEvent.updateOne(
      { userId, idempotencyKey: `search:${at.toISOString().slice(0, 10)}:${normalizeTitle(q.q)}` },
      { $setOnInsert: { eventType: 'search_query', payload: { query: q.q }, occurredAt: at, target: null, processing: { state: 'processed', processedAt: at, appliedProfileVersion: null } } },
      { upsert: true },
    );
  }
  const body: SearchResultDto = { items: await discovery.cards(userId, found.docs), liveError: found.liveError };
  ok(res, body, { page: q.page, limit: q.limit, total: found.total });
});

// --- titles ------------------------------------------------------------------------------------------
async function findTitle(type: MediaType, id: string): Promise<MediaDoc> {
  const Model = mediaModel(type);
  const tmdbId = id.match(/^tmdb:(\d{1,9})$/)?.[1];
  if (tmdbId) {
    const doc = await Model.findOne({ 'externalIds.tmdbId': Number(tmdbId) }).lean<MediaDoc>();
    if (doc) return doc;
    for (const p of configuredProviders()) {
      const title = await p.getTitle(type, { tmdbId: Number(tmdbId) });
      if (title) return upsertTitle(title, new Date(), true);
    }
    throw notFound('Title');
  }
  const doc = await bringTitle(type, id);
  if (!doc) throw notFound('Title');
  return doc;
}

for (const [path, type] of [['movies', 'movie'], ['series', 'series']] as const) {
  api.get(`/${path}/:id`, async (req, res) => {
    const { userId } = auth(res);
    const doc = await findTitle(type, req.params.id);
    const id = String(doc._id);
    const stale = needsEnrichment(doc);
    if (stale) await enqueue('enrich_title', { mediaType: type, id }, { key: id, priority: 10 });
    const [states, user, seasons] = await Promise.all([
      userStates(userId, [id]),
      User.findById(userId).select('preferences').lean<UserDoc>(),
      type === 'series' ? Season.find({ seriesId: doc._id }).sort({ seasonNumber: 1 }).lean<SeasonDoc[]>() : [],
    ]);
    ok(res, toDetail(doc, seasons, states.get(id)!, user?.preferences.region ?? 'US', stale));
  });
  api.get(`/${path}/:id/similar`, async (req, res) => {
    const doc = await findTitle(type, req.params.id);
    const { userId } = auth(res);
    const { includeWatched } = await skipFor(userId);
    const { set } = await recommend(userId, {
      source: 'similar',
      mode: 'similar',
      limit: 12,
      request: { ...emptyRequest(), includeWatched },
      anchors: [doc],
    });
    ok(res, set);
  });
}

const SEASON_TTL_MS = 30 * 86_400_000;
api.get('/series/:id/seasons/:seasonNumber', async (req, res) => {
  const n = parse(z.coerce.number().int().min(0).max(200), req.params.seasonNumber);
  const doc = await findTitle('series', req.params.id);
  const key = { seriesId: doc._id, seasonNumber: n };
  let season = await Season.findOne(key).lean<SeasonDoc>();
  if (!season?.fetchedAt || Date.now() - season.fetchedAt.getTime() > SEASON_TTL_MS) {
    if (doc.externalIds.tmdbId && tmdb.isConfigured()) {
      const { episodes, ...details } = await tmdb.season(doc.externalIds.tmdbId, n);
      season = await Season.findOneAndUpdate(key, { $set: { ...details, episodeCount: episodes.length, fetchedAt: new Date() } }, { upsert: true, returnDocument: 'after' }).lean<SeasonDoc>();
      await Episode.bulkWrite(episodes.map(({ episodeNumber, ...e }) => ({ updateOne: { filter: { ...key, episodeNumber }, update: { $set: e }, upsert: true } })));
    } else if (!season?.fetchedAt) {
      throw new AppError('PROVIDER_KEY_MISSING', 'Episode lists come from TMDB. Add TMDB_API_READ_ACCESS_TOKEN in backend/.env to see them.');
    }
  }
  const episodes = await Episode.find(key).sort({ episodeNumber: 1 }).lean<EpisodeDoc[]>();
  const day = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;
  const body: SeasonDto = {
    seasonNumber: n,
    name: season.name,
    overview: season.overview,
    airDate: day(season.airDate),
    episodes: episodes.map((e) => ({ episodeNumber: e.episodeNumber, name: e.name, overview: e.overview, airDate: day(e.airDate), runtimeMinutes: e.runtimeMinutes, voteAverage: e.voteAverage })),
  };
  ok(res, body);
});

// --- onboarding and taste ----------------------------------------------------------------------------
api.get('/onboarding/candidates', async (req, res) => {
  const q = parse(z.object({ genres: csv(slug), languages: csv(language), excludeLanguages: csv(language) }), req.query);
  const { userId } = auth(res);
  const known = await WatchHistory.find({ userId }).select('mediaId').lean();
  ok(res, await discovery.cards(userId, await discovery.onboardingTitles(q, new Set(known.map((k) => String(k.mediaId))))));
});

api.get('/onboarding/paces', async (_req, res) => {
  ok(res, await discovery.paceExamples());
});

const exclusions = z.object({ genres: z.array(slug).max(30), languages: z.array(language).max(50), countries: z.array(country).max(100) }).partial();
const onboardingBody = z.object({
  idempotencyKey,
  liked: z.array(target).max(50).default([]),
  disliked: z.array(target).max(50).default([]),
  rated: z.array(target.extend({ rating: z.number().int().min(1).max(10) })).max(50).default([]),
  genres: z.array(slug).max(21).default([]),
  traits: z.array(slug).max(20).default([]),
  pacing: z.enum(PACINGS).nullable().default(null),
  languages: z.array(language).max(20).default([]),
  exclusions: exclusions.default({}),
});
api.post('/onboarding/complete', async (req, res) => {
  const { userId } = auth(res);
  const b = parse(onboardingBody, req.body);
  const rated = new Set(b.rated.map((r) => r.mediaId));
  // Each step has its own key derived from the request's, so a retry after a dropped connection resumes safely.
  const key = (k: string) => `${b.idempotencyKey}:${k}`;
  const set: NonNullable<ProfileEdits['set']> = [
    ...b.genres.map((k) => ({ group: 'genre' as const, key: k, affinity: 0.6 })),
    ...b.traits.map((k) => ({ group: 'trait' as const, key: k, affinity: 0.6 })),
    ...b.languages.map((k) => ({ group: 'language' as const, key: k, affinity: 0.5 })),
    ...(b.pacing ? [{ group: 'pacing' as const, key: b.pacing, affinity: 0.6 }] : []),
  ];
  if (set.length || Object.values(b.exclusions).some((x) => x.length)) {
    await recordEvent(userId, { idempotencyKey: key('preferences'), eventType: 'explicit_preference_edit', payload: { preferenceEdits: { set, exclusions: b.exclusions, origin: 'onboarding' } } });
  }
  for (const { rating, ...t } of b.rated) await recordEvent(userId, { idempotencyKey: key(`rate:${t.mediaId}`), eventType: 'rating', target: t, payload: { rating } });
  for (const [list, liked] of [[b.liked, true], [b.disliked, false]] as const) {
    for (const t of list) {
      // A rating says more than a tap, so it replaces the seed for the same title.
      if (!rated.has(t.mediaId)) await recordEvent(userId, { idempotencyKey: key(`seed:${t.mediaId}`), eventType: 'onboarding_seed', target: t, payload: { liked } });
    }
  }
  const user = await User.findByIdAndUpdate(userId, { $set: { onboardingStatus: 'completed' } }).lean();
  if (!user) throw notFound('Account');
  // The first list should already compare titles by meaning, so the picks are embedded now, not by a later job.
  const picks = [...(await mediaLookup([...b.rated, ...b.liked, ...b.disliked].map((t) => ({ mediaType: t.mediaType, mediaId: new Types.ObjectId(t.mediaId) })))).values()];
  if (picks.length && openaiConfigured()) await embedTitles(picks).catch((err: unknown) => logger.warn({ err: err instanceof Error ? err.message : err }, 'Could not embed the onboarding picks'));
  ok(res, await profileDto(userId));
});

api.get('/taste/profile', async (_req, res) => ok(res, await profileDto(auth(res).userId)));

const minutes = z.number().int().min(1).max(1000).nullable();
const profilePatch = z.object({
  idempotencyKey,
  set: z.array(z.object({ group: z.enum(PREFERENCE_GROUPS), key: preferenceKey, affinity: z.number().min(-1).max(1).nullable().optional(), locked: z.boolean().optional() })).max(50).optional(),
  exclusions: exclusions.optional(),
  runtime: z
    .object({ min: minutes, max: minutes })
    .partial()
    .refine((r) => !(r.min && r.max && r.min > r.max), 'minimum must not exceed maximum')
    .optional(),
  hiddenGemAffinity: z.number().min(-1).max(1).optional(),
});
api.patch('/taste/profile', async (req, res) => {
  const { idempotencyKey: key, ...edits } = parse(profilePatch, req.body);
  const { userId } = auth(res);
  await recordEvent(userId, { idempotencyKey: key, eventType: 'explicit_preference_edit', payload: { preferenceEdits: { ...(edits as ProfileEdits), origin: 'manual' } } });
  ok(res, await profileDto(userId));
});

const moodBody = z.union([
  z.object({ clear: z.literal(true) }),
  z.object({ text: z.string().trim().min(1).max(120), pacing: z.enum(PACINGS).nullable().default(null), hours: z.number().min(1).max(48).default(6) }),
]);
api.post('/taste/mood', async (req, res) => {
  const { userId } = auth(res);
  const b = parse(moodBody, req.body);
  const now = Date.now();
  const mood = 'clear' in b ? null : { text: b.text, pacing: b.pacing, setAt: new Date(now), expiresAt: new Date(now + b.hours * 3_600_000) };
  // Deliberately not an event: a mood must never become part of long-term taste.
  await TasteProfile.updateOne({ userId }, { $set: { activeMood: mood } }, { upsert: true });
  ok(res, await profileDto(userId));
});
api.get('/taste/history', async (req, res) => {
  const { userId } = auth(res);
  const q = parse(z.object({ page, limit: limit(20) }), req.query);
  const [rows, total] = await Promise.all([
    TasteSnapshot.find({ userId }).sort({ version: -1 }).skip((q.page - 1) * q.limit).limit(q.limit).select('-profile').lean<SnapshotDoc[]>(),
    TasteSnapshot.countDocuments({ userId }),
  ]);
  const body = rows.map((s): LearningEntryDto => ({ id: String(s._id), version: s.version, triggerType: s.triggerType, summary: s.summary, changes: s.changes.slice(0, 12).map(labelChange), createdAt: s.createdAt.toISOString() }));
  ok(res, body, { ...q, total });
});
api.get('/taste/analytics', async (_req, res) => ok(res, await analytics(auth(res).userId)));

// --- feedback, watchlist, history --------------------------------------------------------------------
const base = { idempotencyKey, target };
const feedbackBody = z.discriminatedUnion('eventType', [
  z.object({ ...base, eventType: z.literal('rating'), rating: z.number().int().min(1).max(10) }),
  z.object({ ...base, eventType: z.enum(['like', 'dislike', 'rec_clicked']) }),
  z.object({ ...base, eventType: z.literal('rejected'), reasonCodes: z.array(z.enum(REJECT_REASONS)).max(5).default([]) }),
  z.object({ ...base, eventType: z.literal('written_feedback'), text: z.string().trim().min(3).max(2000) }),
  z.object({
    idempotencyKey,
    eventType: z.literal('correction'),
    supersedesEventId: objectId,
    /** Omit both to withdraw the feedback entirely. */
    rating: z.number().int().min(1).max(10).optional(),
    reaction: z.enum(['like', 'dislike']).optional(),
  }),
]);
api.post('/feedback', async (req, res) => {
  const b = parse(feedbackBody, req.body);
  const { userId } = auth(res);
  if (b.eventType === 'correction') {
    const payload: FeedbackEventDoc['payload'] = b.rating !== undefined ? { rating: b.rating, correctedTo: 'rating' } : b.reaction ? { correctedTo: b.reaction } : {};
    return ok(res, await recordEvent(userId, { idempotencyKey: b.idempotencyKey, eventType: 'correction', supersedesEventId: b.supersedesEventId, payload }), {}, 201);
  }
  const { eventType, target: t, idempotencyKey: key, ...payload } = b;
  const result = await recordEvent(userId, { idempotencyKey: key, eventType, target: t, payload });
  ok(res, result, {}, result.duplicate ? 200 : 201);
});
api.delete('/feedback/:mediaType/:mediaId/:kind', async (req, res) => {
  const p = parse(target.extend({ kind: z.enum(['rating', 'reaction', 'rejected']) }), req.params);
  const types: EventType[] = p.kind === 'reaction' ? REACTIONS : [p.kind];
  const result = await retract(auth(res).userId, p, types);
  if (!result) throw notFound('Feedback');
  ok(res, result);
});
api.get('/feedback', async (req, res) => {
  const { userId } = auth(res);
  const q = parse(z.object({ eventType: slug.optional(), mediaId: objectId.optional(), page, limit: limit(30, 100) }), req.query);
  const filter = {
    userId,
    // Browsing noise is kept for learning but is not something the user "said".
    eventType: q.eventType ?? { $nin: ['search_query', 'rec_clicked', 'rec_ignored', 'explicit_preference_edit'] },
    ...(q.mediaId && { 'target.mediaId': new Types.ObjectId(q.mediaId) }),
  } as QueryFilter<FeedbackEventDoc>;
  const [rows, total] = await Promise.all([
    FeedbackEvent.find(filter).sort({ occurredAt: -1, _id: -1 }).skip((q.page - 1) * q.limit).limit(q.limit).lean<FeedbackEventDoc[]>(),
    FeedbackEvent.countDocuments(filter),
  ]);
  const replaced = new Set((await FeedbackEvent.find({ userId, supersedesEventId: { $in: rows.map((r) => r._id) } }).select('supersedesEventId').lean()).map((r) => String(r.supersedesEventId)));
  const media = await mediaLookup(rows.flatMap((r) => (r.target ? [r.target] : [])));
  const body = rows.map((r): FeedbackEntryDto => ({
    id: String(r._id),
    eventType: r.eventType,
    title: r.target ? (media.get(String(r.target.mediaId))?.title ?? null) : null,
    mediaType: r.target?.mediaType ?? null,
    mediaId: r.target ? String(r.target.mediaId) : null,
    rating: r.payload.rating ?? null,
    text: r.payload.text ?? null,
    reasonCodes: r.payload.reasonCodes ?? [],
    superseded: replaced.has(String(r._id)),
    occurredAt: r.occurredAt.toISOString(),
  }));
  ok(res, body, { page: q.page, limit: q.limit, total });
});

api.get('/watchlist', async (req, res) => {
  const { userId } = auth(res);
  const q = parse(z.object({ mediaType: mediaType.optional(), priority: z.enum(['high', 'normal', 'low']).optional(), sort: z.enum(['added', 'priority', 'rating', 'runtime']).default('added') }), req.query);
  const rows = await Watchlist.find({ userId, ...(q.mediaType && { mediaType: q.mediaType }), ...(q.priority && { priority: q.priority }) }).sort({ addedAt: -1 }).limit(500).lean<WatchlistDoc[]>();
  const media = await mediaLookup(rows);
  const dto = await cardMap(userId, media.values());
  const items = rows.flatMap((r) => {
    const doc = media.get(String(r.mediaId));
    return doc ? [{ doc, item: { media: dto.get(String(r.mediaId))!, priority: r.priority, addedAt: r.addedAt.toISOString() } satisfies WatchlistItemDto }] : [];
  });
  const rank = { high: 0, normal: 1, low: 2 };
  if (q.sort === 'priority') items.sort((a, b) => rank[a.item.priority] - rank[b.item.priority]);
  if (q.sort === 'rating') items.sort((a, b) => b.doc.quality - a.doc.quality);
  if (q.sort === 'runtime') items.sort((a, b) => (a.doc.runtimeMinutes ?? 9999) - (b.doc.runtimeMinutes ?? 9999));
  ok(res, items.map((i) => i.item), { total: items.length });
});
api.post('/watchlist', async (req, res) => {
  const { userId } = auth(res);
  const b = parse(target.extend({ priority: z.enum(['high', 'normal', 'low']).optional(), source: z.enum(['manual', 'assistant', 'for_you']).default('manual') }), req.body);
  if (!(await bringTitle(b.mediaType, b.mediaId))) throw notFound('Title');
  const key = { userId, mediaType: b.mediaType, mediaId: b.mediaId };
  const r = await Watchlist.updateOne(key, { $setOnInsert: { source: b.source, addedAt: new Date() }, ...(b.priority && { $set: { priority: b.priority } }) }, { upsert: true });
  // One signal per title, however often it is saved and removed.
  if (r.upsertedCount) await recordEvent(userId, { idempotencyKey: `saved:${b.mediaId}`, eventType: 'saved', target: { mediaType: b.mediaType, mediaId: b.mediaId } });
  ok(res, { saved: true }, {}, r.upsertedCount ? 201 : 200);
});
api.delete('/watchlist/:mediaType/:mediaId', async (req, res) => {
  const { userId } = auth(res);
  const t = parse(target, req.params);
  const r = await Watchlist.deleteOne({ userId, ...t });
  if (r.deletedCount) await recordEvent(userId, { idempotencyKey: `unsaved:${t.mediaId}:${Date.now()}`, eventType: 'unsaved', target: t });
  ok(res, { saved: false });
});

api.get('/history', async (req, res) => {
  const { userId } = auth(res);
  const q = parse(z.object({ status: z.enum(['completed', 'in_progress', 'abandoned', 'rewatched']).optional(), rated: bool.optional(), page, limit: limit(24) }), req.query);
  const filter = {
    userId,
    // Seen again is still finished.
    ...(q.status && { status: q.status === 'completed' ? { $in: ['completed', 'rewatched'] } : q.status }),
    // Opinions include "not for me". The watched list holds only what was watched.
    ...(q.rated ? { $or: [{ latestRating: { $ne: null } }, { latestReaction: { $ne: null } }] } : WATCHED),
  } as QueryFilter<WatchHistoryDoc>;
  const [rows, total] = await Promise.all([WatchHistory.find(filter).sort({ lastWatchedAt: -1, _id: 1 }).skip((q.page - 1) * q.limit).limit(q.limit).lean<WatchHistoryDoc[]>(), WatchHistory.countDocuments(filter)]);
  const dto = await cardMap(userId, (await mediaLookup(rows)).values());
  const body = rows.flatMap((r): HistoryItemDto[] => {
    const media = dto.get(String(r.mediaId));
    return media ? [{ media, status: r.status, progressPercent: r.progressPercent, watchCount: r.watchCount, lastWatchedAt: r.lastWatchedAt.toISOString() }] : [];
  });
  ok(res, body, { page: q.page, limit: q.limit, total });
});
const historyBody = target.extend({ idempotencyKey, status: z.enum(['completed', 'in_progress', 'abandoned']), progressPercent: z.number().min(0).max(100).optional() });
api.post('/history', async (req, res) => {
  const { userId } = auth(res);
  const b = parse(historyBody, req.body);
  const t = { mediaType: b.mediaType, mediaId: b.mediaId };
  if (!(await bringTitle(b.mediaType, b.mediaId))) throw notFound('Title');
  const now = new Date();
  const progressPercent = b.status === 'completed' ? 100 : (b.progressPercent ?? (b.status === 'abandoned' ? 30 : 10));
  if (b.status !== 'in_progress') {
    const r = await recordEvent(userId, { idempotencyKey: b.idempotencyKey, eventType: b.status, target: t, payload: { progressPercent } });
    if (r.duplicate) return ok(res, { recorded: false });
  }
  const prev = await WatchHistory.findOne({ userId, ...t }).lean<WatchHistoryDoc>();
  const again = b.status === 'completed' && prev !== null && !prev.implied && prev.watchCount > 0;
  const status = again ? 'rewatched' : b.status;
  const finished = b.status !== 'in_progress';
  await WatchHistory.updateOne(
    { userId, ...t },
    {
      $set: { status, implied: false, progressPercent, lastWatchedAt: now, watchCount: (prev?.implied ? 0 : (prev?.watchCount ?? 0)) + (b.status === 'completed' ? 1 : 0) },
      ...(finished && { $push: { sessions: { $each: [{ finishedAt: now, status, progressPercent }], $slice: -50 } } }),
    },
    { upsert: true },
  );
  if (b.status === 'completed') await Watchlist.deleteOne({ userId, ...t });
  ok(res, { recorded: true }, {}, 201);
});
api.delete('/history/:mediaType/:mediaId', async (req, res) => {
  const { userId } = auth(res);
  const t = parse(target, req.params);
  if (!(await WatchHistory.exists({ userId, ...t }))) throw notFound('History entry');
  await retract(userId, t, ['completed', 'abandoned', 'rating', ...REACTIONS]);
  await WatchHistory.deleteOne({ userId, ...t });
  ok(res, { removed: true });
});

// --- recommendations ---------------------------------------------------------------------------------
const feedQuery = z.object({
  limit: limit(20, 40),
  mediaType: z.enum(['all', 'movie', 'series', 'miniseries', 'documentary']).default('all'),
  diversity: z.coerce.number().min(0).max(1).optional(),
  exploreRatio: z.coerce.number().min(0).max(0.5).optional(),
  includeWatched: bool.optional(),
  explain: bool.default(false),
  refresh: bool.default(false),
});
for (const [path, source] of [['for-you', 'for_you'], ['hidden-gems', 'hidden_gems']] as const) {
  api.get(`/recommendations/${path}`, async (req, res) => {
    const { userId } = auth(res);
    const q = parse(feedQuery, req.query);
    const [user, { mood }] = await Promise.all([User.findById(userId).select('preferences').lean<UserDoc>(), loadProfile(userId)]);
    const { set } = await recommend(userId, {
      source,
      mode: 'feed',
      limit: q.limit,
      request: { ...emptyRequest(), mediaTypes: q.mediaType === 'all' ? [] : [q.mediaType], pacing: mood?.pacing ?? null, includeWatched: q.includeWatched ?? !(user?.preferences.excludeWatchedByDefault ?? true) },
      ...(q.diversity !== undefined && { diversity: q.diversity }),
      exploreRatio: q.exploreRatio ?? user?.preferences.defaultExploreRatio ?? 0.15,
      hiddenGems: source === 'hidden_gems',
      explainWithAi: q.explain,
      refresh: q.refresh,
    });
    ok(res, set);
  });
}
api.get('/recommendations/history', async (req, res) => {
  const { userId } = auth(res);
  const q = parse(z.object({ page, limit: limit(10, 30) }), req.query);
  const [rows, total] = await Promise.all([RecommendationHistory.find({ userId }).sort({ createdAt: -1 }).skip((q.page - 1) * q.limit).limit(q.limit).lean<RecommendationHistoryDoc[]>(), RecommendationHistory.countDocuments({ userId })]);
  const body = rows.map((r): RecommendationHistoryDto => ({
    id: String(r._id),
    source: r.source,
    createdAt: r.createdAt.toISOString(),
    items: r.items.map((i) => ({ rank: i.rank, title: i.title, mediaType: i.mediaType, mediaId: String(i.mediaId), score: i.finalScore, exploration: i.explorationBucket !== null, outcome: i.outcome })),
  }));
  ok(res, body, { ...q, total });
});
api.get('/recommendations/evaluation', limiter(10, 'user'), async (_req, res) => ok(res, await evaluateUser(auth(res).userId)));

// --- assistant ---------------------------------------------------------------------------------------
api.post('/assistant/conversations', async (_req, res) => ok(res, await assistant.createConversation(auth(res).userId), {}, 201));
api.get('/assistant/conversations', async (_req, res) => ok(res, await assistant.listConversations(auth(res).userId)));
api.get('/assistant/conversations/:id', async (req, res) => ok(res, await assistant.getConversation(auth(res).userId, parse(objectId, req.params.id))));
api.delete('/assistant/conversations/:id', async (req, res) => {
  await assistant.deleteConversation(auth(res).userId, parse(objectId, req.params.id));
  ok(res, { deleted: true });
});
api.post('/assistant/conversations/:id/messages', limiter(15, 'user'), async (req, res) => {
  const { content } = parse(z.object({ content: z.string().trim().min(1).max(1000) }), req.body);
  ok(res, await assistant.sendMessage(auth(res).userId, parse(objectId, req.params.id), content), {}, 201);
});

// --- owner tools -------------------------------------------------------------------------------------
const admin = Router();
admin.use(requireAdmin);
const jobDto = (j: JobRecord): JobDto => ({ id: String(j._id), jobType: j.jobType, status: j.status, progress: j.progress, attempts: j.attempts, lastError: j.lastError, createdAt: j.createdAt.toISOString(), finishedAt: j.finishedAt?.toISOString() ?? null });
const requireOpenAi = () => {
  if (!openaiConfigured()) throw new AppError('PROVIDER_KEY_MISSING', 'This needs an AI provider. Set OPENAI_API_KEY in backend/.env.');
};
admin.post('/jobs/ingest', async (req, res) => {
  const b = parse(z.object({ countries: z.array(country).max(60).optional(), mediaType: mediaType.optional(), perCountry: z.number().int().min(5).max(100).default(20) }), req.body ?? {});
  ok(res, jobDto(await enqueue('import_catalogue', b, { key: JSON.stringify(b) })), {}, 202);
});
admin.post('/jobs/embeddings', async (_req, res) => {
  requireOpenAi();
  ok(res, jobDto(await enqueue('embed_titles', {}, { key: 'all' })), {}, 202);
});
admin.post('/jobs/traits', async (req, res) => {
  requireOpenAi();
  const b = parse(z.object({ limit: z.number().int().min(1).max(1000).default(100) }), req.body ?? {});
  ok(res, jobDto(await enqueue('extract_traits', b, { key: 'all' })), {}, 202);
});
admin.get('/jobs', async (_req, res) => {
  const rows = await Promise.all([IngestionJob, LearningJob].map((m) => m.find().sort({ createdAt: -1 }).limit(30).lean<JobRecord[]>()));
  ok(res, rows.flat().sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).map(jobDto));
});
admin.get('/jobs/:id', async (req, res) => {
  const id = parse(objectId, req.params.id);
  const job = (await IngestionJob.findById(id).lean<JobRecord>()) ?? (await LearningJob.findById(id).lean<JobRecord>());
  if (!job) throw notFound('Job');
  ok(res, jobDto(job));
});
admin.get('/ai-usage', async (req, res) => ok(res, await usageReport(parse(z.object({ days: z.coerce.number().int().min(1).max(90).default(30) }), req.query).days)));
admin.post('/evaluation/run', limiter(6, 'user'), async (_req, res) => {
  const { userId } = auth(res);
  const [evaluation, ranker] = await Promise.all([evaluateUser(userId), trainForUser(userId)]);
  ok(res, { evaluation, ranker: ranker.status === 'trained' ? { status: 'trained', holdoutAccuracy: ranker.ranker.holdoutAccuracy, baselineAccuracy: ranker.ranker.baselineAccuracy } : ranker });
});
api.use('/admin', admin);
