'use client';
import { AnimatePresence, motion } from 'motion/react';
import type { MediaCardDto } from '@shared/contracts';
import { cn } from '@/lib/cn';
import { Poster } from '../media/poster';

type Art = Pick<MediaCardDto, 'id' | 'title' | 'posterPath' | 'mediaType'>;
const chunk = (xs: Art[], n: number) => Array.from({ length: n }, (_, c) => xs.filter((_x, i) => i % n === c));

/** Columns of real posters drifting past. It is decoration, so assistive technology and tab order skip it. */
export function PosterWall({ titles, columns = 4, className }: { titles: Art[]; columns?: number; className?: string }) {
  const cols = chunk(titles.slice(0, columns * 6), columns);
  return (
    <div aria-hidden inert className={cn('overflow-hidden', className)}>
      <AnimatePresence>
        <motion.div key={titles.slice(0, 8).map((t) => t.id).join()} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.6 }} className="absolute inset-0 grid gap-3" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
          {cols.map((col, c) => (
            <div key={c} className={cn('drift h-max', c % 2 && 'drift-back')} style={{ '--drift': `${58 + c * 9}s` } as React.CSSProperties}>
              {/* Twice, so the loop has no seam. */}
              {[...col, ...col].map((t, i) => (
                <div key={i} className="pb-3"><Poster title={t.title} path={t.posterPath} mediaType={t.mediaType} sizes="180px" /></div>
              ))}
            </div>
          ))}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

/** The phone version: one row that changes as choices are made. */
export function PosterStrip({ titles }: { titles: Art[] }) {
  return (
    <ul aria-hidden inert className="flex list-none gap-2.5 overflow-hidden md:hidden">
      <AnimatePresence mode="popLayout" initial={false}>
        {titles.slice(0, 7).map((t, i) => (
          <motion.li key={t.id} layout initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0, transition: { delay: i * 0.03 } }} exit={{ opacity: 0 }} transition={{ type: 'spring', visualDuration: 0.35, bounce: 0.1 }} className="w-16 shrink-0">
            <Poster title={t.title} path={t.posterPath} mediaType={t.mediaType} sizes="64px" />
          </motion.li>
        ))}
      </AnimatePresence>
    </ul>
  );
}
