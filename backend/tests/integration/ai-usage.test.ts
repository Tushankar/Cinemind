import { MongoMemoryServer } from 'mongodb-memory-server';
import { Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/** Every model call costs the owner tokens, so these tests pin down when one is made. */
const ai = vi.hoisted(() => ({ configured: true, embed: vi.fn(), json: vi.fn() }));
vi.mock('../../src/modules/embeddings/openai.js', () => ({
  openaiConfigured: () => ai.configured,
  embedTexts: ai.embed,
  generateJson: ai.json,
}));

import { connectDb, disconnectDb } from '../../src/config/db.js';
import { setEnvForTests } from '../../src/config/env.js';
import { enqueue, IngestionJob, runNextJob } from '../../src/jobs/runner.js';
import type { RawIntent } from '../../src/modules/ai-assistant/intent.js';
import { Conversation } from '../../src/modules/ai-assistant/model.js';
import { createConversation, sendMessage } from '../../src/modules/ai-assistant/service.js';
import { Movie, Series } from '../../src/modules/catalogue/models.js';
import { registerEmbeddingJobs } from '../../src/modules/embeddings/service.js';
import { Embedding, vectorCache } from '../../src/modules/embeddings/store.js';
import { tmdb, upsertTitle, wikimedia } from '../../src/modules/ingestion/service.js';
import type { NormalizedTitle } from '../../src/modules/ingestion/providers/types.js';
import { RecommendationHistory } from '../../src/modules/recommendations/model.js';

const MODELS = [Movie, Series, Embedding, Conversation, IngestionJob, RecommendationHistory];
const LONG = 'A detective in a small river town must investigate a disappearance that the whole village would rather forget.';
let mongo: MongoMemoryServer;
let userId: string;

const title = (n: number, overview = LONG, country = 'IN'): NormalizedTitle => ({
  source: 'wikimedia',
  mediaType: 'movie',
  externalIds: { wikidataId: `Q${n}` },
  fields: { title: `Film ${n}`, overview, releaseDate: new Date(Date.UTC(2015, 5, 1)), originalLanguage: 'bn', originCountries: [country], runtimeMinutes: 110 },
  genres: [{ slug: 'thriller', name: 'Thriller' }],
  keywords: [],
  ratings: {},
  isAdult: false,
  detailLevel: 'full',
  open: { articleUrl: null, sitelinks: 5 },
});
const intent = (over: Partial<RawIntent> = {}): RawIntent => ({
  kind: 'find_titles', remember: [], mediaTypes: [], genres: [], excludeGenres: [], places: [], yearFrom: null, yearTo: null, runtimeMax: null,
  pacing: null, traits: [], avoidTraits: [], anchors: [], includeWatched: false, subject: null, summary: 'A thriller', ...over,
});
const answer = (raw: RawIntent) =>
  ai.json.mockImplementation((o: { name: string }) => (o.name === 'viewing_request' ? Promise.resolve(raw) : Promise.reject(new Error('explanations are down'))));
const send = async (text: string) => (await sendMessage(userId, (await createConversation(userId)).id, text))[1]!;
const callsNamed = (name: string) => ai.json.mock.calls.filter(([o]) => (o as { name: string }).name === name).length;

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  setEnvForTests({ NODE_ENV: 'test', MONGODB_URI: mongo.getUri(), MONGODB_DB_NAME: 'cinemind_test_ai', JWT_SECRET: 'x'.repeat(40), EMBEDDING_DIMENSIONS: '64', VECTOR_SEARCH_MODE: 'memory' });
  await connectDb();
  for (const m of MODELS) await (m as typeof Movie).syncIndexes();
  registerEmbeddingJobs();
});
afterAll(async () => {
  await disconnectDb();
  await mongo.stop();
});
beforeEach(async () => {
  for (const m of MODELS) await (m as typeof Movie).deleteMany({});
  vectorCache.invalidate();
  vi.restoreAllMocks();
  ai.configured = true;
  ai.json.mockReset();
  ai.embed.mockReset().mockImplementation((texts: string[]) => Promise.resolve(texts.map(() => Array.from({ length: 64 }, (_, i) => (i === 0 ? 1 : 0.1)))));
  vi.spyOn(tmdb, 'isConfigured').mockReturnValue(false);
  vi.spyOn(wikimedia, 'isConfigured').mockReturnValue(true);
  vi.spyOn(wikimedia, 'search').mockResolvedValue([]);
  vi.spyOn(wikimedia, 'discover').mockResolvedValue([]);
  userId = String(new Types.ObjectId());
});

describe('assistant', () => {
  it('spends nothing without a key', async () => {
    ai.configured = false;
    const { id } = await createConversation(userId);
    await expect(sendMessage(userId, id, 'a thriller')).rejects.toMatchObject({ code: 'PROVIDER_KEY_MISSING' });
    expect(ai.json).not.toHaveBeenCalled();
  });

  it('makes one call to read the message and at most one to explain the slate', async () => {
    for (let i = 1; i <= 8; i++) await upsertTitle(title(i));
    answer(intent({ genres: ['thriller'] }));
    const m = await send('a thriller');
    expect(m.recommendations).toHaveLength(6);
    expect(m.content).toMatch(/6 titles/);
    expect(callsNamed('viewing_request')).toBe(1);
    expect(ai.json.mock.calls.length).toBeLessThanOrEqual(2);
    expect(wikimedia.discover).not.toHaveBeenCalled();
  });

  it('fetches more titles from the metadata sources when a country is thin', async () => {
    vi.mocked(wikimedia.discover).mockResolvedValue([title(50, LONG, 'KR')]);
    answer(intent({ places: [{ about: 'country', code: 'KR', stance: 'only' }] }));
    const m = await send('something Korean');
    expect(wikimedia.discover).toHaveBeenCalledTimes(1);
    expect(m.recommendations.map((r) => r.media.title)).toEqual(['Film 50']);
  });

  it('says so plainly when nothing fits', async () => {
    answer(intent({ genres: ['western'] }));
    const m = await send('a western');
    expect(m.recommendations).toEqual([]);
    expect(m.content).toMatch(/Nothing in the catalogue/);
  });
});

describe('trait extraction', () => {
  it('is not blocked by titles whose summary is too short to read', async () => {
    for (let i = 1; i <= 11; i++) await upsertTitle(title(i, 'A film.'));
    for (let i = 20; i < 23; i++) await upsertTitle(title(i));
    ai.json.mockResolvedValue({ tags: [{ key: 'plot_twists', value: 0.8, confidence: 0.7 }], pacing: 'unknown', ending: 'unknown' });
    const run = async () => {
      await enqueue('extract_traits', { limit: 5 });
      return (await runNextJob(IngestionJob))!;
    };
    expect((await run()).metrics).toMatchObject({ completed: 3, failed: 0 });
    // Titles already read are never paid for again.
    expect((await run()).metrics).toMatchObject({ completed: 0 });
    expect(ai.json).toHaveBeenCalledTimes(3);
  });
});
