/**
 * Sends real requests to the live model and checks what it understood. Run it after changing the model or the wording in intent.ts.
 * It needs OPENAI_API_KEY and costs about as much as asking the assistant 17 questions. The model does not answer the same way every time:
 * `npm run check:assistant -- 3` asks everything three times.
 */
import { emptyIntent, parseIntent, type Intent, type ReadMessage } from '../backend/src/modules/ai-assistant/intent.js';

interface Case {
  say: string;
  current?: Partial<Intent>;
  /** Names of the things that came out wrong. */
  wrong: (r: ReadMessage) => (string | false)[];
}
const same = (a: string[], b: string[]) => [...a].sort().join() === [...b].sort().join();
const korean = (r: ReadMessage) => r.intent.excludeLanguages.includes('ko') || r.intent.excludeCountries.includes('KR');
const noPlace = (r: ReadMessage) => (r.intent.countries.length > 0 || r.intent.languages.length > 0) && 'asked for a place that was ruled out';
const nothingLasting = (r: ReadMessage) => r.remember.length > 0 && 'took a wish for tonight as a lasting taste';

const CASES: Case[] = [
  { say: 'A slow burn mystery series from anywhere except India, nothing in Korean tonight', wrong: (r) => [noPlace(r), !r.intent.excludeCountries.includes('IN') && 'India not ruled out', !korean(r) && 'Korean not ruled out', nothingLasting(r), !r.intent.genres.includes('mystery') && 'mystery missing', r.intent.pacing !== 'slow_burn' && 'pace missing'] },
  { say: 'Anything but English', wrong: (r) => [noPlace(r), !same(r.intent.excludeLanguages, ['en']) && 'English not ruled out', nothingLasting(r)] },
  { say: 'not another American movie please', wrong: (r) => [noPlace(r), !r.intent.excludeCountries.includes('US') && 'America not ruled out', nothingLasting(r)] },
  { say: 'a crime series from everywhere except Japan and Korea', wrong: (r) => [noPlace(r), !same(r.intent.excludeCountries, ['JP', 'KR']) && 'Japan and Korea not ruled out', !r.intent.genres.includes('crime') && 'crime missing'] },
  { say: 'a Korean film', wrong: (r) => [!same(r.intent.countries, ['KR']) && 'Korea missing', korean(r) && 'Korean ruled out', nothingLasting(r)] },
  { say: 'a good thriller', wrong: (r) => [noPlace(r), !same(r.intent.genres, ['thriller']) && 'wrong genre', nothingLasting(r)] },
  { say: 'never show me Hindi films again', wrong: (r) => [noPlace(r), r.kind === 'about_viewer' && 'answered with their taste', !r.remember.some((m) => m.stance === 'never' && ['hi', 'IN', 'in'].includes(m.value)) && 'did not offer to remember it'] },
  { say: 'I hate westerns. Give me a tense thriller instead', wrong: (r) => [!r.intent.genres.includes('thriller') && 'thriller missing', !r.remember.some((m) => m.about === 'genre' && m.stance !== 'likes') && 'did not offer to remember it'] },
  { say: 'something shorter', current: { countries: ['KR'], genres: ['thriller'], summary: 'Korean thrillers' }, wrong: (r) => [!same(r.intent.countries, ['KR']) && 'forgot Korea', !same(r.intent.genres, ['thriller']) && 'forgot thriller', r.intent.runtimeMax === null && 'no length'] },
  { say: 'same thing but not Korean', current: { countries: ['KR'], genres: ['thriller'], summary: 'Korean thrillers' }, wrong: (r) => [noPlace(r), !korean(r) && 'Korean not ruled out', !same(r.intent.genres, ['thriller']) && 'forgot thriller', nothingLasting(r)] },
  { say: 'a French or Italian romance from the 60s, under two hours', wrong: (r) => [!same(r.intent.countries, ['FR', 'IT']) && 'wrong countries', r.intent.yearFrom !== 1960 && 'wrong start', r.intent.yearTo !== 1969 && 'wrong end', ![119, 120].includes(r.intent.runtimeMax ?? 0) && 'wrong length', !r.intent.genres.includes('romance') && 'romance missing'] },
  { say: 'I loved Parasite, something like it but not from Korea', wrong: (r) => [noPlace(r), r.intent.anchors[0]?.title !== 'Parasite' && 'Parasite missing', !korean(r) && 'Korea not ruled out', !r.remember.some((m) => m.about === 'title' && m.stance === 'likes') && 'did not offer to remember Parasite'] },
  { say: 'Something like Dark but not in German, I hate musicals by the way', wrong: (r) => [noPlace(r), r.intent.anchors[0]?.title !== 'Dark' && 'Dark missing', !same(r.intent.excludeLanguages, ['de']) && 'German not ruled out', !r.remember.some((m) => /music/.test(m.value)) && 'did not offer to remember musicals'] },
  { say: 'Hindi movie nahi chahiye, kuch aur dikhao', wrong: (r) => [noPlace(r), !(r.intent.excludeLanguages.includes('hi') || r.intent.excludeCountries.includes('IN')) && 'Hindi not ruled out'] },
  { say: 'a film in Spanish, but not from Spain', wrong: (r) => [!same(r.intent.languages, ['es']) && 'Spanish missing', r.intent.countries.length > 0 && 'asked for Spain', !same(r.intent.excludeCountries, ['ES']) && 'Spain not ruled out'] },
  { say: 'I am tired, English only tonight', wrong: (r) => [!same(r.intent.languages, ['en']) && 'English missing', nothingLasting(r)] },
  { say: 'what do you know about my taste?', wrong: (r) => [r.kind !== 'about_viewer' && 'not read as a question about them'] },
];

const seconds: number[] = [];
const times = Math.min(5, Math.max(1, Number(process.argv[2]) || 1));
const results = await Promise.all(
  Array.from({ length: times }, () => CASES).flat().map(async (c) => {
    const start = performance.now();
    const read = await parseIntent(c.say, c.current ? { ...emptyIntent(), ...c.current } : null, []);
    seconds.push((performance.now() - start) / 1000);
    return { c, read, wrong: [...c.wrong(read), read.intent.includeWatched && 'would show titles already seen'].filter((x): x is string => x !== false) };
  }),
);
for (const { c, read, wrong } of results) {
  console.log(`${wrong.length ? 'WRONG' : 'ok   '} ${c.say}${wrong.length ? `\n      ${wrong.join('; ')}` : ''}`);
  if (wrong.length) console.log(`      ${JSON.stringify({ kind: read.kind, ...Object.fromEntries(Object.entries(read.intent).filter(([, v]) => v !== null && v !== false && !(Array.isArray(v) && !v.length))), remember: read.remember })}`);
}
const failed = results.filter((r) => r.wrong.length).length;
console.log(`${results.length - failed} of ${results.length} understood, ${seconds.sort((a, b) => a - b)[Math.floor(seconds.length / 2)]!.toFixed(1)} seconds each in the middle`);
process.exitCode = failed ? 1 : 0;
