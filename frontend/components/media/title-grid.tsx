'use client';
import { AnimatePresence, motion } from 'motion/react';
import type { ReactNode } from 'react';
import type { MediaCardDto } from '@shared/contracts';
import { Button } from '@/components/arc/button/button';
import { plural } from '@/lib/format';
import { ErrorState, PosterGridSkeleton } from '../ui/state';
import { MediaCard } from './media-card';

interface Pages<T> {
  data: { items: T[]; total: number } | undefined;
  error: Error | null;
  refetch: () => unknown;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  fetchNextPage: () => unknown;
  isPlaceholderData: boolean;
}
/** A paged grid with its loading, error, empty and "more" states, shared by every list of titles. */
export function TitleGrid<T>({ pages, media, note, empty }: { pages: Pages<T>; media: (item: T) => MediaCardDto; note?: (item: T) => ReactNode; empty: ReactNode }) {
  const { data, error } = pages;
  if (error && !data) return <ErrorState error={error} retry={() => void pages.refetch()} />;
  if (!data) return <PosterGridSkeleton count={18} />;
  if (!data.items.length) return empty;
  return (
    <div aria-busy={pages.isPlaceholderData} className={`transition-opacity duration-200 ${pages.isPlaceholderData ? 'opacity-50' : ''}`}>
      <ul className="poster-grid list-none">
        {/* A title taken out of the list leaves, and the rest close the gap. */}
        <AnimatePresence initial={false} mode="popLayout">
        {data.items.map((x, i) => {
          const m = media(x);
          return (
            <motion.li key={m.id} layout="position" exit={{ opacity: 0, scale: 0.92 }} transition={{ type: 'spring', visualDuration: 0.3, bounce: 0 }} className="min-w-0">
              <MediaCard media={m} index={i % 6} priority={i < 6}>{note?.(x)}</MediaCard>
            </motion.li>
          );
        })}
        </AnimatePresence>
      </ul>
      {pages.hasNextPage && (
        <div className="grid justify-items-center gap-3 pt-10">
          <p className="text-[length:var(--text-sm)] text-quiet">{data.items.length} of {plural(data.total, 'title')}</p>
          <Button variant="secondary" size="lg" loading={pages.isFetchingNextPage} onClick={() => void pages.fetchNextPage()}>Show more</Button>
        </div>
      )}
    </div>
  );
}
