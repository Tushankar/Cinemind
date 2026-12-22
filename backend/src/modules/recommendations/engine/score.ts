import { clamp, cosine } from '../../../utils/misc.js';
import { fitEnjoyment } from './enjoyment.js';
import { closenessTo, titleSimilarity } from './similarity.js';
import type {
  Breakdown,
  Component,
  EngineCandidate,
  RequestConstraints,
  Scored,
  ScoringConfig,
  ScoringContext,
  ScoringPreference,
  ScoringProfile,
} from './types.js';

const NEUTRAL = 0.5;
/** The strongest opinions are enough for nearest-neighbour scoring and keep it fast. */
const MAX_NEIGHBOUR_POOL = 60;
const MAX_GEM_WEIGHT = 0.1;
/** With this many ratings, what the viewer does outweighs what they said they like. */
const RATINGS_TO_TRUST = 20;
/** The share of predicted enjoyment handed to stated tastes when there are no ratings at all. */
const STATED_SHARE = 0.45;
/** How much of the decision moves to "close in meaning to what they loved" once there are ratings to average. */
const MEANING_SHARE = 0.1;
/** "Something like X" is a question about X. Taste then only orders the titles that are close to it. */
const NAMED_TITLE_WEIGHT = 0.7;
const to01 = (x: number) => clamp((x + 1) / 2, 0, 1);

/**
 * Confidence-weighted mean affinity in -1..1. Dimensions the profile knows nothing about do not dilute
 * the result; the constant keeps weak evidence close to neutral.
 */
function affinityMean(items: { key: string; value?: number }[], prefs: Record<string, ScoringPreference>): number {
  let num = 0;
  let den = 0.25;
  for (const { key, value = 1 } of items) {
    const p = prefs[key];
    if (!p) continue;
    num += p.affinity * p.confidence * value;
    den += p.confidence * value;
  }
  return num / den;
}

/**
 * How well a title's genres suit the viewer. The mean alone would let the plain genres a title also carries hide the
 * one the viewer loves, so the strongest liking counts as much as the average.
 */
function genreAffinity(genres: string[], prefs: Record<string, ScoringPreference>): number {
  const mean = affinityMean(keyed(genres), prefs);
  const best = Math.max(0, ...genres.map((g) => (prefs[g] ? prefs[g].affinity * prefs[g].confidence : 0)));
  return clamp(mean + best, -1, 1);
}

const keyed = (keys: (string | null)[]) => keys.filter((k): k is string => k !== null && k !== 'unknown').map((key) => ({ key }));

function rescaleCosine(x: number, cfg: ScoringConfig): number {
  return clamp((x - cfg.cosineFloor) / (cfg.cosineCeiling - cfg.cosineFloor), 0, 1);
}

function runtimeFit(c: EngineCandidate, r: ScoringProfile['runtime']): number | null {
  if (c.runtimeMinutes === null || c.mediaType !== 'movie') return null;
  if (r.max !== null && c.runtimeMinutes > r.max) return clamp(1 - (c.runtimeMinutes - r.max) / 45, 0, 1);
  if (r.min !== null && c.runtimeMinutes < r.min) return clamp(1 - (r.min - c.runtimeMinutes) / 45, 0, 1);
  if (r.max !== null || r.min !== null) return 1;
  if (r.mean === null) return null;
  const fit = Math.exp(-(((c.runtimeMinutes - r.mean) / 45) ** 2));
  return NEUTRAL + (fit - NEUTRAL) * r.confidence;
}

function negativeCompatibility(c: EngineCandidate, ctx: ScoringContext, cfg: ScoringConfig): number {
  const { profile } = ctx;
  let overlap = 0;
  const collect = (prefs: Record<string, ScoringPreference>, key: string, value: number) => {
    const p = prefs[key];
    if (p && p.affinity < 0) overlap += -p.affinity * p.confidence * value;
  };
  c.traits.forEach((t) => collect(profile.preferences.trait, t.key, t.value * t.confidence));
  c.genres.forEach((g) => collect(profile.preferences.genre, g, 0.7));
  if (c.pacing) collect(profile.preferences.pacing, c.pacing, 0.7);
  const traitPenalty = 1 - Math.exp(-1.5 * overlap);

  if (!profile.negativeVector) return traitPenalty;
  // Without an embedding the resemblance is unknown, not proven. Genres and traits count exactly as much as for any title.
  if (!c.vector) return 0.5 * traitPenalty;
  const toDisliked = rescaleCosine(cosine(c.vector, profile.negativeVector), cfg);
  const toLiked = profile.positiveVector ? rescaleCosine(cosine(c.vector, profile.positiveVector), cfg) : 0;
  // Only the part of the resemblance that is specific to disliked titles counts against it.
  return clamp(0.5 * traitPenalty + 0.5 * Math.max(0, toDisliked - toLiked) * 2, 0, 1);
}

/** Resemblance to titles the user rated, plus people, country, language and format affinity. */
function historicalFeedback(c: EngineCandidate, ctx: ScoringContext, cfg: ScoringConfig): number {
  const { preferences: p } = ctx.profile;
  const parts = [
    affinityMean(keyed(c.people), p.person),
    affinityMean(keyed(c.countries), p.country),
    affinityMean(keyed([c.language]), p.language),
    affinityMean(keyed(c.formats), p.format),
  ];
  // Summed, not averaged: loving Korean films should not count for a quarter because the cast is unknown.
  const base = clamp(parts.reduce((s, x) => s + x, 0), -1, 1);
  if (ctx.rated.length < cfg.minRatedForKnn) return to01(base);

  const neighbours = ctx.rated
    .slice(0, MAX_NEIGHBOUR_POOL)
    .filter((r) => r.candidate.id !== c.id)
    .map((r) => ({ sim: titleSimilarity(c, r.candidate), polarity: r.polarity }))
    .sort((a, b) => b.sim - a.sim)
    .slice(0, 5);
  const total = neighbours.reduce((s, n) => s + n.sim, 0);
  const knn = total ? neighbours.reduce((s, n) => s + n.sim * n.polarity, 0) / total : 0;
  return to01(0.4 * base + 0.6 * knn);
}

export function hasRequest(r: RequestConstraints): boolean {
  return Boolean(
    r.genres.length || r.countries.length || r.languages.length || r.traits.length || r.pacing || r.mediaTypes.length ||
      r.yearFrom !== null || r.yearTo !== null || r.runtimeMax !== null,
  );
}

/** Hard constraints are already met by now, so this rewards how fully the soft parts are met. */
function sessionIntent(c: EngineCandidate, ctx: ScoringContext, cfg: ScoringConfig): number {
  const { request: r, anchors } = ctx;
  const parts: number[] = [];
  if (r.genres.length) parts.push(r.genres.filter((g) => c.genres.includes(g)).length / r.genres.length);
  if (r.traits.length) {
    const strength = (key: string) => {
      const t = c.traits.find((x) => x.key === key);
      return t ? t.value * (0.5 + 0.5 * t.confidence) : 0;
    };
    parts.push(r.traits.reduce((s, k) => s + strength(k), 0) / r.traits.length);
  }
  if (r.pacing) parts.push(c.pacing === r.pacing ? 1 : c.pacing === null || c.pacing === 'unknown' ? 0.4 : 0.5);
  if (anchors.length) {
    const close = ctx.closeness?.get(c.id) ?? Math.max(...anchors.map((a) => titleSimilarity(c, a)));
    parts.push(close, close); // "like X" is the point of the request, so it counts double
  }
  if (ctx.subjectVector) {
    // Being about the subject outweighs everything else asked for. A title without an embedding cannot show it is.
    const about = c.vector ? rescaleCosine(cosine(c.vector, ctx.subjectVector), cfg) : 0;
    parts.push(about, about, about);
  }
  if (!parts.length) return hasRequest(r) ? 1 : NEUTRAL;
  return parts.reduce((s, x) => s + x, 0) / parts.length;
}

function metadataConfidence(c: EngineCandidate): number {
  return (
    (c.hasOverview ? 0.35 : 0) +
    (c.genres.length ? 0.2 : 0) +
    Math.min(c.traits.length, 3) * 0.1 +
    Math.min(c.keywords.length, 5) * 0.03
  );
}

/** Unfamiliar titles score higher, tilted by whether this user has shown a taste for hidden gems. */
function novelty(c: EngineCandidate, ctx: ScoringContext): number {
  const obscurity = 1 - c.popularity;
  const tilt = 0.5 + 0.5 * ctx.profile.hiddenGemAffinity;
  const unfamiliar = 0.5 + (obscurity - 0.5) * (0.4 + 0.6 * tilt);
  return clamp(unfamiliar * (ctx.shownBefore.has(c.id) ? 0.5 : 1), 0, 1);
}

export function weightsFor(ctx: ScoringContext, cfg: ScoringConfig): Breakdown {
  const w = { ...cfg.weights };
  if (ctx.mode === 'assistant' || ctx.anchors.length) {
    const intent = ctx.anchors.length ? NAMED_TITLE_WEIGHT : cfg.assistantIntentWeight;
    const scale = (1 - intent) / (1 - w.sessionIntentMatch);
    for (const k of Object.keys(w) as Component[]) if (k !== 'sessionIntentMatch' && w[k] > 0) w[k] *= scale;
    w.sessionIntentMatch = intent;
  }
  // Obscurity is no reason to recommend a title, unless the viewer has said they like digging for hidden gems.
  const digging = MAX_GEM_WEIGHT * Math.max(0, ctx.profile.hiddenGemAffinity);
  w.noveltyBonus += digging;
  w.predictedEnjoyment -= digging;
  const evidence = clamp(ctx.rated.length / RATINGS_TO_TRUST, 0, 1);
  // The average of a few loved titles is a rough guide, so its share grows with the number of ratings.
  w.predictedEnjoyment -= MEANING_SHARE * evidence;
  w.semanticSimilarity += MEANING_SHARE * evidence;
  // Until there are ratings to learn from, stated genres, languages and story traits carry more of the decision.
  const stated = STATED_SHARE * w.predictedEnjoyment * (1 - evidence);
  w.predictedEnjoyment -= stated;
  w.genreMatch += stated * 0.4;
  w.historicalFeedback += stated * 0.3;
  w.narrativeMatch += stated * 0.3;
  // Cold start: lean on what is known about the title and the request, not on a profile that barely exists.
  const maturity = clamp(ctx.profile.overallConfidence / cfg.coldStartBelow, 0, 1);
  if (maturity < 1) {
    const freed = (w.semanticSimilarity + w.historicalFeedback) * (1 - maturity);
    w.semanticSimilarity *= maturity;
    w.historicalFeedback *= maturity;
    w.sessionIntentMatch += freed * 0.35;
    w.narrativeMatch += freed * 0.25;
    w.predictedEnjoyment += freed * 0.4;
  }
  return w;
}

const enjoymentFor = (ctx: ScoringContext) => ctx.enjoyment ?? fitEnjoyment(ctx.rated, ctx.commonVector);

export function scoreCandidate(
  c: EngineCandidate,
  ctx: ScoringContext,
  cfg: ScoringConfig,
  weights = weightsFor(ctx, cfg),
  enjoyment = enjoymentFor(ctx),
): Scored {
  const { profile } = ctx;
  const pacingParts = [to01(affinityMean(keyed([c.pacing]), profile.preferences.pacing))];
  const fit = runtimeFit(c, profile.runtime);
  if (fit !== null) pacingParts.push(fit);

  const narrative = [
    ...c.traits.map((t) => ({ key: t.key, value: t.value * t.confidence })),
  ];
  const ending = affinityMean(keyed([c.ending]), profile.preferences.ending);

  const breakdown: Breakdown = {
    predictedEnjoyment: enjoyment.predict(c),
    semanticSimilarity:
      c.vector && profile.positiveVector ? rescaleCosine(cosine(c.vector, profile.positiveVector), cfg) : NEUTRAL,
    negativeCompatibility: negativeCompatibility(c, ctx, cfg),
    genreMatch: to01(genreAffinity(c.genres, profile.preferences.genre)),
    narrativeMatch: to01(clamp(affinityMean(narrative, profile.preferences.trait) + 0.25 * ending, -1, 1)),
    pacingMatch: pacingParts.reduce((s, x) => s + x, 0) / pacingParts.length,
    historicalFeedback: historicalFeedback(c, ctx, cfg),
    sessionIntentMatch: sessionIntent(c, ctx, cfg),
    metadataConfidence: metadataConfidence(c),
    qualitySignal: c.quality,
    noveltyBonus: novelty(c, ctx),
  };
  let score = 0;
  for (const k of Object.keys(breakdown) as Component[]) score += weights[k] * breakdown[k];
  return { candidate: c, score, breakdown };
}

/** How many of the closest-scoring titles stand in for one whose story has not been read. */
const PEERS = 25;
/**
 * A title fresh from outside has no embedding, so how close its story is cannot be known. A flat middle value would count
 * against it, because titles that reach this stage are nearly all closer than that. Instead it is taken to be as close as
 * the titles that score like it on everything else. Titles with an embedding are never changed.
 */
function assumeLikePeers(scored: Scored[], weight: number): Scored[] {
  const rest = (s: Scored) => s.score - weight * s.breakdown.semanticSimilarity;
  const known = scored.filter((s) => s.candidate.vector).map((s) => ({ rest: rest(s), value: s.breakdown.semanticSimilarity })).sort((a, b) => a.rest - b.rest);
  if (known.length < PEERS) return scored;
  return scored.map((s) => {
    if (s.candidate.vector) return s;
    const own = rest(s);
    const at = known.findIndex((k) => k.rest >= own);
    const from = clamp((at < 0 ? known.length : at) - Math.floor(PEERS / 2), 0, known.length - PEERS);
    const value = known.slice(from, from + PEERS).reduce((sum, k) => sum + k.value, 0) / PEERS;
    return { ...s, score: own + weight * value, breakdown: { ...s.breakdown, semanticSimilarity: value } };
  });
}

/** Stage C. Ties break on id so the order is reproducible. */
export function scoreAll(candidates: EngineCandidate[], context: ScoringContext, cfg: ScoringConfig): Scored[] {
  const ctx = context.anchors.length ? { ...context, closeness: closenessTo(context.anchors, candidates, context.commonVector) } : context;
  const weights = weightsFor(ctx, cfg);
  const enjoyment = enjoymentFor(ctx);
  const scored = candidates.map((c) => scoreCandidate(c, ctx, cfg, weights, enjoyment));
  return (ctx.profile.positiveVector ? assumeLikePeers(scored, weights.semanticSimilarity) : scored)
    .sort((a, b) => b.score - a.score || (a.candidate.id < b.candidate.id ? -1 : 1));
}
