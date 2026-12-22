import { titleSimilarity } from './similarity.js';
import type { EngineCandidate } from './types.js';

/** Fewer holdout positives than this and the metrics would be noise. */
export const MIN_HOLDOUT_POSITIVES = 10;

export function precisionAtK(ranked: string[], relevant: ReadonlyMap<string, number>, k: number): number {
  return ranked.slice(0, k).filter((id) => relevant.has(id)).length / k;
}

export function recallAtK(ranked: string[], relevant: ReadonlyMap<string, number>, k: number): number {
  return relevant.size ? ranked.slice(0, k).filter((id) => relevant.has(id)).length / relevant.size : 0;
}

/** Graded by the user's own rating, discounted by log rank. */
export function ndcgAtK(ranked: string[], relevant: ReadonlyMap<string, number>, k: number): number {
  const dcg = (gains: number[]) => gains.reduce((s, g, i) => s + g / Math.log2(i + 2), 0);
  const ideal = dcg([...relevant.values()].sort((a, b) => b - a).slice(0, k));
  return ideal ? dcg(ranked.slice(0, k).map((id) => relevant.get(id) ?? 0)) / ideal : 0;
}

export function intraListDiversity(items: EngineCandidate[]): number {
  if (items.length < 2) return 0;
  let sum = 0;
  let n = 0;
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++, n++) sum += 1 - titleSimilarity(items[i]!, items[j]!);
  }
  return sum / n;
}

/** Mean self-information. Higher means less mainstream. */
export function novelty(items: EngineCandidate[]): number {
  if (!items.length) return 0;
  return items.reduce((s, c) => s - Math.log2(Math.max(c.popularity, 0.001)), 0) / items.length;
}

/** Chronological split: everything the model may see happened strictly before everything it is tested on. */
export function chronologicalSplit<T extends { occurredAt: number }>(events: T[], trainShare = 0.7): { train: T[]; test: T[]; cutoff: number } {
  const sorted = [...events].sort((a, b) => a.occurredAt - b.occurredAt);
  const cutoff = sorted[Math.floor(sorted.length * trainShare)]?.occurredAt ?? 0;
  return { train: sorted.filter((e) => e.occurredAt < cutoff), test: sorted.filter((e) => e.occurredAt >= cutoff), cutoff };
}
