import { useEffect, useState, useSyncExternalStore } from 'react';
import type { MediaCardDto, UserStateDto } from '@shared/contracts';

const NONE: UserStateDto = { inWatchlist: false, watchStatus: null, progressPercent: null, rating: null, reaction: null };

/**
 * What the viewer just did to a title, shown at once on every card that carries it. Lists are not refetched after
 * each tap, because titles would jump under the pointer.
 */
const changed = new Map<string, UserStateDto>();
const passed = new Set<string>();
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};
const notify = () => listeners.forEach((fn) => fn());

type Ref = Pick<MediaCardDto, 'id' | 'user'>;
export const stateOf = (m: Ref): UserStateDto => changed.get(m.id) ?? m.user ?? NONE;
export function setState(m: Ref, patch: Partial<UserStateDto>): void {
  changed.set(m.id, { ...stateOf(m), ...patch });
  notify();
}
export function setPassed(id: string, value: boolean): void {
  if (value) passed.add(id);
  else passed.delete(id);
  notify();
}
export function forgetStates(): void {
  changed.clear();
  passed.clear();
  notify();
}
export const useUserState = (m: Ref): UserStateDto => useSyncExternalStore(subscribe, () => stateOf(m), () => m.user ?? NONE);
export const usePassed = (id: string): boolean => useSyncExternalStore(subscribe, () => passed.has(id), () => false);

/** Watched to the end, once or more. Watching now, or stopped halfway, is not seen. */
export const hasSeen = (s: UserStateDto) => s.watchStatus === 'completed' || s.watchStatus === 'rewatched';

const answered = (s: UserStateDto) => s.watchStatus !== null || s.rating !== null || s.reaction !== null;
/** Long enough to see the tap land, short enough that a suggestion never lingers once it has been answered. */
const LEAVE_AFTER_MS = 1_100;

/**
 * The suggestions that are still suggestions. One the viewer has just watched, rated or turned down leaves the list,
 * and Undo brings it straight back.
 */
export function useOpenPicks<T extends { media: MediaCardDto }>(items: T[]): T[] {
  const done = useSyncExternalStore(
    subscribe,
    () => items.filter(({ media: m }) => passed.has(m.id) || (answered(stateOf(m)) && !answered(m.user ?? NONE))).map((r) => r.media.id).join(),
    () => '',
  );
  const [gone, setGone] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setGone(done), LEAVE_AFTER_MS);
    return () => clearTimeout(t);
  }, [done]);
  const now = new Set(done.split(','));
  const left = new Set(gone.split(','));
  return items.filter(({ media: m }) => !passed.has(m.id) && !(now.has(m.id) && left.has(m.id)));
}
