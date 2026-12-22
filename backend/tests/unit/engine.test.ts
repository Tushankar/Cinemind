import { describe, expect, it } from 'vitest';
import { DEFAULT_SCORING_CONFIG as cfg } from '../../src/modules/recommendations/engine/config.js';
import { chronologicalSplit, intraListDiversity, ndcgAtK, precisionAtK, recallAtK } from '../../src/modules/recommendations/engine/evaluate.js';
import { pickExploration, sampleBeta } from '../../src/modules/recommendations/engine/explore.js';
import { hardFilter, type FilterSets } from '../../src/modules/recommendations/engine/filter.js';
import { MIN_PAIRS, trainRanker, type LabelledItem } from '../../src/modules/recommendations/engine/ltr.js';
import { mmrRerank } from '../../src/modules/recommendations/engine/mmr.js';
import { runPipeline, type PipelineInput } from '../../src/modules/recommendations/engine/pipeline.js';
import { bayesianQuality } from '../../src/modules/recommendations/engine/quality.js';
import { scoreAll, scoreCandidate, weightsFor } from '../../src/modules/recommendations/engine/score.js';
import { COMPONENTS, emptyRequest, type Breakdown, type EngineCandidate } from '../../src/modules/recommendations/engine/types.js';
import { mulberry32 } from '../../src/utils/misc.js';
import { candidate, context, scoringProfile } from '../helpers/factories.js';

const noFilters = (over: Partial<FilterSets> = {}): FilterSets => ({
  watched: new Set(),
  rejected: new Set(),
  cooldown: new Set(),
  anchors: new Set(),
  ...over,
});
const lovesTwists = () => {
  const p = scoringProfile();
  p.preferences.trait.plot_twists = { affinity: 0.9, confidence: 0.8 };
  p.preferences.genre.thriller = { affinity: 0.8, confidence: 0.8 };
  p.preferences.trait.predictable_plot = { affinity: -0.9, confidence: 0.8 };
  return p;
};
const twist = [{ key: 'plot_twists', value: 1, confidence: 0.9 }];

describe('quality signal', () => {
  it('does not let one perfect vote beat a well-reviewed film', () => {
    const oneVote = bayesianQuality({ tmdb: { average: 10, voteCount: 1 } }).quality;
    const gem = bayesianQuality({ tmdb: { average: 8, voteCount: 400 } }).quality;
    expect(gem).toBeGreaterThan(oneVote);
  });
  it('does not reward fame: equal ratings score about the same at 2k and 30k votes', () => {
    const a = bayesianQuality({ tmdb: { average: 7.5, voteCount: 2_000 } }).quality;
    const b = bayesianQuality({ tmdb: { average: 7.5, voteCount: 30_000 } }).quality;
    expect(a).toBeCloseTo(b, 10);
  });
  it('falls back to the prior and says so when nothing has been rated', () => {
    const q = bayesianQuality({});
    expect(q.quality).toBeCloseTo(0.63, 10);
    expect(q.hasRatings).toBe(false);
  });
});

describe('hard filtering', () => {
  const run = (cs: EngineCandidate[], request = {}, sets = {}, profile = scoringProfile()) =>
    hardFilter(cs, profile, { ...emptyRequest(), ...request }, noFilters(sets));

  it('drops watched titles by default and keeps them when asked', () => {
    const c = candidate();
    const sets = { watched: new Set([c.id]) };
    expect(run([c], {}, sets).dropped).toEqual({ watched: 1 });
    expect(run([c], { includeWatched: true }, sets).kept).toHaveLength(1);
  });
  it('never brings back a rejected title, even when rewatches are allowed', () => {
    const c = candidate();
    expect(run([c], { includeWatched: true }, { rejected: new Set([c.id]) }).kept).toHaveLength(0);
  });
  it('applies profile exclusions and adult filtering', () => {
    const profile = scoringProfile({ exclusions: { genres: ['horror'], languages: ['de'], countries: ['US'] } });
    const { dropped, kept } = run(
      [candidate({ genres: ['horror'] }), candidate({ language: 'de' }), candidate({ countries: ['US'] }), candidate({ isAdult: true }), candidate()],
      {},
      {},
      profile,
    );
    expect(kept).toHaveLength(1);
    expect(dropped).toEqual({ excluded_genre: 1, excluded_language: 1, excluded_country: 1, adult: 1 });
  });
  it('lets a direct request override what is hidden, for that request only', () => {
    const profile = scoringProfile({ exclusions: { genres: ['horror'], languages: ['ko'], countries: [] } });
    const korean = candidate({ language: 'ko', countries: ['KR'], genres: ['drama'] });
    const scary = candidate({ genres: ['horror', 'drama'] });
    expect(run([korean, scary], {}, {}, profile).kept).toHaveLength(0);
    expect(run([korean, scary], { languages: ['ko'] }, {}, profile).kept.map((c) => c.id)).toEqual([korean.id]);
    expect(run([korean, scary], { genres: ['horror'] }, {}, profile).kept.map((c) => c.id)).toEqual([scary.id]);
  });
  it('brings back the hidden language of a country asked for, unless that country films in several', () => {
    const profile = scoringProfile({ exclusions: { genres: [], languages: ['ko', 'hi'], countries: [] } });
    const [korean, hindi, malayalam] = [candidate({ language: 'ko', countries: ['KR'] }), candidate({ language: 'hi', countries: ['IN'] }), candidate({ language: 'ml', countries: ['IN'] })];
    expect(run([korean, hindi, malayalam], { countries: ['KR'] }, {}, profile).kept.map((c) => c.id)).toEqual([korean.id]);
    expect(run([korean, hindi, malayalam], { countries: ['IN'] }, {}, profile).kept.map((c) => c.id)).toEqual([malayalam.id]);
    const noIndia = scoringProfile({ exclusions: { genres: [], languages: [], countries: ['IN', 'US'] } });
    const american = candidate({ language: 'en', countries: ['US'] });
    expect(run([hindi, malayalam, american], { languages: ['hi'] }, {}, noIndia).kept.map((c) => c.id)).toEqual([hindi.id]);
    expect(run([hindi, malayalam, american], { languages: ['en'] }, {}, noIndia).kept).toHaveLength(0);
  });
  it('honours "anything but" for languages and countries', () => {
    const [en, fr] = [candidate({ language: 'en', countries: ['US'] }), candidate({ language: 'fr', countries: ['FR'] })];
    expect(run([en, fr], { excludeLanguages: ['en'] }).kept.map((c) => c.id)).toEqual([fr.id]);
    expect(run([en, fr], { excludeCountries: ['FR'] }).kept.map((c) => c.id)).toEqual([en.id]);
  });
  it('honours year, runtime, format, country and pacing requests', () => {
    const ok = candidate({ year: 2012, runtimeMinutes: 95, countries: ['KR'], pacing: 'fast_paced' });
    const request = { yearFrom: 2010, yearTo: 2015, runtimeMax: 100, countries: ['KR'], pacing: 'fast_paced', mediaTypes: ['movie'] };
    const bad = [
      { year: 2009 },
      { year: null },
      { runtimeMinutes: 101 },
      { runtimeMinutes: null },
      { countries: ['JP'] },
      { pacing: 'slow_burn' },
      { mediaType: 'series' as const, formats: ['tv_series'] },
    ].map((o) => candidate({ ...ok, id: undefined, canonicalKey: undefined, ...o }));
    const distinct = bad.map((b, i) => ({ ...b, id: `bad${i}`, canonicalKey: `bad${i}` }));
    expect(run([ok, ...distinct], request).kept.map((c) => c.id)).toEqual([ok.id]);
  });
  it('merges duplicates and remembers every source', () => {
    const a = candidate({ canonicalKey: 'imdb:tt1', sources: ['semantic'] });
    const b = candidate({ canonicalKey: 'imdb:tt1', sources: ['traits'] });
    const { kept, dropped } = run([a, b]);
    expect(kept[0]!.sources).toEqual(['semantic', 'traits']);
    expect(dropped).toEqual({ duplicate: 1 });
  });
});

describe('scoring', () => {
  it('uses weights whose positive part sums to 1', () => {
    const sum = Object.values(cfg.weights).filter((w) => w > 0).reduce((a, b) => a + b, 0);
    expect(sum).toBeCloseTo(1, 10);
    const cold = weightsFor(context({ profile: scoringProfile({ overallConfidence: 0 }) }), cfg);
    expect(Object.values(cold).filter((w) => w > 0).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 10);
    const chat = weightsFor(context({ mode: 'assistant' }), cfg);
    expect(Object.values(chat).filter((w) => w > 0).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 10);
  });

  it('ranks a little-known match above a blockbuster that does not fit', () => {
    const ctx = context({ profile: lovesTwists() });
    const gem = candidate({ genres: ['thriller'], traits: twist, popularity: 0.1, quality: 0.68 });
    const blockbuster = candidate({ genres: ['family'], popularity: 1, quality: 0.75 });
    expect(scoreAll([blockbuster, gem], ctx, cfg)[0]!.candidate.id).toBe(gem.id);
  });

  it('puts closeness to a named title before taste, and lets taste order what is close', () => {
    const at = (x: number, y: number, z: number) => Float32Array.from([1, x, y, z]); // every description shares the first direction
    const toy = candidate({ genres: ['animation', 'family'], vector: at(1, 0, 0) });
    const [near, nearAndLoved] = [candidate({ genres: ['animation', 'family'], vector: at(0.9, 0.1, 0) }), candidate({ genres: ['animation', 'family', 'thriller'], traits: twist, vector: at(0.9, 0, 0.1) })];
    const loved = Array.from({ length: 6 }, (_, i) => candidate({ genres: ['thriller', 'crime'], traits: twist, quality: 0.95, vector: at(0, 1, i / 10) }));
    const ctx = context({ mode: 'assistant', profile: lovesTwists(), anchors: [toy], commonVector: at(0, 0, 0) });
    expect(scoreAll([...loved, near, nearAndLoved], ctx, cfg).slice(0, 2).map((s) => s.candidate.id)).toEqual([nearAndLoved.id, near.id]);
    // Without a named title the same viewer gets their thrillers first.
    expect(scoreAll([...loved, near], context({ profile: lovesTwists() }), cfg).at(-1)!.candidate.id).toBe(near.id);
  });

  it('penalises traits the user dislikes', () => {
    const ctx = context({ profile: lovesTwists() });
    const base = candidate({ genres: ['thriller'] });
    const dull = { ...base, traits: [{ key: 'predictable_plot', value: 1, confidence: 1 }] };
    expect(scoreCandidate(dull, ctx, cfg).score).toBeLessThan(scoreCandidate(base, ctx, cfg).score);
  });

  it('is deterministic and reports every component within range', () => {
    const ctx = context({ profile: lovesTwists() });
    const cs = Array.from({ length: 40 }, (_, i) => candidate({ quality: 0.5 + (i % 5) / 10 }));
    expect(scoreAll(cs, ctx, cfg)).toEqual(scoreAll([...cs].reverse(), ctx, cfg));
    for (const s of scoreAll(cs, ctx, cfg)) {
      for (const k of COMPONENTS) {
        expect(s.breakdown[k]).toBeGreaterThanOrEqual(0);
        expect(s.breakdown[k]).toBeLessThanOrEqual(1);
      }
    }
  });

  it('uses embeddings when both sides have them', () => {
    const profile = scoringProfile({ positiveVector: [1, 0, 0], negativeVector: [0, 1, 0] });
    const ctx = context({ profile });
    const near = scoreCandidate(candidate({ vector: [0.9, 0.1, 0] }), ctx, cfg);
    const far = scoreCandidate(candidate({ vector: [0.1, 0.9, 0] }), ctx, cfg);
    expect(near.breakdown.semanticSimilarity).toBeGreaterThan(far.breakdown.semanticSimilarity);
    expect(near.breakdown.negativeCompatibility).toBeLessThan(far.breakdown.negativeCompatibility);
  });

  it('takes a title without an embedding to be like its peers, and leaves the others exactly as they were', () => {
    const profile = scoringProfile({ positiveVector: [1, 0, 0], negativeVector: [0, 1, 0] });
    const ctx = context({ profile });
    const read = Array.from({ length: 40 }, (_, i) => candidate({ vector: [0.9, 0.1, i / 100] }));
    const unread = candidate();
    const alone = scoreAll(read, ctx, cfg);
    const together = scoreAll([...read, unread], ctx, cfg);
    expect(together.filter((s) => s.candidate !== unread)).toEqual(alone);
    const peers = alone.map((s) => s.breakdown.semanticSimilarity);
    const assumed = together.find((s) => s.candidate === unread)!.breakdown.semanticSimilarity;
    expect(assumed).toBeGreaterThanOrEqual(Math.min(...peers));
    expect(assumed).toBeLessThanOrEqual(Math.max(...peers));
  });

  it('does not hold a missing embedding against a title that shares a disliked genre', () => {
    const profile = scoringProfile({ positiveVector: [1, 0, 0], negativeVector: [0, 1, 0] });
    profile.preferences.genre.drama = { affinity: -0.8, confidence: 0.9 };
    const ctx = context({ profile });
    const neutral = scoreCandidate(candidate({ vector: [0, 0, 1] }), ctx, cfg).breakdown.negativeCompatibility;
    expect(scoreCandidate(candidate(), ctx, cfg).breakdown.negativeCompatibility).toBeCloseTo(neutral, 10);
  });

  it('refuses to compare vectors of different sizes', () => {
    const ctx = context({ profile: scoringProfile({ positiveVector: [1, 0] }) });
    expect(() => scoreCandidate(candidate({ vector: [1, 0, 0] }), ctx, cfg)).toThrow(/dimension/i);
  });

  it('lets a tonight-only request reorder results without a profile change', () => {
    const profile = lovesTwists();
    const snapshot = structuredClone(profile);
    const fast = candidate({ pacing: 'fast_paced' });
    const slow = candidate({ pacing: 'moderate' });
    const ctx = context({ profile, mode: 'assistant', request: { ...emptyRequest(), pacing: 'fast_paced' } });
    expect(scoreAll([slow, fast], ctx, cfg)[0]!.candidate.id).toBe(fast.id);
    expect(profile).toEqual(snapshot);
  });
});

describe('diversity', () => {
  const opts = (lambda: number, k = 10) => ({ k, lambda, config: cfg.mmr, request: emptyRequest() });

  it('spreads a slate across countries and franchises', () => {
    const ctx = context();
    const same = Array.from({ length: 20 }, () => candidate({ countries: ['US'], language: 'en', collection: 'Saga', quality: 0.9 }));
    const varied = ['KR', 'IN', 'IR', 'JP', 'BR', 'TR', 'DE', 'ES'].map((x) => candidate({ countries: [x], language: x.toLowerCase(), quality: 0.6 }));
    const out = mmrRerank(scoreAll([...same, ...varied], ctx, cfg), opts(0.72));
    expect(out).toHaveLength(10);
    expect(out.filter((r) => r.candidate.collection === 'Saga').length).toBeLessThanOrEqual(2);
  });

  it('gives a more varied slate at a lower lambda', () => {
    const rng = mulberry32(3);
    const pool = Array.from({ length: 80 }, (_, i) =>
      candidate({ genres: [['drama', 'thriller', 'war', 'comedy'][i % 4]!], countries: [['FR', 'KR', 'IN'][i % 3]!], quality: rng() }),
    );
    const scored = scoreAll(pool, context(), cfg);
    const ild = (l: number) => intraListDiversity(mmrRerank(scored, opts(l)).map((r) => r.candidate));
    expect(ild(0.45)).toBeGreaterThan(ild(0.95));
  });

  it('ignores the country cap when the user asked for that country', () => {
    const pool = Array.from({ length: 12 }, () => candidate({ countries: ['KR'], language: 'ko' }));
    const out = mmrRerank(scoreAll(pool, context(), cfg), { ...opts(0.72), request: { ...emptyRequest(), countries: ['KR'] } });
    expect(out).toHaveLength(10);
  });
});

describe('exploration', () => {
  it('samples Beta with the right mean', () => {
    const rng = mulberry32(1);
    const xs = Array.from({ length: 4000 }, () => sampleBeta(8, 2, rng));
    expect(xs.reduce((a, b) => a + b, 0) / xs.length).toBeCloseTo(0.8, 1);
  });

  it('returns to territory that worked more often than territory that flopped', () => {
    const profile = scoringProfile();
    profile.preferences.genre.drama = { affinity: 0.5, confidence: 0.9 };
    const pool = scoreAll([candidate({ countries: ['KR'] }), candidate({ countries: ['IR'] })], context({ profile }), cfg);
    const stats = { 'country:KR': { positive: 12, negative: 1 }, 'country:IR': { positive: 1, negative: 12 } };
    const rng = mulberry32(7);
    let kr = 0;
    for (let i = 0; i < 200; i++) if (pickExploration(pool, profile, stats, 1, cfg, rng)[0]!.bucket === 'country:KR') kr++;
    expect(kr).toBeGreaterThan(190);
  });
});

describe('pipeline', () => {
  const pool = () =>
    Array.from({ length: 150 }, (_, i) =>
      candidate({
        id: `p${String(i).padStart(3, '0')}`,
        genres: [['thriller', 'drama', 'comedy', 'war', 'mystery'][i % 5]!],
        countries: [['US', 'KR', 'IN', 'IR', 'FR', 'JP', 'BR'][i % 7]!],
        traits: i % 5 === 0 ? twist : [],
        quality: 0.55 + (i % 9) / 40,
      }),
    );
  const input = (over: Partial<PipelineInput> = {}): PipelineInput => ({
    candidates: pool(),
    context: context({ profile: lovesTwists() }),
    filters: noFilters(),
    config: cfg,
    k: 20,
    exploreRatio: 0.2,
    rng: mulberry32(42),
    ...over,
  });

  it('returns k unique titles with tagged wildcards, none in first place', () => {
    const { items } = runPipeline(input());
    expect(new Set(items.map((i) => i.candidate.id)).size).toBe(20);
    expect(items.filter((i) => i.exploration)).toHaveLength(4);
    expect(items[0]!.exploration).toBe(false);
  });
  it('repeats exactly for the same seed', () => {
    expect(runPipeline(input())).toEqual(runPipeline(input()));
  });
  it('adds no wildcards to a specific request', () => {
    const { items } = runPipeline(input({ context: context({ mode: 'assistant', profile: lovesTwists() }) }));
    expect(items.some((i) => i.exploration)).toBe(false);
  });
  it('copes with an empty catalogue and with fewer titles than asked for', () => {
    expect(runPipeline(input({ candidates: [] })).items).toEqual([]);
    expect(runPipeline(input({ candidates: pool().slice(0, 3) })).items).toHaveLength(3);
  });
});

describe('learning to rank', () => {
  const zero = Object.fromEntries(COMPONENTS.map((c) => [c, 0.5])) as Breakdown;
  const slates = (n: number, signal: (rng: () => number, label: 0 | 1) => Partial<Breakdown>): LabelledItem[] => {
    const rng = mulberry32(21);
    return Array.from({ length: n }, (_, s) =>
      ([1, 0, 0] as const).map((label) => ({ slateId: `s${s}`, at: s, label, breakdown: { ...zero, ...signal(rng, label) } })),
    ).flat();
  };

  it('refuses to train below the data threshold', () => {
    expect(trainRanker(slates(10, () => ({})), cfg.weights)).toEqual({ status: 'insufficient_data', pairs: 20, required: MIN_PAIRS });
  });
  it('learns a preference the hand-set weights miss', () => {
    // This user actually prefers mainstream titles, against the default novelty bonus.
    const result = trainRanker(slates(120, (rng, label) => ({ noveltyBonus: label ? rng() * 0.5 : 0.4 + rng() * 0.6 })), cfg.weights);
    expect(result.status).toBe('trained');
    if (result.status === 'trained') expect(result.ranker.holdoutAccuracy).toBeGreaterThan(result.ranker.baselineAccuracy);
  });
  it('is not adopted when it cannot beat the baseline', () => {
    const result = trainRanker(slates(120, (_, label) => ({ genreMatch: label ? 0.9 : 0.1 })), cfg.weights);
    expect(result.status).toBe('rejected');
  });
});

describe('metrics', () => {
  const relevant = new Map([['a', 10], ['b', 7], ['z', 8]]);
  it('computes precision, recall and NDCG', () => {
    expect(precisionAtK(['a', 'x', 'b', 'y'], relevant, 4)).toBe(0.5);
    expect(recallAtK(['a', 'x', 'b', 'y'], relevant, 4)).toBeCloseTo(2 / 3);
    expect(ndcgAtK(['a', 'z', 'b'], relevant, 3)).toBeCloseTo(1);
    expect(ndcgAtK(['b', 'z', 'a'], relevant, 3)).toBeLessThan(1);
  });
  it('splits strictly by time', () => {
    const events = [5, 1, 3, 3, 9, 7].map((occurredAt) => ({ occurredAt }));
    const { train, test, cutoff } = chronologicalSplit(events, 0.5);
    expect(Math.max(...train.map((e) => e.occurredAt))).toBeLessThan(cutoff);
    expect(Math.min(...test.map((e) => e.occurredAt))).toBeGreaterThanOrEqual(cutoff);
    expect(train.length + test.length).toBe(6);
  });
});
