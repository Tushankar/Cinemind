import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const blankToUndefined = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);
const optionalString = z.preprocess(blankToUndefined, z.string().optional());
const flag = (fallback: boolean) =>
  z.preprocess(blankToUndefined, z.enum(['true', 'false']).default(fallback ? 'true' : 'false')).transform((v) => v === 'true');
const withDefault = (fallback: string) => z.preprocess(blankToUndefined, z.string().default(fallback));

/** Databases CineMind must never write to, even if misconfigured. */
const RESERVED_DB_NAMES = new Set(['admin', 'local', 'config', 'test']);

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(4000),
    LOG_LEVEL: z.enum(['silent', 'debug', 'info', 'warn', 'error']).default('info'),
    WEB_ORIGIN: withDefault('http://localhost:3000').transform((v) => v.split(',').map((s) => s.trim().replace(/\/$/, ''))),
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).default(0),

    MONGODB_URI: z.string().regex(/^mongodb(\+srv)?:\/\//, 'must be a mongodb:// or mongodb+srv:// URI'),
    // Required, never inferred from the URI: a shared cluster's URI can name another app's database.
    MONGODB_DB_NAME: z
      .string()
      .regex(/^cinemind([_-][a-z0-9_-]+)?$/, 'must be "cinemind" or start with "cinemind_"')
      .refine((n) => !RESERVED_DB_NAMES.has(n)),
    VECTOR_SEARCH_MODE: z.enum(['auto', 'atlas', 'memory']).default('auto'),

    JWT_SECRET: z.string().min(32, 'must be at least 32 characters (run `npm run setup`)'),
    ACCESS_TOKEN_TTL_MIN: z.coerce.number().positive().default(15),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().positive().default(30),
    ALLOW_PUBLIC_REGISTRATION: flag(false),

    /** Both are needed for "Continue with Google". Without them the button is not shown. */
    GOOGLE_CLIENT_ID: optionalString,
    GOOGLE_CLIENT_SECRET: optionalString,
    GOOGLE_AUTH_URL: withDefault('https://accounts.google.com/o/oauth2/v2/auth'),
    GOOGLE_TOKEN_URL: withDefault('https://oauth2.googleapis.com/token'),
    GOOGLE_KEYS_URL: withDefault('https://www.googleapis.com/oauth2/v3/certs'),

    HTTP_USER_AGENT: withDefault('movie-catalogue-client/1.0'),
    WIKIMEDIA_ENABLED: flag(true),
    /** Defaults to Wikimedia's published allowance: 200 a minute with contact details in the User-Agent, 10 without. */
    WIKIMEDIA_REQUESTS_PER_MINUTE: z.preprocess(blankToUndefined, z.coerce.number().int().positive().optional()),
    WIKIDATA_API_URL: withDefault('https://www.wikidata.org/w/api.php'),
    WIKIDATA_SPARQL_URL: withDefault('https://query.wikidata.org/sparql'),
    WIKIPEDIA_API_URL: withDefault('https://en.wikipedia.org/w/api.php'),

    TMDB_API_READ_ACCESS_TOKEN: optionalString,
    TMDB_API_KEY: optionalString,
    TMDB_API_URL: withDefault('https://api.themoviedb.org/3'),
    TMDB_AI_USE_PERMITTED: flag(false),
    OMDB_API_KEY: optionalString,
    OMDB_API_URL: withDefault('https://www.omdbapi.com/'),

    OPENAI_API_KEY: optionalString,
    OPENAI_BASE_URL: optionalString,
    OPENAI_MODEL: withDefault('gpt-5.4-mini'),
    OPENAI_FAST_MODEL: withDefault('gpt-5.4-mini'),
    OPENAI_EMBEDDING_MODEL: withDefault('text-embedding-3-large'),
    /** Written AI replies stop for the day once this much is spent. 0 turns the limit off. */
    AI_DAILY_BUDGET_USD: z.coerce.number().min(0).default(1),
    EMBEDDING_DIMENSIONS: z.coerce.number().int().min(64).max(3072).default(1536),

    JOBS_ENABLED: flag(true),
  })
  .refine((e) => e.NODE_ENV !== 'production' || e.WEB_ORIGIN.every((o) => o.startsWith('https://')), {
    path: ['WEB_ORIGIN'],
    message: 'must use https:// in production',
  });

export type Env = z.infer<typeof envSchema>;

export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    // Names and reasons only. Values may be secrets.
    const lines = result.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid environment configuration:\n${lines.join('\n')}`);
  }
  return result.data;
}

let cached: Env | undefined;

export function env(): Env {
  if (!cached) {
    const file = fileURLToPath(new URL('../../.env', import.meta.url));
    if (process.env.NODE_ENV !== 'test' && existsSync(file)) process.loadEnvFile(file);
    cached = parseEnv(process.env);
  }
  return cached;
}

/** Test hook: swap configuration without touching process.env. */
export function setEnvForTests(source: Record<string, string | undefined>): Env {
  cached = parseEnv(source);
  return cached;
}
