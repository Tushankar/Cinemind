import { MongoMemoryServer } from 'mongodb-memory-server';
import { Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const ai = vi.hoisted(() => ({ configured: false, embed: vi.fn(), json: vi.fn() }));
vi.mock('../../src/modules/embeddings/openai.js', () => ({
  openaiConfigured: () => ai.configured,
  embedTexts: ai.embed,
  generateJson: ai.json,
}));

import { registerAllJobs } from '../../src/bootstrap.js';
import { connectDb, disconnectDb } from '../../src/config/db.js';
import { setEnvForTests } from '../../src/config/env.js';
import { Movie, Series } from '../../src/modules/catalogue/models.js';
import { search } from '../../src/modules/discovery/service.js';
import { embedTitles } from '../../src/modules/embeddings/service.js';
import { Embedding, vectorCache } from '../../src/modules/embeddings/store.js';
import { FeedbackEvent } from '../../src/modules/feedback/model.js';
import { recordEvent } from '../../src/modules/feedback/service.js';
import type { NormalizedTitle } from '../../src/modules/ingestion/providers/types.js';
import { importDiscovery, liveSearch, tmdb, wikimedia } from '../../src/modules/ingestion/service.js';
import { emptyRequest } from '../../src/modules/recommendations/engine/types.js';
import { RecommendationHistory } from '../../src/modules/recommendations/model.js';
import { recommend } from '../../src/modules/recommendations/service.js';
import { TasteProfile, TasteSnapshot } from '../../src/modules/taste-profile/model.js';
import { loadProfile } from '../../src/modules/taste-profile/service.js';
import { WatchHistory } from '../../src/modules/watch-history/model.js';

const DIMENSIONS = 64;
const MODELS = [Movie, Series, Embedding, FeedbackEvent, TasteProfile, TasteSnapshot, RecommendationHistory, WatchHistory];
let mongo: MongoMemoryServer;
let userId: string;

const KOTHANODI: NormalizedTitle = {
  source: 'wikimedia',
  mediaType: 'movie',
  externalIds: { wikidataId: 'Q900001' },
  fields: {
    title: 'Kothanodi',
    overview: 'Kothanodi is a film about a detective who must investigate a disappearance in a small river town.',
    releaseDate: new Date(Date.UTC(2015, 5, 1)),
    originalLanguage: 'as',
    originCountries: ['IN'],
    runtimeMinutes: 110,
    crew: [{ name: 'Director X', job: 'Director' }],
  },
  genres: [{ slug: 'thriller', name: 'Thriller' }],
  keywords: ['twist ending'],
  ratings: {},
  isAdult: false,
  detailLevel: 'full',
  open: { articleUrl: null, sitelinks: 5 },
};
const query = (q: string, over: object = {}) => ({ q, mediaType: 'all' as const, page: 1, limit: 24, ...over });
const names = (docs: { title: string }[]) => docs.map((d) => d.title);
const recommended = async () => {
  const { set } = await recommend(userId, { source: 'assistant', mode: 'assistant', limit: 10, request: emptyRequest() });
  return { titles: set.items.map((i) => i.media.title), dropped: set.diagnostics.dropped };
};

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  setEnvForTests({ NODE_ENV: 'test', MONGODB_URI: mongo.getUri(), MONGODB_DB_NAME: 'cinemind_test_live', JWT_SECRET: 'x'.repeat(40), EMBEDDING_DIMENSIONS: String(DIMENSIONS), VECTOR_SEARCH_MODE: 'memory' });
  await connectDb();
  for (const m of MODELS) await (m as typeof Movie).syncIndexes();
  registerAllJobs();
});
afterAll(async () => {
  await disconnectDb();
  await mongo.stop();
});
beforeEach(async () => {
  for (const m of MODELS) await (m as typeof Movie).deleteMany({});
  vectorCache.invalidate();
  vi.restoreAllMocks();
  ai.configured = false;
  ai.json.mockReset().mockRejectedValue(new Error('no model call expected'));
  ai.embed.mockReset().mockImplementation((texts: string[]) => Promise.resolve(texts.map(() => Array.from({ length: DIMENSIONS }, (_, i) => (i === 0 ? 1 : 0.1)))));
  vi.spyOn(wikimedia, 'isConfigured').mockReturnValue(true);
  vi.spyOn(tmdb, 'isConfigured').mockReturnValue(true);
  vi.spyOn(wikimedia, 'search').mockResolvedValue([KOTHANODI]);
  vi.spyOn(tmdb, 'search').mockResolvedValue([]);
  userId = String(new Types.ObjectId());
});

describe('live search', () => {
  it('shows a title the source matched under another spelling, without any AI call', async () => {
    const r = await search(query('Kotha Nodee'));
    expect(names(r.docs)).toEqual(['Kothanodi']);
    expect(r).toMatchObject({ total: 1, liveError: null });
    expect(ai.json).not.toHaveBeenCalled();
    expect(ai.embed).not.toHaveBeenCalled();
  });

  it('applies the search filters to those titles too', async () => {
    expect((await search(query('Kotha Nodi filtered', { country: 'KR' }))).docs).toEqual([]);
    expect((await search(query('Kotha Nodi series', { mediaType: 'series' }))).docs).toEqual([]);
  });

  it('asks again after a partial failure, and only remembers a complete answer', async () => {
    vi.spyOn(wikimedia, 'search').mockRejectedValueOnce(new Error('429')).mockResolvedValue([KOTHANODI]);
    expect(await liveSearch('partial', null)).toEqual([]);
    expect(names(await liveSearch('partial', null))).toEqual(['Kothanodi']);
    await liveSearch('partial', null);
    expect(wikimedia.search).toHaveBeenCalledTimes(2);
  });

  it('reports a failure only when every source is down', async () => {
    vi.spyOn(wikimedia, 'search').mockRejectedValue(new Error('down'));
    expect((await search(query('one source down'))).liveError).toBeNull();
    vi.spyOn(tmdb, 'search').mockRejectedValue(new Error('down'));
    expect((await search(query('both sources down'))).liveError).toMatch(/unavailable/i);
  });

  it('still imports from one source when the other is down', async () => {
    vi.spyOn(wikimedia, 'discover').mockRejectedValue(new Error('429'));
    vi.spyOn(tmdb, 'discover').mockResolvedValue([{ ...KOTHANODI, source: 'tmdb', externalIds: { tmdbId: 5 } }]);
    const sum = await importDiscovery({ mediaType: 'movie', country: 'IN', tier: 'well_known', limit: 5 });
    expect(sum).toMatchObject({ saved: 1, failedQueries: 1 });
  });
});

describe('a title found by live search, in the recommendation and learning layers', () => {
  const discover = async () => {
    const [m] = (await search(query(`Kotha Nodi ${userId}`))).docs;
    const doc = (await Movie.findById(m!._id).lean())!;
    await embedTitles([doc]);
    return doc;
  };

  it('obeys the same hard filters as everything else', async () => {
    await discover();
    expect((await recommended()).titles).toContain('Kothanodi');
    await recordEvent(userId, { idempotencyKey: 'x1', eventType: 'explicit_preference_edit', payload: { preferenceEdits: { exclusions: { genres: ['thriller'] } } } });
    const after = await recommended();
    expect(after.titles).not.toContain('Kothanodi');
    expect(after.dropped.excluded_genre).toBeUndefined();
  });

  it('teaches the taste profile when rated, and is then treated as watched', async () => {
    const m = await discover();
    expect((await loadProfile(userId)).state.preferences.genre.thriller).toBeUndefined();
    const result = await recordEvent(userId, { idempotencyKey: 'r1', eventType: 'rating', target: { mediaType: 'movie', mediaId: String(m._id) }, payload: { rating: 9 } });
    expect(result.profileVersion).toBe(1);
    const { state } = await loadProfile(userId);
    expect(state.preferences.genre.thriller!.affinity).toBeGreaterThan(0);
    expect(state.preferences.trait.plot_twists!.affinity).toBeGreaterThan(0);
    expect(await Embedding.countDocuments({ entityType: 'user_taste_positive', userId })).toBe(1);
    expect((await recommended()).titles).not.toContain('Kothanodi');

    // A second film like it is now recommended because of that rating, and says so.
    vi.spyOn(wikimedia, 'search').mockResolvedValue([{ ...KOTHANODI, externalIds: { wikidataId: 'Q900002' }, fields: { ...KOTHANODI.fields, title: 'Aamis' } }]);
    await search(query(`Aamis ${userId}`));
    const { set } = await recommend(userId, { source: 'for_you', mode: 'feed', limit: 10, request: emptyRequest(), exploreRatio: 0 });
    expect(set.items.map((i) => i.media.title)).toEqual(['Aamis']);
    expect(set.items[0]!.explanation.basedOn).toEqual([{ mediaType: 'movie', mediaId: String(m._id), title: 'Kothanodi' }]);
    expect(set.items[0]!.scoreBreakdown.predictedEnjoyment).toBeGreaterThan(0.5);
  });
});
