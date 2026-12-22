import { cn } from '@/lib/cn';

/** A thin glass channel filled to a share of its length. The number or words beside it carry the meaning, so it is hidden from assistive technology. */
export function Meter({ share, index = 0, tone = 'liked', className }: { share: number; index?: number; tone?: 'liked' | 'disliked'; className?: string }) {
  return (
    <span aria-hidden className={cn('block h-1.5 overflow-hidden rounded-full bg-(--glass-tint-hover) shadow-(--glass-well)', className)}>
      <span className={cn('bar-in block h-full rounded-full', tone === 'liked' ? 'bg-chart-liked' : 'bg-chart-disliked')} style={{ width: `${Math.max(4, Math.min(100, share * 100))}%`, '--i': index } as React.CSSProperties} />
    </span>
  );
}
