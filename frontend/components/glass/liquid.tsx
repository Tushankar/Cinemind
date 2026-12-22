'use client';
import { animate, motion, useMotionValue, useReducedMotion, useSpring, useTransform, useVelocity } from 'motion/react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { GlassPane, type GlassKind } from './pane';

const TRAVEL = { type: 'spring', visualDuration: 0.36, bounce: 0.2 } as const;
const LIFT = { type: 'spring', visualDuration: 0.16, bounce: 0 } as const;
const LAND = { type: 'spring', visualDuration: 0.34, bounce: 0.3 } as const;
const DRAG_FROM = 6;

const choices = (host: HTMLElement | null) => [...(host?.querySelectorAll<HTMLElement>('[data-liquid]') ?? [])];
function light(host: HTMLElement | null, key: string | null) {
  for (const el of choices(host)) el.toggleAttribute('data-lit', el.dataset.liquid === key);
}
function boxOf(host: HTMLElement, el: HTMLElement) {
  const frame = host.getBoundingClientRect();
  const box = el.getBoundingClientRect();
  // A dialog is still growing when its choices are first measured, so positions on screen are turned back into page sizes.
  const scale = frame.width / host.offsetWidth || 1;
  return { w: el.offsetWidth, h: el.offsetHeight, cx: (box.left + box.width / 2 - frame.left) / scale, cy: (box.top + box.height / 2 - frame.top) / scale };
}

interface LiquidProps {
  /** The `data-liquid` value of the choice that is on. */
  active: string | null;
  /** How far the lens swells past the choice while it moves, in px on each side. */
  swell?: number;
  /** Lets the lens be dragged. Called with the choice it was dropped on. */
  onDrop?: (key: string) => void;
  kind?: GlassKind;
  className?: string;
  children: ReactNode;
}

/**
 * A glass track whose choice is marked by a drop of clear glass. At rest it is a quiet pill under the label. On its way to
 * another choice it lifts off, bends what it passes over, and lengthens with its speed while keeping its volume.
 * Children mark their choices with `data-liquid`. The one under the lens carries `data-lit`, so its colour can follow at once.
 */
export function Liquid({ active, swell = 5, onDrop, kind = 'bar', className, children }: LiquidProps) {
  const host = useRef<HTMLDivElement>(null);
  const still = useReducedMotion();
  const [moving, setMoving] = useState(false);
  const w = useMotionValue(0);
  const h = useMotionValue(0);
  const cx = useMotionValue(0);
  const cy = useMotionValue(0);
  /** How wide the last choice was against this one, unwinding to 1, so the drop changes size as it goes. */
  const ratio = useMotionValue(1);
  const lift = useMotionValue(0);
  const pace = useSpring(useVelocity(cx), { stiffness: 380, damping: 34, mass: 0.6 });
  const long = useTransform(pace, (v) => (still ? 1 : 1 + Math.min(0.3, Math.abs(v) / 4200)));
  const x = useTransform([cx, w], ([c, width]: number[]) => c! - width! / 2);
  const y = useTransform([cy, h], ([c, height]: number[]) => c! - height! / 2);
  const restX = useTransform([ratio, long], ([r, l]: number[]) => r! * l!);
  const restY = useTransform(long, (l) => 1 / Math.sqrt(l));
  const lensX = useTransform([ratio, long, lift, w], ([r, l, up, width]: number[]) => r! * l! * (1 + (up! * 2 * swell) / Math.max(1, width!)));
  const lensY = useTransform([long, lift, h], ([l, up, height]: number[]) => (1 + (up! * 2 * swell) / Math.max(1, height!)) / Math.sqrt(l!));
  const restShown = useTransform(lift, (v) => 1 - Math.min(1, Math.max(0, v)));
  const lensShown = useTransform(lift, (v) => Math.min(1, Math.max(0, v * 1.6)));

  const at = useRef<string | null>(null);
  const grip = useRef<{ id: number; from: number; dragging: boolean } | null>(null);
  const waiting = useRef(0);

  const land = useCallback(() => {
    animate(lift, 0, { ...LAND, onComplete: () => setMoving(false) });
  }, [lift]);

  const go = useCallback((key: string | null, glide: boolean) => {
    const el = choices(host.current).find((i) => i.dataset.liquid === key);
    light(host.current, key);
    const last = at.current;
    at.current = el ? key : null;
    if (!el || !host.current) {
      w.jump(0);
      return;
    }
    const box = boxOf(host.current, el);
    const width = w.get() * ratio.get();
    w.jump(box.w);
    h.jump(box.h);
    cy.jump(box.cy);
    if (!glide || still || last === null || !width) {
      ratio.jump(1);
      cx.jump(box.cx);
      return;
    }
    ratio.jump(width / box.w);
    animate(ratio, 1, TRAVEL);
    if (grip.current?.dragging) return;
    setMoving(true);
    animate(lift, 1, LIFT);
    animate(cx, box.cx, {
      ...TRAVEL,
      onUpdate: (v) => {
        if (grip.current || at.current !== key || Math.abs(v - box.cx) > 5 || lift.get() < 0.6) return;
        land();
      },
      onComplete: () => !grip.current && at.current === key && land(),
    });
  }, [cx, cy, h, land, lift, ratio, still, w]);

  // Every render, because a label that changed length moves its neighbours.
  useLayoutEffect(() => {
    if (grip.current) return;
    if (active !== at.current) {
      clearTimeout(waiting.current);
      go(active, true);
      return;
    }
    light(host.current, active);
    if (!lift.isAnimating() && !cx.isAnimating()) go(active, false);
  });
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const settle = () => {
      if (!grip.current) go(at.current, false);
    };
    const watch = new ResizeObserver(settle);
    watch.observe(el);
    el.addEventListener('scroll', settle, { capture: true, passive: true });
    return () => {
      watch.disconnect();
      el.removeEventListener('scroll', settle, { capture: true });
      clearTimeout(waiting.current);
    };
  }, [go]);

  const under = (clientX: number) => {
    const near = choices(host.current).map((el) => ({ el, box: el.getBoundingClientRect() }));
    return near.sort((a, b) => Math.abs(clientX - a.box.left - a.box.width / 2) - Math.abs(clientX - b.box.left - b.box.width / 2))[0]?.el.dataset.liquid ?? null;
  };
  const down = (e: PointerEvent) => {
    if (!onDrop || still || e.button !== 0 || !(e.target as Element).closest('[data-liquid]')) return;
    grip.current = { id: e.pointerId, from: e.clientX, dragging: false };
    setMoving(true);
    animate(lift, 1, LIFT);
    go(under(e.clientX), true);
  };
  const move = (e: PointerEvent) => {
    const g = grip.current;
    if (!g || g.id !== e.pointerId || !host.current) return;
    if (!g.dragging) {
      if (Math.abs(e.clientX - g.from) < DRAG_FROM) return;
      g.dragging = true;
      // Taking the pointer also means the link underneath is not clicked. Where the lens is dropped decides instead.
      host.current.setPointerCapture(e.pointerId);
    }
    const frame = host.current.getBoundingClientRect();
    const half = (w.get() * ratio.get()) / 2;
    animate(cx, Math.min(frame.width - half, Math.max(half, e.clientX - frame.left)), { type: 'spring', stiffness: 900, damping: 52 });
    const key = under(e.clientX);
    if (key !== at.current) go(key, true);
  };
  const up = (e: PointerEvent) => {
    const g = grip.current;
    if (!g || g.id !== e.pointerId) return;
    grip.current = null;
    const key = at.current;
    const kept = e.type !== 'pointercancel' && key !== null;
    go(kept ? key : active, true);
    if (kept && g.dragging && key !== active) onDrop?.(key);
    // The page may take a moment to follow. If it never does, the lens goes back to what is true.
    if (key !== active) waiting.current = window.setTimeout(() => go(active, true), 2500);
  };

  return (
    <div ref={host} className={cn('glass-host liquid', onDrop && 'touch-pan-y select-none', className)} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onDragStart={(e) => onDrop && e.preventDefault()}>
      <GlassPane kind={kind} />
      <span aria-hidden className="liquid-bed">
        <motion.span className="liquid-rest" style={{ x, y, width: w, height: h, scaleX: restX, scaleY: restY, opacity: restShown }} />
      </span>
      {children}
      <motion.span aria-hidden className="liquid-lens" style={{ x, y, width: w, height: h, scaleX: lensX, scaleY: lensY, opacity: lensShown, visibility: moving ? 'visible' : 'hidden' }}>
        <GlassPane kind="lens" />
      </motion.span>
    </div>
  );
}
