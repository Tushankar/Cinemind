'use client';
import type { ReactNode } from 'react';
import { EmptyState, type EmptyStateProps } from '@/components/arc/empty-state/empty-state';
import { useMediaQuery } from '@/hooks/use-media-query';
import { cn } from '@/lib/cn';
import { usePosterWall } from '@/lib/queries';
import { PosterWall } from '../onboarding/poster-wall';

/** `from` starts further along the list, so neighbouring pages do not open on the same films. */
function useArt(from: number) {
  const { data = [] } = usePosterWall();
  return [...data.slice(from), ...data.slice(0, from)].map((path) => ({ id: path, title: '', posterPath: path, mediaType: 'movie' as const }));
}

/** Keeps a readable column and fills the rest of a wide screen with posters. They stay in view while the column scrolls. */
export function BesideArtwork({ from = 0, className, children }: { from?: number; className?: string; children: ReactNode }) {
  const art = useArt(from);
  const roomy = useMediaQuery('(min-width: 1280px)');
  return (
    <div className={cn('min-[1060px]:grid min-[1060px]:grid-cols-[minmax(0,46rem)_minmax(0,1fr)] min-[1060px]:gap-x-12 xl:gap-x-16', className)}>
      <div className="min-w-0">{children}</div>
      {art.length > 0 && <div className="hidden min-[1060px]:block"><PosterWall titles={art} columns={roomy ? 3 : 2} className="sticky! top-(--header) h-full max-h-[calc(100dvh-var(--header))] mask-y-from-85% mask-y-to-100%" /></div>}
    </div>
  );
}

/** A page with nothing on it yet, said over posters instead of a blank screen. */
export function EmptyShelf({ from = 0, ...state }: EmptyStateProps & { from?: number }) {
  const art = useArt(from);
  const wide = useMediaQuery('(min-width: 860px)');
  if (!art.length) return <EmptyState {...state} />;
  return (
    <div className="relative isolate grid min-h-[max(24rem,calc(100dvh-24rem))] place-items-center overflow-hidden rounded-panel">
      <PosterWall titles={art} columns={wide ? 8 : 4} className="absolute inset-0 -z-20" />
      {/* Darkest behind the words, so they stay readable over any poster. */}
      <div aria-hidden className="absolute inset-0 -z-10 bg-radial from-background/95 from-45% to-background/45 md:from-25%" />
      <EmptyState {...state} />
    </div>
  );
}
