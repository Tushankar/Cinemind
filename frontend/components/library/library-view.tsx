'use client';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import type { ReactNode } from 'react';
import type { HistoryItemDto } from '@shared/contracts';
import { EmptyState } from '@/components/arc/empty-state/empty-state';
import { MorphSelect } from '@/components/arc/morph-select/morph-select';
import { cn } from '@/lib/cn';
import { ago, plural } from '@/lib/format';
import { useHistory, useWatchlist } from '@/lib/queries';
import { useUserState } from '@/lib/user-state';
import { MediaCard } from '../media/media-card';
import { TitleGrid } from '../media/title-grid';
import { Liquid } from '../glass/liquid';
import { LinkButton } from '../ui/link-button';
import { Segmented } from '../ui/segmented';
import { ErrorState, PosterGridSkeleton } from '../ui/state';

const TABS = [{ href: '/watchlist', label: 'Watchlist' }, { href: '/history', label: 'Watched' }, { href: '/ratings', label: 'Ratings' }] as const;
const SORTS = [{ value: 'added', label: 'Recently saved' }, { value: 'rating', label: 'Highest rated' }, { value: 'runtime', label: 'Shortest first' }];

function Library({ controls, children }: { controls?: ReactNode; children: ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  return (
    <div className="page">
      <h1 className="pt-8 text-[length:var(--text-3xl)] md:pt-12 md:text-[length:var(--text-4xl)]">Library</h1>
      <div className="mt-5 mb-7 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <nav aria-label="Library">
          <Liquid kind="button" active={path} swell={5} onDrop={(href) => router.push(href)} className="inline-flex p-1">
            <ul className="relative z-1 flex list-none">
              {TABS.map((t) => (
                <li key={t.href}>
                  <Link href={t.href} data-liquid={t.href} draggable={false} aria-current={path === t.href ? 'page' : undefined} className="flex h-11 items-center rounded-full px-5 font-medium text-secondary hover:text-foreground data-lit:text-accent-strong">{t.label}</Link>
                </li>
              ))}
            </ul>
          </Liquid>
        </nav>
        {controls && <div className="flex max-w-full min-w-0 flex-wrap items-center gap-3">{controls}</div>}
      </div>
      {children}
    </div>
  );
}

function useParam(key: string, fallback: string) {
  const params = useSearchParams();
  const router = useRouter();
  const path = usePathname();
  const set = (v: string) => {
    const q = new URLSearchParams(params);
    if (v === fallback) q.delete(key);
    else q.set(key, v);
    router.replace(`${path}${q.size ? `?${q.toString()}` : ''}`, { scroll: false });
  };
  return [params.get(key) ?? fallback, set] as const;
}

export function WatchlistView() {
  const [type, setType] = useParam('type', 'all');
  const [sort, setSort] = useParam('sort', 'added');
  const { data, error, refetch, isPlaceholderData } = useWatchlist({ ...(type !== 'all' && { mediaType: type }), sort });
  return (
    <Library
      controls={
        <>
          <Segmented label="Type" value={type} options={[{ value: 'all', label: 'All' }, { value: 'movie', label: 'Films' }, { value: 'series', label: 'Series' }]} onChange={setType} />
          <MorphSelect hideLabel label="Sort by" items={SORTS} value={sort} onValueChange={setSort} panelWidth={190} />
        </>
      }
    >
      {error && !data ? <ErrorState error={error} retry={() => void refetch()} /> : !data ? <PosterGridSkeleton /> : data.length === 0 ? (
        <EmptyState title="Nothing saved yet" description="Save anything that catches your eye. It waits here until you have watched it." action={<LinkButton href="/for-you">See your picks</LinkButton>} />
      ) : (
        <ul className={cn('poster-grid list-none transition-opacity', isPlaceholderData && 'opacity-50')}>{data.map((w, i) => <li key={w.media.id} className="min-w-0"><MediaCard media={w.media} index={i} priority={i < 6} /></li>)}</ul>
      )}
    </Library>
  );
}

const STATUS = [{ value: 'all', label: 'Everything' }, { value: 'in_progress', label: 'Watching' }, { value: 'completed', label: 'Finished' }, { value: 'abandoned', label: 'Stopped' }] as const;
export function HistoryView({ rated = false }: { rated?: boolean }) {
  const [status, setStatus] = useParam('status', 'all');
  const pages = useHistory(rated ? { rated: true } : status === 'all' ? {} : { status });
  return (
    <Library controls={!rated && <Segmented label="Status" value={status} options={STATUS} onChange={setStatus} />}>
      <TitleGrid
        pages={pages}
        media={(h) => h.media}
        note={(h) => <Note item={h} rated={rated} />}
        empty={rated
          ? <EmptyState title="No ratings yet" description="Ratings teach CineMind more than anything else. Ten is enough for your picks to change shape." action={<LinkButton href="/taste?tab=teach">Rate some titles</LinkButton>} />
          : <EmptyState title="Nothing here yet" description="Mark titles as watched and they collect here." action={<LinkButton href="/discover">Find something you know</LinkButton>} />}
      />
    </Library>
  );
}

function Note({ item, rated }: { item: HistoryItemDto; rated: boolean }) {
  const { reaction, rating } = useUserState(item.media);
  const said = rating !== null ? `You gave it ${rating} out of 10` : reaction === 'like' ? 'You liked it' : reaction === 'dislike' ? 'Not for you' : null;
  const did = { completed: 'Finished', rewatched: `Seen ${plural(item.watchCount, 'time')}`, in_progress: 'Watching', abandoned: 'Stopped' }[item.status];
  return <p className="mt-1 text-[length:var(--text-xs)] text-secondary">{rated ? said : `${did} ${ago(item.lastWatchedAt)}`}</p>;
}
