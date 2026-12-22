import { describe, expect, it } from 'vitest';
import { explainList, validateExplanations } from '../../src/modules/rag/explain.js';
import type { Reason } from '../../src/modules/recommendations/engine/enjoyment.js';
import { emptyRequest, type Ranked, type ScoringProfile } from '../../src/modules/recommendations/engine/types.js';
import { candidate, scoringProfile } from '../helpers/factories.js';

const liked = (title: string, lift = 1): Reason => ({ candidate: candidate({ id: title, title }), polarity: 1, weight: 1, lift });
const pick = (over: Partial<Ranked> = {}) => ({ candidate: candidate(), breakdown: {}, exploration: false, bucket: null, ...over }) as Ranked;
const picks = (n: number) => Array.from({ length: n }, () => pick());
const likesDrama = scoringProfile({ preferences: { ...scoringProfile().preferences, genre: { drama: { affinity: 0.6, confidence: 0.6 } } } as unknown as ScoringProfile['preferences'] });
const explain = (items: Ranked[], because: Reason[] | ((c: Ranked['candidate']) => Reason[]), profile = scoringProfile()) => [...explainList(items, profile, (c, max) => (typeof because === 'function' ? because(c) : because).slice(0, max), emptyRequest(), []).values()];
const named = (e: { basedOn?: { title: string }[] }) => (e.basedOn ?? []).map((t) => t.title);

describe('reasons across a list', () => {
  it('names the strongest first, and gives every pick one reason before any gets two', () => {
    const list = explain(picks(5), [liked('A', 3), liked('B', 2), liked('C', 1)]);
    expect(list.map(named)).toEqual([['A', 'B'], ['A', 'C'], ['A', 'C'], ['B', 'C'], ['B']]);
    expect(list[0]!.text).toBe('Picked because you liked A and B.');
  });

  it('keeps the mentions of a title for its closest matches, wherever they are in the list', () => {
    const items = picks(6);
    const sequel = items.at(-1)!.candidate.id;
    const list = explain(items, (c) => [liked('Part One', c.id === sequel ? 0.9 : 0.2)], likesDrama);
    expect(named(list.at(-1)!)).toEqual(['Part One']);
  });

  it('names the traits this title is strong in, not the same favourites every time', () => {
    const taste = { affinity: 0.6, confidence: 0.6 };
    const profile = scoringProfile({ preferences: { ...scoringProfile().preferences, trait: { suspense: taste, plot_twists: taste, world_building: taste } } as unknown as ScoringProfile['preferences'] });
    const trait = (key: string, value: number) => ({ key, value, confidence: 1 });
    const [e] = explain([pick({ candidate: candidate({ traits: [trait('suspense', 0.3), trait('plot_twists', 0.9), trait('world_building', 1)] }) })], [], profile);
    expect(e!.text).toBe('Leans on world-building and plot twists, which you tend to enjoy.');
  });

  it('stops repeating one favourite and turns to shared taste', () => {
    const list = explain(picks(10), [liked('A')], likesDrama);
    expect(list.filter((e) => named(e).includes('A'))).toHaveLength(3);
    expect(list.at(-1)!.text).toBe('In line with your taste for drama.');
  });

  it('keeps the true reason when nothing else is known, rather than calling it a starting point', () => {
    const list = explain(picks(10), [liked('A')]);
    expect(list.every((e) => e.text === 'Picked because you liked A.')).toBe(true);
  });

  it('never credits a step outside the usual to what they liked', () => {
    const [e] = explain([pick({ exploration: true, bucket: 'genre:western' })], [liked('A')]);
    expect(e!.text).toMatch(/^A deliberate step outside/);
    expect(e!.basedOn).toBeUndefined();
  });
});

describe('reasons written by the model', () => {
  const facts = new Map([['1', '{"title":"Prisoners","becauseOf":[{"title":"Incendies","viewer":"rated 9/10"}]}'], ['2', '{"title":"Parasite"}']]);
  const titles = ['Prisoners', 'Incendies', 'Parasite', 'Her'];
  const check = (mediaId: string, reason: string) => validateExplanations({ reply: '', items: [{ mediaId, reason, caveat: null }] }, facts, titles).items.has(mediaId);

  it('may name the title it belongs with, and quote the rating given', () => {
    expect(check('1', 'You rated Incendies 9/10, and this shares its slow dread.')).toBe(true);
  });
  it('is refused when it credits a title from another entry', () => {
    expect(check('2', 'Because you loved Incendies.')).toBe(false);
    expect(check('1', 'For anyone who admired Parasite.')).toBe(false);
  });
  it('is not refused for an ordinary word that is also a title', () => {
    expect(check('2', 'Her family takes centre stage in a house of parasites.')).toBe(true);
  });
});
