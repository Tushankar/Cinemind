import type { Scored, ScoringConfig, ScoringProfile } from './types.js';

export type BucketStats = Record<string, { positive: number; negative: number }>;

const FAMILIAR = { affinity: 0.1, confidence: 0.2 };

/** The unfamiliar territory a title belongs to, or null if it sits inside what the user already likes. */
export function explorationBucket(s: Scored, profile: ScoringProfile): string | null {
  const known = (group: 'country' | 'genre', key: string) => {
    const p = profile.preferences[group][key];
    return p !== undefined && p.confidence >= FAMILIAR.confidence;
  };
  const country = s.candidate.countries.find((c) => !known('country', c));
  if (country) return `country:${country}`;
  const genre = s.candidate.genres.find((g) => !known('genre', g));
  return genre ? `genre:${genre}` : null;
}

function sampleGamma(shape: number, rng: () => number): number {
  // Marsaglia-Tsang; shape is always >= 1 here.
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    const u1 = Math.max(rng(), 1e-12);
    const x = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * rng());
    const v = (1 + c * x) ** 3;
    if (v > 0 && Math.log(Math.max(rng(), 1e-12)) < 0.5 * x * x + d - d * v + d * Math.log(v)) return d * v;
  }
}

export function sampleBeta(a: number, b: number, rng: () => number): number {
  const x = sampleGamma(a, rng);
  return x / (x + sampleGamma(b, rng));
}

/**
 * Stage D. Thompson sampling over unfamiliar countries and genres: territory where past wildcards landed is
 * revisited more often, territory that flopped less often, and untried territory still gets a chance.
 */
export function pickExploration(
  pool: Scored[],
  profile: ScoringProfile,
  stats: BucketStats,
  count: number,
  cfg: ScoringConfig,
  rng: () => number,
): { scored: Scored; bucket: string }[] {
  const buckets = new Map<string, Scored[]>();
  for (const s of pool) {
    if (s.breakdown.negativeCompatibility > 0.5 || s.candidate.quality < cfg.explorationQualityFloor) continue;
    if (!s.candidate.hasOverview) continue;
    const key = explorationBucket(s, profile);
    if (!key) continue;
    const list = buckets.get(key) ?? [];
    list.push(s);
    buckets.set(key, list);
  }
  const merit = (s: Scored) =>
    0.6 * s.breakdown.predictedEnjoyment + 0.2 * s.breakdown.narrativeMatch + 0.2 * (1 - s.breakdown.negativeCompatibility);
  for (const list of buckets.values()) list.sort((a, b) => merit(b) - merit(a) || (a.candidate.id < b.candidate.id ? -1 : 1));

  const picks: { scored: Scored; bucket: string }[] = [];
  while (picks.length < count && buckets.size) {
    let best = '';
    let bestDraw = -1;
    for (const key of [...buckets.keys()].sort()) {
      const s = stats[key];
      const draw = sampleBeta(1 + (s?.positive ?? 0), 1 + (s?.negative ?? 0), rng);
      if (draw > bestDraw) [best, bestDraw] = [key, draw];
    }
    // One wildcard per territory, so a slate explores several directions.
    picks.push({ scored: buckets.get(best)![0]!, bucket: best });
    buckets.delete(best);
  }
  return picks;
}
