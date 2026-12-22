import { describe, expect, it } from 'vitest';
import { isLasting, normalizeIntent, outrightGenres, withoutEchoes, type RawIntent } from '../../src/modules/ai-assistant/intent.js';

const raw = (over: Partial<RawIntent>): RawIntent => ({
  kind: 'find_titles', summary: '', mediaTypes: [], genres: [], excludeGenres: [], places: [], yearFrom: null, yearTo: null, runtimeMax: null,
  pacing: null, traits: [], avoidTraits: [], anchors: [], includeWatched: false, subject: null, remember: [], ...over,
});
type Place = RawIntent['places'][number];
const place = (about: Place['about'], code: string, stance: Place['stance']): Place => ({ about, code, stance });

describe('reading the model\'s answer', () => {
  it('sorts places by stance and keeps only well-formed codes', () => {
    const i = normalizeIntent(raw({ places: [place('country', 'kr', 'only'), place('language', 'EN', 'not'), place('country', 'Spain', 'only'), place('country', 'IN', 'not')] }));
    expect(i).toMatchObject({ countries: ['KR'], languages: [], excludeCountries: ['IN'], excludeLanguages: ['en'] });
  });
  it('never asks for a place that was ruled out', () => {
    const i = normalizeIntent(raw({ places: [place('country', 'IN', 'only'), place('country', 'IN', 'not'), place('language', 'hi', 'only'), place('language', 'hi', 'not')] }));
    expect(i).toMatchObject({ countries: [], languages: [], excludeCountries: ['IN'], excludeLanguages: ['hi'] });
  });
  it('tells a lasting taste from a wish for tonight', () => {
    const intent = normalizeIntent(raw({ genres: ['mystery'], pacing: 'slow_burn', places: [place('language', 'en', 'only')] }));
    const memory = (quote: string, about: RawIntent['remember'][number]['about'], value: string) => isLasting({ quote, about, value, year: null, stance: 'likes' }, intent);
    expect(memory('A slow burn mystery series', 'pacing', 'slow_burn')).toBe(false);
    expect(memory('I want English only tonight', 'language', 'en')).toBe(false);
    expect(memory('I love a good mystery', 'genre', 'Mystery')).toBe(true);
    expect(memory('Parasite was brilliant', 'title', 'Parasite')).toBe(true);
    expect(memory('westerns are awful', 'genre', 'western')).toBe(true);
  });
  it('drops what only describes the title someone named', () => {
    const dark = [{ mediaType: 'series', genres: ['science-fiction', 'drama', 'thriller'], traits: ['time_travel'] }];
    const intent = normalizeIntent(raw({ mediaTypes: ['series'], genres: ['science-fiction', 'drama', 'horror'], traits: ['time_travel', 'plot_twists'] }));
    expect(withoutEchoes(intent, dark, 'something scary like Dark', null)).toMatchObject({ mediaTypes: [], genres: ['horror'], traits: ['plot_twists'] });
    expect(withoutEchoes(intent, dark, 'a sci-fi show like Dark', null)).toMatchObject({ mediaTypes: ['series'], genres: ['science-fiction', 'horror'] });
    expect(withoutEchoes(intent, dark, 'more like Dark', normalizeIntent(raw({ genres: ['drama'] }))).genres).toEqual(['drama', 'horror']);
    expect(withoutEchoes(intent, [], 'anything', null)).toBe(intent);
  });
  it('hears a plain statement about a genre', () => {
    const heard = (message: string) => outrightGenres(message).map((m) => `${m.stance} ${m.value}`);
    expect(heard('Something like Dark, I hate musicals by the way')).toEqual(['dislikes music']);
    expect(heard('I really love sci-fi and horror. I don’t like westerns')).toEqual(['likes science-fiction', 'likes horror', 'dislikes western']);
    expect(heard('I would like a thriller')).toEqual([]);
    expect(heard('I like warm, gentle films')).toEqual([]);
  });
  it('drops unknown genres and traits and puts years in order', () => {
    expect(normalizeIntent(raw({ genres: ['Science Fiction', 'made up'], traits: ['plot twists', 'weak_ending'], yearFrom: 1999, yearTo: 1980 }))).toMatchObject({ genres: ['science-fiction'], traits: ['plot_twists'], yearFrom: 1980, yearTo: 1999 });
  });
});
