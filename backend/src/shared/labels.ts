import { GENRES, STORY_TRAITS } from './constants.js';
import type { PreferenceGroupName } from './contracts.js';

const regions = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'code' });
const languages = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'code' });
const HISTORIC: Record<string, string> = { SU: 'Soviet Union', CS: 'Czechoslovakia', YU: 'Yugoslavia', DD: 'East Germany' };
const titleCase = (s: string) => s.replace(/[_-]+/g, ' ').replace(/^./, (c) => c.toUpperCase());

function safe(fn: () => string | undefined, fallback: string): string {
  try {
    return fn() ?? fallback;
  } catch {
    return fallback; // DisplayNames throws on malformed codes
  }
}

export const countryLabel = (code: string) => HISTORIC[code] ?? safe(() => regions.of(code), code);
export const languageLabel = (code: string) => safe(() => languages.of(code), code);

export function labelFor(group: PreferenceGroupName, key: string): string {
  if (group === 'genre') return GENRES[key] ?? titleCase(key);
  if (group === 'trait') return STORY_TRAITS[key] ?? titleCase(key);
  if (group === 'country') return countryLabel(key);
  if (group === 'language') return languageLabel(key);
  if (group === 'person') return key;
  if (key === 'slow_burn') return 'Slow burn';
  if (key === 'moderate') return 'Steady';
  if (key === 'fast_paced') return 'Fast-paced';
  if (key === 'tv_series') return 'TV series';
  return titleCase(key);
}
