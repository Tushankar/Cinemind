'use client';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useRouter } from 'next/navigation';
import { Dialog } from 'radix-ui';
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { AssistantIcon, DiscoverIcon, ExploreIcon, ForYouIcon, HistoryIcon, LibraryIcon, RatingIcon, SearchIcon, SettingsIcon, TasteIcon, type AppIcon } from '@/components/icons';
import { EASE_OUT } from '@/components/motion/ease';
import { useDebounced } from '@/hooks/use-debounced';
import { cn } from '@/lib/cn';
import { titleHref } from '@/lib/format';
import { useSearch } from '@/lib/queries';
import { recentTitles, type RecentTitle } from '@/lib/session';
import { GlassPane } from '../glass/pane';
import { facts } from '../media/media-card';
import { Poster } from '../media/poster';
import { Bone } from '../ui/state';

const PAGES: { label: string; href: string; icon: AppIcon; also: string }[] = [
  { label: 'For you', href: '/for-you', icon: ForYouIcon, also: 'recommendations picks home' },
  { label: 'Discover', href: '/discover', icon: DiscoverIcon, also: 'new popular browse' },
  { label: 'Explore', href: '/explore', icon: ExploreIcon, also: 'filters genre country language' },
  { label: 'Assistant', href: '/assistant', icon: AssistantIcon, also: 'ask chat ai' },
  { label: 'Watchlist', href: '/watchlist', icon: LibraryIcon, also: 'library saved' },
  { label: 'Watched', href: '/history', icon: HistoryIcon, also: 'library history seen' },
  { label: 'Ratings', href: '/ratings', icon: RatingIcon, also: 'library stars' },
  { label: 'Your taste', href: '/taste', icon: TasteIcon, also: 'profile learned choices hidden' },
  { label: 'Settings', href: '/settings', icon: SettingsIcon, also: 'account region export' },
];

interface Option {
  id: string;
  href: string;
  body: ReactNode;
}
interface Group {
  title: string;
  options: Option[];
}
const TitleLine = ({ art, name, note }: { art: ReactNode; name: string; note: string }) => (
  <>
    <span className="w-9 shrink-0">{art}</span>
    <span className="min-w-0 flex-1">
      <span dir="auto" className="block truncate font-medium">{name}</span>
      <span className="block truncate text-[length:var(--text-xs)] text-quiet">{note}</span>
    </span>
  </>
);

/** Search from anywhere, with the keyboard. The full Search page stays one press away for everything it does not show. */
export function CommandPalette({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const still = useReducedMotion();
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <AnimatePresence>
        {open && (
          <Dialog.Portal forceMount>
            <Dialog.Overlay asChild forceMount><motion.div className="fixed inset-0 z-50 bg-(--scrim)" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.14 }} /></Dialog.Overlay>
            <Dialog.Content asChild forceMount aria-describedby={undefined}>
              <motion.div
                className="fixed inset-x-0 top-[max(1rem,12dvh)] z-50 mx-auto flex max-h-[min(36rem,76dvh)] w-[min(42rem,calc(100%-2rem))] flex-col isolate overflow-hidden rounded-[1.75rem] shadow-(--shadow-floating) outline-none"
                initial={{ opacity: 0, y: still ? 0 : -10, scale: still ? 1 : 0.94 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: still ? 0 : -6, scale: still ? 1 : 0.97, transition: { duration: 0.12, ease: EASE_OUT } }}
                transition={{ type: 'spring', visualDuration: 0.3, bounce: 0.22, opacity: { duration: 0.14, ease: EASE_OUT } }}
              >
                <GlassPane kind="panel" />
                <Dialog.Title className="sr-only">Search CineMind</Dialog.Title>
                <Finder close={() => onOpenChange(false)} />
              </motion.div>
            </Dialog.Content>
          </Dialog.Portal>
        )}
      </AnimatePresence>
    </Dialog.Root>
  );
}

function Finder({ close }: { close: () => void }) {
  const router = useRouter();
  const uid = useId();
  const [text, setText] = useState('');
  const [at, setAt] = useState(0);
  const [recent] = useState<RecentTitle[]>(recentTitles);
  const list = useRef<HTMLDivElement>(null);
  const q = useDebounced(text.trim(), 180);
  const { data, isPlaceholderData, error } = useSearch(q, 'all', false);
  const typed = text.trim();
  const words = typed.toLowerCase();

  const titles: Option[] = typed
    ? (data?.items ?? []).slice(0, 6).map((m) => ({ id: m.id, href: titleHref(m), body: <TitleLine art={<Poster title={m.title} path={m.posterPath} mediaType={m.mediaType} sizes="36px" />} name={m.title} note={facts(m)} /> }))
    : recent.slice(0, 4).map((t) => ({ id: t.id, href: titleHref(t), body: <TitleLine art={<Poster title={t.title} path={t.posterPath} mediaType={t.mediaType} sizes="36px" />} name={t.title} note={String(t.year ?? '')} /> }));
  const pages: Option[] = PAGES.filter((p) => !typed || `${p.label} ${p.also}`.toLowerCase().includes(words)).slice(0, typed ? 3 : undefined).map((p) => ({
    id: p.href,
    href: p.href,
    body: <><span className="grid size-9 shrink-0 place-items-center text-secondary"><p.icon aria-hidden size={20} /></span><span className="font-medium">{p.label}</span></>,
  }));
  const groups: Group[] = [
    { title: typed ? 'Titles' : 'Recently opened', options: titles },
    { title: 'Go to', options: pages },
    { title: 'More', options: typed ? [{ id: 'all', href: `/search?q=${encodeURIComponent(typed)}`, body: <><span className="grid size-9 shrink-0 place-items-center text-secondary"><SearchIcon aria-hidden size={20} /></span><span className="min-w-0 truncate font-medium">See every result for &ldquo;{typed}&rdquo;</span></> }] : [] },
  ].filter((g) => g.options.length > 0);
  const options = groups.flatMap((g) => g.options);
  const active = Math.min(at, options.length - 1);
  const searching = typed !== '' && (typed !== q || (!data && !error) || isPlaceholderData);

  useEffect(() => {
    list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
  }, [active]);
  const open = (o: Option | undefined) => {
    if (!o) return;
    close();
    router.push(o.href);
  };
  const onKey = (e: KeyboardEvent) => {
    const to = { ArrowDown: active + 1, ArrowUp: active - 1, PageDown: active + 5, PageUp: active - 5 }[e.key];
    if (to !== undefined) {
      e.preventDefault();
      const n = options.length;
      setAt(Math.abs(to - active) === 1 ? (to + n) % n : Math.min(Math.max(to, 0), n - 1));
    } else if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault();
      open(options[active]);
    }
  };
  return (
    <>
      <div className="relative shrink-0 border-b border-line">
        <SearchIcon aria-hidden size={20} className="absolute top-1/2 left-5 -translate-y-1/2 text-quiet" />
        <input
          autoFocus
          role="combobox"
          aria-expanded
          aria-controls={`${uid}-list`}
          aria-activedescendant={options[active] ? `${uid}-${options[active].id}` : undefined}
          aria-label="Search titles and pages"
          placeholder="A title, a person or a page"
          autoComplete="off"
          enterKeyHint="go"
          maxLength={120}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setAt(0);
          }}
          onKeyDown={onKey}
          className="h-15 w-full bg-transparent pr-5 pl-13 text-[length:var(--text-lg)] outline-none placeholder:text-quiet"
        />
      </div>
      <div ref={list} id={`${uid}-list`} role="listbox" aria-label="Results" aria-busy={searching} className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2">
        {typed && !titles.length && (searching ? <div className="grid gap-2 p-3">{[0, 1, 2].map((i) => <Bone key={i} className="h-12" />)}</div> : <p className="px-3 py-4 text-[length:var(--text-sm)] text-secondary">{error ? error.message : 'Nothing by that name in the catalogue. The full search also looks further afield.'}</p>)}
        {groups.map((g) => (
          <div key={g.title} role="group" aria-label={g.title} className="pb-1.5">
            <p aria-hidden className="px-3 pt-2 pb-1 text-[length:var(--text-xs)] text-quiet">{g.title}</p>
            {g.options.map((o) => {
              const i = options.indexOf(o);
              return (
                <div key={o.id} id={`${uid}-${o.id}`} role="option" aria-selected={i === active} onPointerMove={() => i !== active && setAt(i)} onClick={() => open(o)} className={cn('relative flex min-h-12 cursor-pointer items-center gap-3 rounded-control px-3 py-1.5 text-[length:var(--text-sm)] transition-opacity', searching && g.title === 'Titles' && 'opacity-60')}>
                  {i === active && <motion.span layoutId={`${uid}-on`} className="absolute inset-0 rounded-control bg-muted" transition={{ duration: 0.15, ease: EASE_OUT }} />}
                  <span className="relative flex min-w-0 flex-1 items-center gap-3">{o.body}</span>
                </div>
              );
            })}
          </div>
        ))}
      </div>
      <p aria-hidden className="hidden shrink-0 gap-5 border-t border-line px-5 py-3 text-[length:var(--text-xs)] text-quiet md:flex">
        <span><Key>↑</Key> <Key>↓</Key> to move</span>
        <span><Key>Enter</Key> to open</span>
        <span><Key>Esc</Key> to close</span>
      </p>
    </>
  );
}
export const Key = ({ children }: { children: ReactNode }) => <kbd className="inline-grid h-5 min-w-5 place-items-center rounded-[0.3rem] border border-line-strong px-1.5 font-sans text-[0.75rem] text-secondary">{children}</kbd>;
