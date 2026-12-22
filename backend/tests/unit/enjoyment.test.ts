import { describe, expect, it } from 'vitest';
import { DEFAULT_SCORING_CONFIG as cfg } from '../../src/modules/recommendations/engine/config.js';
import { fitEnjoyment } from '../../src/modules/recommendations/engine/enjoyment.js';
import { scoreAll, weightsFor } from '../../src/modules/recommendations/engine/score.js';
import type { RatedTitle } from '../../src/modules/recommendations/engine/types.js';
import { mulberry32 } from '../../src/utils/misc.js';
import { candidate, context, scoringProfile } from '../helpers/factories.js';

const rated = (rating: number, over: Parameters<typeof candidate>[0] = {}, weight = 1): RatedTitle => ({ candidate: candidate(over), polarity: (rating - 5.5) / 4.5, weight });
/** A story direction with a little noise, so no two titles are identical. */
const near = (axis: number, seed: number) => {
  const rng = mulberry32(seed);
  return Array.from({ length: 16 }, (_, i) => (i === axis ? 1 : 0) + (rng() - 0.5) * 0.2);
};

describe('predicted enjoyment', () => {
  it('follows general opinion until the viewer has rated something', () => {
    const { predict, because } = fitEnjoyment([]);
    expect(predict(candidate({ quality: 0.63 }))).toBeCloseTo(0.5, 5);
    expect(predict(candidate({ quality: 0.8 }))).toBeGreaterThan(predict(candidate({ quality: 0.7 })));
    expect(because(candidate())).toEqual([]);
  });

  it('learns from stories: raises what resembles loved titles and lowers what resembles disliked ones', () => {
    const opinions = Array.from({ length: 6 }, (_, i) => [rated(9, { vector: near(0, i) }), rated(3, { vector: near(1, 50 + i) })]).flat();
    const { predict } = fitEnjoyment(opinions);
    const plain = predict(candidate({ vector: near(5, 99) }));
    expect(predict(candidate({ vector: near(0, 98) }))).toBeGreaterThan(plain + 0.05);
    expect(predict(candidate({ vector: near(1, 97) }))).toBeLessThan(plain - 0.05);
  });

  it('learns most where the viewer disagrees with everyone else', () => {
    const acclaimed = fitEnjoyment([rated(9, { vector: near(0, 1), quality: 0.88 })]);
    const panned = fitEnjoyment([rated(9, { vector: near(0, 1), quality: 0.5 })]);
    const similar = candidate({ vector: near(0, 2) });
    expect(panned.predict(similar)).toBeGreaterThan(acclaimed.predict(similar));
  });

  it('is not fooled by a generous rater: a 7 from someone who gives 9s counts against similar titles', () => {
    const generous = [...Array.from({ length: 10 }, (_, i) => rated(9, { vector: near(i % 4, i) })), rated(7, { vector: near(8, 40) }), rated(7, { vector: near(8, 41) })];
    const { predict } = fitEnjoyment(generous);
    expect(predict(candidate({ vector: near(8, 42) }))).toBeLessThan(predict(candidate({ vector: near(12, 43) })));
  });

  it('trusts a firm opinion more than a soft one', () => {
    const similar = candidate({ vector: near(0, 2) });
    const from = (weight: number) => fitEnjoyment([rated(10, { vector: near(0, 1) }, weight)]).predict(similar);
    expect(from(1)).toBeGreaterThan(from(0.3));
  });

  it('works for titles without an embedding, and mixes them with titles that have one', () => {
    const { predict } = fitEnjoyment([rated(10, { genres: ['war'], year: 1998 }), rated(10, { genres: ['war'], year: 1999 }), rated(2, { genres: ['comedy'], vector: near(0, 1) })]);
    expect(predict(candidate({ genres: ['war'], year: 1998 }))).toBeGreaterThan(predict(candidate({ genres: ['comedy'], year: 1998 })));
  });

  it('gives as reasons only liked titles that really raised the score, strongest first', () => {
    const loved = rated(10, { id: 'loved', vector: near(0, 1), quality: 0.6 });
    const liked = rated(8, { id: 'liked', vector: near(0, 2), quality: 0.6 });
    const hated = rated(1, { id: 'hated', vector: near(0, 3) });
    const unrelated = rated(10, { id: 'unrelated', vector: near(7, 4), genres: ['western'], year: 1950 });
    const { because } = fitEnjoyment([loved, liked, hated, unrelated]);
    const ids = because(candidate({ vector: near(0, 5) }), 5).map((r) => r.candidate.id);
    expect(ids[0]).toBe('loved');
    expect(ids).not.toContain('hated');
    expect(ids).not.toContain('unrelated');
  });

  it('leaves out a reason that is minor next to the strongest', () => {
    const { because } = fitEnjoyment([rated(10, { id: 'twin', vector: near(0, 1), genres: ['war'] }), rated(10, { id: 'cousin', vector: near(3, 2), genres: ['war', 'comedy', 'music', 'family'] }), rated(2, { vector: near(1, 3) }), rated(2, { vector: near(2, 4) })]);
    const like = candidate({ vector: near(0, 5), genres: ['war'] });
    expect(because(like, 5).map((r) => r.candidate.id)).toEqual(['twin']);
  });

  it('refuses vectors of another size', () => {
    const { predict } = fitEnjoyment([rated(9, { vector: [1, 0, 0] })]);
    expect(() => predict(candidate({ vector: [1, 0] }))).toThrow(/dimension/i);
  });

  it('stays quick with a large profile', () => {
    const long = (seed: number) => { const rng = mulberry32(seed); return Float32Array.from({ length: 1536 }, () => rng() - 0.5); };
    const ctx = context({ rated: Array.from({ length: 300 }, (_, i) => rated(1 + (i % 10), { vector: long(i) })) });
    const pool = Array.from({ length: 600 }, (_, i) => candidate({ vector: long(1000 + i) }));
    const start = performance.now();
    scoreAll(pool, ctx, cfg);
    expect(performance.now() - start).toBeLessThan(2_000);
  });
});

describe('weights as the profile grows', () => {
  const opinions = (n: number) => Array.from({ length: n }, () => rated(8));

  it('leans on stated genres and traits first, then on what the ratings show', () => {
    const [fresh, grown] = [0, 20].map((n) => weightsFor(context({ rated: opinions(n) }), cfg));
    expect(fresh!.genreMatch).toBeGreaterThan(2 * grown!.genreMatch);
    expect(grown!.predictedEnjoyment).toBeGreaterThan(fresh!.predictedEnjoyment);
    expect(grown!.semanticSimilarity).toBeGreaterThan(fresh!.semanticSimilarity);
    expect(Object.values(grown!).filter((v) => v > 0).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 10);
  });

  it('favours obscure titles only for someone who likes hidden gems', () => {
    const w = (hiddenGemAffinity: number) => weightsFor(context({ rated: opinions(20), profile: scoringProfile({ hiddenGemAffinity }) }), cfg);
    expect(w(1).noveltyBonus).toBeGreaterThan(3 * w(0).noveltyBonus);
    expect(w(-1).noveltyBonus).toBe(w(0).noveltyBonus);
    for (const x of [w(0), w(1)]) expect(Object.values(x).filter((v) => v > 0).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 10);
  });
});
