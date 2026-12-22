'use client';
import { AnimatePresence, motion } from 'motion/react';
import { CheckIcon } from '@/components/icons';
import { cn } from '@/lib/cn';
import { GlassPane } from './pane';

/** The mark of a radio button on artwork: a small round of glass that a drop of amber falls into and fills. */
export function RadioDrop({ on, className }: { on: boolean; className?: string }) {
  return (
    <span aria-hidden className={cn('glass-host grid size-7 place-items-center rounded-full', className)}>
      <GlassPane />
      <AnimatePresence initial={false}>
        {on && (
          <motion.span
            className="grid size-7 place-items-center rounded-full bg-accent text-accent-foreground shadow-(--glass-amber-body)"
            initial={{ y: -14, scaleX: 0.4, scaleY: 0.7, opacity: 0 }}
            animate={{ y: 0, scaleX: [0.5, 1.25, 0.95, 1], scaleY: [1, 0.75, 1.06, 1], opacity: 1 }}
            exit={{ scale: 0, opacity: 0, transition: { duration: 0.14 } }}
            transition={{ duration: 0.46, times: [0, 0.4, 0.72, 1], y: { type: 'spring', visualDuration: 0.2, bounce: 0 }, opacity: { duration: 0.08 } }}
          >
            <CheckIcon size={16} weight="bold" />
          </motion.span>
        )}
      </AnimatePresence>
    </span>
  );
}
