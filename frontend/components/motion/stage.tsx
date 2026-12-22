'use client';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { GlassPane } from '@/components/glass/pane';
import { LeftCaret, RightCaret } from '@/components/icons';
import { cn } from '@/lib/cn';

export interface StageItem {
  id: string;
  label: string;
  cover: ReactNode;
}
interface StageProps {
  items: StageItem[];
  index: number;
  onIndexChange: (index: number) => void;
  /** Pressing the cover that is already in front. */
  onSelect: (index: number) => void;
  label: string;
  /** Cover width on a wide screen. Covers are 2:3 and shrink with the container. */
  width?: number;
  /** `start` keeps the left side clear for text: covers already passed fade away there. */
  lead?: 'center' | 'start';
  className?: string;
}
const VISIBLE = 6;
const DRAG = 120;
const ANGLE = 46;

/**
 * Covers standing in a row in depth. The front one faces the viewer and the rest turn away behind it. Drag, flick,
 * sideways scroll, arrow keys, the two buttons or a press on any cover bring another to the front.
 * Movement runs outside React on one spring and touches only transforms and opacity.
 */
export function Stage({ items, index, onIndexChange, onSelect, label, width = 264, lead = 'center', className }: StageProps) {
  const last = Math.max(items.length - 1, 0);
  const root = useRef<HTMLDivElement>(null);
  const cards = useRef<(HTMLElement | null)[]>([]);
  const [scale, setScale] = useState(1);
  const [front, setFront] = useState(index);
  const m = useRef({ pos: index, target: index, vel: 0, raf: 0, last: 0, front: index });
  const live = useRef({ scale, width, last, lead, onIndexChange });
  const still = useRef(false);
  const echoes = useRef(new Set([index]));

  const paint = useCallback(() => {
    const { pos } = m.current;
    const { scale: s, width: w, lead: side } = live.current;
    cards.current.forEach((el, i) => {
      if (!el) return;
      const d = i - pos;
      const ad = Math.abs(d);
      const clear = side === 'start' && d < 0 ? Math.max(0, 1 + d * 1.15) : 1;
      if (ad > VISIBLE + 1 || clear === 0) {
        el.style.visibility = 'hidden';
        return;
      }
      const t = Math.min(ad, 1);
      const dir = Math.sign(d);
      const x = dir * (t * w * 0.8 * s + Math.max(ad - 1, 0) * w * 0.34 * s);
      const z = -t * w * 0.62 * s - Math.max(ad - 1, 0) * w * 0.1 * s;
      el.style.visibility = '';
      el.style.transform = `translate3d(${x.toFixed(2)}px, 0, ${z.toFixed(2)}px) rotateY(${(-dir * t * ANGLE).toFixed(2)}deg)`;
      el.style.zIndex = String(100 - Math.round(ad * 10));
      el.style.opacity = String(clear * Math.min(1, Math.max(0, VISIBLE + 0.5 - ad)));
      el.style.setProperty('--shade', (t * 0.42 + Math.min(Math.max(ad - 1, 0) * 0.09, 0.3)).toFixed(3));
    });
    const now = Math.round(Math.min(Math.max(pos, 0), live.current.last));
    if (now !== m.current.front) {
      m.current.front = now;
      setFront(now);
      echoes.current.add(now);
      live.current.onIndexChange(now);
    }
  }, []);

  const run = useCallback(() => {
    const s = m.current;
    if (s.raf) return;
    s.last = performance.now();
    const frame = (now: number) => {
      const dt = Math.min(now - s.last, 32) / 1000;
      s.last = now;
      const k = 180;
      s.vel += (k * (s.target - s.pos) - 2 * Math.sqrt(k) * 0.92 * s.vel) * dt;
      s.pos += s.vel * dt;
      if (Math.abs(s.target - s.pos) < 0.0006 && Math.abs(s.vel) < 0.002) {
        s.pos = s.target;
        s.vel = 0;
        s.raf = 0;
        paint();
        return;
      }
      paint();
      s.raf = requestAnimationFrame(frame);
    };
    s.raf = requestAnimationFrame(frame);
  }, [paint]);

  const goTo = useCallback((i: number) => {
    const s = m.current;
    s.target = Math.min(Math.max(Math.round(i), 0), live.current.last);
    if (still.current) {
      s.pos = s.target;
      s.vel = 0;
      paint();
    } else run();
  }, [paint, run]);

  useLayoutEffect(() => {
    live.current = { scale, width, last, lead, onIndexChange };
    paint();
  });
  useEffect(() => {
    const q = matchMedia('(prefers-reduced-motion: reduce)');
    const read = () => void (still.current = q.matches);
    read();
    q.addEventListener('change', read);
    const state = m.current;
    return () => {
      q.removeEventListener('change', read);
      cancelAnimationFrame(state.raf);
      state.raf = 0;
    };
  }, []);
  // The page may move the row itself, for example when a cover leaves. An index this row reported is only an echo:
  // following it would cut short a second press made while the first was still moving.
  useEffect(() => {
    if (echoes.current.delete(index)) return;
    goTo(index);
  }, [index, goTo]);
  useEffect(() => {
    if (m.current.target > last) goTo(last);
  }, [last, goTo]);
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const fit = () => setScale(Math.min(1, Math.max(0.56, el.clientWidth / (width * (lead === 'start' ? 2.7 : 2.05)))));
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    return () => observer.disconnect();
  }, [width, lead]);

  // Sideways scrolling moves the row. Up and down stays with the page.
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    let snap = 0;
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
      e.preventDefault();
      const s = m.current;
      s.target = Math.min(Math.max(s.target + e.deltaX / (DRAG * live.current.scale * 1.4), -0.35), live.current.last + 0.35);
      run();
      window.clearTimeout(snap);
      snap = window.setTimeout(() => goTo(s.target + Math.sign(e.deltaX) * 0.3), 110);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheel);
      window.clearTimeout(snap);
    };
  }, [run, goTo]);

  const drag = useRef<{ id: number; x: number; from: number; moved: boolean; hit: number | null; trail: { x: number; t: number }[] } | null>(null);
  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const hit = (e.target as HTMLElement).closest<HTMLElement>('[data-cover]');
    drag.current = { id: e.pointerId, x: e.clientX, from: m.current.pos, moved: false, hit: hit ? Number(hit.dataset.cover) : null, trail: [{ x: e.clientX, t: performance.now() }] };
  };
  const move = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x;
    if (!d.moved) {
      if (Math.abs(dx) < 6) return;
      d.moved = true;
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    const s = m.current;
    cancelAnimationFrame(s.raf);
    s.raf = 0;
    let p = d.from - dx / (DRAG * live.current.scale);
    if (p < 0) p *= 0.3;
    if (p > live.current.last) p = live.current.last + (p - live.current.last) * 0.3;
    s.pos = s.target = p;
    s.vel = 0;
    d.trail.push({ x: e.clientX, t: performance.now() });
    if (d.trail.length > 6) d.trail.shift();
    paint();
  };
  const up = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    if (!d.moved) {
      if (d.hit === null || e.type === 'pointercancel') return;
      if (d.hit === Math.round(m.current.target)) onSelect(d.hit);
      else goTo(d.hit);
      return;
    }
    const first = d.trail[0]!;
    const end = d.trail.at(-1)!;
    const speed = ((first.x - end.x) / Math.max(end.t - first.t, 1)) * 1000 / (DRAG * live.current.scale);
    m.current.vel = still.current ? 0 : speed;
    let to = Math.round(m.current.pos + speed * 0.18);
    if (Math.abs(speed) > 0.8 && to === Math.round(d.from)) to += Math.sign(speed);
    goTo(to);
  };
  const key = (e: KeyboardEvent) => {
    const at = Math.round(m.current.target);
    const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: last }[e.key];
    if (to !== undefined) {
      e.preventDefault();
      goTo(to);
    } else if (e.key === 'Enter') onSelect(at);
  };

  return (
    <div className={cn('relative select-none', className)}>
      <div ref={root} role="group" aria-roledescription="carousel" aria-label={label} tabIndex={0} onKeyDown={key} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} className="stage" data-lead={lead} style={{ '--cover': `${Math.round(width * scale)}px`, perspective: `${Math.round(1100 * scale)}px` } as React.CSSProperties}>
        {items.map((item, i) => (
          <div key={item.id} ref={(el) => void (cards.current[i] = el)} data-cover={i} role="group" aria-roledescription="slide" aria-label={`${i + 1} of ${items.length}: ${item.label}`} aria-hidden={i !== front} className="stage-cover">
            {item.cover}
            <span aria-hidden className="stage-shade" />
          </div>
        ))}
      </div>
      <div className="stage-nav" data-lead={lead}>
        <StageButton label="Previous pick" off={front <= 0} onClick={() => goTo(Math.round(m.current.target) - 1)}><LeftCaret size={18} weight="bold" /></StageButton>
        <span className="min-w-14 text-center text-[length:var(--text-sm)] text-secondary tabular-nums">{Math.min(front, last) + 1} of {items.length}</span>
        <StageButton label="Next pick" off={front >= last} onClick={() => goTo(Math.round(m.current.target) + 1)}><RightCaret size={18} weight="bold" /></StageButton>
      </div>
    </div>
  );
}

function StageButton({ label, off, onClick, children }: { label: string; off: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-label={label} disabled={off} onClick={onClick} className="glass-host press grid size-11 place-items-center rounded-full text-foreground disabled:text-quiet">
      <GlassPane />
      {children}
    </button>
  );
}
