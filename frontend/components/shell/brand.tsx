import { cn } from '@/lib/cn';

/** A "C" with a projector beam leaving through its opening. public/icons is drawn from the same two shapes. */
export const MARK_RING = 'M21.34 23.09A10.2 10.2 0 1 1 21.34 8.91';
export const MARK_BEAM = 'M13.2 14.6 28.4 6.4a1 1 0 0 1 1.5.9v17.4a1 1 0 0 1-1.5.9L13.2 17.4a1.6 1.6 0 0 1 0-2.8Z';

export function Mark({ size = 28, className, lit = false }: { size?: number; className?: string; lit?: boolean }) {
  return (
    <svg aria-hidden width={size} height={size} viewBox="0 0 32 32" className={className}>
      <path d={MARK_RING} fill="none" stroke="currentColor" strokeWidth="4.2" />
      <path d={MARK_BEAM} fill="var(--accent)" className={lit ? 'beam-on' : undefined} />
    </svg>
  );
}

export function Brand({ className }: { className?: string }) {
  return (
    <span className={cn('flex items-center gap-2 text-[length:var(--text-lg)] font-semibold tracking-tight', className)}>
      <Mark />
      CineMind
    </span>
  );
}
