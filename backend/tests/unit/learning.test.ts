import { describe, expect, it } from 'vitest';
import {
  applyEvent,
  buildCentroids,
  confidenceAt,
  confidenceFrom,
  diffProfiles,
  emptyProfile,
  ledgerFrom,
  replay,
  updateCentroid,
  type Centroid,
} from '../../src/modules/taste-profile/learning/engine.js';
import { effectiveEvents, type RawEvent } from '../../src/modules/taste-profile/learning/events.js';
import { DEFAULT_POLICY, ratingPolarity, signalFor } from '../../src/modules/taste-profile/learning/policy.js';
import type { LearningEvent } from '../../src/modules/taste-profile/learning/types.js';
import { cosine, mulberry32 } from '../../src/utils/misc.js';
import { DAY, event, features, T0 } from '../helpers/factories.js';

const conf = (s: ReturnType<typeof emptyProfile>, group: 'genre' | 'trait' | 'country', key: string, now = T0) =>
  confidenceAt(s.preferences[group][key]!, now);

describe('signal policy', () => {
  it('maps ratings symmetrically around 5.5', () => {
    expect(ratingPolarity(10)).toBe(1);
    expect(ratingPolarity(1)).toBe(-1);
    expect(ratingPolarity(8)).toBeCloseTo(0.56, 2);
    expect(ratingPolarity(5)).toBeCloseTo(-0.11, 2);
  });

  it('treats "not in the mood" and "already seen" as saying nothing about taste', () => {
    expect(signalFor(event({ type: 'rejected', reasons: ['not_in_mood'] }))).toBeNull();
    expect(signalFor(event({ type: 'rejected', reasons: ['already_seen'] }))).toBeNull();
    expect(signalFor(event({ type: 'rejected', reasons: ['too_slow'] }))?.weight).toBe(0.75);
  });

  it('matches the documented confidence curve', () => {
    expect(confidenceFrom(0.65, DEFAULT_POLICY.kappa)).toBeCloseTo(0.21, 2);
    expect(confidenceFrom(3 * 0.65, DEFAULT_POLICY.kappa)).toBeCloseTo(0.5, 2);
    expect(confidenceFrom(10 * 0.65, DEFAULT_POLICY.kappa)).toBeCloseTo(0.9, 2);
  });
});

describe('one-movie guard', () => {
  it('keeps confidence below 0.35 no matter how many events one title gets', () => {
    const at = (i: number) => T0 + i * 1000;
    const s = replay([
      event({ type: 'saved', occurredAt: at(1) }),
      event({ type: 'rec_clicked', occurredAt: at(2) }),
      event({ type: 'completed', occurredAt: at(3) }),
      event({ type: 'rating', rating: 10, occurredAt: at(4) }),
      event({ type: 'like', occurredAt: at(5) }),
    ]);
    expect(conf(s, 'genre', 'thriller')).toBeLessThan(0.35);
    expect(conf(s, 'trait', 'plot_twists')).toBeLessThan(0.35);
    expect(s.preferences.genre.thriller!.affinity).toBeGreaterThan(0);
  });

  it('still builds confidence across different titles', () => {
    const s = replay(Array.from({ length: 6 }, (_, i) => event({ rating: 9, features: features({ mediaId: `m${i}` }) })));
    expect(conf(s, 'genre', 'thriller')).toBeGreaterThan(0.8);
  });
});

describe('affinity updates', () => {
  it('does not let a weak positive signal drag down a strong preference', () => {
    const strong = replay([
      event({
        type: 'explicit_preference_edit',
        features: undefined,
        edits: { set: [{ group: 'genre', key: 'thriller', affinity: 0.95 }] },
      }),
    ]);
    const after = applyEvent(strong, event({ type: 'saved', occurredAt: T0 + 1 }));
    expect(after.preferences.genre.thriller!.affinity).toBe(0.95);
    expect(after.preferences.genre.thriller!.evidence).toBeGreaterThan(strong.preferences.genre.thriller!.evidence);
  });

  it('lets an explicit low rating lower the same preference', () => {
    const liked = replay([event({ rating: 10 })]);
    const after = applyEvent(liked, event({ rating: 2, occurredAt: T0 + 1, features: features({ mediaId: 'other' }) }));
    expect(after.preferences.genre.thriller!.affinity).toBeLessThan(liked.preferences.genre.thriller!.affinity);
  });

  it('attributes less to country than to genre', () => {
    const s = replay([event({ rating: 1 })]);
    expect(s.preferences.country.ES!.affinity).toBeGreaterThan(s.preferences.genre.thriller!.affinity);
  });

  it('targets only the named dimension when a rejection gives a reason', () => {
    const s = replay([event({ type: 'rejected', reasons: ['too_slow'] })]);
    expect(s.preferences.pacing.slow_burn!.affinity).toBeLessThan(0);
    expect(s.preferences.genre).toEqual({});
    expect(s.preferences.country).toEqual({});
  });

  it('learns written feedback per trait, so a loved twist and a weak ending go opposite ways', () => {
    const s = replay([
      event({
        type: 'written_feedback',
        sentiments: [
          { group: 'trait', key: 'plot_twists', polarity: 1, confidence: 0.9 },
          { group: 'trait', key: 'weak_ending', polarity: -1, confidence: 0.9 },
        ],
      }),
    ]);
    expect(s.preferences.trait.plot_twists!.affinity).toBeGreaterThan(0);
    expect(s.preferences.trait.weak_ending!.affinity).toBeLessThan(0);
    expect(s.preferences.genre).toEqual({});
  });
});

describe('locks and exclusions', () => {
  const lock = event({
    type: 'explicit_preference_edit',
    features: undefined,
    edits: { set: [{ group: 'genre', key: 'thriller', affinity: -0.4, locked: true }], exclusions: { languages: ['xx'] } },
  });

  it('leaves locked dimensions untouched by later feedback', () => {
    const s = replay([lock, event({ rating: 10, occurredAt: T0 + 1 })]);
    expect(s.preferences.genre.thriller!.affinity).toBe(-0.4);
    expect(s.preferences.trait.plot_twists!.affinity).toBeGreaterThan(0);
    expect(s.exclusions.languages).toEqual(['xx']);
  });

  it('does not fade a locked preference over time', () => {
    const s = replay([lock]);
    expect(conf(s, 'genre', 'thriller', T0 + 720 * DAY)).toBe(conf(s, 'genre', 'thriller', T0));
  });

  it('fades unlocked confidence with a 180-day half-life', () => {
    const s = replay([event({ rating: 10 })]);
    const p = s.preferences.genre.thriller!;
    expect(confidenceAt(p, T0 + 180 * DAY)).toBeCloseTo(confidenceFrom(p.evidence / 2, DEFAULT_POLICY.kappa), 10);
  });
});

describe('corrections', () => {
  const raw = (over: Partial<RawEvent>): RawEvent => ({
    id: 'a',
    eventType: 'rating',
    occurredAt: T0,
    supersedesEventId: null,
    payload: {},
    features: features(),
    ...over,
  });

  it('gives the same profile as if the wrong rating had never happened', () => {
    const other = raw({ id: 'z', occurredAt: T0 + 5, payload: { rating: 8 }, features: features({ mediaId: 'm2' }) });
    const log = [
      raw({ id: 'a', payload: { rating: 9 } }),
      other,
      raw({ id: 'b', eventType: 'correction', occurredAt: T0 + 10, supersedesEventId: 'a', payload: { rating: 3, correctedTo: 'rating' } }),
    ];
    const never = [other, raw({ id: 'b', occurredAt: T0 + 10, payload: { rating: 3 } })];
    expect(replay(effectiveEvents(log))).toEqual(replay(effectiveEvents(never)));
  });

  it('follows chains of corrections and supports plain retraction', () => {
    const log = [
      raw({ id: 'a', eventType: 'dislike' }),
      raw({ id: 'b', eventType: 'correction', supersedesEventId: 'a', payload: { correctedTo: 'like' } }),
      raw({ id: 'c', eventType: 'correction', supersedesEventId: 'b' }),
    ];
    expect(effectiveEvents(log)).toEqual([]);
    expect(effectiveEvents(log.slice(0, 2)).map((e) => e.type)).toEqual(['like']);
  });
});

describe('incremental updates equal a full replay', () => {
  function randomLog(seed: number, length: number): LearningEvent[] {
    const rng = mulberry32(seed);
    const pick = <T>(xs: readonly T[]) => xs[Math.floor(rng() * xs.length)]!;
    let at = T0;
    return Array.from({ length }, () => {
      at += rng() * 20 * DAY;
      const type = pick(['rating', 'like', 'dislike', 'saved', 'completed', 'abandoned', 'rejected', 'onboarding_seed'] as const);
      return event({
        type,
        occurredAt: at,
        rating: type === 'rating' ? 1 + Math.floor(rng() * 10) : undefined,
        features: features({
          mediaId: `m${Math.floor(rng() * 12)}`,
          genres: [pick(['thriller', 'drama', 'comedy']), pick(['mystery', 'war'])],
          countries: [pick(['KR', 'FR', 'IN'])],
          runtimeMinutes: 80 + Math.floor(rng() * 80),
        }),
      });
    });
  }

  it.each([1, 2, 3, 4, 5])('for random history %i', (seed) => {
    const log = randomLog(seed, 80);
    let state = emptyProfile();
    log.forEach((e, i) => {
      const prior = log.slice(0, i).filter((x) => x.features!.mediaId === e.features!.mediaId);
      state = applyEvent(state, e, prior);
    });
    expect(state).toEqual(replay(log));
    for (const bucket of Object.values(state.preferences)) {
      for (const p of Object.values(bucket)) expect(Math.abs(p.affinity)).toBeLessThanOrEqual(1);
    }
  });

  it('gives the same result whatever order events arrive in', () => {
    const log = randomLog(9, 40);
    expect(replay([...log].reverse())).toEqual(replay(log));
  });

  it('does the same for the semantic centroids', () => {
    const log = randomLog(11, 60);
    const rng = mulberry32(5);
    const vectors = new Map(Array.from({ length: 12 }, (_, i) => [`m${i}`, Array.from({ length: 8 }, () => rng() - 0.5)]));
    const full = buildCentroids(log, vectors);
    let pos: Centroid | null = null;
    log.forEach((e, i) => {
      const prior = log.slice(0, i).filter((x) => x.features!.mediaId === e.features!.mediaId);
      const signal = signalFor(e)!;
      const id = e.features!.mediaId;
      const w = ledgerFrom([...prior, e]).get(id)! - (ledgerFrom(prior).get(id) ?? 0);
      if (signal.polarity > 0.1 && w > 0) pos = updateCentroid(pos, vectors.get(id)!, w * signal.polarity, e.occurredAt);
    });
    expect(cosine(pos!.vector, full.positive!.vector)).toBeCloseTo(1, 10);
    expect(pos!.weight).toBeCloseTo(full.positive!.weight, 10);
  });
});

describe('diffs', () => {
  it('reports what moved, largest first, and nothing else', () => {
    const before = replay([event({ rating: 9 })]);
    const after = applyEvent(before, event({ rating: 9, occurredAt: T0 + 1, features: features({ mediaId: 'm2', genres: ['war'] }) }));
    const changes = diffProfiles(before, after, T0 + 1);
    expect(changes.some((c) => c.group === 'genre' && c.key === 'war' && c.affinityBefore === 0)).toBe(true);
    expect(changes.some((c) => c.key === 'thriller')).toBe(false);
    const moves = changes.map((c) => Math.abs(c.affinityAfter - c.affinityBefore));
    expect(moves).toEqual([...moves].sort((a, b) => b - a));
  });
});
