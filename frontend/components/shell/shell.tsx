'use client';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { DropdownMenu } from 'radix-ui';
import { useEffect, useState, type ReactNode } from 'react';
import { AssistantIcon, DiscoverIcon, ExploreIcon, ForYouIcon, LibraryIcon, OfflineIcon, SearchIcon, SettingsIcon, SignOutIcon, TasteIcon } from '@/components/icons';
import { useOnline } from '@/hooks/use-online';
import { post } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useMe } from '@/lib/queries';
import { clearPrivateData } from '@/lib/session';
import { Liquid } from '../glass/liquid';
import { GlassPane } from '../glass/pane';
import { ErrorState } from '../ui/state';
import { Brand, Mark } from './brand';
import { CommandPalette, Key } from './command-palette';

const LIBRARY = ['/watchlist', '/history', '/ratings'];
const NAV = [
  { href: '/for-you', label: 'For you', icon: ForYouIcon, match: ['/for-you'] },
  { href: '/discover', label: 'Discover', icon: DiscoverIcon, match: ['/discover'] },
  { href: '/explore', label: 'Explore', icon: ExploreIcon, match: ['/explore'] },
  { href: '/assistant', label: 'Assistant', icon: AssistantIcon, match: ['/assistant'] },
  { href: '/watchlist', label: 'Library', icon: LibraryIcon, match: LIBRARY },
  { href: '/taste', label: 'Taste', icon: TasteIcon, match: ['/taste'] },
] as const;
const MOBILE = [NAV[0], NAV[1], { href: '/search', label: 'Search', icon: SearchIcon, match: ['/search', '/explore'] }, NAV[4], NAV[5]] as const;

const here = (path: string, match: readonly string[]) => match.some((m) => path === m || path.startsWith(`${m}/`));
const current = (items: readonly { href: string; match: readonly string[] }[], path: string) => items.find((n) => here(path, n.match))?.href ?? null;

export function Shell({ children }: { children: ReactNode }) {
  const { data: me, error, refetch } = useMe();
  const router = useRouter();
  const path = usePathname();
  const online = useOnline();
  const [finding, setFinding] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'k') return;
      e.preventDefault();
      setFinding((v) => !v);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const needsOnboarding = me && (me.onboardingStatus === 'not_started' || me.onboardingStatus === 'in_progress');
  useEffect(() => {
    if (needsOnboarding) router.replace('/onboarding');
  }, [needsOnboarding, router]);

  if (error && !me) return <main className="page grid min-h-dvh place-content-center"><ErrorState error={error} retry={() => void refetch()} /></main>;
  if (!me || needsOnboarding) return <Splash />;
  const fullHeight = path.startsWith('/assistant');
  return (
    <>
      <a href="#main" className="sr-only z-50 rounded-control bg-accent px-4 py-2 text-accent-foreground focus:not-sr-only focus:fixed focus:top-3 focus:left-3">Skip to content</a>
      {/* Everything up here floats. The page runs underneath and bends at the edges of the glass. */}
      <header className="sticky top-0 z-30 h-(--header) pt-[env(safe-area-inset-top)]">
        <div aria-hidden className="edge-top" />
        <div className="page flex h-full items-center gap-3">
          <Link href="/for-you" aria-label="CineMind, for you" className="mr-auto flex min-h-11 items-center rounded-control md:mr-3"><Brand /></Link>
          <nav aria-label="Main" className="mr-auto hidden md:block">
            <Liquid active={current(NAV, path)} swell={6} onDrop={(href) => router.push(href)} className="p-1 shadow-(--shadow-bar)">
              <ul className="relative z-1 flex list-none items-center">
                {NAV.map((n) => (
                  <li key={n.href}>
                    <Link href={n.href} data-liquid={n.href} draggable={false} aria-current={here(path, n.match) ? 'page' : undefined} className="flex h-10 items-center rounded-full px-4 text-[length:var(--text-sm)] font-medium text-foreground hover:text-accent-strong data-lit:text-accent-strong">{n.label}</Link>
                  </li>
                ))}
              </ul>
            </Liquid>
          </nav>
          <button type="button" aria-keyshortcuts="Control+K" onClick={() => setFinding(true)} className="glass-host press hidden h-12 min-w-60 items-center gap-2.5 rounded-full pr-3 pl-4.5 text-[length:var(--text-sm)] text-foreground shadow-(--shadow-bar) lg:flex"><GlassPane kind="bar" /><SearchIcon aria-hidden size={17} />Search any title<span aria-hidden className="ml-auto flex gap-1"><Key>Ctrl</Key><Key>K</Key></span></button>
          <button type="button" aria-label="Search" onClick={() => setFinding(true)} className="glass-host press hidden size-12 place-items-center rounded-full shadow-(--shadow-bar) md:grid lg:hidden"><GlassPane kind="bar" /><SearchIcon aria-hidden size={21} /></button>
          <Link href="/assistant" aria-label="Assistant" aria-current={path.startsWith('/assistant') ? 'page' : undefined} className="glass-host press grid size-11 place-items-center rounded-full shadow-(--shadow-bar) aria-[current]:text-accent md:hidden"><GlassPane kind="bar" /><AssistantIcon aria-hidden size={22} weight={path.startsWith('/assistant') ? 'fill' : 'regular'} /></Link>
          <AccountMenu name={me.displayName} />
        </div>
      </header>
      {!online && (
        <p role="status" className="page flex items-center justify-center gap-2 py-2 text-[length:var(--text-sm)] text-secondary">
          <OfflineIcon aria-hidden size={17} /> You are offline. Reactions cannot be saved until you reconnect.
        </p>
      )}
      <main id="main" tabIndex={-1} className={cn('outline-none', fullHeight ? '' : 'min-h-[calc(100dvh-var(--header))]')}><div key={path} className={cn('page-in', fullHeight && 'h-full')}>{children}</div></main>
      {!fullHeight && <Attribution />}
      <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-30 px-3 pb-(--bar-gap) md:hidden">
        <div aria-hidden className="edge-bottom" />
        <Liquid active={current(MOBILE, path)} swell={7} onDrop={(href) => router.push(href)} className="mx-auto max-w-[27rem] p-1 shadow-(--shadow-bar)">
          <ul className="relative z-1 grid h-14 list-none grid-cols-5">
            {MOBILE.map((n) => {
              const on = here(path, n.match);
              return (
                <li key={n.href}>
                  <Link href={n.href} data-liquid={n.href} draggable={false} aria-current={on ? 'page' : undefined} className="flex h-full flex-col items-center justify-center gap-0.5 rounded-full text-[0.6875rem] font-semibold text-foreground data-lit:text-accent">
                    <n.icon aria-hidden size={24} weight={on ? 'fill' : 'regular'} />
                    {n.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </Liquid>
      </nav>
      <CommandPalette open={finding} onOpenChange={setFinding} />
    </>
  );
}

function AccountMenu({ name }: { name: string }) {
  const router = useRouter();
  const client = useQueryClient();
  const signOut = async () => {
    await post('/auth/logout').catch(() => undefined);
    clearPrivateData(client);
    router.replace('/login');
  };
  const item = 'flex min-h-11 cursor-pointer items-center gap-3 rounded-full px-3.5 text-[length:var(--text-sm)] outline-none data-highlighted:bg-(--glass-lens)';
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger aria-label="Account" className="glass-host press grid size-11 place-items-center rounded-full font-semibold shadow-(--shadow-bar) md:size-12">
        <GlassPane kind="bar" />
        <span aria-hidden>{[...name][0]?.toUpperCase()}</span>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={10} className="glass-host glass-menu z-40 min-w-60 rounded-[1.375rem] p-1.5 shadow-(--shadow-floating)">
          <GlassPane kind="panel" />
          <DropdownMenu.Label className="truncate px-3 py-2 text-[length:var(--text-sm)] text-quiet">{name}</DropdownMenu.Label>
          <DropdownMenu.Item asChild><Link href="/settings" className={item}><SettingsIcon aria-hidden size={19} />Settings</Link></DropdownMenu.Item>
          <DropdownMenu.Item className={item} onSelect={() => void signOut()}><SignOutIcon aria-hidden size={19} />Sign out</DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

export function Splash() {
  return (
    <div role="status" aria-label="Loading CineMind" className="grid min-h-dvh place-items-center">
      <Mark size={60} lit />
    </div>
  );
}

/**
 * Wording and logo required by TMDB's terms. JustWatch is credited where viewing options appear.
 * It ends the page, so it alone keeps clear of the floating bar.
 */
export function Attribution() {
  return (
    <footer className="mt-10 border-t border-line-subtle pb-(--nav-bottom) md:mt-12">
      <div className="page flex flex-wrap items-center gap-x-6 gap-y-3 py-6 text-[length:var(--text-xs)] text-quiet">
        <a href="https://www.themoviedb.org" target="_blank" rel="noreferrer" className="shrink-0 rounded-control">
          {/* eslint-disable-next-line @next/next/no-img-element -- a small local SVG needs no optimisation */}
          <img src="/tmdb.svg" alt="TMDB" width={92} height={12} />
        </a>
        <p className="max-w-[70ch]">
          This application uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB. Facts and plots also come from{' '}
          <a className="link" href="https://www.wikidata.org" target="_blank" rel="noreferrer">Wikidata</a> and <a className="link" href="https://www.wikipedia.org" target="_blank" rel="noreferrer">Wikipedia</a> (CC BY-SA 4.0).
        </p>
      </div>
    </footer>
  );
}
