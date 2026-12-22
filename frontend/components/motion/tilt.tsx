'use client';
import { useRef, type ReactNode } from 'react';
import { cn } from '@/lib/cn';

/** Artwork that leans toward the pointer and catches a little light. Idea from the card tilt in transitions.dev. Touch and reduced motion see a plain picture. */
export function Tilt({ children, className }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const move = (e: React.PointerEvent) => {
    const el = ref.current;
    if (!el || e.pointerType !== 'mouse') return;
    const r = el.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    const y = (e.clientY - r.top) / r.height;
    el.style.setProperty('--ry', `${((x - 0.5) * 12).toFixed(2)}deg`);
    el.style.setProperty('--rx', `${((0.5 - y) * 10).toFixed(2)}deg`);
    el.style.setProperty('--gx', `${(x * 100).toFixed(1)}%`);
    el.style.setProperty('--gy', `${(y * 100).toFixed(1)}%`);
    el.dataset.live = '';
  };
  const leave = () => {
    const el = ref.current;
    if (!el) return;
    delete el.dataset.live;
    for (const v of ['--rx', '--ry']) el.style.removeProperty(v);
  };
  return (
    <div className={cn('tilt', className)} onPointerMove={move} onPointerLeave={leave}>
      <div ref={ref} className="tilt-face">
        {children}
        <span aria-hidden className="tilt-light" />
      </div>
    </div>
  );
}
