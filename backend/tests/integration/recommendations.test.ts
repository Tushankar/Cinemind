import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { embedTitles } from '../../src/modules/embeddings/service.js';
import { RecommendationHistory } from '../../src/modules/recommendations/model.js';
import type { AnalyticsDto, AssistantMessageDto, RecommendationSetDto } from '../../src/shared/contracts.js';
import { addTitle, Client, key, startHarness, type Harness } from '../helpers/app.js';

let h: Harness;
let me: Client;
beforeAll(async () => void (h = await startHarness('recs')));
afterAll(() => h.stop());
beforeEach(async () => {
  await h.reset();
  me = await new Client(h.app).register();
});

const target = (m: { id: string; mediaType: string }) => ({ mediaType: m.mediaType, mediaId: m.id });
const rate = (m: { id: string; mediaType: string }, rating: number) => me.post('/feedback', { idempotencyKey: key(), eventType: 'rating', target: target(m), rating }).expect(201);
const forYou = async (query = 'exploreRatio=0&refresh=true') => (await me.get(`/recommendations/for-you?${query}`).expect(200)).body.data as RecommendationSetDto;
const titles = (s: RecommendationSetDto) => s.items.map((i) => i.media.title);

/** Two clear clusters and a world of other titles. */
async function world() {
  const twisty = await Promise.all(Array.from({ length: 10 }, (_, i) => addTitle({ title: `Twisty ${i}`, genres: ['thriller', 'mystery'], keywords: ['twist ending', 'detective'], country: 'ES', language: 'es', year: 2008 + i, score: 74 })));
  const loveStories = await Promise.all(Array.from({ length: 10 }, (_, i) => addTitle({ title: `Love ${i}`, genres: ['romance'], keywords: ['wedding'], country: 'US', year: 2008 + i, score: 74 })));
  const others = await Promise.all(['KR', 'JP', 'IR', 'SE', 'BR', 'IN'].flatMap((country) => ['drama', 'comedy'].map((g) => addTitle({ title: `${country} ${g}`, genres: [g], country, score: 72 }))));
  return { twisty, loveStories, others };
}

describe('personalisation', () => {
  it('works for a new account and says so', async () => {
    await world();
    const s = await forYou();
    expect(s.coldStart).toBe(true);
    expect(s.items.length).toBeGreaterThan(8);
    expect(s.items.every((i) => i.explanation.text.length > 0 && i.confidence === 'low')).toBe(true);
  });

  it('gives opposite tastes opposite lists, without repeating what was watched', async () => {
    const { twisty, loveStories } = await world();
    h.setEnv({ ALLOW_PUBLIC_REGISTRATION: 'true' });
    const other = await new Client(h.app).register('other@example.org');
    for (const c of [me, other]) {
      const [good, bad] = c === me ? [twisty, loveStories] : [loveStories, twisty];
      for (const m of good.slice(0, 4)) await c.post('/feedback', { idempotencyKey: key(), eventType: 'rating', target: target(m), rating: 10 });
      for (const m of bad.slice(0, 3)) await c.post('/feedback', { idempotencyKey: key(), eventType: 'rating', target: target(m), rating: 2 });
    }
    const mine = titles(await forYou());
    const theirs = titles((await other.get('/recommendations/for-you?exploreRatio=0&refresh=true')).body.data);
    expect(mine.slice(0, 4).filter((t) => t.startsWith('Twisty')).length).toBeGreaterThanOrEqual(3);
    expect(theirs.slice(0, 4).filter((t) => t.startsWith('Love')).length).toBeGreaterThanOrEqual(3);
    expect(mine).not.toContain('Twisty 0');
    expect(mine).not.toContain('Love 0');
  });

  it('never breaks a hard rule, and still offers other cultures', async () => {
    const { twisty } = await world();
    for (const m of twisty.slice(0, 5)) await rate(m, 10);
    await me.patch('/taste/profile', { idempotencyKey: key(), exclusions: { genres: ['romance'], countries: ['JP'] } }).expect(200);
    const s = await forYou('exploreRatio=0.3&refresh=true&limit=15');
    expect(s.items.some((i) => i.media.genres.some((g) => g.slug === 'romance') || i.media.countries.includes('JP'))).toBe(false);
    expect(new Set(s.items.flatMap((i) => i.media.countries)).size).toBeGreaterThan(3);
    expect(s.items.some((i) => i.exploration)).toBe(true);
    // Hidden titles are left out while looking, so they never use up a place.
    expect(s.diagnostics.dropped.excluded_genre).toBeUndefined();
  });

  it('skips a rejected title, and a "not in the mood" title for now', async () => {
    const { twisty, others } = await world();
    await me.post('/feedback', { idempotencyKey: key(), eventType: 'rejected', target: target(twisty[0]!), reasonCodes: ['not_interested'] }).expect(201);
    await me.post('/feedback', { idempotencyKey: key(), eventType: 'rejected', target: target(others[0]!), reasonCodes: ['not_in_mood'] }).expect(201);
    const s = titles(await forYou('exploreRatio=0&refresh=true&limit=40'));
    expect(s).not.toContain(twisty[0]!.title);
    expect(s).not.toContain(others[0]!.title);
    const profile = (await me.get('/taste/profile')).body.data;
    expect(profile.preferences.some((p: { key: string }) => p.key === others[0]!.genres[0]!.slug)).toBe(false);
  });

  it('returns the same list on reload and records outcomes against it', async () => {
    const { twisty } = await world();
    const a = await forYou('exploreRatio=0');
    const b = await forYou('exploreRatio=0');
    expect(b.id).toBe(a.id);
    expect(await RecommendationHistory.countDocuments()).toBe(1);
    const shown = twisty.find((t) => titles(a).includes(t.title))!;
    await rate(shown, 9);
    const slate = await RecommendationHistory.findOne().lean();
    expect(slate!.items.find((i) => String(i.mediaId) === shown.id)!.outcome).toBe('liked');
    expect(titles(await forYou('exploreRatio=0'))).not.toContain(shown.title);
  });

  it('finds similar titles from the content, not from fame', async () => {
    h.setEnv({ OPENAI_API_KEY: 'stub' });
    const anchor = await addTitle({ title: 'Lighthouse', overview: 'A lighthouse keeper discovers sealed letters from drowned sailors during winter storms on the island.' });
    const near = await addTitle({ title: 'Harbour Letters', overview: 'Drowned sailors send sealed letters to the lighthouse keeper on an island battered by winter storms.', sitelinks: 1 });
    const famous = await addTitle({ title: 'Famous', overview: 'A stockbroker cheats investors across Manhattan before federal agents arrive with warrants.', sitelinks: 120, score: 95 });
    await embedTitles([anchor, near, famous]);
    const s = (await me.get(`/movies/${anchor.id}/similar`).expect(200)).body.data as RecommendationSetDto;
    expect(titles(s)[0]).toBe('Harbour Letters');
    expect(titles(s)).not.toContain('Lighthouse');
    expect(s.diagnostics.semantic).toBe(true);
  });

  it('says honestly when there is too little history to evaluate', async () => {
    expect((await me.get('/recommendations/evaluation').expect(200)).body.data).toMatchObject({ status: 'insufficient_data' });
    const a = (await me.get('/taste/analytics').expect(200)).body.data;
    expect(a.acceptance.rate).toBeNull();
  });

  it('names the titles behind each preference, and leaves out the ones rated in the middle', async () => {
    const rate = async (title: string, rating: number, genres: string[]) => {
      const m = await addTitle({ title, genres });
      await me.post('/feedback', { idempotencyKey: key(), eventType: 'rating', target: { mediaType: m.mediaType, mediaId: m.id }, rating }).expect(201);
    };
    await rate('Loved', 9, ['thriller']);
    await rate('Fine', 6, ['thriller']);
    await rate('Hated', 2, ['romance']);
    const { films } = (await me.get('/taste/analytics').expect(200)).body.data as AnalyticsDto;
    expect(films.map((f) => [f.title, f.liked])).toEqual([['Loved', true], ['Hated', false]]);
    expect(films[0]!.keys).toEqual(expect.arrayContaining(['genre:thriller', 'language:en', 'country:US']));
  });
});

describe('search and browsing', () => {
  it('finds titles by partial, accented and original names', async () => {
    await addTitle({ title: 'Amélie', genres: ['comedy'], country: 'FR', year: 2001 });
    await addTitle({ title: 'The Handmaiden', country: 'KR' });
    for (const q of ['amelie', 'Améli', 'handmaid']) expect((await me.get(`/search?q=${encodeURIComponent(q)}`).expect(200)).body.data.items).toHaveLength(1);
    expect((await me.get(`/search?q=${encodeURIComponent('.*')}`).expect(200)).body.data.items).toEqual([]);
    await me.get('/search?q=').expect(400);
  });

  it('asks outside sources only on submit, and keeps what they return', async () => {
    h.setEnv({ TMDB_API_READ_ACCESS_TOKEN: 'stub' });
    h.outside.tmdb = (path) => (path === '/search/multi' ? { results: [{ id: 42, media_type: 'movie', title: 'Memories of Murder', original_title: '살인의 추억', release_date: '2003-05-02', original_language: 'ko', genre_ids: [80, 53], overview: 'x', vote_average: 8, vote_count: 4000 }] } : undefined);
    expect((await me.get('/search?q=memories%20of%20murder')).body.data.items).toEqual([]);
    expect(h.outside.sent).toEqual([]);
    const live = (await me.get('/search?q=memories%20of%20murder&submit=true').expect(200)).body.data;
    expect(live).toMatchObject({ liveError: null, items: [{ title: 'Memories of Murder', year: 2003 }] });
    expect((await me.get(`/search?q=${encodeURIComponent('살인의')}`)).body.data.items).toHaveLength(1);
    expect(h.outside.sent.every((s) => !s.body.includes('owner'))).toBe(true);
  });

  it('explores with combined filters and pages', async () => {
    await world();
    const res = await me.get('/discover/explore?countries=ES&genres=thriller&yearFrom=2010&limit=3&sort=newest').expect(200);
    expect(res.body.meta).toMatchObject({ total: 8, page: 1, limit: 3 });
    expect(res.body.data.map((m: { year: number }) => m.year)).toEqual([2017, 2016, 2015]);
    expect((await me.get('/discover/facets').expect(200)).body.data.countries.length).toBeGreaterThan(5);
    expect((await me.get('/discover').expect(200)).body.data.length).toBeGreaterThan(0);
    await me.get('/discover/explore?countries=Spain').expect(400);
  });

  it('serves seasons from TMDB and explains when that is not configured', async () => {
    const show = await addTitle({ title: 'Signal', mediaType: 'series', country: 'KR' });
    expect((await me.get(`/series/${show.id}/seasons/1`).expect(503)).body.error.code).toBe('PROVIDER_KEY_MISSING');
    expect((await me.get(`/series/${'a'.repeat(24)}`).expect(404)).body.error.code).toBe('NOT_FOUND');
  });
});

describe('assistant', () => {
  const intent = (over: object = {}) => ({ kind: 'find_titles', remember: [], mediaTypes: [], genres: [], excludeGenres: [], places: [], yearFrom: null, yearTo: null, runtimeMax: null, pacing: null, traits: [], avoidTraits: [], anchors: [], includeWatched: false, subject: null, summary: 'A request', ...over });
  const start = async () => (await me.post('/assistant/conversations').expect(201)).body.data.id as string;
  const say = async (id: string, content: string) => (await me.post(`/assistant/conversations/${id}/messages`, { content }).expect(201)).body.data as AssistantMessageDto[];

  it('explains that it needs a key instead of pretending', async () => {
    const id = await start();
    const res = await me.post(`/assistant/conversations/${id}/messages`, { content: 'a thriller' }).expect(503);
    expect(res.body.error.code).toBe('PROVIDER_KEY_MISSING');
  });

  it('honours every constraint and recommends only real catalogue titles', async () => {
    h.setEnv({ OPENAI_API_KEY: 'stub' });
    const { twisty } = await world();
    await rate(twisty[0]!, 9);
    h.outside.ai.viewing_request = () => intent({ places: [{ about: 'country', code: 'es', stance: 'only' }], genres: ['Thriller', 'not a genre'], yearFrom: 2012 });
    h.outside.ai.recommendation_explanations = (input) => ({
      reply: 'Tense picks for tonight.',
      items: [
        ...(input.titles as { mediaId: string }[]).slice(0, 2).map((t, i) => ({ mediaId: t.mediaId, reason: i ? 'It scores 99 out of 100.' : 'A tightly wound mystery.', caveat: null })),
        { mediaId: 'invented', reason: 'A film that does not exist.', caveat: null },
      ],
    });
    const id = await start();
    const [, reply] = await say(id, 'Spanish thrillers since 2012');
    expect(reply!.content).toBe('Tense picks for tonight.');
    expect(reply!.intent).toMatchObject({ countries: ['ES'], genres: ['thriller'], yearFrom: 2012 });
    expect(reply!.recommendations.length).toBeGreaterThan(3);
    expect(reply!.recommendations.every((r) => r.media.title.startsWith('Twisty') && r.media.year! >= 2012)).toBe(true);
    const sources = reply!.recommendations.map((r) => r.explanation.source);
    expect(sources.filter((x) => x === 'llm')).toHaveLength(1); // the made-up score was rejected
    const reread = (await me.get(`/assistant/conversations/${id}`).expect(200)).body.data;
    expect(reread.messages).toHaveLength(2);
    expect(h.outside.sent.map((s) => s.body).join()).not.toMatch(/owner@example\.org/);
  });

  it('refines the running request and still answers when explanations fail', async () => {
    h.setEnv({ OPENAI_API_KEY: 'stub' });
    await world();
    const seen: unknown[] = [];
    h.outside.ai.viewing_request = (input) => (seen.push(input.current), intent({ genres: ['drama'], places: seen.length > 1 ? [{ about: 'country', code: 'KR', stance: 'only' }] : [] }));
    const id = await start();
    await say(id, 'a drama');
    const [, reply] = await say(id, 'Korean, actually');
    expect(seen[0]).toBeNull();
    expect(seen[1]).toMatchObject({ genres: ['drama'] });
    expect(reply!.recommendations.map((r) => r.media.title)).toEqual(['KR drama']);
    expect(reply!.recommendations[0]!.explanation.source).toBe('template');
  });

  it('admits when it cannot find the title someone mentions', async () => {
    h.setEnv({ OPENAI_API_KEY: 'stub' });
    await world();
    h.outside.ai.viewing_request = () => intent({ anchors: [{ title: 'Zzyzx Unknown', year: null }] });
    const [, reply] = await say(await start(), 'like Zzyzx Unknown');
    expect(reply!.content).toContain('could not find Zzyzx Unknown');
  });

  it('ranks by a subject that no filter can express', async () => {
    h.setEnv({ OPENAI_API_KEY: 'stub' });
    await world();
    const bees = await addTitle({ title: 'Hive', overview: 'Beekeepers defend their honey harvest while beekeepers across the valley quarrel about hives and honey.', sitelinks: 1 });
    await embedTitles([bees]);
    h.outside.ai.viewing_request = () => intent({ subject: 'beekeepers honey hives' });
    const [, reply] = await say(await start(), 'something about beekeepers');
    expect(reply!.recommendations[0]!.media.title).toBe('Hive');
  });

  it('stays on topic', async () => {
    h.setEnv({ OPENAI_API_KEY: 'stub' });
    h.outside.ai.viewing_request = () => intent({ kind: 'other' });
    const [, reply] = await say(await start(), 'write my homework');
    expect(reply).toMatchObject({ recommendations: [], intent: null });
  });
});
