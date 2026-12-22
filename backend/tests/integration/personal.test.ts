import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { embedTitles } from '../../src/modules/embeddings/service.js';
import { loadOpinions, retrieveOpinions } from '../../src/modules/rag/personal.js';
import type { AssistantMessageDto, DiscoverSectionDto, HistoryItemDto, MediaCardDto, RecommendationSetDto, TasteProfileDto } from '../../src/shared/contracts.js';
import { addTitle, Client, embed, key, startHarness, type Harness } from '../helpers/app.js';

let h: Harness;
let me: Client;
beforeAll(async () => void (h = await startHarness('personal')));
afterAll(() => h.stop());
beforeEach(async () => {
  await h.reset();
  me = await new Client(h.app).register();
});

type Title = { id: string; mediaType: string };
const target = (m: Title) => ({ mediaType: m.mediaType, mediaId: m.id });
const feedback = (m: Title, body: object) => me.post('/feedback', { idempotencyKey: key(), target: target(m), ...body }).expect(201);
const myId = async () => (await me.get('/auth/me').expect(200)).body.data.id as string;
const setProfile = (body: object) => me.patch('/taste/profile', { idempotencyKey: key(), ...body }).expect(200);

describe('languages the viewer does not want', () => {
  const world = async () => {
    for (let i = 0; i < 6; i++) {
      await addTitle({ title: `Telugu ${i}`, language: 'te', country: 'IN', score: 90, year: 2010 + i });
      await addTitle({ title: `Telugu series ${i}`, language: 'te', country: 'IN', score: 90, mediaType: 'series' });
      await addTitle({ title: `Bengali ${i}`, language: 'bn', country: 'IN', score: 80, year: 2010 + i });
      await addTitle({ title: `Korean series ${i}`, language: 'ko', country: 'KR', score: 80, mediaType: 'series' });
    }
  };

  it('are gone from every list, films and series alike, and come back when the choice is undone', async () => {
    await world();
    await setProfile({ exclusions: { languages: ['te'] } });
    const sections = (await me.get('/discover?region=IN').expect(200)).body.data as DiscoverSectionDto[];
    const explored = (await me.get('/discover/explore?limit=60').expect(200)).body;
    const feed = (await me.get('/recommendations/for-you?limit=20').expect(200)).body.data as RecommendationSetDto;
    const seen = [...sections.flatMap((s) => s.items), ...(explored.data as MediaCardDto[]), ...feed.items.map((i) => i.media)];
    expect(seen.length).toBeGreaterThan(20);
    expect(seen.filter((m) => m.language === 'te')).toEqual([]);
    expect(explored.meta.total).toBe(12);

    await setProfile({ exclusions: { languages: [] } });
    expect((await me.get('/discover/explore?limit=60').expect(200)).body.meta.total).toBe(24);
  });

  it('can still be opened by asking for them by name', async () => {
    await world();
    await setProfile({ exclusions: { languages: ['te'] } });
    expect((await me.get('/discover/explore?languages=te').expect(200)).body.meta.total).toBe(12);
    expect((await me.get('/search?q=Telugu 1').expect(200)).body.data.items.length).toBeGreaterThan(0);
  });
});

describe('onboarding', () => {
  it('asks about titles that match what was just chosen, never an unwanted language', async () => {
    const poster = { posterPath: '/p.jpg' };
    const { Movie } = await import('../../src/modules/catalogue/models.js');
    for (let i = 0; i < 12; i++) {
      await addTitle({ title: `Bengali drama ${i}`, language: 'bn', country: 'IN', year: 1960 + i * 5, genres: ['drama'], sitelinks: 3 });
      await addTitle({ title: `Hollywood hit ${i}`, language: 'en', country: 'US', year: 1980 + i * 3, genres: ['action'], sitelinks: 90 });
      await addTitle({ title: `Telugu hit ${i}`, language: 'te', country: 'IN', year: 1980 + i * 3, genres: ['drama'], sitelinks: 90 });
    }
    await Movie.updateMany({}, { $set: poster });
    const items = (await me.get('/onboarding/candidates?genres=drama&languages=bn&excludeLanguages=te').expect(200)).body.data as MediaCardDto[];
    expect(items.slice(0, 10).every((m) => m.language === 'bn')).toBe(true);
    expect(items.some((m) => m.language === 'en')).toBe(true);
    expect(items.some((m) => m.language === 'te')).toBe(false);
  });

  it('trains the first list on the titles, genres and languages picked', async () => {
    h.setEnv({ OPENAI_API_KEY: 'stub' });
    const heist = await Promise.all(Array.from({ length: 6 }, (_, i) => addTitle({ title: `Heist ${i}`, genres: ['crime'], language: 'ko', country: ['KR', 'KR', 'KR', 'HK', 'TW', 'JP'][i]!, year: 2005 + i, overview: `A careful crew plans one last robbery of the bank vault, and betrayal follows the robbery number ${i}.` })));
    const loves = await Promise.all(Array.from({ length: 6 }, (_, i) => addTitle({ title: `Romance ${i}`, genres: ['romance'], language: 'fr', country: 'FR', year: 2005 + i, overview: `Two strangers meet beside the river and fall slowly in love through letters, summer number ${i}.` })));
    await embedTitles([...heist.slice(2), ...loves]);
    const body = { idempotencyKey: key(), genres: ['crime'], languages: ['ko'], liked: heist.slice(0, 2).map(target), exclusions: { languages: ['te'] } };
    const profile = (await me.post('/onboarding/complete', body).expect(200)).body.data as TasteProfileDto;
    expect(profile.hasSemanticProfile).toBe(true); // the picks were embedded on the spot
    expect(profile.exclusions.languages).toEqual(['te']);
    const feed = (await me.get('/recommendations/for-you?limit=4&exploreRatio=0&diversity=0').expect(200)).body.data as RecommendationSetDto;
    const shown = feed.items.map((i) => i.media.title);
    expect(shown[0]).toMatch(/^Heist/);
    expect(shown.filter((t) => t.startsWith('Heist')).length).toBeGreaterThanOrEqual(3);
    expect(shown).not.toContain('Heist 0'); // a pick is a title already seen
    const seen = (await me.get('/history?rated=true').expect(200)).body.data as HistoryItemDto[];
    expect(seen.map((x) => [x.media.title, x.media.user!.reaction]).sort()).toEqual([['Heist 0', 'like'], ['Heist 1', 'like']]);
    await feedback(heist[0]!, { eventType: 'dislike' });
    expect((await me.get('/taste/profile').expect(200)).body.data.stats).toMatchObject({ dislikes: 1 });
  });
});

describe('retrieval over the viewer\'s own opinions', () => {
  it('finds the opinions a message is about, keeps the disliked side, and resolves changes of mind', async () => {
    h.setEnv({ OPENAI_API_KEY: 'stub' });
    const filler = await Promise.all(Array.from({ length: 8 }, (_, i) => addTitle({ title: `Filler ${i}`, genres: ['comedy'], overview: `A cheerful office comedy about colleagues, printers and birthday cake, episode number ${i}.` })));
    const ship = await addTitle({ title: 'Cold Water', genres: ['drama'], overview: 'Sailors aboard a freighter face a violent storm while the ocean swallows their radio.' });
    const slow = await addTitle({ title: 'Long Field', genres: ['drama'], overview: 'A farmer watches wheat grow while seasons pass in silence across an empty valley.' });
    await embedTitles([...filler, ship, slow]);
    for (const f of filler) await feedback(f, { eventType: 'rating', rating: 7 });
    await feedback(ship, { eventType: 'rating', rating: 3 });
    await feedback(ship, { eventType: 'rating', rating: 9 });
    await feedback(ship, { eventType: 'written_feedback', text: 'The storm at sea was unbearable in the best way' });
    await feedback(slow, { eventType: 'rejected', reasonCodes: ['too_slow'] });

    const all = await loadOpinions(await myId());
    expect(all).toHaveLength(10);
    const found = await retrieveOpinions(all, 'sailors caught in a storm on the ocean', embed('sailors caught in a storm on the ocean'), 3);
    expect(found[0]).toMatchObject({ title: 'Cold Water', verdict: 'rated 9/10', notes: ['The storm at sea was unbearable in the best way'] });
    expect(found.some((o) => o.verdict === 'passed on it: too slow')).toBe(true);
    // Words alone still work when the provider is down.
    expect((await retrieveOpinions(all, 'that storm film', null, 3))[0]!.title).toBe('Cold Water');
  });
});

describe('the assistant knows the viewer', () => {
  it('brings back titles already seen only when the words ask for it', async () => {
    h.setEnv({ OPENAI_API_KEY: 'stub' });
    const seen = await addTitle({ title: 'Quiet Harbour' });
    await addTitle({ title: 'Cold Water' });
    await feedback(seen, { eventType: 'rating', rating: 9 });
    // The model says yes both times. Only the second message really asks.
    h.outside.ai.viewing_request = () => intent({ includeWatched: true });
    expect((await say('a drama, never slow again')).recommendations.map((r) => r.media.title)).toEqual(['Cold Water']);
    expect((await say('a drama I have already seen')).recommendations.map((r) => r.media.title).sort()).toEqual(['Cold Water', 'Quiet Harbour']);
  });

  it('hears a loved title inside a request', async () => {
    h.setEnv({ OPENAI_API_KEY: 'stub' });
    const film = await addTitle({ title: 'Quiet Harbour' });
    h.outside.ai.viewing_request = () => intent({ anchors: [{ title: 'Quiet Harbour', year: null }] });
    expect((await say('I really loved Quiet Harbour, something like it')).suggestions).toMatchObject([{ kind: 'reaction', reaction: 'like', target: { mediaId: film.id } }]);
    expect((await say('something like Quiet Harbour')).suggestions).toEqual([]);
  });

  const intent = (over: object = {}) => ({ kind: 'find_titles', remember: [], mediaTypes: [], genres: [], excludeGenres: [], places: [], yearFrom: null, yearTo: null, runtimeMax: null, pacing: null, traits: [], avoidTraits: [], anchors: [], includeWatched: false, subject: null, summary: 'A request', ...over });
  const say = async (content: string) => {
    const id = (await me.post('/assistant/conversations').expect(201)).body.data.id as string;
    return ((await me.post(`/assistant/conversations/${id}/messages`, { content }).expect(201)).body.data as AssistantMessageDto[])[1]!;
  };

  it('sees earlier opinions when reading a message, and never who the viewer is', async () => {
    h.setEnv({ OPENAI_API_KEY: 'stub' });
    const film = await addTitle({ title: 'Quiet Harbour', country: 'KR', language: 'ko' });
    await feedback(film, { eventType: 'rating', rating: 9 });
    let seen: unknown;
    h.outside.ai.viewing_request = (input) => ((seen = input.viewerOpinions), intent());
    await say('like the Korean one I loved');
    expect(seen).toEqual([{ title: 'Quiet Harbour', facts: expect.stringContaining('Korean'), viewer: 'rated 9/10' }]);
    expect(h.outside.sent.filter((s) => s.to === 'openai').map((s) => s.body).join()).not.toMatch(/owner@example\.org|Owner/);
  });

  it('answers about their taste with evidence, and falls back to plain facts when the model invents a number', async () => {
    h.setEnv({ OPENAI_API_KEY: 'stub' });
    const film = await addTitle({ title: 'Quiet Harbour', genres: ['mystery'] });
    await feedback(film, { eventType: 'rating', rating: 9 });
    h.outside.ai.viewing_request = () => intent({ kind: 'about_viewer' });
    h.outside.ai.taste_answer = () => ({ answer: 'You rated Quiet Harbour 9, so mysteries suit you.', used: [1, 99] });
    const good = await say('what do I like?');
    expect(good.content).toContain('Quiet Harbour');
    expect(good.basedOn).toEqual([{ mediaType: 'movie', mediaId: film.id, title: 'Quiet Harbour' }]);
    h.outside.ai.taste_answer = () => ({ answer: 'You have watched 412 mysteries.', used: [] });
    expect((await say('what do I like?')).content).toMatch(/^You lean towards .*Mystery/);
  });

  it('offers to remember what they say about themselves, and changes nothing until they accept', async () => {
    h.setEnv({ OPENAI_API_KEY: 'stub' });
    await addTitle({ title: 'Quiet Harbour', year: 2010 });
    h.outside.ai.viewing_request = () =>
      intent({
        kind: 'other',
        remember: [
          { quote: '', about: 'language', value: 'te', year: null, stance: 'never' },
          { quote: '', about: 'title', value: 'Quiet Harbour', year: null, stance: 'likes' },
          { quote: '', about: 'genre', value: 'Science Fiction', year: null, stance: 'dislikes' },
          { quote: '', about: 'genre', value: 'made up', year: null, stance: 'likes' },
        ],
      });
    const m = await say('never show me Telugu films, I loved Quiet Harbour, sci-fi bores me');
    expect(m.suggestions).toMatchObject([
      { kind: 'exclusion', list: 'languages', key: 'te', label: 'Never show Telugu titles' },
      { kind: 'reaction', reaction: 'like' },
      { kind: 'preference', group: 'genre', key: 'science-fiction', affinity: -0.7 },
    ]);
    const profile = (await me.get('/taste/profile').expect(200)).body.data as TasteProfileDto;
    expect(profile).toMatchObject({ version: 0, exclusions: { languages: [] } });
    // Nothing to offer once it is hidden.
    await me.patch('/taste/profile', { idempotencyKey: 'hide-telugu', exclusions: { languages: ['te'] } }).expect(200);
    expect((await say('never show me Telugu films')).suggestions.map((s) => s.kind)).toEqual(['reaction', 'preference']);
  });
});
