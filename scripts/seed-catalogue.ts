/**
 * Fills the catalogue from real sources.
 *   npm run seed                         46 countries, about 1,500 titles
 *   npm run seed -- --countries=KR,IR    only these
 *   npm run seed -- --per-country=40     more from each
 *   npm run seed -- --details-only       no new titles, only complete the ones already saved
 */
import { parseArgs } from 'node:util';
import { connectDb, disconnectDb } from '../backend/src/config/db.js';
import { ensureIndexes } from '../backend/src/models.js';
import { Movie, Series } from '../backend/src/modules/catalogue/models.js';
import { importPlan, SEED_COUNTRIES } from '../backend/src/modules/ingestion/jobs.js';
import { configuredProviders, enrichBacklog, runImport } from '../backend/src/modules/ingestion/service.js';

const { values } = parseArgs({ options: { countries: { type: 'string' }, 'per-country': { type: 'string', default: '20' }, 'details-only': { type: 'boolean', default: false } } });
const countries = values.countries?.split(',').map((c) => c.trim().toUpperCase()) ?? SEED_COUNTRIES;
if (countries.some((c) => !/^[A-Z]{2}$/.test(c))) throw new Error('--countries takes two-letter codes, e.g. KR,IR,FR');

await connectDb();
await ensureIndexes();
console.log(`Sources: ${configuredProviders().map((p) => p.name).join(', ') || 'none enabled'}`);
const plan = values['details-only'] ? [] : importPlan(countries, undefined, Number(values['per-country']));
const sum = await runImport(plan, ({ provider, query: q, done, total, error, sum: s }) => {
  const label = `${provider} ${q.country} ${q.mediaType} ${q.tier}`;
  console.log(`[${done}/${total}] ${label}: ${error ? `FAILED (${error instanceof Error ? error.message : 'unknown error'})` : `${s.saved} saved so far`}`);
});
console.log('Fetching full details for new titles...');
const details = await enrichBacklog(5_000);
console.log(`Details: ${details.detailed} from TMDB, ${details.opened} from Wikimedia, ${details.failed} failed.`);
console.log(`Catalogue: ${await Movie.countDocuments()} films, ${await Series.countDocuments()} series.`);
if (sum.failedQueries || details.failed) console.log('Some requests failed. Run again to continue; existing titles are merged, not duplicated.');
await disconnectDb();
