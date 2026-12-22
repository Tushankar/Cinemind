import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { IngestionJob, runNextJob } from '../../src/jobs/runner.js';
import { Movie } from '../../src/modules/catalogue/models.js';
import { embedTitles } from '../../src/modules/embeddings/service.js';
import { Embedding } from '../../src/modules/embeddings/store.js';
import { AiUsage, costOf } from '../../src/modules/embeddings/usage.js';
import { fromPassingId, passingId } from '../../src/modules/ingestion/passing.js';
import { forgetPassing } from '../../src/modules/ingestion/service.js';
import { emptyRequest } from '../../src/modules/recommendations/engine/types.js';
import { forgetLiveAnswers, planQueries } from '../../src/modules/recommendations/live.js';
import type { AiUsageDto, MediaCard, RecommendationSetDto } from '../../src/shared/contracts.js';
import { addTitle, Client, key, startHarness, type Harness } from '../helpers/app.js';
import { scoringProfile } from '../helpers/factories.js';

/** Titles are asked of TMDB as they are needed, and only the ones somebody uses are kept. */
let h: Harness;
let me: Client;
beforeAll(async () => void (h = await startHarness('livetitles')));
afterAll(() => h.stop());
beforeEach(async () => {
  await h.reset();
  forgetLiveAnswers();
  h.setEnv({ TMDB_API_READ_ACCESS_TOKEN: 'stub' });
  me = await new Client(h.app).register();
});

const DAY = 86_400_000;
const THRILLER = 53;
const film = (id: number, over: object = {}) => ({ id, title: `Outside ${id}`, original_title: `Outside ${id}`, release_date: '2012-05-02', original_language: 'en', genre_ids: [THRILLER], overview: 'A detective reopens an old case.', poster_path: `/p${id}.jpg`, vote_average: 8.4, vote_count: 3000, ...over });
/** A TMDB that knows these films, however it is asked. */
function tmdbKnows(films: ReturnType<typeof film>[]) {
  h.outside.tmdb = (path) => {
    const id = /^\/movie\/(\d+)$/.exec(path)?.[1];
    if (id) {
      const f = films.find((x) => x.id === Number(id));
      return f && { ...f, genre_ids: undefined, genres: [{ id: THRILLER, name: 'Thriller' }], runtime: 110, origin_country: ['US'], keywords: { keywords: [{ id: 1, name: 'detective' }] }, external_ids: {} };
    }
    if (path === '/discover/movie' || path === '/search/movie') return { results: films };
    if (path === '/search/multi') return { results: films.map((f) => ({ ...f, media_type: 'movie' })) };
    return { results: [] };
  };
}
const target = (id: string) => ({ mediaType: 'movie', mediaId: id });
const tell = (id: string, eventType: string, extra: object = {}) => me.post('/feedback', { idempotencyKey: key(), eventType, target: target(id), ...extra }).expect(201);
const forYou = async (q = '') => (await me.get(`/recommendations/for-you?mediaType=movie&exploreRatio=0&refresh=true${q}`).expect(200)).body.data as RecommendationSetDto;
const search = async (q: string) => (await me.get(`/search?q=${encodeURIComponent(q)}&wide=true`).expect(200)).body.data.items as MediaCard[];
const inDays = (n: number) => new Date(Date.now() + n * DAY);

describe('ids of titles that may not be stored', () => {
  it('can be read back, and are never mistaken for ordinary ids', () => {
    expect(fromPassingId(String(passingId('movie', 137113)))).toEqual({ mediaType: 'movie', tmdbId: 137113 });
    expect(fromPassingId(String(passingId('series', 1396)))).toEqual({ mediaType: 'series', tmdbId: 1396 });
    expect(fromPassingId('6b2a635a2d7c1f75698d9ade')).toBeNull();
  });
});

describe('search', () => {
  it('finds a film that is not in the catalogue while the viewer types, asking TMDB only', async () => {
    tmdbKnows([film(137113, { title: 'Edge of Tomorrow' })]);
    expect((await search('edge of tom')).map((m) => m.title)).toEqual(['Edge of Tomorrow']);
    expect(new Set(h.outside.sent.map((s) => s.to))).toEqual(new Set(['tmdb']));
  });

  it('forgets what nobody used after three days, keeps what somebody did, and old links still open', async () => {
    tmdbKnows([film(1, { title: 'Looked at' }), film(2, { title: 'Loved' })]);
    const found = await search('anything');
    const [looked, loved] = ['Looked at', 'Loved'].map((t) => found.find((m) => m.title === t)!.id) as [string, string];
    await tell(loved, 'like');
    expect(await forgetPassing(inDays(2))).toEqual({ kept: 0, removed: 0 });
    expect((await forgetPassing(inDays(4))).removed).toBe(1);
    expect((await Movie.find().lean()).map((m) => m.title)).toEqual(['Loved']);
    expect((await me.get(`/movies/${looked}`).expect(200)).body.data).toMatchObject({ id: looked, title: 'Looked at' });
  });
});

describe('recommendations', () => {
  it('come from outside the catalogue, and only the ones shown are written down', async () => {
    tmdbKnows(Array.from({ length: 60 }, (_, i) => film(100 + i)));
    const s = await forYou('&limit=10');
    expect(s.items).toHaveLength(10);
    expect(s.items.every((i) => fromPassingId(i.media.id))).toBe(true);
    expect(await Movie.countDocuments()).toBe(10);
    expect(await Movie.countDocuments({ passingSince: null })).toBe(0);
  });

  it('never include one that was watched or turned down, even after its record is gone', async () => {
    tmdbKnows([1, 2, 3, 4, 5].map((id) => film(id)));
    const id = (n: number) => String(passingId('movie', n));
    await tell(id(1), 'rating', { rating: 9 });
    await tell(id(2), 'rejected', { reasons: ['too_slow'] });
    await Movie.deleteMany({});
    const shown = (await forYou()).items.map((i) => i.media.id).sort();
    expect(shown).toEqual([3, 4, 5].map(id));
  });

  it('are the same titles after a reload when their records are gone', async () => {
    tmdbKnows([1, 2, 3, 4].map((n) => film(n)));
    const read = async () => ((await me.get('/recommendations/for-you?mediaType=movie').expect(200)).body.data as RecommendationSetDto).items.map((i) => i.media.id);
    const first = await read();
    await Movie.deleteMany({});
    expect(first).toHaveLength(4);
    expect(await read()).toEqual(first);
  });

  it('fall back to the catalogue when TMDB is down', async () => {
    h.outside.tmdb = () => undefined;
    await addTitle({ title: 'Saved', score: 80 });
    expect((await forYou()).items.map((i) => i.media.title)).toEqual(['Saved']);
  });

  it('are looked for within what the viewer hides', () => {
    const profile = scoringProfile();
    profile.preferences.genre.horror = { affinity: 0.9, confidence: 0.9 };
    profile.preferences.genre.thriller = { affinity: 0.8, confidence: 0.9 };
    profile.preferences.language.ko = { affinity: 0.9, confidence: 0.9 };
    const plan = planQueries({ profile, request: emptyRequest(), hidden: { genres: ['horror'], languages: ['ko'], countries: [] }, mediaTypes: ['movie'], gemsOnly: false, turn: 0 });
    expect(plan.length).toBeGreaterThan(2);
    for (const [, q] of plan) {
      expect(q.genres).not.toContain('horror');
      expect(q.withoutGenres).toContain('horror');
      expect(q.language).not.toBe('ko');
    }
  });
});

describe('what live titles cost', () => {
  const embeddings = () => h.outside.sent.filter((s) => s.to === 'openai').length;

  it('is nothing for searching, looking and being recommended', async () => {
    h.setEnv({ TMDB_API_READ_ACCESS_TOKEN: 'stub', OPENAI_API_KEY: 'stub' });
    tmdbKnows(Array.from({ length: 30 }, (_, i) => film(100 + i)));
    const [first] = await search('outside');
    await forYou();
    await me.get(`/movies/${first!.id}`).expect(200);
    while (await runNextJob(IngestionJob));
    expect(embeddings()).toBe(0);
  });

  it('is one story lookup for a title the viewer reacts to, so its story can teach the profile', async () => {
    tmdbKnows([film(1), film(2)]);
    await tell(String(passingId('movie', 1)), 'like');
    const jobs = await IngestionJob.find({ jobType: 'enrich_title' }).lean();
    expect(jobs.map((j) => j.payload.id)).toEqual([String(passingId('movie', 1))]);
    expect((await Movie.findById(passingId('movie', 1)).lean())!.passingSince).toBeNull();
  });
});

describe('the AI bill', () => {
  it('counts every call, at the listed prices', async () => {
    h.setEnv({ OPENAI_API_KEY: 'stub' });
    await embedTitles([await addTitle({ title: 'Counted' })]);
    expect(await Embedding.countDocuments({ entityType: 'movie' })).toBe(1);
    const report = (await me.get('/admin/ai-usage').expect(200)).body.data as AiUsageDto;
    expect(report.rows).toMatchObject([{ purpose: 'embeddings', model: 'text-embedding-3-large', calls: 1, inputTokens: 1 }]);
    expect(costOf('gpt-5.4-mini', 1_000_000, 0, 1_000_000)).toBeCloseTo(5.25);
    expect(costOf('gpt-5.4-mini', 1_000_000, 1_000_000, 0)).toBeCloseTo(0.075);
    expect(costOf('some new model', 1_000_000, 0, 0)).toBe(5);
  });

  it('stops the assistant for the day once the limit is reached, and nothing else', async () => {
    h.setEnv({ OPENAI_API_KEY: 'stub', AI_DAILY_BUDGET_USD: '0.5' });
    await addTitle({ title: 'Still here', score: 80 });
    await AiUsage.create({ day: new Date().toISOString().slice(0, 10), purpose: 'viewing_request', model: 'gpt-5.4-mini', calls: 1, costUsd: 0.5 });
    const id = (await me.post('/assistant/conversations').expect(201)).body.data.id as string;
    const res = await me.post(`/assistant/conversations/${id}/messages`, { content: 'a thriller' }).expect(503);
    expect(res.body.error.message).toMatch(/allowance is used up/);
    expect(h.outside.sent).toEqual([]);
    expect((await forYou()).items.map((i) => i.media.title)).toEqual(['Still here']);
  });
});
