import { clamp } from '../../../utils/misc.js';
import type { EngineCandidate, RatedTitle } from './types.js';

/** What most people give a film when nothing else is known, matching the prior in quality.ts. */
const CONSENSUS = 6.3;
/** People rate above the middle of the scale. Shrinking toward this keeps the first few ratings from skewing it. */
const TYPICAL_RATING = 7;
const TYPICAL_WEIGHT = 5;
/** How much one rating is trusted against the pattern in the others. */
const NOISE = 1;
const MIX = { story: 0.5, genre: 0.2, era: 0.15, people: 0.15 };
/** Rating points either side of average that span the whole 0..1 scale. */
const HALF_RANGE = 3;
/** Rating points a past opinion must add before it is given as a reason. */
const WORTH_MENTIONING = 0.08;
/** A reason must also carry this share of the strongest one, so a minor influence is never presented as the reason. */
const SHARE_OF_STRONGEST = 0.4;

/** A liked title given as a reason, with the rating points it added. */
export type Reason = RatedTitle & { lift: number };

export interface EnjoymentModel {
  /** How much the viewer would enjoy the title, 0..1. */
  predict(c: EngineCandidate): number;
  /** The liked titles that raised this prediction most, strongest first. Empty when none clearly did. */
  because: (c: EngineCandidate, max?: number) => Reason[];
}

type Features = Pick<EngineCandidate, 'genres' | 'year' | 'people'>;

/** Runs hundreds of thousands of times per request, so it avoids building sets. */
function countShared(a: string[], b: string[]): number {
  let n = 0;
  for (const x of a) if (b.includes(x)) n++;
  return n;
}

function metadataKernel(a: Features, b: Features): number {
  const era = a.year === null || b.year === null ? 0 : Math.exp(-Math.abs(a.year - b.year) / 12);
  const genres = countShared(a.genres, b.genres);
  const genre = genres / (a.genres.length + b.genres.length - genres || 1);
  return MIX.genre * genre + MIX.era * era + MIX.people * Math.min(1, countShared(a.people, b.people) / 2);
}

/** Unit vector of what sets a title apart from the catalogue as a whole. Null without an embedding. */
function distinctive(c: EngineCandidate, common: ArrayLike<number> | undefined): Float64Array | null {
  const v = c.vector;
  if (!v) return null;
  if (common && common.length !== v.length) throw new Error('Vector dimension mismatch');
  // Plain loops: the typed-array callbacks are about ten times slower, and this runs for every candidate.
  const out = new Float64Array(v.length);
  let sum = 0;
  for (let i = 0; i < out.length; i++) {
    const x = v[i]! - (common ? common[i]! : 0);
    out[i] = x;
    sum += x * x;
  }
  const norm = Math.sqrt(sum);
  if (norm < 1e-9) return null;
  for (let i = 0; i < out.length; i++) out[i]! /= norm;
  return out;
}

function dot(a: Float64Array, b: Float64Array): number {
  if (a.length !== b.length) throw new Error('Vector dimension mismatch');
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i]! * b[i]!;
  return s;
}

/** Solves K x = y for a symmetric positive definite K, by Cholesky decomposition. Overwrites K. */
function solve(K: Float64Array[], y: number[]): number[] {
  const n = y.length;
  for (let j = 0; j < n; j++) {
    for (let k = 0; k < j; k++) {
      const f = K[j]![k]!;
      for (let i = j; i < n; i++) K[i]![j]! -= K[i]![k]! * f;
    }
    const d = Math.sqrt(Math.max(K[j]![j]!, 1e-9));
    for (let i = j; i < n; i++) K[i]![j]! /= d;
  }
  const x = [...y];
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < i; k++) x[i]! -= K[i]![k]! * x[k]!;
    x[i]! /= K[i]![i]!;
  }
  for (let i = n - 1; i >= 0; i--) {
    for (let k = i + 1; k < n; k++) x[i]! -= K[k]![i]! * x[k]!;
    x[i]! /= K[i]![i]!;
  }
  return x;
}

/**
 * Predicts how much this viewer would enjoy a title, 0..1. Starts from what people in general think of it and
 * adds how this viewer has differed from them on similar titles (kernel ridge regression, which is the mean of a
 * Gaussian process). An average "taste vector" only says what liked titles have in common; this also learns from
 * dislikes, from lukewarm ratings, and from disagreeing with everyone else, which is where taste shows most.
 */
export function fitEnjoyment(rated: RatedTitle[], common?: ArrayLike<number>): EnjoymentModel {
  const consensus = (c: EngineCandidate) => c.quality * 10 - CONSENSUS;
  const beyondConsensus = rated.map((r) => 5.5 + 4.5 * r.polarity - consensus(r.candidate));
  const usual = (beyondConsensus.reduce((s, x) => s + x, 0) + TYPICAL_WEIGHT * TYPICAL_RATING) / (rated.length + TYPICAL_WEIGHT);
  const stories = rated.map((r) => distinctive(r.candidate, common));

  const K = rated.map((a, i) =>
    Float64Array.from(rated, (b, j) => {
      if (j > i) return 0; // only the lower triangle is read
      const [x, y] = [stories[i]!, stories[j]!];
      const story = x && y ? MIX.story * dot(x, y) : 0;
      return story + metadataKernel(a.candidate, b.candidate) + (i === j ? NOISE / Math.max(a.weight ?? 1, 0.1) : 0);
    }),
  );
  const alpha = solve(K, beyondConsensus.map((x) => x - usual));

  // The story part is linear, so every rated title folds into one vector and scoring stays cheap.
  const dimensions = stories.find((s) => s !== null)?.length ?? 0;
  const direction = new Float64Array(dimensions);
  stories.forEach((s, j) => s?.forEach((x, i) => (direction[i]! += MIX.story * alpha[j]! * x)));

  return {
    predict(c) {
      const own = dimensions ? distinctive(c, common) : null;
      const difference = (own ? dot(own, direction) : 0) + rated.reduce((s, r, j) => s + alpha[j]! * metadataKernel(c, r.candidate), 0);
      return clamp(0.5 + (consensus(c) + difference) / (2 * HALF_RANGE), 0, 1);
    },
    because(c, max = 2) {
      const own = distinctive(c, common);
      const reasons = rated
        .map((r, j) => {
          const story = own && stories[j] ? MIX.story * dot(own, stories[j]) : 0;
          return { r, lift: alpha[j]! * (story + metadataKernel(c, r.candidate)) };
        })
        .filter((x) => x.r.polarity > 0.2 && x.lift >= WORTH_MENTIONING && x.r.candidate.id !== c.id)
        .sort((a, b) => b.lift - a.lift);
      return reasons
        .filter((x) => x.lift >= SHARE_OF_STRONGEST * reasons[0]!.lift)
        .slice(0, max)
        .map((x) => ({ ...x.r, lift: x.lift }));
    },
  };
}
