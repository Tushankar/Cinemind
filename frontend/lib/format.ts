import type { MediaCardDto, PreferenceChange, PreferenceDto } from '@shared/contracts';

const regions = typeof Intl === 'undefined' ? null : new Intl.DisplayNames(['en'], { type: 'region', fallback: 'code' });
const languages = typeof Intl === 'undefined' ? null : new Intl.DisplayNames(['en'], { type: 'language', fallback: 'code' });
const HISTORIC: Record<string, string> = { SU: 'Soviet Union', CS: 'Czechoslovakia', YU: 'Yugoslavia', DD: 'East Germany' };
const named = (names: Intl.DisplayNames | null, code: string) => {
  try {
    return names?.of(code) ?? code;
  } catch {
    return code;
  }
};
export const countryName = (code: string) => HISTORIC[code] ?? named(regions, code);
const WITH_THE = new Set(['US', 'GB', 'NL', 'PH', 'AE', 'BS', 'GM', 'CZ', 'DO', 'MV', 'SU']);
/** "the United States", "France": a country's name inside a sentence. */
export const inCountry = (code: string) => (WITH_THE.has(code) ? `the ${countryName(code)}` : countryName(code));
export const languageName = (code: string) => named(languages, code);

export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en')} ${n === 1 ? one : many}`;
export const list = (xs: string[]) => (xs.length <= 1 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
export const minutes = (m: number | null) => (m === null ? null : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`);
export const lower = (s: string) => (/^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);

export const PACE: Record<string, string> = { slow_burn: 'Slow burn', moderate: 'Steady pace', fast_paced: 'Fast paced' };
export const titleHref = (m: Pick<MediaCardDto, 'mediaType' | 'id'>) => `/${m.mediaType === 'movie' ? 'movies' : 'series'}/${m.id}`;

const day = new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short', year: 'numeric' });
export const date = (iso: string | null) => (iso ? day.format(new Date(iso)) : null);
const relative = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
export function ago(iso: string): string {
  const s = (Date.parse(iso) - Date.now()) / 1000;
  const steps: [Intl.RelativeTimeFormatUnit, number][] = [['day', 86_400], ['hour', 3_600], ['minute', 60]];
  if (s < -30 * 86_400) return date(iso)!;
  for (const [unit, size] of steps) if (Math.abs(s) >= size) return relative.format(Math.round(s / size), unit);
  return 'just now';
}

const PACE_NOUN: Record<string, string> = { slow_burn: 'slow burns', moderate: 'a steady pace', fast_paced: 'a fast pace' };
/** A preference as it reads after "towards": "mystery", "a steady pace", "titles from South Korea", "Korean titles". */
export function inclination({ group, key, label }: Pick<PreferenceDto, 'group' | 'key' | 'label'>): string {
  if (group === 'pacing') return PACE_NOUN[key] ?? lower(label);
  if (group === 'country') return `titles from ${inCountry(key)}`;
  if (group === 'language') return `${label} titles`;
  return group === 'person' ? label : lower(label);
}
/** The strongest few, without saying "Korean" and "South Korea" as if they were two discoveries. */
export function leadingWith<T extends Pick<PreferenceDto, 'group' | 'key' | 'label'>>(xs: T[], n: number): T[] {
  const out: T[] = [];
  for (const x of xs) {
    const place = x.group === 'country' || x.group === 'language';
    if (place && out.some((o) => o.group === 'country' || o.group === 'language')) continue;
    if (out.push(x) === n) break;
  }
  return out;
}

/** "Taught: more mystery and Korean, less slow burn". The signature line after every reaction. */
export function taught(changes: PreferenceChange[]): string {
  const moved = changes
    .map((c) => ({ ...c, by: c.affinityAfter - c.affinityBefore }))
    .filter((c) => Math.abs(c.by) >= 0.005)
    .sort((a, b) => Math.abs(b.by) - Math.abs(a.by));
  const more = leadingWith(moved.filter((c) => c.by > 0), 3).map(inclination);
  const less = leadingWith(moved.filter((c) => c.by < 0), more.length ? 2 : 3).map(inclination);
  if (!more.length && !less.length) return changes.length ? 'This confirms what CineMind already knew about you.' : '';
  return `Your picks will lean ${[more.length ? `towards ${list(more)}` : '', less.length ? `away from ${list(less)}` : ''].filter(Boolean).join(', and ')}.`;
}

/** Confidence in words. A percentage would claim a precision that is not there. */
export const sureness = (c: number) => (c >= 0.7 ? 'Very sure' : c >= 0.45 ? 'Fairly sure' : c >= 0.2 ? 'Getting a sense' : 'A first hint');
