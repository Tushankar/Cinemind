import { GENRES } from '../../shared/constants.js';
import type { Pacing } from '../../shared/contracts.js';
import { slugify, unique } from '../../utils/misc.js';
import type { StoryTag } from '../catalogue/models.js';

const GENRE_ALIASES: Record<string, string[]> = {
  'sci-fi': ['science-fiction'],
  scifi: ['science-fiction'],
  science: ['science-fiction'],
  'sci-fi-fantasy': ['science-fiction', 'fantasy'],
  'action-adventure': ['action', 'adventure'],
  'war-politics': ['war'],
  'psychological-thriller': ['psychological-thriller', 'thriller'],
  'crime-thriller': ['crime', 'thriller'],
  'mystery-thriller': ['mystery', 'thriller'],
  'action-thriller': ['action', 'thriller'],
  'action-comedy': ['action', 'comedy'],
  'romantic-comedy': ['romance', 'comedy'],
  'comedy-drama': ['comedy', 'drama'],
  'crime-drama': ['crime', 'drama'],
  'psychological-drama': ['drama'],
  'psychological-horror': ['horror'],
  'science-fiction-horror': ['science-fiction', 'horror'],
  'science-fiction-action': ['science-fiction', 'action'],
  'comedy-horror': ['comedy', 'horror'],
  'dark-comedy': ['comedy'],
  'black-comedy': ['comedy'],
  'high-fantasy': ['fantasy'],
  'coming-of-age': ['drama'],
  biographical: ['drama', 'history'],
  historical: ['history'],
  'historical-drama': ['history', 'drama'],
  period: ['history'],
  'period-drama': ['history', 'drama'],
  romantic: ['romance'],
  'romantic-drama': ['romance', 'drama'],
  musical: ['music'],
  animated: ['animation'],
  anime: ['animation'],
  gangster: ['crime'],
  heist: ['crime'],
  detective: ['mystery', 'crime'],
  police: ['crime'],
  slasher: ['horror'],
  zombie: ['horror'],
  supernatural: ['horror'],
  'martial-arts': ['action'],
  superhero: ['action'],
  spy: ['thriller'],
  kids: ['family'],
  "children-s": ['family'],
  'avant-garde': ['experimental'],
  art: ['experimental'],
  disaster: ['action', 'survival'],
  docudrama: ['drama', 'history'],
  melodrama: ['drama'],
  tragedy: ['drama'],
  neo: [],
};

/** Maps a provider's genre label to canonical slugs. Empty when it is really a theme or a format. */
export function genreSlugs(label: string): string[] {
  const slug = slugify(label).replace(/-(films?|movies?|television-series|tv-series|series|television|tv|programs?|fiction)$/, '');
  const base = slug === 'science' ? 'science-fiction' : slug;
  if (base in GENRES) return base === 'psychological-thriller' ? ['psychological-thriller', 'thriller'] : [base];
  return GENRE_ALIASES[base] ?? [];
}

export const genreName = (slug: string) => GENRES[slug] ?? slug.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase());

export function toGenres(labels: string[]): { slug: string; name: string }[] {
  return unique(labels.flatMap(genreSlugs)).map((slug) => ({ slug, name: genreName(slug) }));
}

const GENRE_WORDS = /\b(psychological thriller|science fiction|thriller|mystery|crime|drama|comedy|horror|fantasy|romance|romantic|war|western|animated|documentary|adventure|action|musical|survival|heist|spy|superhero|martial arts)\b/gi;

/** "2003 mystery films" names a genre; "Films about war crimes" does not. */
export function genresFromCategories(categories: string[]): string[] {
  return categories
    .filter((c) => /(films|television series|miniseries|series)$/i.test(c) && !/^(films|television|works)\b/i.test(c))
    .flatMap((c) => c.match(GENRE_WORDS) ?? []);
}

const NOISE =
  /^\d{4}|\b(directed|produced|written|scored|edited|distributed|shot|screenplays|cinematography|winners?|winning|nominated|nominees|language|debuts|endings|premiered|articles|set in|by country|studios?|company|entertainment|pictures|productions?|network|original programming)\b|\bfilms by\b/i;

const NATIONALITY =
  /^((north|south|east|west|soviet|hong kong|new zealand|puerto rican|sri lankan|saudi arabian|south african|bosnia and herzegovina|czech|greek|thai|french|dutch|danish|irish|swiss|filipino|icelandic|argentine|israeli|iraqi|pakistani|bangladeshi|emirati|slovak|slovene|croatian|kyrgyz|kazakh|uzbek|kazakhstani|cypriot|basque|catalan|british|english|scottish|welsh|luxembourgian|qatari|kuwaiti|omani|yemeni)|[a-z]+(ian|ean|ese|ish|can))\s+/i;
/** What is left after the nationality is only a genre or a format, both of which are stored elsewhere. */
const GENRE_OR_FORMAT =
  /^((psychological|science|fiction|thriller|mystery|crime|drama|comedy|comedy-drama|horror|fantasy|romance|romantic|war|western|animated|documentary|adventure|action|musical|survival|independent|black-and-white|multilingual|serial|children's|teen|family|epic|silent|3d|feature|short|suspense|melodrama|prequel|sequel|remakes?|of|television|black)\b[\s-]*)+$/i;

function themeFromLabel(label: string): string | null {
  let rest = label;
  for (let prev = ''; prev !== rest; ) {
    prev = rest;
    rest = rest.replace(NATIONALITY, '');
  }
  // Category names are in sentence case, so a later capital marks a company or a franchise.
  const properNoun = /^\S+\s.*\b[A-Z]/.test(rest) && !/\bWar\b/.test(rest);
  return properNoun || /^[A-Z]+\d/.test(rest) || GENRE_OR_FORMAT.test(rest) ? null : rest;
}

/** Reduces Wikipedia categories to themes worth matching on: "South Korean films about revenge" -> "revenge". */
export function themesFromCategories(categories: string[]): string[] {
  const out: string[] = [];
  for (const raw of categories) {
    const c = raw.replace(/^Category:/, '').replace(/\s*\(.*?\)/g, '');
    const about = c.match(/\babout (.+)$/i)?.[1];
    if (about) out.push(about);
    else if (/\bbased on\b/i.test(c)) out.push(c.replace(/^.*?\b(based on)/i, 'based on'));
    else if (!NOISE.test(c) && /(films|series)$/i.test(c)) out.push(themeFromLabel(c.replace(/\s*(films|television series|series)$/i, '')) ?? '');
  }
  return unique(out.map((t) => t.toLowerCase().trim()).filter((t) => t.length > 2 && t.length < 60)).slice(0, 25);
}

interface TraitRule {
  key: string;
  keyword?: RegExp;
  text?: RegExp;
}
const TRAIT_RULES: TraitRule[] = [
  { key: 'plot_twists', keyword: /twist|surprise ending|whodunit|deception|con artist/, text: /\b(plot twist|twist ending|twists)\b/ },
  { key: 'nonlinear', keyword: /non-?linear|anthology|hyperlink|reverse chronolog|flashback/, text: /\b(non-?linear|told in reverse|reverse chronological|out of order)\b/ },
  { key: 'time_travel', keyword: /time travel|time loop|temporal/, text: /\b(time travel\w*|time loop|time machine|travels? (back )?(in|through) time)\b/ },
  { key: 'parallel_timelines', keyword: /parallel univers|alternate timeline|alternative timeline|multiverse|parallel world|alternate histor/, text: /\b(parallel (universe|world|realit|timeline)\w*|alternate (realit|timeline)\w*|different reality|multiverse)\b/ },
  { key: 'unreliable_narrator', keyword: /unreliable narrat|amnesia|hallucinat|delusion|dissociative|false memory|memory loss/, text: /\b(unreliable narrator|amnesia|hallucinat\w+|loses? (his|her|their) memory|short-term memory)\b/ },
  { key: 'psychological_complexity', keyword: /psycholog|mental|identity|paranoia|obsession|guilt|trauma|schizophreni|existential/, text: /\b(psychological|psyche|paranoi\w+|obsess\w+|identity|trauma\w*|guilt|sanity)\b/ },
  { key: 'suspense', keyword: /thriller|suspense|serial killer|kidnapping|hostage|conspirac|stalking|murder/, text: /\b(suspense\w*|thriller|cat-and-mouse|race against time|conspiracy|kidnapp\w+|hostage)\b/ },
  { key: 'mystery_resolution', keyword: /mystery|detective|investigat|missing person|whodunit|cold case/, text: /\b(mystery|detective|investigat\w+|disappear\w+|whodunit|uncover\w*)\b/ },
  { key: 'high_concept', keyword: /dystopia|simulated|virtual reality|artificial intelligence|cloning|time loop|dream|quantum|post-apocalyptic|memory erasure/, text: /\b(dystopia\w*|simulat(ed|ion)|virtual reality|artificial intelligence|clone|parallel|dreams?|comet|dimension)\b/ },
  { key: 'emotional', keyword: /grief|family|father|mother|love|friendship|death|illness|coming-of-age|loss/, text: /\b(grief|heartbreak\w*|moving|emotional|coming-of-age|bereave\w+|mourning|friendship)\b/ },
  { key: 'world_building', keyword: /fantasy|space opera|fictional countr|dystopia|post-apocalyptic|epic/, text: /\b(fictional (world|universe|kingdom)|galaxy|post-apocalyptic|kingdom|epic)\b/ },
  { key: 'realism', keyword: /true stor|actual events|real people|based on actual|social realism|neorealis|poverty|biographical|documentary/, text: /\b(true (story|events)|real-life|based on (actual|real)|neorealis\w+|biographical|documentary)\b/ },
  { key: 'unpredictability', keyword: /surreal|absurd|twist|mind-?bend/, text: /\b(surreal\w*|unpredictable|absurdist|mind-bending|bizarre)\b/ },
];

export function deriveTraits(keywords: string[], text: string): StoryTag[] {
  const kws = keywords.map((k) => k.toLowerCase());
  const lower = text.toLowerCase();
  const tags: StoryTag[] = [];
  for (const r of TRAIT_RULES) {
    const hits = r.keyword ? kws.filter((k) => r.keyword!.test(k)).length : 0;
    const inText = r.text?.test(lower) ?? false;
    if (!hits && !inText) continue;
    const confidence = Math.min(0.85, (hits ? 0.55 + 0.1 * (hits - 1) : 0) + (inText ? (hits ? 0.15 : 0.4) : 0));
    tags.push({ key: r.key, value: hits > 1 || (hits && inText) ? 1 : 0.8, confidence, source: 'metadata' });
  }
  return tags;
}

export function derivePacing(genres: string[], keywords: string[], text: string): Pacing {
  const all = `${keywords.join(' ')} ${text}`.toLowerCase();
  const slow = /\b(slow cinema|slow-burn|meditative|contemplative|minimalist|art film|slice of life|slow-paced)\b/.test(all);
  const fast =
    /\b(fast-paced|chase|car chase|race against time|heist|martial arts|assassin|action-packed|survival)\b/.test(all) ||
    genres.includes('action');
  if (slow && !fast) return 'slow_burn';
  if (fast && !slow) return 'fast_paced';
  if (genres.includes('experimental')) return 'slow_burn';
  if (genres.some((g) => ['thriller', 'horror', 'comedy', 'adventure', 'crime'].includes(g))) return 'moderate';
  return 'unknown';
}

export function deriveEnding(keywords: string[]): string {
  const all = keywords.join(' | ').toLowerCase();
  if (/twist ending|surprise ending/.test(all)) return 'twist';
  if (/open ending/.test(all)) return 'open';
  if (/ambiguous ending/.test(all)) return 'ambiguous';
  if (/tragic ending|unhappy ending|downbeat/.test(all)) return 'bleak';
  if (/happy ending/.test(all)) return 'satisfying';
  return 'unknown';
}

/** Log-scaled fame. Wikipedia language editions and TMDB votes are the two available proxies. */
export function popularityIndex(sitelinks: number, tmdbVotes: number): number {
  return Math.min(1, Math.max(Math.log1p(sitelinks) / Math.log1p(120), Math.log1p(tmdbVotes) / Math.log1p(30_000)));
}
