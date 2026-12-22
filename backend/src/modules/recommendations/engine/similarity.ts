import { clamp, cosine, jaccard } from '../../../utils/misc.js';
import type { EngineCandidate } from './types.js';

/** What two titles share on paper, 0..1: genres, origin, story traits, people. */
function factSimilarity(a: EngineCandidate, b: EngineCandidate): number {
  const genre = jaccard(a.genres, b.genres);
  const origin =
    (jaccard(a.countries, b.countries) > 0 ? 0.5 : 0) + (a.language !== null && a.language === b.language ? 0.5 : 0);
  const sameFranchise = a.collection !== null && a.collection === b.collection;
  const sharedPeople = a.people.some((p) => b.people.includes(p));
  const traits = jaccard(
    a.traits.map((t) => t.key),
    b.traits.map((t) => t.key),
  );
  const cluster = Math.max(sameFranchise ? 1 : 0, sharedPeople ? 0.8 : 0, traits);

  return 0.4 * genre + 0.3 * origin + 0.3 * cluster;
}

/** Composite title-to-title similarity, 0..1. Falls back to the facts when either title has no embedding. */
export function titleSimilarity(a: EngineCandidate, b: EngineCandidate): number {
  const facts = factSimilarity(a, b);
  return a.vector && b.vector ? 0.5 * Math.max(0, cosine(a.vector, b.vector)) + 0.5 * facts : facts;
}

const less = (v: ArrayLike<number>, common: ArrayLike<number> | undefined) => (common ? Array.from(v, (x, i) => x - common[i]!) : v);
/** How many of the closest titles together set the top of the scale, so that one near-twin does not flatten the rest. */
const TOP = 5;

/**
 * How close each candidate is to the titles someone named, 0..1, as in "something like Toy Story".
 * Two film descriptions always resemble each other a good deal, so what every description shares is taken out first, and
 * closeness is judged against the other candidates: the middle of the field is 0, its closest titles are 1.
 */
export function closenessTo(anchors: EngineCandidate[], candidates: EngineCandidate[], common?: ArrayLike<number>): Map<string, number> {
  const named = anchors.map((a) => ({ a, vector: a.vector && less(a.vector, common) }));
  const raw = candidates.map((c) => {
    const vector = c.vector && less(c.vector, common);
    return Math.max(...named.map((n) => (vector && n.vector ? 0.6 * cosine(vector, n.vector) + 0.4 * factSimilarity(c, n.a) : 0.6 * factSimilarity(c, n.a))));
  });
  const sorted = [...raw].sort((x, y) => y - x);
  const top = sorted.slice(0, TOP);
  const high = top.reduce((s, x) => s + x, 0) / (top.length || 1);
  const low = sorted[Math.floor(sorted.length / 2)] ?? 0;
  return new Map(candidates.map((c, i) => [c.id, high > low ? clamp((raw[i]! - low) / (high - low), 0, 1) : 1]));
}
