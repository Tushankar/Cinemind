import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { IngestionJob, LearningJob, runNextJob } from '../../src/jobs/runner.js';
import { mediaModel, Movie } from '../../src/modules/catalogue/models.js';
import { Embedding } from '../../src/modules/embeddings/store.js';
import { FeedbackEvent } from '../../src/modules/feedback/model.js';
import { upsertTitle } from '../../src/modules/ingestion/service.js';
import { TasteProfile, TasteSnapshot } from '../../src/modules/taste-profile/model.js';
import type { FeedbackResultDto, PreferenceDto, TasteProfileDto } from '../../src/shared/contracts.js';
import { addTitle, Client, key, startHarness, type Harness } from '../helpers/app.js';

let h: Harness;
let me: Client;
beforeAll(async () => void (h = await startHarness('learning')));
afterAll(() => h.stop());
beforeEach(async () => {
  await h.reset();
  me = await new Client(h.app).register();
});

const target = (m: { id: string; mediaType: string }) => ({ mediaType: m.mediaType, mediaId: m.id });
const rate = async (m: { id: string; mediaType: string }, rating: number) => (await me.post('/feedback', { idempotencyKey: key(), eventType: 'rating', target: target(m), rating }).expect(201)).body.data as FeedbackResultDto;
const profile = async () => (await me.get('/taste/profile').expect(200)).body.data as TasteProfileDto;
const pref = (p: TasteProfileDto, group: string, k: string): PreferenceDto | undefined => p.preferences.find((x) => x.group === group && x.key === k);
/** Everything learned. Rounded, because confidence decays by a hair between two reads. */
const learned = (p: TasteProfileDto) => p.preferences.map((x) => [x.group, x.key, x.affinity.toFixed(4), x.confidence.toFixed(4)]).sort();

describe('the feedback loop', () => {
  it('turns a rating into a visible, explained change', async () => {
    const m = await addTitle({ title: 'The Invisible Guest', genres: ['thriller', 'mystery'], keywords: ['twist ending'], country: 'ES', language: 'es' });
    const result = await rate(m, 9);
    expect(result).toMatchObject({ duplicate: false, profileVersion: 1 });
    expect(result.summary).toContain('The Invisible Guest');
    expect(result.changes.length).toBeGreaterThan(0);
    const p = await profile();
    expect(pref(p, 'genre', 'thriller')!.affinity).toBeGreaterThan(0);
    expect(pref(p, 'trait', 'plot_twists')!.affinity).toBeGreaterThan(0);
    expect(p.preferences.every((x) => x.confidence < 0.35)).toBe(true);
    const log = await me.get('/taste/history').expect(200);
    expect(log.body.data[0]).toMatchObject({ version: 1, triggerType: 'feedback' });
    const detail = await me.get(`/movies/${m.id}`).expect(200);
    expect(detail.body.data.user).toMatchObject({ rating: 9, watchStatus: 'completed' });
  });

  it('counts a retried request once, even when the copies arrive together', async () => {
    const m = await addTitle();
    const body = { idempotencyKey: key(), eventType: 'rating', target: target(m), rating: 8 };
    const results = await Promise.all(Array.from({ length: 6 }, () => me.post('/feedback', body)));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 200 && r.body.data.duplicate)).toHaveLength(5);
    expect(await FeedbackEvent.countDocuments()).toBe(1);
    expect((await profile()).version).toBe(1);
  });

  it('gives a changed rating the same profile as if it had been that from the start', async () => {
    const m = await addTitle({ genres: ['horror'] });
    await rate(m, 9);
    await rate(m, 2);
    const corrected = await profile();
    expect(pref(corrected, 'genre', 'horror')!.affinity).toBeLessThan(0);
    expect(await FeedbackEvent.countDocuments()).toBe(2); // append-only: the first rating is still there

    await FeedbackEvent.deleteMany({});
    await TasteProfile.deleteMany({});
    await TasteSnapshot.deleteMany({});
    await rate(m, 2);
    const direct = await profile();
    expect(learned(corrected)).toEqual(learned(direct));
  });

  it('withdrawing feedback removes what it taught', async () => {
    const m = await addTitle({ genres: ['horror'] });
    await rate(m, 9);
    await me.delete(`/feedback/movie/${m.id}/rating`).expect(200);
    expect(pref(await profile(), 'genre', 'horror')?.affinity ?? 0).toBe(0);
    expect((await me.get(`/movies/${m.id}`)).body.data.user).toMatchObject({ rating: null, watchStatus: null });
    await me.delete(`/feedback/movie/${m.id}/rating`).expect(404);
  });

  it('keeps every concurrent event', async () => {
    const titles = await Promise.all(Array.from({ length: 12 }, () => addTitle({ genres: ['crime'] })));
    const results = await Promise.all(titles.map((m) => rate(m, 9)));
    expect(new Set(results.map((r) => r.profileVersion)).size).toBe(12);
    const p = await profile();
    expect(p.version).toBe(12);
    expect(p.stats.ratings).toBe(12);
    expect(await FeedbackEvent.countDocuments({ 'processing.state': 'processed' })).toBe(12);
  });

  it('recovers an event that was stored but never learned from', async () => {
    const m = await addTitle({ genres: ['war'] });
    await rate(m, 9);
    const before = learned(await profile());
    await TasteProfile.deleteMany({});
    await FeedbackEvent.collection.updateMany({}, { $set: { 'processing.state': 'pending', createdAt: new Date(Date.now() - 120_000) } });
    const { enqueue } = await import('../../src/jobs/runner.js');
    await enqueue('recover_pending_events', {});
    expect((await runNextJob(LearningJob))!.status).toBe('succeeded');
    expect(learned(await profile())).toEqual(before);
  });
});

describe('explicit control', () => {
  it('never moves a locked preference', async () => {
    await me.patch('/taste/profile', { idempotencyKey: key(), set: [{ group: 'genre', key: 'horror', affinity: -0.8, locked: true }] }).expect(200);
    for (let i = 0; i < 4; i++) await rate(await addTitle({ genres: ['horror'] }), 10);
    expect(pref(await profile(), 'genre', 'horror')).toMatchObject({ affinity: -0.8, locked: true });
  });

  it('keeps a mood out of long-term taste', async () => {
    const before = learned(await profile());
    const res = await me.post('/taste/mood', { text: 'something calm', pacing: 'slow_burn', hours: 3 }).expect(200);
    expect(res.body.data.mood).toMatchObject({ text: 'something calm', pacing: 'slow_burn' });
    expect(learned(await profile())).toEqual(before);
    expect(await FeedbackEvent.countDocuments()).toBe(0);
  });

  it('completes onboarding safely when the request is repeated', async () => {
    const [a, b] = [await addTitle({ genres: ['thriller'] }), await addTitle({ genres: ['romance'] })];
    const body = { idempotencyKey: key(), liked: [target(a)], disliked: [target(b)], genres: ['mystery'], pacing: 'fast_paced', languages: ['ko'], exclusions: { genres: ['horror'] } };
    const first = (await me.post('/onboarding/complete', body).expect(200)).body.data as TasteProfileDto;
    const again = (await me.post('/onboarding/complete', body).expect(200)).body.data as TasteProfileDto;
    expect(again.version).toBe(first.version);
    expect(learned(again)).toEqual(learned(first));
    expect(pref(first, 'genre', 'thriller')!.affinity).toBeGreaterThan(0);
    expect(pref(first, 'genre', 'romance')!.affinity).toBeLessThan(0);
    expect(first.exclusions.genres).toEqual(['horror']);
    expect((await me.get('/auth/me')).body.data.onboardingStatus).toBe('completed');
  });

  it('refuses unknown titles, bad ratings and unsafe keys', async () => {
    const m = await addTitle();
    const base = { idempotencyKey: key(), eventType: 'rating', target: target(m) };
    await me.post('/feedback', { ...base, rating: 11 }).expect(400);
    await me.post('/feedback', { ...base, target: { mediaType: 'movie', mediaId: 'f'.repeat(24) }, rating: 5 }).expect(404);
    await me.patch('/taste/profile', { idempotencyKey: key(), set: [{ group: 'genre', key: '__proto__', affinity: 1 }] }).expect(400);
  });
});

describe('watchlist and history', () => {
  it('saves once, learns once, and clears the title when it is watched', async () => {
    const m = await addTitle({ title: 'Saved Film' });
    await me.post('/watchlist', target(m)).expect(201);
    await me.post('/watchlist', { ...target(m), priority: 'high' }).expect(200);
    expect(await FeedbackEvent.countDocuments({ eventType: 'saved' })).toBe(1);
    expect((await me.get('/watchlist')).body.data).toMatchObject([{ priority: 'high', media: { title: 'Saved Film' } }]);
    await me.post('/history', { ...target(m), idempotencyKey: key(), status: 'completed' }).expect(201);
    expect((await me.get('/watchlist')).body.data).toEqual([]);
    await me.post('/history', { ...target(m), idempotencyKey: key(), status: 'completed' }).expect(201);
    expect((await me.get('/history')).body.data).toMatchObject([{ status: 'rewatched', watchCount: 2 }]);
  });

  it('can put a removed title back as it was, which is what Undo does', async () => {
    const m = await addTitle({ genres: ['horror'] });
    const log = () => me.post('/history', { ...target(m), idempotencyKey: key(), status: 'completed' }).expect(201);
    const like = () => me.post('/feedback', { idempotencyKey: key(), eventType: 'like', target: target(m) }).expect(201);
    const state = async () => (await me.get(`/movies/${m.id}`)).body.data.user;
    await me.post('/watchlist', target(m)).expect(201);
    await log();
    await log();
    await rate(m, 9);
    await like();
    await me.post('/watchlist', target(m)).expect(201);
    const [before, taught] = [await state(), learned(await profile())];
    expect(before).toMatchObject({ watchStatus: 'rewatched', rating: 9, reaction: 'like', inWatchlist: true });

    await me.delete(`/history/movie/${m.id}`).expect(200);
    expect(await state()).toMatchObject({ watchStatus: null, rating: null, reaction: null });

    // The same requests, in the same order, as restore() in frontend/lib/actions.ts.
    await log();
    await log();
    await rate(m, 9);
    await like();
    await me.post('/watchlist', target(m)).expect(201);
    expect(await state()).toEqual(before);
    expect(learned(await profile())).toEqual(taught);
  });

  it('keeps one account out of another', async () => {
    h.setEnv({ ALLOW_PUBLIC_REGISTRATION: 'true' });
    const other = await new Client(h.app).register('other@example.org');
    const m = await addTitle();
    const { eventId } = await rate(m, 9);
    await me.post('/watchlist', target(m));
    for (const path of ['/watchlist', '/history', '/feedback', '/taste/history', '/recommendations/history']) expect((await other.get(path).expect(200)).body.data).toEqual([]);
    await other.post('/feedback', { idempotencyKey: key(), eventType: 'correction', supersedesEventId: eventId, rating: 1 }).expect(404);
    expect((await other.get(`/movies/${m.id}`)).body.data.user.rating).toBeNull();
  });
});

describe('written feedback', () => {
  it('learns from the note through a background job, sending only permitted text', async () => {
    h.setEnv({ OPENAI_API_KEY: 'stub' });
    h.outside.ai.feedback_traits = () => ({ sentiments: [{ group: 'pacing', key: 'slow_burn', polarity: -0.9, confidence: 0.9 }, { group: 'trait', key: 'made_up', polarity: 1, confidence: 1 }] });
    const m = await addTitle({ title: 'Slow One' });
    await me.post('/feedback', { idempotencyKey: key(), eventType: 'written_feedback', target: target(m), text: 'Far too slow for me.' }).expect(201);
    expect((await runNextJob(LearningJob))!.status).toBe('succeeded');
    const p = await profile();
    expect(pref(p, 'pacing', 'slow_burn')!.affinity).toBeLessThan(0);
    expect(p.preferences.some((x) => x.key === 'made_up')).toBe(false);
    expect(h.outside.sent.map((s) => s.body).join()).not.toMatch(/owner@example\.org/);
  });
});

describe('jobs', () => {
  it('embeds titles, skips unchanged ones, and never sends TMDB text', async () => {
    h.setEnv({ OPENAI_API_KEY: 'stub' });
    const open = await addTitle({ overview: 'A lighthouse keeper finds a sealed letter that was written by his own hand twenty years later.' });
    await upsertTitle({ source: 'tmdb', mediaType: 'movie', externalIds: { tmdbId: 55 }, fields: { title: 'Closed Film', overview: 'PROPRIETARY SUMMARY' }, genres: [], keywords: [], ratings: {}, isAdult: false, detailLevel: 'full' });
    const { enqueue } = await import('../../src/jobs/runner.js');
    await enqueue('embed_titles', {}, { key: 'all' });
    await enqueue('embed_titles', {}, { key: 'all' }); // already queued
    expect(await IngestionJob.countDocuments()).toBe(1);
    expect((await runNextJob(IngestionJob))!.metrics).toMatchObject({ embedded: 1 });
    expect(await Embedding.countDocuments({ entityType: 'movie' })).toBe(1);
    expect(h.outside.sent.map((s) => s.body).join()).not.toContain('PROPRIETARY');
    await Movie.updateOne({ _id: open._id }, { $set: { 'embeddingStatus.state': 'pending' } });
    await enqueue('embed_titles', {}, { key: 'all' });
    expect((await runNextJob(IngestionJob))!.metrics).toMatchObject({ embedded: 0, unchanged: 1 });
  });

  it('retries with a delay, then sets the job aside', async () => {
    h.setEnv({ OPENAI_API_KEY: 'stub', OPENAI_BASE_URL: 'http://127.0.0.1:1' });
    await addTitle();
    const { enqueue } = await import('../../src/jobs/runner.js');
    const job = await enqueue('embed_titles', {}, { key: 'all' });
    await IngestionJob.updateOne({ _id: job._id }, { $set: { attempts: 2 } });
    const retried = (await runNextJob(IngestionJob))!;
    expect(retried).toMatchObject({ status: 'queued', attempts: 3 });
    expect(retried.runAfter.getTime()).toBeGreaterThan(Date.now());
    await IngestionJob.updateOne({ _id: job._id }, { $set: { runAfter: new Date(0) } });
    const dead = (await runNextJob(IngestionJob))!;
    expect(dead.status).toBe('dead_letter');
    expect(dead.lastError).not.toContain('stub');
  }, 30_000);
});

describe('saving titles', () => {
  it('stores one record when the same title arrives many times at once', async () => {
    const make = (source: 'wikimedia' | 'tmdb') => ({ source, mediaType: 'movie' as const, externalIds: { imdbId: 'tt777', ...(source === 'tmdb' ? { tmdbId: 9 } : { wikidataId: 'Q9' }) }, fields: { title: 'Same Film', ...(source === 'tmdb' ? { posterPath: '/a.jpg' } : { runtimeMinutes: 90 }) }, genres: [], keywords: [], ratings: {}, isAdult: false, detailLevel: 'full' as const });
    await Promise.all(Array.from({ length: 8 }, (_, i) => upsertTitle(make(i % 2 ? 'tmdb' : 'wikimedia'))));
    const docs = await mediaModel('movie').find().lean();
    expect(docs).toHaveLength(1);
    expect(docs[0]).toMatchObject({ runtimeMinutes: 90, posterPath: '/a.jpg', externalIds: { tmdbId: 9, wikidataId: 'Q9', imdbId: 'tt777' } });
  });
});
