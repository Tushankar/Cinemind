import { useSyncExternalStore } from 'react';

interface InstallEvent extends Event {
  prompt(): Promise<{ outcome: 'accepted' | 'dismissed' }>;
}
/** The browser offers installation once, early, so the offer is kept here until Settings asks for it. */
let offer: InstallEvent | null = null;
const listeners = new Set<() => void>();
const set = (e: InstallEvent | null) => {
  offer = e;
  listeners.forEach((fn) => fn());
};
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    set(e as InstallEvent);
  });
  window.addEventListener('appinstalled', () => set(null));
}

type Install = { state: 'installed' } | { state: 'ready'; install: () => void } | { state: 'ios' } | { state: 'unavailable' };
export function useInstall(): Install {
  const current = useSyncExternalStore((fn) => (listeners.add(fn), () => void listeners.delete(fn)), () => offer, () => null);
  if (typeof window === 'undefined') return { state: 'unavailable' };
  if (matchMedia('(display-mode: standalone)').matches) return { state: 'installed' };
  if (current) return { state: 'ready', install: () => void current.prompt().then(() => set(null)) };
  // Safari has no install prompt. iPads report themselves as Macs, but a Mac has no touch screen.
  if (/iPhone|iPad/.test(navigator.userAgent) || (navigator.userAgent.includes('Mac') && navigator.maxTouchPoints > 1)) return { state: 'ios' };
  return { state: 'unavailable' };
}
