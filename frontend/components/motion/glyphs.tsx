'use client';
import { AnimatePresence, animate, motion, useMotionValue, useReducedMotion, type AnimationPlaybackControls, type Transition } from 'motion/react';
import { useEffect, useId, useRef, useState } from 'react';
import { DislikeIcon, LikeIcon, LoveIcon, PlayIcon, SaveIcon, SeenIcon, type AppIcon } from '@/components/icons';
import { cn } from '@/lib/cn';
import { EASE_IN, EASE_IN_OUT, EASE_OUT, SPRING_DROP, SPRING_PRESS, SPRING_SWAP } from './ease';

/** Icons that act out what the button does. Each moves only when its state changes, never on arrival, and holds still for people who ask for less motion. */
export interface ToggleProps {
  on: boolean;
  size?: number;
  className?: string;
}
const box = (size: number) => ({ width: size, height: size });
const layer = 'absolute inset-0 grid place-items-center';

/** Counts how often a state has switched on since the glyph appeared, so each time gets its own burst. */
function useTurnedOn(on: boolean): number {
  const [seen, setSeen] = useState(on);
  const [count, setCount] = useState(0);
  if (seen !== on) {
    setSeen(on);
    if (on) setCount(count + 1);
  }
  return count;
}

/** The ribbon falls into its outline, lands, and a tick is cut into it. Taking it back lifts it out. */
export function SaveGlyph({ on, size = 18, className }: ToggleProps) {
  const still = useReducedMotion();
  return (
    <span aria-hidden className={cn('relative inline-block shrink-0 overflow-hidden', className)} style={box(size)}>
      <span className={layer}><SaveIcon size={size} /></span>
      <motion.span
        className={cn(layer, 'text-accent')}
        initial={false}
        animate={still ? { opacity: on ? 1 : 0, y: '0%' } : { opacity: 1, y: on ? '0%' : '-108%' }}
        transition={still ? { duration: 0.15 } : on ? SPRING_DROP : { duration: 0.2, ease: EASE_IN }}
      >
        <SaveIcon size={size} weight="fill" />
        <svg viewBox="0 0 256 256" fill="none" className={cn(layer, 'size-full')}>
          <motion.path d="M98 102l21 21 41-41" stroke="var(--background)" strokeWidth="20" strokeLinecap="round" strokeLinejoin="round" initial={false} animate={{ pathLength: on ? 1 : 0, opacity: on ? 1 : 0 }} transition={still ? { duration: 0 } : on ? { duration: 0.22, ease: EASE_OUT, delay: 0.16 } : { duration: 0.1 }} />
        </svg>
      </motion.span>
    </span>
  );
}

const SPARKS = Array.from({ length: 8 }, (_, i) => {
  const angle = (i / 8) * Math.PI * 2 - Math.PI / 2;
  const far = i % 2 === 0;
  return { i, x: Math.cos(angle) * (far ? 17 : 12), y: Math.sin(angle) * (far ? 17 : 12), size: far ? 4 : 3, delay: far ? 0.04 : 0.07 };
});

/** The colour blooms out from the middle. With `sparks` it also throws a small ring of light. */
function BloomGlyph({ on, size = 18, icon: Icon, sparks = false, lean = 0, className }: ToggleProps & { icon: AppIcon; sparks?: boolean; lean?: number }) {
  const still = useReducedMotion();
  const burst = useTurnedOn(on);
  return (
    <span aria-hidden className={cn('relative inline-block shrink-0', className)} style={box(size)}>
      {sparks && burst > 0 && !still && (
        <span key={burst} className="pointer-events-none absolute inset-0">
          <motion.span className="absolute inset-0 rounded-full border-2 border-accent" initial={{ opacity: 0.8, scale: 0.3 }} animate={{ opacity: 0, scale: 1.9 }} transition={{ duration: 0.4, ease: EASE_OUT }} />
          {SPARKS.map((s) => (
            <motion.span key={s.i} className="absolute top-1/2 left-1/2 rounded-full bg-accent" style={{ ...box(s.size), translate: '-50% -50%' }} initial={{ opacity: 0, x: 0, y: 0 }} animate={{ opacity: [0, 1, 0], x: s.x, y: s.y }} transition={{ duration: 0.42, ease: EASE_OUT, delay: s.delay }} />
          ))}
        </span>
      )}
      <motion.span className={layer} initial={false} animate={on && !still ? { scale: [0.72, 1], rotate: [lean, 0] } : { scale: 1, rotate: 0 }} transition={SPRING_PRESS}>
        <Icon size={size} />
        <motion.span className={cn(layer, 'text-accent')} initial={false} animate={{ clipPath: on ? 'circle(78% at 50% 55%)' : 'circle(0% at 50% 55%)' }} transition={still ? { duration: 0 } : { duration: on ? 0.32 : 0.18, ease: EASE_OUT }}>
          <Icon size={size} weight="fill" />
        </motion.span>
      </motion.span>
    </span>
  );
}
export const LikeGlyph = (p: ToggleProps) => <BloomGlyph {...p} icon={LikeIcon} sparks lean={-22} />;
export const DislikeGlyph = (p: ToggleProps) => <BloomGlyph {...p} icon={DislikeIcon} lean={22} />;
export const LoveGlyph = (p: ToggleProps) => <BloomGlyph {...p} icon={LoveIcon} sparks />;
export const WatchingGlyph = (p: ToggleProps) => <BloomGlyph {...p} icon={PlayIcon} />;

/** An eye that blinks as a title becomes one you have seen. */
export function SeenGlyph({ on, size = 18, className }: ToggleProps) {
  const still = useReducedMotion();
  const blinks = useTurnedOn(on);
  return (
    <motion.span key={blinks} aria-hidden className={cn('relative inline-block shrink-0', className)} style={box(size)} animate={blinks && !still ? { scaleY: [1, 0.08, 1] } : { scaleY: 1 }} transition={{ duration: 0.34, ease: EASE_IN_OUT, times: [0, 0.45, 1] }}>
      <span className={layer}><SeenIcon size={size} /></span>
      <motion.span className={cn(layer, 'text-accent')} initial={false} animate={{ opacity: on ? 1 : 0 }} transition={{ duration: still ? 0 : 0.12, delay: on && !still ? 0.15 : 0 }}><SeenIcon size={size} weight="fill" /></motion.span>
    </motion.span>
  );
}

type WorkPhase = 'idle' | 'working' | 'settling' | 'done';
/** Turns "is it busy" into a story with an end: at least a second of work, a coast to a stop, a moment of "done". */
export function useWorkPhase(busy: boolean, { least = 900, rest = 1500 } = {}): [WorkPhase, (phase: WorkPhase) => void] {
  const [phase, setPhase] = useState<WorkPhase>('idle');
  const since = useRef(0);
  if (busy && phase !== 'working') setPhase('working');
  useEffect(() => {
    if (phase === 'working') {
      if (busy) {
        since.current = Date.now();
        return;
      }
      const t = setTimeout(() => setPhase('settling'), Math.max(0, least - (Date.now() - since.current)));
      return () => clearTimeout(t);
    }
    if (phase === 'done') {
      const t = setTimeout(() => setPhase('idle'), rest);
      return () => clearTimeout(t);
    }
  }, [phase, busy, least, rest]);
  return [phase, setPhase];
}

const line = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

function DrawnTick({ size }: { size: number }) {
  const still = useReducedMotion();
  return (
    <motion.svg viewBox="0 0 24 24" {...line} strokeWidth={2.2} width={size} height={size} className="absolute inset-0" initial={{ opacity: 0, scale: still ? 1 : 0.5 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: still ? 1 : 0.6, transition: { duration: 0.14 } }} transition={{ scale: SPRING_PRESS, opacity: { duration: 0.16 } }}>
      <motion.path d="M4.5 12.5l5 5L19.5 7" initial={{ pathLength: still ? 1 : 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.28, ease: EASE_OUT, delay: 0.06 }} />
    </motion.svg>
  );
}

/** Winds back, spins up, coasts to a stop the right way up, then ticks. */
export function RefreshGlyph({ phase, onSettled, size = 16 }: { phase: WorkPhase; onSettled: () => void; size?: number }) {
  const still = Boolean(useReducedMotion());
  const rotate = useMotionValue(0);
  const settled = useRef(onSettled);
  useEffect(() => {
    settled.current = onSettled;
  });
  useEffect(() => {
    if (phase === 'working' && !still) {
      let cancelled = false;
      let spin: AnimationPlaybackControls;
      void (async () => {
        await (spin = animate(rotate, -40, { duration: 0.18, ease: EASE_OUT }));
        if (cancelled) return;
        await (spin = animate(rotate, 360, { duration: 0.5, ease: EASE_IN }));
        if (cancelled) return;
        spin = animate(rotate, [360, 720], { duration: 0.6, ease: 'linear', repeat: Infinity });
      })();
      return () => {
        cancelled = true;
        spin.stop();
      };
    }
    if (phase === 'settling') {
      if (still) return settled.current();
      const coast = animate(rotate, Math.ceil((rotate.get() + 180) / 360) * 360, { duration: 0.6, ease: EASE_OUT });
      void coast.then(() => settled.current());
      return () => coast.stop();
    }
    if (phase === 'idle') rotate.set(0);
  }, [phase, rotate, still]);
  return (
    <span aria-hidden className="relative inline-block shrink-0" style={box(size)}>
      <AnimatePresence initial={false}>
        {phase === 'done' ? (
          <DrawnTick key="tick" size={size} />
        ) : (
          <motion.svg key="turn" viewBox="0 0 24 24" {...line} strokeWidth={2} width={size} height={size} className="absolute inset-0" style={{ rotate }} initial={{ opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.6, transition: { duration: 0.14 } }} transition={{ scale: SPRING_PRESS, opacity: { duration: 0.16 } }}>
            <path d="M21 12a9 9 0 1 1-2.64-6.36L21 8" />
            <path d="M21 3v5h-5" />
          </motion.svg>
        )}
      </AnimatePresence>
    </span>
  );
}

const LAUNCH: Transition = { duration: 0.55, times: [0, 0.22, 1], ease: [EASE_OUT, EASE_IN] };
/** A paper plane that leaves with the message and comes back once there is an answer. The button around it must clip. */
export function SendGlyph({ sending, size = 20 }: { sending: boolean; size?: number }) {
  const still = Boolean(useReducedMotion());
  const flight = useTurnedOn(sending);
  return (
    <span aria-hidden className="relative inline-block shrink-0" style={box(size)}>
      {flight > 0 && !still && (
        <svg key={flight} viewBox="0 0 40 40" {...line} className="absolute top-1/2 left-1/2 size-12 -translate-1/2 overflow-visible">
          <motion.path d="M14 26Q22 22 40 4" initial={{ pathLength: 0, pathOffset: 0, opacity: 0.5 }} animate={{ pathLength: [0, 1, 1], pathOffset: [0, 0, 1], opacity: [0.5, 0.5, 0] }} transition={{ duration: 0.8, times: [0, 0.5, 1], ease: [EASE_IN, EASE_OUT], delay: 0.14 }} />
        </svg>
      )}
      <AnimatePresence initial={false}>
        {sending ? (
          <motion.span key="dots" className={cn(layer, 'grid-flow-col gap-[3px]')} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.14 } }} transition={{ duration: 0.16, delay: still ? 0 : 0.32 }}>
            {[0, 1, 2].map((d) => (
              <motion.span key={d} className="size-1 rounded-full bg-current" animate={still ? {} : { y: [0, -4, 0] }} transition={{ duration: 0.6, ease: EASE_IN_OUT, repeat: Infinity, repeatDelay: 0.1, delay: 0.32 + d * 0.12 }} />
            ))}
          </motion.span>
        ) : (
          <motion.svg
            key="plane"
            viewBox="0 0 24 24"
            {...line}
            width={size}
            height={size}
            className="absolute inset-0"
            initial={still ? { opacity: 0 } : { x: -22, y: 22, opacity: 0 }}
            animate={{ x: 0, y: 0, rotate: 0, opacity: 1 }}
            exit={still ? { opacity: 0 } : { x: [0, -2, 34], y: [0, 2, -34], rotate: [0, -12, 0], opacity: [1, 1, 0], transition: LAUNCH }}
            transition={{ ...SPRING_SWAP, opacity: { duration: 0.16 } }}
          >
            <path d="M21 3L10.5 13.5" />
            <path d="M21 3l-6.5 18-4-7.5L3 9.5 21 3z" />
          </motion.svg>
        )}
      </AnimatePresence>
    </span>
  );
}

const SWING = -34;
const KEYHOLE = <><circle cx="12" cy="15.25" r="1.5" stroke="none" /><path d="M12 15.25v2.5" strokeWidth={1.6} /></>;
/** The shackle drops in, the body fills and the key turns. Unlocking pops it open again. */
export function LockGlyph({ on, size = 18, className }: ToggleProps) {
  const still = Boolean(useReducedMotion());
  const mask = `keyhole-${useId().replace(/\W/g, '')}`;
  const shackle = still ? { y: 0, rotate: on ? 0 : SWING } : on ? { y: [-3.5, -3.5, 1, 0], rotate: [SWING, 0, 0, 0] } : { y: [0, 0.75, -3.5, -3.5], rotate: [0, 0, 0, SWING] };
  const turn = still ? { rotate: 0 } : { rotate: [0, on ? 90 : -90, 0] };
  const pivot = { transformBox: 'fill-box', originX: 0.5, originY: 0.375 } as const;
  const none = { duration: 0 };
  return (
    <svg aria-hidden viewBox="0 0 24 24" {...line} width={size} height={size} className={cn('shrink-0 overflow-visible', className)}>
      <mask id={mask} maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
        <rect width="24" height="24" fill="white" stroke="none" />
        <motion.g fill="black" stroke="black" style={pivot} initial={false} animate={turn} transition={still ? none : { duration: 0.34, ease: EASE_IN_OUT, delay: on ? 0.34 : 0 }}>{KEYHOLE}</motion.g>
      </mask>
      <motion.path d="M8 11V7a4 4 0 0 1 8 0v4" style={{ transformBox: 'fill-box', originX: 1, originY: 1 }} initial={false} animate={shackle} transition={still ? none : on ? { duration: 0.5, ease: EASE_OUT, times: [0, 0.42, 0.7, 1] } : { duration: 0.46, ease: EASE_OUT, times: [0, 0.14, 0.42, 1] }} />
      <motion.rect x="4.5" y="11" width="15" height="10" rx="2" fill="currentColor" stroke="none" mask={`url(#${mask})`} initial={false} animate={{ fillOpacity: on ? 1 : 0 }} transition={still ? none : { duration: 0.2, delay: on ? 0.3 : 0 }} />
      <rect x="4.5" y="11" width="15" height="10" rx="2" />
      <motion.g fill="currentColor" initial={false} animate={{ opacity: on ? 0 : 1 }} transition={still ? none : { duration: 0.2, delay: on ? 0.3 : 0 }}>{KEYHOLE}</motion.g>
    </svg>
  );
}
