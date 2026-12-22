import OpenAI from 'openai';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { AppError } from '../../shared/errors.js';
import { assertWithinBudget, recordUsage } from './usage.js';

let client: { key: string; sdk: OpenAI } | undefined;

export const openaiConfigured = () => Boolean(env().OPENAI_API_KEY);

function sdk(): OpenAI {
  const { OPENAI_API_KEY: apiKey, OPENAI_BASE_URL: baseURL } = env();
  if (!apiKey) {
    throw new AppError('PROVIDER_KEY_MISSING', 'The AI provider is not configured. Set OPENAI_API_KEY in backend/.env.');
  }
  if (client?.key !== `${apiKey}|${baseURL}`) {
    client = { key: `${apiKey}|${baseURL}`, sdk: new OpenAI({ apiKey, baseURL: baseURL ?? null, timeout: 45_000, maxRetries: 2 }) };
  }
  return client.sdk;
}

function toAppError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  const status = err instanceof OpenAI.APIError ? (err.status as number | undefined) : undefined;
  // The provider's message can echo request content, so only the status is logged.
  logger.warn({ status, name: err instanceof Error ? err.name : 'unknown' }, 'OpenAI request failed');
  if (status === 401 || status === 403) return new AppError('PROVIDER_UNAVAILABLE', 'The AI provider rejected the configured API key.');
  if (status === 404) return new AppError('PROVIDER_UNAVAILABLE', 'The configured AI model is not available to this API key.');
  if (status === 429) return new AppError('PROVIDER_UNAVAILABLE', 'The AI provider is rate limiting requests or out of quota.');
  return new AppError('PROVIDER_UNAVAILABLE', 'The AI provider did not respond successfully. Try again shortly.');
}

export async function embedTexts(texts: string[]): Promise<number[][]> {
  try {
    const { OPENAI_EMBEDDING_MODEL: model, EMBEDDING_DIMENSIONS: dimensions } = env();
    const res = await sdk().embeddings.create({ model, dimensions, input: texts, encoding_format: 'float' });
    await recordUsage('embeddings', model, res.usage?.prompt_tokens);
    const vectors = [...res.data].sort((a, b) => a.index - b.index).map((d) => d.embedding);
    if (vectors.length !== texts.length || vectors.some((v) => v.length !== dimensions)) {
      throw new AppError('PROVIDER_UNAVAILABLE', 'The AI provider returned embeddings of an unexpected shape.');
    }
    return vectors;
  } catch (err) {
    throw toAppError(err);
  }
}

/** Models that accept a reasoning setting. Others reject the request when it is sent. */
const THINKS = /^(?:gpt-5|o\d)/;

/** Structured output: the reply must match `schema`, or this throws. */
export async function generateJson<T extends z.ZodType>(opts: {
  tier: 'fast' | 'main';
  name: string;
  schema: T;
  instructions: string;
  input: string;
  maxOutputTokens?: number;
}): Promise<z.infer<T>> {
  const model = opts.tier === 'fast' ? env().OPENAI_FAST_MODEL : env().OPENAI_MODEL;
  try {
    await assertWithinBudget();
    const res = await sdk().responses.create({
      model,
      // Everything asked here is short. Thinking for longer doubled the wait and the cost without better answers.
      ...(THINKS.test(model) && { reasoning: { effort: 'low' as const } }),
      instructions: opts.instructions,
      input: opts.input,
      max_output_tokens: opts.maxOutputTokens ?? 4_000,
      store: false,
      text: { format: { type: 'json_schema', name: opts.name, strict: true, schema: z.toJSONSchema(opts.schema) } },
    });
    const u = res.usage;
    await recordUsage(opts.name, model, u?.input_tokens, u?.input_tokens_details?.cached_tokens, u?.output_tokens);
    const parsed = opts.schema.safeParse(JSON.parse(res.output_text));
    if (!parsed.success) throw new AppError('PROVIDER_UNAVAILABLE', 'The AI provider returned a reply in the wrong format.');
    return parsed.data;
  } catch (err) {
    if (err instanceof SyntaxError) throw new AppError('PROVIDER_UNAVAILABLE', 'The AI provider returned an unreadable reply.');
    throw toAppError(err);
  }
}
