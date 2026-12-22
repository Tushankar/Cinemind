import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { parseEnv, setEnvForTests } from '../../src/config/env.js';
import { expireTmdb, mergeTitle } from '../../src/modules/ingestion/merge.js';
import { deriveTraits, genresFromCategories, genreSlugs, popularityIndex, themesFromCategories } from '../../src/modules/ingestion/normalize.js';
import type { NormalizedTitle } from '../../src/modules/ingestion/providers/types.js';
import { parseWikidataTime } from '../../src/modules/ingestion/providers/wikimedia.js';
import { aiDocument } from '../../src/modules/rag/ai-content.js';
import { AppError } from '../../src/shared/errors.js';
import { backoffMs, COOL_DOWN_MS, HttpClient } from '../../src/utils/http.js';

const BASE_ENV = { NODE_ENV: 'test', MONGODB_URI: 'mongodb://127.0.0.1:1', MONGODB_DB_NAME: 'cinemind_test', JWT_SECRET: 'x'.repeat(40) };
beforeAll(() => void setEnvForTests(BASE_ENV));

const NOW = new Date('2026-12-01T00:00:00Z');
const wiki = (over: Partial<NormalizedTitle> = {}): NormalizedTitle => ({
  source: 'wikimedia',
  mediaType: 'movie',
  externalIds: { wikidataId: 'Q1', imdbId: 'tt1' },
  fields: { title: 'Open Title', overview: 'An openly licensed summary of a detective who follows a trail of letters across a city.', runtimeMinutes: 100 },
  genres: [{ slug: 'mystery', name: 'Mystery' }],
  keywords: ['revenge'],
  ratings: {},
  isAdult: false,
  detailLevel: 'full',
  open: { articleUrl: 'https://en.wikipedia.org/wiki/X', sitelinks: 20 },
  ...over,
});
const tmdb = (over: Partial<NormalizedTitle> = {}): NormalizedTitle => ({
  source: 'tmdb',
  mediaType: 'movie',
  externalIds: { tmdbId: 7, imdbId: 'tt1' },
  fields: { title: 'TMDB Title', overview: 'PROPRIETARY WORDS', posterPath: '/p.jpg', tagline: 'SECRET TAGLINE' },
  genres: [{ slug: 'thriller', name: 'Thriller' }],
  keywords: ['tmdb keyword'],
  ratings: { tmdb: { average: 8, voteCount: 500 } },
  isAdult: false,
  detailLevel: 'full',
  ...over,
});

describe('merging sources', () => {
  it('gives the same record whichever source arrives first', () => {
    const a = mergeTitle(mergeTitle(null, wiki(), NOW), tmdb(), NOW);
    const b = mergeTitle(mergeTitle(null, tmdb(), NOW), wiki(), NOW);
    expect(a).toEqual(b);
    expect(a.title).toBe('TMDB Title');
    expect(a.runtimeMinutes).toBe(100);
    expect(a.provenance.fieldSources).toMatchObject({ title: 'tmdb', runtimeMinutes: 'wikimedia', posterPath: 'tmdb' });
    expect(a.externalIds).toEqual({ tmdbId: 7, imdbId: 'tt1', wikidataId: 'Q1' });
  });

  it('never lets TMDB content reach the text sent to an AI provider', () => {
    const doc = mergeTitle(mergeTitle(null, wiki(), NOW), tmdb(), NOW);
    const sent = JSON.stringify(aiDocument(doc));
    expect(sent).toContain('trail of letters');
    expect(sent).not.toMatch(/PROPRIETARY|SECRET|tmdb keyword|TMDB Title|Thriller/i);
    expect(aiDocument(mergeTitle(null, tmdb(), NOW))).toBeNull();
  });

  it('sends both summaries once the owner allows TMDB text', () => {
    setEnvForTests({ ...BASE_ENV, TMDB_AI_USE_PERMITTED: 'true' });
    try {
      const sent = aiDocument(mergeTitle(mergeTitle(null, wiki(), NOW), tmdb(), NOW))!;
      expect(sent).toContain('trail of letters');
      expect(sent).toMatch(/PROPRIETARY|SECRET/);
      expect(aiDocument(mergeTitle(null, tmdb(), NOW))).not.toBeNull();
    } finally {
      setEnvForTests(BASE_ENV);
    }
  });

  it('removes every TMDB value at the end of its permitted lifetime', () => {
    const expired = expireTmdb(mergeTitle(mergeTitle(null, wiki(), NOW), tmdb(), NOW))!;
    expect(expired).toMatchObject({ title: 'Open Title', posterPath: null, tagline: '', keywords: ['revenge'], ratings: {} });
    expect(Object.values(expired.provenance.fieldSources)).not.toContain('tmdb');
    expect(expireTmdb(mergeTitle(null, tmdb(), NOW))).toBeNull();
  });

  it('does not let a search summary extend the lifetime of older details', () => {
    const later = new Date('2027-03-01T00:00:00Z');
    const doc = mergeTitle(mergeTitle(null, tmdb(), NOW), tmdb({ detailLevel: 'summary' }), later);
    expect(doc.provenance.tmdbFetchedAt).toEqual(NOW);
    expect(doc.provenance.tmdbDetailed).toBe(true);
  });
});

describe('normalising labels', () => {
  it('maps provider genres to one vocabulary', () => {
    expect(genreSlugs('science fiction film')).toEqual(['science-fiction']);
    expect(genreSlugs('Sci-Fi & Fantasy')).toEqual(['science-fiction', 'fantasy']);
    expect(genreSlugs('film noir remake')).toEqual([]);
    expect(genresFromCategories(['2003 mystery films', 'Films about war crimes'])).toEqual(['mystery']);
  });

  it('keeps themes and drops nationality, genre and company labels', () => {
    expect(
      themesFromCategories([
        'South Korean films about revenge', 'Iranian drama films', 'French independent films', 'French rape and revenge films', 'CJ ENM films',
        'Arte France Cinéma films', 'A24 films', '2019 films', 'Films directed by Bong Joon-ho', 'Cold War films', 'Existentialist films', 'South Korean action thriller films',
      ]),
    ).toEqual(['revenge', 'rape and revenge', 'cold war', 'existentialist']);
  });

  it('derives traits from evidence only', () => {
    expect(deriveTraits(['time travel'], '').map((t) => t.key)).toContain('time_travel');
    expect(deriveTraits(['cooking'], 'A chef opens a restaurant.')).toEqual([]);
    expect(deriveTraits(['twist ending', 'con artist'], 'a plot twist').find((t) => t.key === 'plot_twists')!.confidence).toBeLessThanOrEqual(0.85);
  });

  it('reads partial dates and bounds popularity', () => {
    expect(parseWikidataTime({ time: '+1982-00-00T00:00:00Z' })?.getUTCFullYear()).toBe(1982);
    expect(parseWikidataTime({ time: '-0044-03-15T00:00:00Z' })).toBeNull();
    expect(popularityIndex(0, 0)).toBe(0);
    expect(popularityIndex(5_000, 9_999_999)).toBe(1);
  });
});

describe('configuration', () => {
  it("refuses other applications' databases and weak secrets, without printing values", () => {
    for (const name of ['jobs', 'test', 'admin', 'cinemindx']) expect(() => parseEnv({ ...BASE_ENV, MONGODB_DB_NAME: name })).toThrow(/MONGODB_DB_NAME/);
    try {
      parseEnv({ ...BASE_ENV, JWT_SECRET: 'short-secret' });
      expect.unreachable();
    } catch (err) {
      expect((err as Error).message).toContain('JWT_SECRET');
      expect((err as Error).message).not.toContain('short-secret');
    }
  });
  it('requires https origins in production', () => {
    expect(() => parseEnv({ ...BASE_ENV, NODE_ENV: 'production', WEB_ORIGIN: 'http://example.org' })).toThrow(/WEB_ORIGIN/);
  });
});

describe('HTTP client', () => {
  let server: Server | undefined;
  afterEach(() => void server?.close());
  /** Virtual clock: sleeping only moves time forward. */
  async function client(respond: (n: number) => { status: number; headers?: Record<string, string> }, opts: { retries?: number; perMinute?: number } = {}) {
    let calls = 0;
    let clock = 1_000_000;
    server = createServer((_req, res) => {
      const r = respond(++calls);
      res.writeHead(r.status, { 'content-type': 'application/json', ...r.headers }).end(JSON.stringify({ calls }));
    });
    await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
    const http = new HttpClient({
      name: 'Fixture',
      concurrency: 4,
      retries: opts.retries ?? 3,
      ...(opts.perMinute && { perMinute: () => opts.perMinute! }),
      now: () => clock,
      sleep: (ms) => ((clock += ms), Promise.resolve()),
    });
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
    return { get: (path = '') => http.getJson<{ calls: number }>(new URL(path, base)), calls: () => calls, clock: () => clock, advance: (ms: number) => void (clock += ms) };
  }

  it('honours Retry-After, then succeeds', async () => {
    const c = await client((n) => (n === 1 ? { status: 429, headers: { 'retry-after': '7' } } : { status: 200 }));
    const start = c.clock();
    await c.get();
    expect(c.calls()).toBe(2);
    expect(c.clock() - start).toBeGreaterThanOrEqual(7_000);
    expect(backoffMs(0, '9999')).toBe(30_000);
  });

  it('stops asking a rate-limiting source for a minute, then tries again', async () => {
    let blocked = true;
    const c = await client(() => ({ status: blocked ? 429 : 200 }), { retries: 1 });
    await expect(c.get()).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
    const used = c.calls();
    await expect(c.get('b')).rejects.toBeInstanceOf(AppError);
    expect(c.calls()).toBe(used);
    blocked = false;
    c.advance(COOL_DOWN_MS + 1);
    await expect(c.get('c')).resolves.toBeDefined();
  });

  it('one flaky request does not take a source out of service', async () => {
    const c = await client((n) => ({ status: n <= 2 ? 503 : 200 }), { retries: 1 });
    await expect(c.get('a')).rejects.toBeInstanceOf(AppError);
    await expect(c.get('b')).resolves.toBeDefined();
  });

  it('stays within the allowance per minute', async () => {
    const c = await client(() => ({ status: 200 }), { perMinute: 3 });
    const start = c.clock();
    for (let i = 0; i < 7; i++) await c.get(`p${i}`);
    expect(c.clock() - start).toBeGreaterThanOrEqual(120_000);
  });

  it('shares one request between identical callers and does not retry a 404', async () => {
    const c = await client((n) => ({ status: n === 1 ? 200 : 404 }));
    const [a, b] = await Promise.all([c.get('same'), c.get('same')]);
    expect([a.calls, b.calls]).toEqual([1, 1]);
    await expect(c.get('missing')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(c.calls()).toBe(2);
  });
});
