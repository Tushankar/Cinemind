import { Types } from 'mongoose';
import type { MediaType } from '../../shared/contracts.js';

/**
 * Ids for titles that come straight from TMDB and may not be stored. The TMDB id can be read back out of them, so a
 * link, a card or a "not for me" still means the same title after its record has been forgotten.
 */
const MARK = 'f11d0000';
const TYPES = { movie: '01', series: '02' } as const;

export const passingId = (mediaType: MediaType, tmdbId: number) => new Types.ObjectId(`${MARK}${TYPES[mediaType]}${String(tmdbId).padStart(14, '0')}`);
export function fromPassingId(id: string): { mediaType: MediaType; tmdbId: number } | null {
  const m = /^f11d0000(01|02)(\d{14})$/.exec(id);
  return m && { mediaType: m[1] === TYPES.movie ? 'movie' : 'series', tmdbId: Number(m[2]) };
}
