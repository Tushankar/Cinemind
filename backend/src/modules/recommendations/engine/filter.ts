import { countryOf, languageOf } from '../../../shared/places.js';
import type { EngineCandidate, RequestConstraints, ScoringProfile } from './types.js';

export interface FilterSets {
  watched: ReadonlySet<string>;
  /** Permanently rejected or disliked. */
  rejected: ReadonlySet<string>;
  /** "Not in the mood" or shown repeatedly without interest. Temporary. */
  cooldown: ReadonlySet<string>;
  /** Titles the request is about, e.g. the anchor in "like Mirage". */
  anchors: ReadonlySet<string>;
}

type Reason =
  | 'duplicate'
  | 'incomplete'
  | 'adult'
  | 'anchor'
  | 'watched'
  | 'rejected'
  | 'cooldown'
  | 'excluded_genre'
  | 'excluded_language'
  | 'excluded_country'
  | 'request';

const overlaps = (a: readonly string[], b: readonly string[]) => a.some((x) => b.includes(x));

function matchesFormat(c: EngineCandidate, wanted: string[]): boolean {
  return wanted.some((w) => w === c.mediaType || c.formats.includes(w));
}

function meetsRequest(c: EngineCandidate, r: RequestConstraints): boolean {
  if (r.mediaTypes.length && !matchesFormat(c, r.mediaTypes)) return false;
  if (r.genres.length && !overlaps(c.genres, r.genres)) return false;
  if (overlaps(c.genres, r.excludeGenres)) return false;
  if (r.countries.length && !overlaps(c.countries, r.countries)) return false;
  if (r.languages.length && !(c.language && r.languages.includes(c.language))) return false;
  if (overlaps(c.countries, r.excludeCountries)) return false;
  if (c.language && r.excludeLanguages.includes(c.language)) return false;
  // An explicit bound cannot be satisfied by an unknown value.
  if (r.yearFrom !== null && (c.year === null || c.year < r.yearFrom)) return false;
  if (r.yearTo !== null && (c.year === null || c.year > r.yearTo)) return false;
  if (r.runtimeMax !== null && c.mediaType === 'movie' && (c.runtimeMinutes === null || c.runtimeMinutes > r.runtimeMax)) {
    return false;
  }
  // Pacing is inferred, so only a known clash disqualifies. Unknown pacing just scores lower.
  if (r.pacing === 'fast_paced' && c.pacing === 'slow_burn') return false;
  if (r.pacing === 'slow_burn' && c.pacing === 'fast_paced') return false;
  if (c.traits.some((t) => r.avoidTraits.includes(t.key) && t.value * t.confidence >= 0.4)) return false;
  return true;
}

/**
 * What stays hidden for this request. Naming something outright brings it back, for that request only.
 * "A Korean film" also brings back the Korean language, or a hidden language would leave nothing to show.
 */
export function hiddenFor(x: ScoringProfile['exclusions'], r: RequestConstraints): ScoringProfile['exclusions'] {
  const genres = r.mediaTypes.includes('documentary') ? [...r.genres, 'documentary'] : r.genres;
  return {
    genres: x.genres.filter((g) => !genres.includes(g)),
    languages: x.languages.filter((l) => !r.languages.includes(l) && !r.countries.some((c) => languageOf(c) === l)),
    countries: x.countries.filter((c) => !r.countries.includes(c) && !r.languages.some((l) => countryOf(l) === c)),
  };
}

function dropReason(c: EngineCandidate, hidden: ScoringProfile['exclusions'], r: RequestConstraints, s: FilterSets): Reason | null {
  if (!c.title || (!c.hasOverview && !c.hasPoster)) return 'incomplete';
  if (c.isAdult) return 'adult';
  if (s.anchors.has(c.id)) return 'anchor';
  if (s.rejected.has(c.id)) return 'rejected';
  if (!r.includeWatched && s.watched.has(c.id)) return 'watched';
  if (s.cooldown.has(c.id)) return 'cooldown';
  if (overlaps(c.genres, hidden.genres)) return 'excluded_genre';
  if (c.language && hidden.languages.includes(c.language)) return 'excluded_language';
  if (overlaps(c.countries, hidden.countries)) return 'excluded_country';
  return meetsRequest(c, r) ? null : 'request';
}

/** Stage B. Returns survivors and how many titles each rule removed. */
export function hardFilter(
  candidates: EngineCandidate[],
  profile: ScoringProfile,
  request: RequestConstraints,
  sets: FilterSets,
): { kept: EngineCandidate[]; dropped: Record<string, number> } {
  const byKey = new Map<string, EngineCandidate>();
  const hidden = hiddenFor(profile.exclusions, request);
  const dropped: Record<string, number> = {};
  const drop = (reason: Reason) => (dropped[reason] = (dropped[reason] ?? 0) + 1);
  for (const c of candidates) {
    const seen = byKey.get(c.canonicalKey);
    if (seen) {
      seen.sources = [...new Set([...seen.sources, ...c.sources])];
      drop('duplicate');
      continue;
    }
    const reason = dropReason(c, hidden, request, sets);
    if (reason) drop(reason);
    else byKey.set(c.canonicalKey, { ...c });
  }
  return { kept: [...byKey.values()], dropped };
}
