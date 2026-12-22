import { Schema, model } from 'mongoose';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import type { AiUsageDto } from '../../shared/contracts.js';
import { AppError } from '../../shared/errors.js';

/** One row per day, purpose and model, so what the AI costs is measured rather than guessed. Holds no user data. */
interface UsageDoc {
  day: string;
  purpose: string;
  model: string;
  calls: number;
  inputTokens: number;
  cachedTokens: number;
  outputTokens: number;
  costUsd: number;
}
const count = { type: Number, default: 0 };
const schema = new Schema<UsageDoc>(
  { day: { type: String, required: true }, purpose: { type: String, required: true }, model: { type: String, required: true }, calls: count, inputTokens: count, cachedTokens: count, outputTokens: count, costUsd: count },
  { collection: 'aiUsage' },
);
schema.index({ day: 1, purpose: 1, model: 1 }, { unique: true });
export const AiUsage = model<UsageDoc>('AiUsage', schema);

/** US dollars per million tokens, from the provider's model pages in December 2026: input, cached input, output. */
const PRICES: Record<string, [number, number, number]> = {
  'gpt-5.5': [5, 0.5, 30],
  'gpt-5.4-mini': [0.75, 0.075, 4.5],
  'text-embedding-3-large': [0.13, 0.13, 0],
};
/** A model without a listed price counts as the dearest one, so the daily limit errs on the safe side. */
const UNLISTED = PRICES['gpt-5.5']!;

export function costOf(name: string, input: number, cached: number, output: number): number {
  const [i, c, o] = PRICES[name] ?? UNLISTED;
  return ((input - cached) * i + cached * c + output * o) / 1_000_000;
}

const today = () => new Date().toISOString().slice(0, 10);

export async function recordUsage(purpose: string, name: string, input = 0, cached = 0, output = 0): Promise<void> {
  try {
    await AiUsage.updateOne(
      { day: today(), purpose, model: name },
      { $inc: { calls: 1, inputTokens: input, cachedTokens: cached, outputTokens: output, costUsd: costOf(name, input, cached, output) } },
      { upsert: true },
    );
  } catch (err) {
    // Counting must never cost the viewer their answer.
    logger.warn({ err: err instanceof Error ? err.message : err }, 'Could not record AI usage');
  }
}

/**
 * Stops written AI replies once the day's allowance is spent. Ranking, search and explanations carry on without them.
 * Embeddings are counted but never stopped: they cost next to nothing and the ranking depends on them.
 */
export async function assertWithinBudget(): Promise<void> {
  const limit = env().AI_DAILY_BUDGET_USD;
  if (!limit) return;
  const [row] = await AiUsage.aggregate<{ spent: number }>([{ $match: { day: today() } }, { $group: { _id: null, spent: { $sum: '$costUsd' } } }]);
  if (row && row.spent >= limit) throw new AppError('PROVIDER_UNAVAILABLE', "Today's AI allowance is used up. Recommendations and search still work, and the assistant is back tomorrow.");
}

export async function usageReport(days: number): Promise<AiUsageDto> {
  const from = new Date(Date.now() - (days - 1) * 86_400_000).toISOString().slice(0, 10);
  const rows = await AiUsage.find({ day: { $gte: from } }).sort({ day: -1, costUsd: -1 }).select('-_id -__v').lean<UsageDoc[]>();
  const sum = (list: UsageDoc[]) => list.reduce((s, r) => s + r.costUsd, 0);
  return { dailyBudgetUsd: env().AI_DAILY_BUDGET_USD, todayUsd: sum(rows.filter((r) => r.day === today())), totalUsd: sum(rows), rows };
}
