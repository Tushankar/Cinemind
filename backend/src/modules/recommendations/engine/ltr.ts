import { COMPONENTS, type Breakdown, type Scored } from './types.js';

/** Below this many labelled pairs a learned ranker would only memorise noise. */
export const MIN_PAIRS = 150;

export interface LabelledItem {
  breakdown: Breakdown;
  /** Items compete only with others from the same slate. */
  slateId: string;
  /** 1 = liked/saved/rated well, 0 = shown and passed over or disliked. */
  label: 0 | 1;
  at: number;
}
export interface LearnedRanker {
  weights: number[];
  trainedPairs: number;
  holdoutAccuracy: number;
  baselineAccuracy: number;
}
export type TrainingResult =
  | { status: 'insufficient_data'; pairs: number; required: number }
  | { status: 'rejected'; pairs: number; holdoutAccuracy: number; baselineAccuracy: number }
  | { status: 'trained'; ranker: LearnedRanker };

const toVector = (b: Breakdown) => COMPONENTS.map((c) => b[c]);

export function buildPairs(items: LabelledItem[]): { diff: number[]; at: number }[] {
  const slates = new Map<string, LabelledItem[]>();
  for (const i of items) slates.set(i.slateId, [...(slates.get(i.slateId) ?? []), i]);
  const pairs: { diff: number[]; at: number }[] = [];
  for (const slate of slates.values()) {
    for (const pos of slate.filter((i) => i.label === 1)) {
      for (const neg of slate.filter((i) => i.label === 0)) {
        const a = toVector(pos.breakdown);
        const b = toVector(neg.breakdown);
        pairs.push({ diff: a.map((x, i) => x - b[i]!), at: Math.max(pos.at, neg.at) });
      }
    }
  }
  return pairs.sort((x, y) => x.at - y.at);
}

const dot = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i]!, 0);
const accuracy = (w: number[], pairs: { diff: number[] }[]) => pairs.filter((p) => dot(w, p.diff) > 0).length / pairs.length;

/**
 * Pairwise logistic ranker over the transparent score components. It is adopted only if it beats the
 * hand-set weights on the most recent 20% of pairs, which it never trains on.
 */
export function trainRanker(items: LabelledItem[], baseline: Breakdown): TrainingResult {
  const pairs = buildPairs(items);
  if (pairs.length < MIN_PAIRS) return { status: 'insufficient_data', pairs: pairs.length, required: MIN_PAIRS };
  const cut = Math.floor(pairs.length * 0.8);
  const train = pairs.slice(0, cut);
  const holdout = pairs.slice(cut);

  const start = toVector(baseline);
  const w = [...start];
  const l2 = 0.01;
  for (let epoch = 0; epoch < 200; epoch++) {
    const grad = w.map((x, i) => l2 * (x - start[i]!)); // regularise toward the hand-set weights, not zero
    for (const p of train) {
      const err = 1 / (1 + Math.exp(dot(w, p.diff)));
      for (let i = 0; i < w.length; i++) grad[i]! -= (err * p.diff[i]!) / train.length;
    }
    for (let i = 0; i < w.length; i++) w[i]! -= 0.5 * grad[i]!;
  }

  const holdoutAccuracy = accuracy(w, holdout);
  const baselineAccuracy = accuracy(start, holdout);
  if (holdoutAccuracy <= baselineAccuracy) {
    return { status: 'rejected', pairs: pairs.length, holdoutAccuracy, baselineAccuracy };
  }
  return { status: 'trained', ranker: { weights: w, trainedPairs: train.length, holdoutAccuracy, baselineAccuracy } };
}

/** Averages the hand-set and learned scores, so one bad training run cannot take over the ranking. */
export function blendLearnedScores(scored: Scored[], ranker: LearnedRanker): Scored[] {
  if (!scored.length) return scored;
  const learned = scored.map((s) => dot(ranker.weights, toVector(s.breakdown)));
  const rescale = (xs: number[]) => {
    const lo = Math.min(...xs);
    const span = Math.max(...xs) - lo || 1;
    return xs.map((x) => (x - lo) / span);
  };
  const a = rescale(scored.map((s) => s.score));
  const b = rescale(learned);
  const lo = Math.min(...scored.map((s) => s.score));
  const span = Math.max(...scored.map((s) => s.score)) - lo;
  return scored
    .map((s, i) => ({ ...s, score: lo + span * (0.5 * a[i]! + 0.5 * b[i]!) }))
    .sort((x, y) => y.score - x.score || (x.candidate.id < y.candidate.id ? -1 : 1));
}
