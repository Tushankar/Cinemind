'use client';
import { animate, motion, useMotionValue, useReducedMotion, useSpring, useTransform, useVelocity } from 'motion/react';
import { Switch } from 'radix-ui';
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { cn } from '@/lib/cn';
import { GlassPane } from '../glass/pane';

const TRAVEL = 22;
const CROSS = { type: 'spring', visualDuration: 0.3, bounce: 0.18 } as const;

/**
 * On or off, at once. Pressed, the thumb turns from white to clear glass and swells past its track. It can be tapped or dragged.
 * Without `children` the label is for assistive technology only.
 */
export function Toggle({ label, checked, onChange, visible = false, className }: { label: string; checked: boolean; onChange: (on: boolean) => void; visible?: boolean; className?: string }) {
  const still = useReducedMotion();
  const x = useMotionValue(checked ? TRAVEL : 0);
  const lift = useMotionValue(0);
  const pace = useSpring(useVelocity(x), { stiffness: 380, damping: 34, mass: 0.6 });
  const scaleX = useTransform([pace, lift], ([v, up]: number[]) => (still ? 1 : (1 + Math.min(0.25, Math.abs(v!) / 900)) * (1 + 0.34 * up!)));
  const scaleY = useTransform([pace, lift], ([v, up]: number[]) => (still ? 1 : (1 + 0.42 * up!) / Math.sqrt(1 + Math.min(0.25, Math.abs(v!) / 900))));
  const white = useTransform(lift, (v) => 1 - 0.97 * Math.min(1, Math.max(0, v)));
  const [clear, setClear] = useState(false);
  const grip = useRef<{ id: number; from: number; at: number; moved: boolean } | null>(null);
  const skipClick = useRef(false);

  useEffect(() => {
    if (grip.current) return;
    const to = checked ? TRAVEL : 0;
    if (still) {
      x.jump(to);
      return;
    }
    if (x.get() !== to) {
      // Changed by keyboard or from elsewhere: it still lifts, crosses and lands.
      animate(lift, [lift.get(), 1, 0], { duration: 0.46, times: [0, 0.3, 1], onPlay: () => setClear(true), onComplete: () => setClear(false) });
    }
    animate(x, to, CROSS);
  }, [checked, lift, still, x]);

  const down = (e: PointerEvent) => {
    if (e.button !== 0 || still) return;
    grip.current = { id: e.pointerId, from: e.clientX, at: x.get(), moved: false };
    setClear(true);
    animate(lift, 1, { type: 'spring', visualDuration: 0.16, bounce: 0 });
  };
  const move = (e: PointerEvent) => {
    const g = grip.current;
    if (!g || g.id !== e.pointerId) return;
    const far = e.clientX - g.from;
    if (!g.moved && Math.abs(far) < 4) return;
    g.moved = true;
    x.set(Math.min(TRAVEL, Math.max(0, g.at + far)));
  };
  const up = (e: PointerEvent) => {
    const g = grip.current;
    if (!g || g.id !== e.pointerId) return;
    grip.current = null;
    animate(lift, 0, { type: 'spring', visualDuration: 0.36, bounce: 0.3, onComplete: () => !grip.current && setClear(false) });
    if (!g.moved) return;
    skipClick.current = true;
    setTimeout(() => (skipClick.current = false));
    const on = x.get() > TRAVEL / 2;
    animate(x, on ? TRAVEL : 0, CROSS);
    if (e.type !== 'pointercancel' && on !== checked) onChange(on);
  };
  return (
    <Switch.Root {...(!visible && { 'aria-label': label })} checked={checked} onCheckedChange={(on) => !skipClick.current && onChange(on)} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onPointerLeave={up} className={cn('group flex min-h-11 touch-pan-y items-center gap-3 rounded-full text-[length:var(--text-sm)] select-none', className)}>
      <span className="glass-rim relative flex h-8 w-15 shrink-0 items-center rounded-full bg-(--glass-tint-hover) p-1 shadow-(--glass-well) transition-colors duration-200 group-data-[state=checked]:bg-accent">
        <Switch.Thumb asChild>
          <motion.span className="glass-host block h-6 w-[1.875rem] rounded-full shadow-(--shadow-lens)" style={{ x, scaleX, scaleY }}>
            {clear && <GlassPane kind="lens" />}
            <motion.span aria-hidden className="absolute inset-0 rounded-full bg-foreground" style={{ opacity: white }} />
          </motion.span>
        </Switch.Thumb>
      </span>
      {visible && label}
    </Switch.Root>
  );
}
