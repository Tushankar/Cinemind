import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Express } from 'express';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request, { type Test } from 'supertest';
import { createApp } from '../../src/app.js';
import { registerAllJobs } from '../../src/bootstrap.js';
import { connectDb, disconnectDb } from '../../src/config/db.js';
import { setEnvForTests } from '../../src/config/env.js';
import { ALL_MODELS, ensureIndexes } from '../../src/models.js';
import type { MediaDoc } from '../../src/modules/catalogue/models.js';
import { vectorCache } from '../../src/modules/embeddings/store.js';
import type { NormalizedTitle } from '../../src/modules/ingestion/providers/types.js';
import { upsertTitle } from '../../src/modules/ingestion/service.js';
import { genreName } from '../../src/modules/ingestion/normalize.js';
import { seedModelConfigs } from '../../src/modules/recommendations/config-store.js';

export const DIMENSIONS = 64;
export const PASSWORD = 'correct horse battery';

/** Bag-of-words vectors: texts sharing words are near each other, so semantic retrieval is really exercised. */
export function embed(text: string): number[] {
  const v = new Array<number>(DIMENSIONS).fill(0.01);
  for (const word of text.toLowerCase().match(/[a-z]{4,}/g) ?? []) {
    let h = 7;
    for (const c of word) h = (h * 31 + c.charCodeAt(0)) % 9973;
    v[h % DIMENSIONS]! += 1;
  }
  const norm = Math.hypot(...v);
  return v.map((x) => x / norm);
}

type Json = Record<string, unknown>;
export interface Outside {
  /** Structured replies by schema name. A missing one answers HTTP 500, as a broken provider would. */
  ai: Record<string, (input: Json) => unknown>;
  /** Handler for TMDB paths such as "/search/multi". Undefined answers 404. */
  tmdb: (path: string, params: URLSearchParams) => unknown;
  /** Every request body or URL that left the application. */
  sent: { to: 'openai' | 'tmdb' | 'wikimedia'; body: string }[];
}

export interface Harness {
  app: Express;
  outside: Outside;
  setEnv(over?: Record<string, string>): void;
  reset(): Promise<void>;
  stop(): Promise<void>;
}

/** The real API on a real MongoDB. Only the third-party services are stand-ins, reached over real HTTP. */
export async function startHarness(name: string): Promise<Harness> {
  const outside: Outside = { ai: {}, tmdb: () => undefined, sent: [] };
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString();
      const url = new URL(req.url!, 'http://fixture');
      const reply = (status: number, data: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(data));
      if (url.pathname === '/openai/embeddings') {
        outside.sent.push({ to: 'openai', body });
        const { input } = JSON.parse(body) as { input: string[] };
        return reply(200, { object: 'list', model: 'stub', data: input.map((t, index) => ({ object: 'embedding', index, embedding: embed(t) })), usage: { prompt_tokens: 1, total_tokens: 1 } });
      }
      if (url.pathname === '/openai/responses') {
        outside.sent.push({ to: 'openai', body });
        const r = JSON.parse(body) as { input: string; text: { format: { name: string } } };
        const handler = outside.ai[r.text.format.name];
        if (!handler) return reply(400, { error: { message: 'no stub', type: 'invalid_request_error' } });
        const text = JSON.stringify(handler(JSON.parse(r.input) as Json));
        return reply(200, { id: 'r', object: 'response', status: 'completed', output: [{ type: 'message', id: 'm', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text, annotations: [] }] }] });
      }
      if (url.pathname.startsWith('/tmdb')) {
        outside.sent.push({ to: 'tmdb', body: req.url! });
        const data = outside.tmdb(url.pathname.slice(5), url.searchParams);
        return data === undefined ? reply(404, {}) : reply(200, data);
      }
      outside.sent.push({ to: 'wikimedia', body: req.url! });
      return reply(200, { query: { search: [] }, results: { bindings: [] } });
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const mongo = await MongoMemoryServer.create();
  const env = {
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    MONGODB_URI: mongo.getUri(),
    MONGODB_DB_NAME: `cinemind_test_${name}`,
    JWT_SECRET: randomUUID() + randomUUID(),
    WEB_ORIGIN: 'http://localhost:3000',
    EMBEDDING_DIMENSIONS: String(DIMENSIONS),
    VECTOR_SEARCH_MODE: 'memory',
    WIKIMEDIA_REQUESTS_PER_MINUTE: '100000',
    WIKIDATA_API_URL: `${base}/wikidata`,
    WIKIDATA_SPARQL_URL: `${base}/sparql`,
    WIKIPEDIA_API_URL: `${base}/wikipedia`,
    TMDB_API_URL: `${base}/tmdb`,
    OPENAI_BASE_URL: `${base}/openai`,
  };
  const setEnv = (over: Record<string, string> = {}) => void setEnvForTests({ ...env, ...over });
  setEnv();
  await connectDb();
  await ensureIndexes();
  registerAllJobs();
  return {
    app: createApp(),
    outside,
    setEnv,
    async reset() {
      setEnv();
      outside.ai = {};
      outside.tmdb = () => undefined;
      outside.sent.length = 0;
      await Promise.all(ALL_MODELS.map((m) => m.deleteMany({})));
      await seedModelConfigs();
      vectorCache.invalidate();
    },
    async stop() {
      await disconnectDb();
      await mongo.stop();
      await new Promise((r) => server.close(r));
    },
  };
}

export class Client {
  cookies: string[] = [];
  constructor(private readonly app: Express) {}
  private send(t: Test): Test {
    return this.cookies.length ? t.set('Cookie', this.cookies) : t;
  }
  get = (path: string) => this.send(request(this.app).get(`/api/v1${path}`));
  post = (path: string, body: object = {}) => this.send(request(this.app).post(`/api/v1${path}`)).send(body);
  patch = (path: string, body: object = {}) => this.send(request(this.app).patch(`/api/v1${path}`)).send(body);
  delete = (path: string) => this.send(request(this.app).delete(`/api/v1${path}`));
  async register(email = 'owner@example.org'): Promise<this> {
    const res = await this.post('/auth/register', { email, password: PASSWORD, displayName: 'Owner' }).expect(201);
    this.cookies = readCookies(res.headers['set-cookie']);
    return this;
  }
}
export const readCookies = (header: unknown): string[] => ((header as string[] | undefined) ?? []).map((c) => c.split(';')[0]!);
export const key = () => randomUUID();

let n = 0;
/** Saves an openly licensed title through the real ingestion path. */
export async function addTitle(over: {
  title?: string;
  year?: number;
  genres?: string[];
  keywords?: string[];
  overview?: string;
  country?: string;
  language?: string;
  runtime?: number;
  director?: string;
  score?: number;
  mediaType?: 'movie' | 'series';
  sitelinks?: number;
} = {}): Promise<MediaDoc & { id: string }> {
  const i = ++n;
  const title: NormalizedTitle = {
    source: 'wikimedia',
    mediaType: over.mediaType ?? 'movie',
    externalIds: { wikidataId: `Q${1_000_000 + i}` },
    fields: {
      title: over.title ?? `Title ${i}`,
      overview: over.overview ?? `Story number ${i} concerns ordinary people whose lives change over one long and difficult summer in the city.`,
      releaseDate: new Date(Date.UTC(over.year ?? 2010, 5, 1)),
      runtimeMinutes: over.runtime ?? 105,
      originalLanguage: over.language ?? 'en',
      originCountries: [over.country ?? 'US'],
      crew: [{ name: over.director ?? `Director ${i}`, job: 'Director' }],
    },
    genres: (over.genres ?? ['drama']).map((slug) => ({ slug, name: genreName(slug) })),
    keywords: over.keywords ?? [],
    ratings: over.score ? { metacritic: { score: over.score } } : {},
    isAdult: false,
    detailLevel: 'full',
    open: { articleUrl: 'https://en.wikipedia.org/wiki/Example', sitelinks: over.sitelinks ?? 20 },
  };
  const doc = await upsertTitle(title);
  return { ...doc, id: String(doc._id) };
}
