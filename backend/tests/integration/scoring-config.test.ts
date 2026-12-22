import { MongoMemoryServer } from 'mongodb-memory-server';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { connectDb, disconnectDb } from '../../src/config/db.js';
import { setEnvForTests } from '../../src/config/env.js';
import { Movie, Series } from '../../src/modules/catalogue/models.js';
import { refreshQuality } from '../../src/modules/catalogue/quality-refresh.js';
import { scoringConfig, seedModelConfigs } from '../../src/modules/recommendations/config-store.js';
import { DEFAULT_SCORING_CONFIG, SCORING_VERSION } from '../../src/modules/recommendations/engine/config.js';
import { bayesianQuality } from '../../src/modules/recommendations/engine/quality.js';
import { ModelConfig } from '../../src/modules/recommendations/model.js';

let mongo: MongoMemoryServer;
const { predictedEnjoyment: _new, ...oldWeights } = DEFAULT_SCORING_CONFIG.weights;
const saved = (version: string) => ModelConfig.create({ configKey: 'scoring_weights', version, isActive: true, config: { ...DEFAULT_SCORING_CONFIG, weights: { ...oldWeights, genreMatch: 0.4 } }, activatedAt: new Date() });

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  setEnvForTests({ NODE_ENV: 'test', MONGODB_URI: mongo.getUri(), MONGODB_DB_NAME: 'cinemind_test_config', JWT_SECRET: 'x'.repeat(40) });
  await connectDb();
});
afterAll(async () => {
  await disconnectDb();
  await mongo.stop();
});
beforeEach(async () => {
  await ModelConfig.deleteMany({});
});

it('moves a database on older built-in weights to the current ones, once', async () => {
  await saved('v1');
  await seedModelConfigs();
  await seedModelConfigs();
  expect(await scoringConfig()).toMatchObject({ version: SCORING_VERSION, config: { weights: DEFAULT_SCORING_CONFIG.weights } });
  expect(await ModelConfig.countDocuments({ configKey: 'scoring_weights', isActive: true })).toBe(1);
});

it('never replaces weights set by hand, and treats a missing weight as zero', async () => {
  await saved('my-tuning');
  await seedModelConfigs();
  const { version, config } = await scoringConfig();
  expect(version).toBe('my-tuning');
  expect(config.weights).toMatchObject({ genreMatch: 0.4, predictedEnjoyment: 0 });
});

it('brings saved quality in line with the current formula, and touches nothing else', async () => {
  const ratings = { tmdb: { average: 8.9, voteCount: 144 } };
  const right = bayesianQuality(ratings).quality;
  const title = (mediaType: 'movie' | 'series', n: number, quality: number) => ({ mediaType, title: `Title ${n}`, canonicalKey: `test:${mediaType}:${n}`, ratings, quality });
  await Movie.collection.insertMany([title('movie', 1, 0.84), title('movie', 2, right)]);
  await Series.collection.insertMany([title('series', 3, 0.84), { ...title('series', 4, 0.63), ratings: {} }]);
  expect(await refreshQuality()).toBe(2);
  expect(await refreshQuality()).toBe(0);
  const saved = [...(await Movie.find().lean()), ...(await Series.find().lean())];
  expect(saved.map((d) => d.quality)).toEqual([right, right, right, 0.63].map((q) => expect.closeTo(q, 9)));
  expect(saved.every((d) => d.updatedAt === undefined)).toBe(true);
});
