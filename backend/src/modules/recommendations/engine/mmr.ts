import { titleSimilarity } from './similarity.js';
import type { Ranked, RequestConstraints, Scored, ScoringConfig } from './types.js';

export interface MmrOptions {
  k: number;
  lambda: number;
  config: ScoringConfig['mmr'];
  request: RequestConstraints;
}

/** Stage E. Greedy maximal marginal relevance with soft caps on franchise and country. */
export function mmrRerank(scored: Scored[], opts: MmrOptions, preselected: Scored[] = []): Ranked[] {
  const { k, lambda, config, request } = opts;
  const taken = new Set(preselected.map((p) => p.candidate.id));
  const pool = scored.filter((s) => !taken.has(s.candidate.id)).slice(0, config.poolSize);
  if (!pool.length) return [];

  const hi = Math.max(...pool.map((s) => s.score));
  const lo = Math.min(...pool.map((s) => s.score));
  const norm = (s: Scored) => (hi > lo ? (s.score - lo) / (hi - lo) : 1);

  const chosen: Ranked[] = [];
  const maxSim = new Map(pool.map((s) => [s.candidate.id, Math.max(0, ...preselected.map((p) => titleSimilarity(s.candidate, p.candidate)))]));
  const franchise = new Map<string, number>();
  const country = new Map<string, number>();
  const countryCap = Math.max(1, Math.ceil(k * config.maxCountryShare));
  const capCountries = request.countries.length === 0 && request.languages.length === 0;

  const withinCaps = (s: Scored) => {
    const { collection, countries } = s.candidate;
    if (collection && (franchise.get(collection) ?? 0) >= config.maxPerFranchise) return false;
    const origin = countries[0];
    return !(capCountries && origin && (country.get(origin) ?? 0) >= countryCap);
  };

  const remaining = new Set(pool);
  while (chosen.length < k && remaining.size) {
    // Caps are soft: once nothing satisfies them, fill the slate anyway rather than return a short one.
    let eligible = [...remaining].filter(withinCaps);
    if (!eligible.length) eligible = [...remaining];
    let best = eligible[0]!;
    let bestValue = -Infinity;
    for (const s of eligible) {
      const value = lambda * norm(s) - (1 - lambda) * maxSim.get(s.candidate.id)!;
      if (value > bestValue) [best, bestValue] = [s, value];
    }
    remaining.delete(best);
    chosen.push({ ...best, exploration: false, bucket: null, diversityPenalty: (1 - lambda) * maxSim.get(best.candidate.id)! });
    const { collection, countries } = best.candidate;
    if (collection) franchise.set(collection, (franchise.get(collection) ?? 0) + 1);
    if (countries[0]) country.set(countries[0], (country.get(countries[0]) ?? 0) + 1);
    for (const s of remaining) {
      const sim = titleSimilarity(s.candidate, best.candidate);
      if (sim > maxSim.get(s.candidate.id)!) maxSim.set(s.candidate.id, sim);
    }
  }
  return chosen;
}
