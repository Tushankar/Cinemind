'use client';
import { useSyncExternalStore } from 'react';
import { Button } from '@/components/arc/button/button';
import { cn } from '@/lib/cn';
import { countryName, minutes } from '@/lib/format';
import { recentTitles, type RecentTitle } from '@/lib/session';
import { Poster } from '../media/poster';
import { Brand } from './brand';

const NONE: RecentTitle[] = [];
let kept: RecentTitle[] | null = null;

/** Served by the service worker when a page cannot be reached. It reads only what this device already holds. */
export function OfflineView() {
  const titles = useSyncExternalStore(() => () => undefined, () => (kept ??= recentTitles()), () => NONE);
  return (
    <main className="page min-h-dvh py-8">
      <Brand />
      <div className={cn(!titles.length && 'grid min-h-[calc(100dvh-10rem)] place-content-center justify-items-center text-center')}>
        <h1 className="mt-14 text-[length:var(--text-3xl)] md:text-[length:var(--text-4xl)]">You are offline</h1>
        <p className="mt-3 max-w-[52ch] text-secondary">{titles.length ? 'Here is what you opened recently. Everything else returns with your connection.' : 'CineMind needs a connection to find something for you. Titles you open will be readable here next time.'}</p>
        <Button className="mt-6" size="lg" onClick={() => location.reload()}>Try again</Button>
      </div>
      <ul className="mt-12 grid list-none gap-x-10 gap-y-8 md:grid-cols-2">
        {titles.map((t) => (
          <li key={t.id} className="grid grid-cols-[6rem_minmax(0,1fr)] gap-5">
            <Poster title={t.title} path={t.posterPath} mediaType={t.mediaType} sizes="96px" />
            <div className="min-w-0">
              <h2 dir="auto" className="text-[length:var(--text-lg)]">{t.title}</h2>
              <p className="mt-0.5 text-[length:var(--text-sm)] text-quiet">{[t.year, t.countries.slice(0, 2).map(countryName).join(' and '), minutes(t.runtimeMinutes)].filter(Boolean).join(', ')}</p>
              <p dir="auto" className="mt-2 line-clamp-4 text-[length:var(--text-sm)] text-secondary">{t.overview}</p>
            </div>
          </li>
        ))}
      </ul>
    </main>
  );
}
