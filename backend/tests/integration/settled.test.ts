import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { DiscoverSectionDto, MediaCardDto, RecommendationSetDto, TasteProfileDto } from '../../src/shared/contracts.js';
import { addTitle, Client, key, PASSWORD, startHarness, type Harness } from '../helpers/app.js';

let h: Harness;
let me: Client;
beforeAll(async () => void (h = await startHarness('settled')));
afterAll(() => h.stop());
beforeEach(async () => {
  await h.reset();
  me = await new Client(h.app).register();
});

type Title = { id: string; mediaType: string; title: string };
const target = (m: Title) => ({ mediaType: m.mediaType, mediaId: m.id });
const names = (xs: MediaCardDto[]) => xs.map((m) => m.title);
const watch = (m: Title, status = 'completed') => me.post('/history', { idempotencyKey: key(), ...target(m), status }).expect(201);
const pass = (m: Title, reason: string) => me.post('/feedback', { idempotencyKey: key(), eventType: 'rejected', target: target(m), reasonCodes: [reason] }).expect(201);
const explore = async (query = '') => names((await me.get(`/discover/explore?limit=40${query}`).expect(200)).body.data);
const discover = async () => ((await me.get('/discover').expect(200)).body.data as DiscoverSectionDto[]).flatMap((s) => names(s.items));
const forYou = async (query = '') => ((await me.get(`/recommendations/for-you?exploreRatio=0&limit=40${query}`).expect(200)).body.data as RecommendationSetDto).items.map((i) => i.media.title);
const similar = async (m: Title) => ((await me.get(`/movies/${m.id}/similar`).expect(200)).body.data as RecommendationSetDto).items.map((i) => i.media.title);

/** Enough well-reviewed thrillers from several countries to fill every row. */
type Shelf = [Title, Title, Title, Title, Title, ...Title[]];
const shelf = async () => (await Promise.all(Array.from({ length: 16 }, (_, i) => addTitle({ title: `Film ${i}`, genres: ['thriller'], country: ['ES', 'KR', 'FR', 'IN'][i % 4]!, language: ['es', 'ko', 'fr', 'hi'][i % 4]!, year: 2005 + i, score: 78 })))) as unknown as Shelf;

describe('titles the viewer is done with', () => {
  it('leave every place that suggests something', async () => {
    const [finished, started, gaveUp, turnedDown, open] = await shelf();
    await watch(finished);
    await watch(started, 'in_progress');
    await watch(gaveUp, 'abandoned');
    await pass(turnedDown, 'not_interested');
    for (const list of [await explore(), await discover(), await similar(open)]) {
      expect(list.length).toBeGreaterThan(3);
      for (const m of [finished, started, gaveUp, turnedDown]) expect(list).not.toContain(m.title);
    }
  });

  it('are not called watched when all the viewer said is "not for me", in setup or later', async () => {
    const [inSetup, later, loved, both] = await shelf();
    await me.post('/onboarding/complete', { idempotencyKey: key(), liked: [target(loved)], disliked: [target(inSetup)], genres: [], languages: [], traits: [], pacing: null, exclusions: { genres: [], languages: [] } }).expect(200);
    for (const m of [later, both]) await me.post('/feedback', { idempotencyKey: key(), eventType: 'dislike', target: target(m) }).expect(201);
    await watch(both);
    const list = async (query: string) => ((await me.get(`/history${query}`).expect(200)).body.data as { media: MediaCardDto }[]).map((h) => h.media.title).sort();
    expect(await list('')).toEqual([loved.title, both.title].sort());
    expect(await list('?rated=true')).toEqual([inSetup, later, loved, both].map((m) => m.title).sort());
    expect((await me.get(`/movies/${inSetup.id}`).expect(200)).body.data.user).toMatchObject({ watchStatus: null, reaction: 'dislike' });
    // Still never suggested, not even when watched titles are welcome.
    for (const shown of [await forYou(), await forYou('&includeWatched=true'), await explore(), await discover()]) for (const m of [inSetup, later]) expect(shown).not.toContain(m.title);
  });

  it('leave a list that was already made, the moment they are watched', async () => {
    const films = await shelf();
    const before = await forYou();
    const seen = films.find((f) => f.title === before[0])!;
    await watch(seen);
    const after = await forYou();
    expect(after).not.toContain(seen.title);
    expect(after.length).toBeGreaterThan(3);
  });

  it('leave the same list when they are only started, and the rest keep their places', async () => {
    const films = await shelf();
    const first = (await me.get('/recommendations/for-you?exploreRatio=0&limit=10').expect(200)).body.data as RecommendationSetDto;
    const started = films.find((f) => f.title === first.items[2]!.media.title)!;
    await watch(started, 'in_progress');
    const again = (await me.get('/recommendations/for-you?exploreRatio=0&limit=10').expect(200)).body.data as RecommendationSetDto;
    expect(again.id).toBe(first.id);
    expect(again.items.map((i) => i.media.id)).toEqual(first.items.map((i) => i.media.id).filter((id) => id !== started.id));
    expect(again.items.map((i) => i.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it('are joined by saved titles, which already have a place of their own', async () => {
    const films = await shelf();
    const [top] = await forYou();
    const saved = films.find((f) => f.title === top)!;
    await me.post('/watchlist', target(saved)).expect(201);
    expect(await forYou()).not.toContain(saved.title);
    // Browsing is not a suggestion, so it still shows there.
    expect(await explore()).toContain(saved.title);
  });

  it('come back when asked for, except the ones turned down', async () => {
    const [seen, no] = await shelf();
    await watch(seen);
    await pass(no, 'not_interested');
    const all = await explore('&includeWatched=true');
    expect(all).toContain(seen.title);
    expect(all).not.toContain(no.title);
    await me.patch('/auth/me', { excludeWatchedByDefault: false }).expect(200);
    expect(await explore()).toContain(seen.title);
    expect(await explore('&includeWatched=false')).not.toContain(seen.title);
  });

  it('do not include one that was only wrong for tonight', async () => {
    const [later] = await shelf();
    await pass(later, 'not_in_mood');
    expect(await explore()).toContain(later.title);
    expect(await forYou()).not.toContain(later.title);
  });

  it('are still found by name', async () => {
    const [seen] = await shelf();
    await watch(seen);
    expect(names((await me.get('/search?q=film%200').expect(200)).body.data.items)).toContain('Film 0');
  });
});

describe('hidden languages', () => {
  it('stay hidden until the viewer asks for one outright', async () => {
    h.setEnv({ OPENAI_API_KEY: 'stub' });
    await shelf();
    await me.patch('/taste/profile', { idempotencyKey: key(), exclusions: { languages: ['ko'] } }).expect(200);
    expect(await explore()).not.toContain('Film 1');
    const intent = { kind: 'find_titles', remember: [], mediaTypes: [], genres: [], excludeGenres: [], places: [{ about: 'country', code: 'KR', stance: 'only' }], yearFrom: null, yearTo: null, runtimeMax: null, pacing: null, traits: [], avoidTraits: [], anchors: [], includeWatched: false, subject: null, summary: 'Korean films' };
    h.outside.ai.viewing_request = () => intent;
    const id = (await me.post('/assistant/conversations').expect(201)).body.data.id as string;
    const [, reply] = (await me.post(`/assistant/conversations/${id}/messages`, { content: 'a Korean film' }).expect(201)).body.data;
    expect(reply.recommendations.map((r: { media: MediaCardDto }) => r.media.title).sort()).toEqual(['Film 1', 'Film 13', 'Film 5', 'Film 9']);
  });
});

describe('small things people read', () => {
  it('says what was learned without numbers', async () => {
    const m = await addTitle({ title: 'Incendies', genres: ['mystery'], country: 'CA', language: 'fr', director: 'Denis Villeneuve' });
    const { summary } = (await me.post('/feedback', { idempotencyKey: key(), eventType: 'rating', target: target(m), rating: 9 }).expect(201)).body.data;
    expect(summary).toMatch(/^Your picks now lean more towards .*after you rated "Incendies" 9\/10\.$/);
    expect(summary.replace('9/10', '')).not.toMatch(/\d/);
    const edited = (await me.patch('/taste/profile', { idempotencyKey: key(), set: [{ group: 'language', key: 'hi', affinity: -0.6 }] }).expect(200)).body.data as TasteProfileDto;
    expect(edited.version).toBe(2);
    expect((await me.get('/taste/history').expect(200)).body.data[0].summary).toBe('Your picks now lean less towards Hindi-language titles after your edit.');
  });

  it('names the country a title is really from first', async () => {
    const m = await addTitle({ title: 'West Beirut', country: 'LB', language: 'ar' });
    const { Movie } = await import('../../src/modules/catalogue/models.js');
    await Movie.updateOne({ _id: m.id }, { $set: { originCountries: ['BE', 'FR', 'LB', 'NO'] } });
    expect((await me.get(`/movies/${m.id}`).expect(200)).body.data.countries).toEqual(['LB', 'BE', 'FR', 'NO']);
  });

  it('keeps the region the browser guessed, and shows posters before sign-in', async () => {
    h.setEnv({ ALLOW_PUBLIC_REGISTRATION: 'true' });
    const guest = new Client(h.app);
    const body = { email: 'guest@example.org', password: PASSWORD, displayName: 'Guest' };
    expect((await guest.post('/auth/register', { ...body, region: 'IN' }).expect(201)).body.data.user.preferences).toMatchObject({ region: 'IN', excludeWatchedByDefault: true });
    await guest.post('/auth/register', { ...body, email: 'other@example.org', region: 'India' }).expect(400);
    expect((await new Client(h.app).get('/posters').expect(200)).body.data).toEqual([]);
  });
});
