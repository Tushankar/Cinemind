'use client';
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { MediaCardDto } from '@shared/contracts';
import { LeftCaret, RightCaret } from '@/components/icons';
import { useReveal } from '@/hooks/use-reveal';
import { cn } from '@/lib/cn';
import { MediaCard } from './media-card';

/** Native scrolling with snap points, so touch, trackpad, keyboard and screen readers all work without help. */
export function Row({ title, description, children, className }: { title: ReactNode; description?: ReactNode; children: ReactNode; className?: string }) {
  const track = useRef<HTMLUListElement>(null);
  const [edge, setEdge] = useState({ start: true, end: false });
  const id = useId();
  const heading = useReveal<HTMLDivElement>();
  const measure = useCallback(() => {
    const el = track.current;
    if (el) setEdge({ start: el.scrollLeft < 8, end: el.scrollLeft + el.clientWidth > el.scrollWidth - 8 });
  }, []);
  useEffect(() => {
    const el = track.current;
    if (!el) return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [measure]);
  const move = (by: number) => track.current?.scrollBy({ left: by * track.current.clientWidth * 0.85, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  return (
    <section aria-labelledby={id} className={cn('py-6', className)}>
      <div ref={heading} className="reveal page flex items-end justify-between gap-6">
        <div className="min-w-0">
          <h2 id={id} className="text-[length:var(--text-xl)]">{title}</h2>
          {description && <p className="mt-1 text-[length:var(--text-sm)] text-quiet">{description}</p>}
        </div>
        {!(edge.start && edge.end) && (
          <div className="hidden shrink-0 gap-1 md:flex">
            <Arrow label="Scroll back" off={edge.start} onClick={() => move(-1)}><LeftCaret size={20} /></Arrow>
            <Arrow label="Scroll forward" off={edge.end} onClick={() => move(1)}><RightCaret size={20} /></Arrow>
          </div>
        )}
      </div>
      <ul ref={track} onScroll={measure} className="row-track mt-4 flex snap-x scroll-px-(--row-inset) list-none gap-4 overflow-x-auto px-(--row-inset) pt-1 pb-3 [--row-inset:max(var(--gutter),calc((100vw-var(--page))/2))] [scrollbar-width:none]">
        {children}
      </ul>
    </section>
  );
}

function Arrow({ label, off, onClick, children }: { label: string; off: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-label={label} disabled={off} onClick={onClick} className="glass press grid size-11 place-items-center rounded-full text-foreground disabled:opacity-35">
      {children}
    </button>
  );
}

export function MediaRow({ title, description, items, priority = false, suggested = false }: { title: ReactNode; description?: ReactNode; items: MediaCardDto[]; priority?: boolean; suggested?: boolean }) {
  return (
    <Row title={title} description={description}>
      {items.map((m, i) => (
        <li key={m.id} className="w-[38vw] max-w-44 shrink-0 snap-start sm:w-40 md:w-44">
          <MediaCard media={m} index={i} priority={priority && i < 6} suggested={suggested} sizes="(min-width: 860px) 176px, 38vw" />
        </li>
      ))}
    </Row>
  );
}

export function RowSkeleton() {
  return (
    <div className="page py-6" role="status" aria-label="Loading titles">
      <div className="shimmer h-6 w-56 rounded-control bg-muted" />
      <div className="mt-5 flex gap-4 overflow-hidden">
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="shimmer aspect-[2/3] w-[38vw] max-w-44 shrink-0 rounded-poster bg-muted sm:w-40 md:w-44" />
        ))}
      </div>
    </div>
  );
}
