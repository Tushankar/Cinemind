import type { RatingsDto } from '../../../shared/contracts.js';
import { clamp } from '../../../utils/misc.js';

const PRIOR_VOTES = 50;
const PRIOR_MEAN = 6.3;
/** Critic aggregates arrive without a vote count, so each counts as a modest fixed sample. */
const CRITIC_VOTES = 40;
/** Beyond this, more votes say more about fame than about quality. */
const MAX_VOTES = 2_000;
/**
 * Small audiences are mostly fans: titles with 50 to 200 votes score above 8.6 as often as those with 5,000 votes
 * score above 8.5. So the part of a score above "good" is credited only as far as a wide audience backs it.
 */
const GOOD = 7.5;
const WIDE_AUDIENCE = 1_500;
const earned = (score: number, votes: number) => (score <= GOOD ? score : GOOD + (score - GOOD) * (votes / (votes + WIDE_AUDIENCE)));

/** Bayesian-shrunk rating on 0..1, pooled across providers. Popularity plays no part. */
export function bayesianQuality(r: RatingsDto): { quality: number; hasRatings: boolean } {
  const samples: { score: number; votes: number }[] = [];
  const add = (score: number | undefined, votes: number) => {
    if (score !== undefined && Number.isFinite(score) && votes > 0) {
      samples.push({ score: clamp(score, 0, 10), votes: Math.min(votes, MAX_VOTES) });
    }
  };
  for (const site of [r.tmdb, r.imdb]) if (site) add(earned(site.average, site.voteCount), site.voteCount);
  add(r.rottenTomatoes?.criticsScore === undefined ? undefined : r.rottenTomatoes.criticsScore / 10, CRITIC_VOTES);
  add(r.metacritic?.score === undefined ? undefined : r.metacritic.score / 10, CRITIC_VOTES);

  const votes = samples.reduce((s, x) => s + x.votes, 0);
  const sum = samples.reduce((s, x) => s + x.score * x.votes, 0);
  return { quality: (sum + PRIOR_VOTES * PRIOR_MEAN) / (votes + PRIOR_VOTES) / 10, hasRatings: samples.length > 0 };
}
