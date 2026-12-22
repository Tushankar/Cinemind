import { logger } from '../../config/logger.js';
import { enqueue, IngestionJob, registerJob } from '../../jobs/runner.js';
import type { MediaType } from '../../shared/contracts.js';
import { clearFacetCache } from '../discovery/service.js';
import { openaiConfigured } from '../embeddings/openai.js';
import type { DiscoverQuery } from './providers/types.js';
import { enforceTmdbLifetime, enrichBacklog, enrichTitle, forgetPassing, runImport } from './service.js';

/** A starting spread across film cultures. Not a whitelist: search and later imports accept any country. */
export const SEED_COUNTRIES = [
  'US', 'GB', 'IN', 'KR', 'JP', 'CN', 'HK', 'TW', 'FR', 'ES', 'DE', 'IT', 'SE', 'DK', 'NO', 'FI', 'PL', 'CZ', 'HU', 'RO',
  'RU', 'IR', 'TR', 'EG', 'IL', 'LB', 'MA', 'NG', 'ZA', 'SN', 'MX', 'BR', 'AR', 'CL', 'CO', 'AU', 'NZ', 'CA', 'IE', 'GR',
  'TH', 'ID', 'PH', 'VN', 'PK', 'BD',
];

export function importPlan(countries: string[], mediaType: MediaType | undefined, perCountry: number): DiscoverQuery[] {
  const plan: DiscoverQuery[] = [];
  for (const country of countries) {
    if (mediaType !== 'series') {
      plan.push({ mediaType: 'movie', country, tier: 'well_known', limit: perCountry });
      plan.push({ mediaType: 'movie', country, tier: 'hidden_gems', limit: Math.ceil(perCountry / 2) });
    }
    if (mediaType !== 'movie') plan.push({ mediaType: 'series', country, tier: 'well_known', limit: Math.ceil(perCountry / 3) });
  }
  return plan;
}

export function registerIngestionJobs(): void {
  registerJob('enrich_title', IngestionJob, async ({ payload }) => {
    const doc = await enrichTitle(payload.mediaType as MediaType, String(payload.id));
    // A title that was only looked at is not worth an embedding.
    if (doc?.embeddingStatus.state === 'pending' && !doc.passingSince && openaiConfigured()) await enqueue('embed_titles', {}, { key: 'all', delayMs: 10_000 });
    return { found: doc !== null };
  });

  registerJob('import_catalogue', IngestionJob, async ({ payload, progress }) => {
    const plan = importPlan((payload.countries as string[] | undefined) ?? SEED_COUNTRIES, payload.mediaType as MediaType | undefined, Number(payload.perCountry) || 20);
    const sum = await runImport(plan, async ({ provider, query, done, total, error, sum: s }) => {
      if (error) logger.warn({ provider, ...query, err: error instanceof Error ? error.message : error }, 'Import query failed');
      await progress({ total, completed: done, failed: s.failedQueries });
    });
    clearFacetCache();
    if (sum.saved === 0) throw new Error('Nothing was imported; every query failed or returned no titles');
    await enqueue('enrich_backlog', {}, { key: 'all' });
    return { ...sum };
  });

  registerJob('enrich_backlog', IngestionJob, async () => {
    const r = await enrichBacklog();
    clearFacetCache();
    if (openaiConfigured()) await enqueue('embed_titles', {}, { key: 'all' });
    return r;
  });

  registerJob('forget_passing', IngestionJob, () => forgetPassing());
  registerJob('tmdb_lifetime', IngestionJob, () => enforceTmdbLifetime());
}
