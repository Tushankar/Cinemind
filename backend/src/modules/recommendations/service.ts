import { Types } from 'mongoose';
import type { MediaType, RecommendationDto, RecommendationSetDto } from '../../shared/contracts.js';
import { clamp, mulberry32, seedFrom, sha256, unique } from '../../utils/misc.js';
import { toCandidate, toCard } from '../catalogue/mappers.js';
import { mediaModel, Movie, Series, type MediaDoc } from '../catalogue/models.js';
import { userStates } from '../catalogue/user-state.js';
import { vectorCache, vectorSearch, vectorsFor } from '../embeddings/store.js';
import { FeedbackEvent, type FeedbackEventDoc } from '../feedback/model.js';
import type { NormalizedTitle } from '../ingestion/providers/types.js';
import { upsertMany } from '../ingestion/service.js';
import { explainList, llmExplanations } from '../rag/explain.js';
import { loadOpinions } from '../rag/personal.js';
import { effectiveEvents } from '../taste-profile/learning/events.js';
import { signalFor } from '../taste-profile/learning/policy.js';
import { loadProfile, tasteVectors, toRawEvent, toScoringProfile } from '../taste-profile/service.js';
import { WatchHistory } from '../watch-history/model.js';
import { Watchlist } from '../watchlist/model.js';
import { scoringConfig } from './config-store.js';
import type { BucketStats } from './engine/explore.js';
import { hiddenFor, type FilterSets } from './engine/filter.js';
import type { LearnedRanker } from './engine/ltr.js';
import { runPipeline } from './engine/pipeline.js';
import { fitEnjoyment } from './engine/enjoyment.js';
import { asMedia, browseLive, detailsLive, reviveLive } from './live.js';
import type { EngineCandidate, RatedTitle, Ranked, RequestConstraints, ScoringContext, ScoringProfile } from './engine/types.js';
import { ModelConfig, RecommendationHistory, type ModelConfigDoc, type RecommendationHistoryDoc, type SlateSource } from './model.js';

const DAY = 86_400_000;
const MOOD_SKIP_MS = DAY;
/** Opinions the enjoyment model learns from, newest first. More would slow it down for little gain. */
const MAX_RATED = 300;

export interface RecommendOptions {
  source: SlateSource;
  mode: ScoringContext['mode'];
  limit: number;
  request: RequestConstraints;
  anchors?: MediaDoc[];
  /** Embedding of a free-text subject such as "beekeepers", for requests no filter can express. */
  subjectVector?: ArrayLike<number>;
  diversity?: number;
  exploreRatio?: number;
  /** Skip the titles just shown and produce a new slate. */
  refresh?: boolean;
  hiddenGems?: boolean;
  explainWithAi?: boolean;
  query?: string | null;
  conversationId?: string;
  /** false for a dry run that must not count as showing titles to the user. */
  save?: boolean;
}
export interface RecommendResult {
  set: RecommendationSetDto;
  reply: string | null;
}

/** What the user has already said about titles: what to hide, and what to compare against. */
async function opinions(userId: string) {
  const events = await FeedbackEvent.find({ userId, target: { $ne: null } }).sort({ occurredAt: 1, _id: 1 }).lean<FeedbackEventDoc[]>();
  const live = effectiveEvents(events.map(toRawEvent));
  const rejected = new Set<string>();
  const cooldown = new Set<string>();
  const polarity = new Map<string, number>();
  const weight = new Map<string, number>();
  for (const e of live) {
    const id = e.features?.mediaId;
    if (!id) continue;
    if (e.type === 'dislike' || e.liked === false) rejected.add(id);
    if (e.type === 'rejected') {
      if (e.reasons?.includes('not_in_mood')) {
        if (Date.now() - e.occurredAt < MOOD_SKIP_MS) cooldown.add(id);
      } else if (!e.reasons?.includes('already_seen')) rejected.add(id);
    }
    const signal = signalFor(e);
    if (signal?.explicit) {
      polarity.delete(id); // so the map stays in order of the latest opinion
      polarity.set(id, signal.polarity);
      weight.set(id, signal.weight);
    }
  }
  return { rejected, cooldown, polarity, weight };
}

async function loadMedia(refs: Map<string, { mediaType: MediaType; sources: string[] }>) {
  const ids = (t: MediaType) => [...refs].filter(([, r]) => r.mediaType === t).map(([id]) => id);
  const skip = '-openData.fields.cast -alternativeTitles -searchTitles -watchProviders';
  const [movies, series] = await Promise.all([
    Movie.find({ _id: { $in: ids('movie') } }).select(skip).lean<MediaDoc[]>(),
    Series.find({ _id: { $in: ids('series') } }).select(skip).lean<MediaDoc[]>(),
  ]);
  return new Map([...movies, ...series].map((m) => [String(m._id), m]));
}

/** What no candidate may be. Left out while looking, so hidden titles never use up places meant for good ones. */
interface Without {
  ids: ReadonlySet<string>;
  genres: string[];
  languages: string[];
  countries: string[];
}

function mongoFilter(r: RequestConstraints, not: Without): Record<string, unknown> {
  const pick = (field: string, wanted: string[], unwanted: string[]) =>
    (wanted.length || unwanted.length) && { [field]: { ...(wanted.length && { $in: wanted }), ...(unwanted.length && { $nin: unwanted }) } };
  return {
    isAdult: false,
    ...(not.ids.size && { _id: { $nin: [...not.ids].map((id) => new Types.ObjectId(id)) } }),
    ...pick('genres.slug', r.genres, not.genres),
    ...pick('originCountries', r.countries, not.countries),
    ...pick('originalLanguage', r.languages, not.languages),
    ...((r.yearFrom !== null || r.yearTo !== null) && {
      releaseYear: { ...(r.yearFrom !== null && { $gte: r.yearFrom }), ...(r.yearTo !== null && { $lte: r.yearTo }) },
    }),
  };
}
const typesFor = (r: RequestConstraints): MediaType[] => {
  if (!r.mediaTypes.length) return ['movie', 'series'];
  const series = r.mediaTypes.some((t) => ['series', 'tv_series', 'miniseries'].includes(t));
  const movie = r.mediaTypes.some((t) => ['movie', 'standalone', 'franchise'].includes(t));
  // Documentaries can be either.
  if (r.mediaTypes.includes('documentary') && !series && !movie) return ['movie', 'series'];
  return [...(movie ? (['movie'] as const) : []), ...(series ? (['series'] as const) : [])];
};

/** Stage A. Several independent generators, each tagged, unioned by title. */
async function generateCandidates(profile: ScoringProfile, polarity: Map<string, number>, opts: RecommendOptions, settled: ReadonlySet<string>) {
  const refs = new Map<string, { mediaType: MediaType; sources: string[] }>();
  const add = (source: string) => (id: string, mediaType: MediaType) => {
    const seen = refs.get(id);
    if (seen) seen.sources.push(source);
    else refs.set(id, { mediaType, sources: [source] });
  };
  const { request } = opts;
  const mediaTypes = typesFor(request);
  const hidden = hiddenFor(profile.exclusions, request);
  const without: Without = {
    ids: settled,
    genres: [...hidden.genres, ...request.excludeGenres],
    languages: [...hidden.languages, ...request.excludeLanguages],
    countries: [...hidden.countries, ...request.excludeCountries],
  };
  const base = mongoFilter(request, without);
  const near = async (source: string, vector: ArrayLike<number>, limit: number) => {
    const hits = await vectorSearch().search({ vector, limit, mediaTypes, genres: request.genres, languages: request.languages, countries: request.countries, without });
    hits.forEach((h) => add(source)(h.id, h.mediaType));
  };
  const query = async (source: string, filter: Record<string, unknown>, limit: number, sort: Record<string, 1 | -1> = { quality: -1, _id: 1 }) => {
    await Promise.all(
      mediaTypes.map(async (t) => {
        const rows = await mediaModel(t).find({ $and: [base, filter] }).sort(sort).limit(limit).select('_id').lean();
        rows.forEach((r) => add(source)(String(r._id), t));
      }),
    );
  };
  const liked = (g: 'genre' | 'trait') =>
    Object.entries(profile.preferences[g]).filter(([, p]) => p.affinity > 0.05).sort((a, b) => b[1].affinity * b[1].confidence - a[1].affinity * a[1].confidence).slice(0, 5).map(([k]) => k);
  const familiar = Object.entries(profile.preferences.country).filter(([, p]) => p.confidence > 0.2).map(([k]) => k);
  const favourites = [...polarity].filter(([, p]) => p >= 0.5).slice(-3).map(([id]) => id);
  const anchorIds = (opts.anchors ?? []).map((a) => String(a._id));
  const vectors = await vectorsFor([...favourites, ...anchorIds]);

  await Promise.all([
    profile.positiveVector && near('taste', profile.positiveVector, 150),
    opts.subjectVector && near('subject', opts.subjectVector, 100),
    ...anchorIds.map((id) => vectors.get(id) && near('anchor', vectors.get(id)!, 100)),
    ...favourites.map((id) => vectors.get(id) && near('favourite', vectors.get(id)!, 40)),
    query('genres', { 'genres.slug': { $in: liked('genre') } }, 100),
    query('traits', { 'storyTraits.tags.key': { $in: [...liked('trait'), ...request.traits] } }, 100),
    query('hidden_gems', { popularity: { $lt: 0.65 }, quality: { $gte: 0.6 } }, 80),
    query('unfamiliar', { originCountries: { $nin: familiar } }, 80),
    query('request', {}, 150),
    query('recent', {}, 40, { releaseYear: -1, _id: 1 }),
    ...(opts.anchors ?? []).map((a) =>
      query('anchor_metadata', { 'genres.slug': { $in: a.genres.map((g) => g.slug) }, ...(a.storyTraits.tags.length && { 'storyTraits.tags.key': { $in: a.storyTraits.tags.map((t) => t.key) } }) }, 120),
    ),
  ]);
  return refs;
}

const titlesById = async (ids: string[]) => (await Promise.all([Movie, Series].map((M) => M.find({ _id: { $in: ids } }).select('mediaType externalIds').lean<Pick<MediaDoc, 'mediaType' | 'externalIds'>[]>()))).flat();

/**
 * Titles fitting this taste that are not in the catalogue, straight from TMDB. Those that are stored after all join
 * `refs` instead, so what the viewer said about them still counts.
 */
async function liveCandidates(profile: ScoringProfile, polarity: Map<string, number>, opts: RecommendOptions, now: number) {
  const loved = [...polarity].filter(([, p]) => p >= 0.5).map(([id]) => id);
  const day = Math.floor(now / DAY);
  // Recent favourites, a different few each time.
  const start = opts.refresh ? Math.floor(now / 1_000) : day;
  const some = unique([0, 1, 2, 3].flatMap((i) => (loved.length ? [loved[loved.length - 1 - ((start + i) % Math.min(loved.length, 12))]!] : [])));
  const favourites = opts.anchors?.length ? opts.anchors : opts.mode === 'feed' ? await titlesById(some) : [];
  return browseLive({
    profile,
    request: opts.request,
    hidden: hiddenFor(profile.exclusions, opts.request),
    mediaTypes: typesFor(opts.request),
    near: favourites.flatMap((m) => (m.externalIds.tmdbId ? [{ mediaType: m.mediaType, tmdbId: m.externalIds.tmdbId }] : [])),
    gemsOnly: opts.hiddenGems ?? false,
    turn: start,
  });
}

type Refs = Map<string, { mediaType: MediaType; sources: string[] }>;
/** Splits live titles into those already stored, which join `refs`, and the rest. */
async function notStored<T extends { title: NormalizedTitle; sources: string[] }>(found: T[], refs: Refs): Promise<T[]> {
  const out: T[] = [];
  for (const mediaType of ['movie', 'series'] as const) {
    const mine = found.filter((f) => f.title.mediaType === mediaType);
    if (!mine.length) continue;
    const same = (['tmdbId', 'imdbId', 'wikidataId'] as const).map((k): Record<string, unknown> => ({ [`externalIds.${k}`]: { $in: mine.flatMap((f) => f.title.externalIds[k] ?? []) } }));
    const rows = await mediaModel(mediaType)
      .find({ $or: same })
      .select('externalIds')
      .lean<Pick<MediaDoc, '_id' | 'externalIds'>[]>();
    for (const f of mine) {
      const e = f.title.externalIds;
      const row = rows.find((r) => r.externalIds.tmdbId === e.tmdbId || (e.imdbId && r.externalIds.imdbId === e.imdbId) || (e.wikidataId && r.externalIds.wikidataId === e.wikidataId));
      if (!row) out.push(f);
      else {
        const known = refs.get(String(row._id));
        if (known) known.sources.push(...f.sources);
        else refs.set(String(row._id), { mediaType, sources: [...f.sources] });
      }
    }
  }
  return out;
}

async function exposure(userId: string) {
  const slates = await RecommendationHistory.find({ userId, source: { $in: ['for_you', 'hidden_gems'] }, createdAt: { $gte: new Date(Date.now() - 14 * DAY) } })
    .sort({ createdAt: -1 })
    .limit(100)
    .select('source createdAt items.mediaId items.outcome')
    .lean<RecommendationHistoryDoc[]>();
  const days = new Map<string, Set<string>>();
  for (const s of slates) {
    for (const i of s.items) {
      if (i.outcome !== 'shown' && i.outcome !== 'ignored') continue;
      const id = String(i.mediaId);
      days.set(id, (days.get(id) ?? new Set()).add(s.createdAt.toISOString().slice(0, 10)));
    }
  }
  return {
    shown: new Set(days.keys()),
    /** Offered on three different days without interest. */
    ignored: [...days].filter(([, d]) => d.size >= 3).map(([id]) => id),
    latest: (source: SlateSource) => slates.find((s) => s.source === source)?.items.filter((i) => i.outcome === 'shown').map((i) => String(i.mediaId)) ?? [],
  };
}

async function explorationStats(userId: string): Promise<BucketStats> {
  const rows = await RecommendationHistory.aggregate<{ _id: { bucket: string; outcome: string }; n: number }>([
    { $match: { userId: new Types.ObjectId(userId) } },
    { $unwind: '$items' },
    { $match: { 'items.explorationBucket': { $ne: null } } },
    { $group: { _id: { bucket: '$items.explorationBucket', outcome: '$items.outcome' }, n: { $sum: 1 } } },
  ]);
  const stats: BucketStats = {};
  for (const { _id, n } of rows) {
    const s = (stats[_id.bucket] ??= { positive: 0, negative: 0 });
    if (['liked', 'saved', 'clicked'].includes(_id.outcome)) s.positive += n;
    if (['disliked', 'rejected', 'ignored'].includes(_id.outcome)) s.negative += n;
  }
  return stats;
}

export const rankerKey = (userId: string) => `ltr_ranker:${userId}`;

function confidenceOf(r: Ranked, profile: ScoringProfile): RecommendationDto['confidence'] {
  const c = profile.overallConfidence * (0.5 + 0.5 * r.breakdown.metadataConfidence) * (r.exploration ? 0.6 : 1);
  return c > 0.55 ? 'high' : c > 0.3 ? 'medium' : 'low';
}

async function hydrate(userId: string, slate: RecommendationHistoryDoc, media?: Map<string, MediaDoc>): Promise<RecommendationDto[]> {
  const docs = media ?? (await loadMedia(new Map(slate.items.map((i) => [String(i.mediaId), { mediaType: i.mediaType, sources: [] }]))));
  const gone = slate.items.map((i) => String(i.mediaId)).filter((id) => !docs.has(id));
  if (gone.length) (await reviveLive(gone)).forEach((m, id) => docs.set(id, m));
  const states = await userStates(userId, slate.items.map((i) => String(i.mediaId)));
  return slate.items.flatMap((i) => {
    const doc = docs.get(String(i.mediaId));
    if (!doc) return [];
    return [{
      rank: i.rank,
      media: toCard(doc, states.get(String(i.mediaId))),
      score: i.finalScore,
      scoreBreakdown: i.scoreBreakdown,
      exploration: i.explorationBucket !== null,
      confidence: i.confidence,
      explanation: i.explanation,
    }];
  });
}

export async function slateDto(userId: string, slateId: string): Promise<RecommendationDto[]> {
  const slate = await RecommendationHistory.findOne({ _id: slateId, userId }).lean<RecommendationHistoryDoc>();
  return slate ? hydrate(userId, slate) : [];
}

/** Full details are fetched for at most this many live titles per list. */
const MAX_DETAILED = 40;
const COLD_START = 0.35;
/** The share of a saved list that must still be of use for it to be shown again. */
const WORTH_KEEPING = 0.7;

export async function recommend(userId: string, opts: RecommendOptions): Promise<RecommendResult> {
  const now = Date.now();
  const [{ state, version }, vectors, said, { config, version: configVersion }, seenRows] = await Promise.all([
    loadProfile(userId),
    tasteVectors(userId),
    opinions(userId),
    scoringConfig(),
    WatchHistory.find({ userId }).select('mediaId').lean(),
  ]);
  const watched = new Set(seenRows.map((r) => String(r.mediaId)));
  /** Turned down, or already started or seen. Asking for watched titles brings back only the second kind. */
  const settled = new Set([...said.rejected, ...(opts.request.includeWatched ? [] : watched)]);
  const profile = toScoringProfile(state, now, vectors);
  const coldStart = profile.overallConfidence < COLD_START;
  const { refresh: _r, anchors = [], ...identity } = opts;
  const requestKey = sha256(JSON.stringify([identity, anchors.map((a) => String(a._id)), version, configVersion]));

  if (!opts.refresh && opts.source !== 'assistant') {
    const ttl = opts.source === 'similar' ? 6 * 3_600_000 : 30 * 60_000;
    const recent = await RecommendationHistory.findOne({ userId, requestKey, createdAt: { $gte: new Date(now - ttl) } }).sort({ createdAt: -1 }).lean<RecommendationHistoryDoc>();
    // A list made earlier may hold a title watched or turned down since. It goes, and once too few are left a new list is made.
    const still = recent?.items.filter((i) => !settled.has(String(i.mediaId)) && !said.cooldown.has(String(i.mediaId))) ?? [];
    if (recent && still.length >= recent.items.length * WORTH_KEEPING) {
      const items = (await hydrate(userId, { ...recent, items: still })).map((r, i) => ({ ...r, rank: i + 1 }));
      return { reply: null, set: { id: String(recent._id), items, profileVersion: version, coldStart, diagnostics: recent.diagnostics } };
    }
  }

  const [refs, found, saved, shown, stats, ranker] = await Promise.all([
    generateCandidates(profile, said.polarity, opts, settled),
    liveCandidates(profile, said.polarity, opts, now),
    // The watchlist already holds these, so a place in a new list is better spent on something else.
    opts.mode === 'feed' ? Watchlist.find({ userId }).select('mediaId').lean() : [],
    exposure(userId),
    explorationStats(userId),
    ModelConfig.findOne({ configKey: rankerKey(userId), isActive: true }).lean<ModelConfigDoc>(),
  ]);
  let live = await notStored(found, refs);
  const recent = [...said.polarity.keys()].slice(-MAX_RATED);
  const ratedRefs = new Map<string, { mediaType: MediaType; sources: string[] }>();
  const ratedRows = await WatchHistory.find({ userId, mediaId: { $in: recent } }).select('mediaId mediaType').lean();
  ratedRows.forEach((r) => ratedRefs.set(String(r.mediaId), { mediaType: r.mediaType, sources: [] }));

  const [media, ratedMedia, commonVector, allVectors] = await Promise.all([loadMedia(refs), loadMedia(ratedRefs), vectorCache.mean(), vectorsFor([...refs.keys(), ...ratedRefs.keys(), ...anchors.map((a) => String(a._id))])]);
  const usable = (cs: EngineCandidate[]) => (opts.hiddenGems ? cs.filter((c) => c.popularity < 0.6 && c.hasRatings) : cs);
  const candidates = usable([...media].map(([id, m]) => toCandidate(m, allVectors.get(id), refs.get(id)!.sources)));
  const rated: RatedTitle[] = [...ratedMedia]
    .map(([id, m]) => ({ candidate: toCandidate(m, allVectors.get(id), []), polarity: said.polarity.get(id) ?? 0, weight: said.weight.get(id) ?? 1 }))
    .sort((a, b) => Math.abs(b.polarity) - Math.abs(a.polarity) || (a.candidate.id < b.candidate.id ? -1 : 1));
  const enjoyment = fitEnjoyment(rated, commonVector ?? undefined);

  const context: ScoringContext = {
    profile,
    request: opts.request,
    anchors: anchors.map((a) => toCandidate(a, allVectors.get(String(a._id)), [])),
    rated,
    enjoyment,
    ...(commonVector && { commonVector }),
    shownBefore: shown.shown,
    ...(opts.subjectVector && { subjectVector: opts.subjectVector }),
    mode: opts.mode,
  };
  const filters = (skipLatest: boolean): FilterSets => ({
    watched,
    rejected: said.rejected,
    // A direct request may bring back something passed over in the feed.
    cooldown: new Set([...said.cooldown, ...saved.map((s) => String(s.mediaId)), ...(opts.mode === 'feed' ? shown.ignored : []), ...(skipLatest ? shown.latest(opts.source) : [])]),
    anchors: new Set(anchors.map((a) => String(a._id))),
  });
  const run = (skipLatest: boolean, from = candidates, k = opts.limit) =>
    runPipeline({
      candidates: from,
      context,
      filters: filters(skipLatest),
      config,
      k,
      ...(opts.diversity !== undefined && { diversity: opts.diversity }),
      exploreRatio: clamp(opts.exploreRatio ?? 0.15, 0, 0.5),
      bucketStats: stats,
      ranker: (ranker?.config as LearnedRanker | undefined) ?? null,
      rng: mulberry32(seedFrom(`${userId}:${version}:${new Date(now).toISOString().slice(0, 10)}:${opts.refresh ? now : ''}`)),
    });
  if (live.length) {
    const { countries, runtimeMax } = opts.request;
    // A first look on what a listing says. TMDB already applied the country and length asked for, which a listing leaves out.
    const listed = live.map((l) => {
      const c = toCandidate(asMedia(l.title), undefined, l.sources);
      return { ...c, countries: c.countries.length ? c.countries : countries, runtimeMinutes: c.runtimeMinutes ?? runtimeMax };
    });
    const promising = new Set(run(opts.refresh ?? false, usable(listed), Math.min(MAX_DETAILED, opts.limit * 2 + 6)).items.map((r) => r.candidate.id));
    const chosen = live.filter((_, i) => promising.has(listed[i]!.id));
    // Then the real comparison, on full details, beside everything from the catalogue.
    const details = await detailsLive(chosen.map((l) => ({ mediaType: l.title.mediaType, tmdbId: l.title.externalIds.tmdbId! })));
    const sourcesOf = new Map(chosen.map((l) => [`${l.title.mediaType}:${l.title.externalIds.tmdbId}`, l.sources]));
    const late: Refs = new Map();
    live = await notStored(details.map((title) => ({ title, sources: sourcesOf.get(`${title.mediaType}:${title.externalIds.tmdbId}`) ?? [] })), late);
    // Full details can reveal that a title is stored under another id. The stored one knows whether it was watched.
    const more = new Map([...late].filter(([id]) => !media.has(id)));
    if (more.size) {
      const vectors = await vectorsFor([...more.keys()]);
      for (const [id, m] of await loadMedia(more)) {
        media.set(id, m);
        candidates.push(...usable([toCandidate(m, vectors.get(id), more.get(id)!.sources)]));
      }
    }
    for (const l of live) {
      const m = asMedia(l.title);
      media.set(String(m._id), m);
      candidates.push(...usable([toCandidate(m, undefined, l.sources)]));
    }
  }
  let result = run(opts.refresh ?? false);
  // With a small catalogue, repeating titles beats an empty page.
  if (opts.refresh && result.items.length < opts.limit) result = run(false);

  // Only what is about to be shown is written down, and it is forgotten again if nobody uses it.
  const picked = new Set(result.items.map((r) => r.candidate.id));
  if (opts.save !== false) {
    const { saved: stored } = await upsertMany(live.filter((l) => picked.has(String(asMedia(l.title)._id))).map((l) => l.title), true);
    stored.forEach((m) => media.set(String(m._id), m));
  }

  const explained = explainList(result.items, profile, enjoyment.because, opts.request, anchors);
  let reply: string | null = null;
  if (opts.explainWithAi && result.items.length) {
    // Each title goes with what the viewer said about the ones that raised its score, in their own words where there are any.
    const about = new Map((await loadOpinions(userId)).map((o) => [o.mediaId, o]));
    const ai = await llmExplanations({
      items: result.items.map((r) => {
        const fallback = explained.get(r.candidate.id)!;
        return { ranked: r, media: media.get(r.candidate.id)!, fallback, because: (fallback.basedOn ?? []).flatMap((t) => about.get(t.mediaId) ?? []) };
      }),
      query: opts.query ?? null,
    });
    reply = ai.reply;
    // The AI words the reason. What it was based on comes from the score, not from the AI.
    ai.items.forEach((e, id) => {
      const basedOn = explained.get(id)?.basedOn;
      explained.set(id, { ...e, ...(basedOn && { basedOn }) });
    });
  }

  const diagnostics = { candidates: result.candidates, dropped: result.dropped, semantic: allVectors.size > 0 && Boolean(profile.positiveVector ?? opts.subjectVector ?? context.anchors.find((a) => a.vector)), learnedRanker: ranker !== null };
  if (opts.save === false) {
    const items = result.items.map((r, i): RecommendationDto => ({
      rank: i + 1,
      media: toCard(media.get(r.candidate.id)!),
      score: r.score,
      scoreBreakdown: r.breakdown,
      exploration: r.exploration,
      confidence: confidenceOf(r, profile),
      explanation: explained.get(r.candidate.id)!,
    }));
    return { reply, set: { id: null, items, profileVersion: version, coldStart, diagnostics } };
  }
  if (!result.items.length) return { reply, set: { id: null, items: [], profileVersion: version, coldStart, diagnostics } };

  const slate = (
    await RecommendationHistory.create({
      userId,
      source: opts.source,
      conversationId: opts.conversationId ?? null,
      requestKey,
      requestContext: { request: opts.request, query: opts.query ?? null, anchors: anchors.map((a) => a.title) },
      diagnostics,
      profileVersion: version,
      scoringConfigVersion: configVersion,
      items: result.items.map((r, i) => ({
        rank: i + 1,
        mediaType: r.candidate.mediaType,
        mediaId: r.candidate.id,
        title: r.candidate.title,
        finalScore: r.score,
        scoreBreakdown: r.breakdown,
        diversityPenalty: r.diversityPenalty,
        explorationBucket: r.exploration ? r.bucket : null,
        confidence: confidenceOf(r, profile),
        explanation: explained.get(r.candidate.id)!,
        outcome: 'shown',
      })),
    })
  ).toObject<RecommendationHistoryDoc>();
  return { reply, set: { id: String(slate._id), items: await hydrate(userId, slate, media), profileVersion: version, coldStart, diagnostics } };
}

/** Titles offered on three separate days and never touched, for the weak "ignored" signal. */
export const ignoredTitles = async (userId: string) => (await exposure(userId)).ignored;
