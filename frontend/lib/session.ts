import type { QueryClient } from '@tanstack/react-query';
import type { MediaDetailDto } from '@shared/contracts';
import { forgetStates } from './user-state';

const RECENT = 'cinemind:recent';
const PREFIX = 'cinemind:';

export type RecentTitle = Pick<MediaDetailDto, 'id' | 'mediaType' | 'title' | 'year' | 'overview' | 'posterPath' | 'countries' | 'runtimeMinutes'>;
export function recentTitles(): RecentTitle[] {
  try {
    return JSON.parse(localStorage.getItem(RECENT) ?? '[]') as RecentTitle[];
  } catch {
    return [];
  }
}
/** Public facts about titles just opened, for reading offline. Nothing the viewer said is stored. */
export function rememberTitle({ id, mediaType, title, year, overview, posterPath, countries, runtimeMinutes }: MediaDetailDto): void {
  try {
    const rest = recentTitles().filter((t) => t.id !== id);
    localStorage.setItem(RECENT, JSON.stringify([{ id, mediaType, title, year, overview, posterPath, countries, runtimeMinutes }, ...rest].slice(0, 20)));
  } catch {
    // Storage can be full or blocked. Offline reading is a bonus, not a requirement.
  }
}

/** Leaves nothing about the viewer on a shared device. */
export function clearPrivateData(client: QueryClient): void {
  client.clear();
  forgetStates();
  try {
    for (const store of [localStorage, sessionStorage]) for (const key of Object.keys(store)) if (key.startsWith(PREFIX)) store.removeItem(key);
  } catch {
    // Blocked storage holds nothing to clear.
  }
}
