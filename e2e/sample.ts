import type { addTitle } from '../backend/tests/helpers/app.js';

type Sample = NonNullable<Parameters<typeof addTitle>[0]>;

const STORIES: Record<string, string> = {
  thriller: 'A detective follows a string of murders through a rain-soaked port, where every witness hides a secret and the killer is watching the investigation unfold.',
  mystery: 'An archivist finds letters about a disappearance nobody will discuss, and the village closes ranks as the puzzle of the missing sister comes apart.',
  romance: 'Two strangers share a train carriage and a summer, writing love letters long after the season ends and the orchard has been sold.',
  comedy: 'A wedding caterer loses the cake, the groom and the guest list on the same chaotic afternoon, and laughs through all of it.',
  drama: 'A family of fishermen decides whether to sell the boat that has fed three generations, while the harbour empties around them.',
  'science-fiction': 'A lone engineer on a drifting station receives messages from a future version of the crew and must choose which orbit to trust.',
};
const PLACES = [
  { country: 'KR', language: 'ko', names: ['Harbour of Rain', 'The Ninth Witness', 'Paper Lanterns', 'Winter Letters', 'Salt Road', 'Signal Lost'] },
  { country: 'JP', language: 'ja', names: ['Quiet Platform', 'The Archivist', 'Cherry Season', 'Two Umbrellas', 'Last Ferry', 'Orbit of Glass'] },
  { country: 'FR', language: 'fr', names: ['The Locked Quay', 'Missing Sister', 'Orchard Summer', 'The Caterer', 'Three Generations', 'Hour Zero'] },
  { country: 'IN', language: 'hi', names: ['Midnight Local', 'The Haveli Letters', 'Monsoon Wedding March', 'Band Baaja Blunder', 'River House', 'Station Nine'] },
  { country: 'US', language: 'en', names: ['Cold Pier', 'What the River Kept', 'Before September', 'The Wrong Cake', 'Low Tide', 'Second Orbit'] },
  { country: 'ES', language: 'es', names: ['The Glass Alibi', 'House of Echoes', 'Letters to Cadiz', 'Lunch at Nine', 'The Net Menders', 'Parallel'] },
  { country: 'GB', language: 'en', names: ['Fog Warning', 'The Vicar Knows', 'Platform Two', 'Tea and Trouble', 'Slack Water', 'Dead Reckoning'] },
  { country: 'IR', language: 'fa', names: ['The Third Statement', 'Rooftop', 'Pomegranate', 'The Loan', 'Dust Wedding', 'Echo Station'] },
];
const GENRES = ['thriller', 'mystery', 'romance', 'comedy', 'drama', 'science-fiction'];

/** 48 invented titles from eight countries. Every sixth is a series. */
export const SAMPLE: Sample[] = PLACES.flatMap(({ country, language, names }, p) =>
  names.map((title, g): Sample => ({
    title,
    country,
    language,
    genres: g < 2 ? ['thriller', 'mystery'] : [GENRES[g]!],
    overview: `${STORIES[GENRES[g]!]} ${title} is set in ${country}.`,
    year: 1994 + ((p * 7 + g * 4) % 30),
    runtime: 92 + ((p * 5 + g * 9) % 45),
    score: 62 + ((p * 11 + g * 7) % 33),
    sitelinks: 15 + ((p * 13 + g * 17) % 60),
    mediaType: g === 5 ? 'series' : 'movie',
  })),
);
