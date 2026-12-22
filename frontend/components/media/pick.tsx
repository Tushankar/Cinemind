'use client';
import { AnimatePresence, motion } from 'motion/react';
import type { RecommendationDto } from '@shared/contracts';
import { cn } from '@/lib/cn';
import { usePassed } from '@/lib/user-state';
import { MediaCard } from './media-card';
import { Why } from './why';

/** Suggestions with their reasons. A title taken off the list leaves, and the rest close the gap. */
export function Picks({ items, className }: { items: RecommendationDto[]; className?: string }) {
  return (
    <ul className={cn('grid list-none gap-8 sm:grid-cols-2', className)}>
      <AnimatePresence initial={false} mode="popLayout">
        {items.map((r, i) => <Pick key={r.media.id} pick={r} index={i} />)}
      </AnimatePresence>
    </ul>
  );
}

function Pick({ pick, index }: { pick: RecommendationDto; index: number }) {
  const passed = usePassed(pick.media.id);
  if (passed) return null;
  return (
    <motion.li layout exit={{ opacity: 0, scale: 0.96 }} transition={{ type: 'spring', visualDuration: 0.3, bounce: 0 }} className="min-w-0">
      <MediaCard media={pick.media} suggested index={index} sizes="120px" beside={<Why explanation={pick.explanation} lead={pick.exploration && 'Something different.'} />} />
    </motion.li>
  );
}
