'use client';
/**
 * Adapted from beUI's Swipe Deck by Saurabh (https://beui.dev/components/blocks/swipe-deck, MIT, see LICENSE).
 * Kept: the tilt from where the card is held, the throw at release speed, the stack leaning forward, undo.
 * Changed: a third answer for titles not seen, horizontal-only dragging so the page still scrolls, no sounds.
 */
import { animate, AnimatePresence, motion, useMotionValue, usePresence, useReducedMotion, useSpring, useTransform, type AnimationPlaybackControls, type MotionValue, type PanInfo } from 'motion/react';
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode, type RefObject } from 'react';
import { CloseIcon, HideIcon, LoveIcon, UndoIcon } from '@/components/icons';
import { cn } from '@/lib/cn';

export type Answer = 'loved' | 'disliked' | 'unseen';
interface DeckItem {
  id: string;
  title: string;
}
interface Throw {
  answer: Answer;
  velocity: number;
}

const THRESHOLD = 96;
const FLICK = { velocity: 600, distance: 30 };
const DEPTH = { scale: 0.05, offset: 12 };
const HOME = { type: 'spring', stiffness: 320, damping: 18, mass: 0.8 } as const;
const FLING = { type: 'spring', stiffness: 180, damping: 30, mass: 0.6 } as const;
const SAID: Record<Answer, string> = { loved: 'Loved', disliked: 'Not for you:', unseen: 'Not seen:' };
const KEYS: Record<string, Answer> = { ArrowRight: 'loved', ArrowLeft: 'disliked', ArrowDown: 'unseen' };

export function SwipeDeck<T extends DeckItem>({ items, renderCard, onAnswer, onUndo, canUndo, empty }: { items: T[]; renderCard: (item: T) => ReactNode; onAnswer: (item: T, answer: Answer) => void; onUndo: () => void; canUndo: boolean; empty: ReactNode }) {
  const lean = useMotionValue(0);
  const throws = useRef(new Map<string, Throw>());
  const [said, setSaid] = useState('');
  const top = items[0];

  const answer = (a: Answer, velocity = 0) => {
    if (!top) return;
    throws.current.set(top.id, { answer: a, velocity });
    setSaid(`${SAID[a]} ${top.title}`);
    onAnswer(top, a);
    lean.set(0);
  };
  const undo = () => {
    if (!canUndo) return;
    setSaid('Brought back the last title');
    onUndo();
  };

  // Arrow keys work anywhere on the step, except while typing or moving inside another control.
  const latest = useRef({ answer, undo });
  useEffect(() => {
    latest.current = { answer, undo };
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement).closest('input, textarea, select, [role=radiogroup], [role=dialog], [role=group][data-orientation]')) return;
      const a = KEYS[e.key];
      if (a) latest.current.answer(a);
      else if (e.key === 'Backspace') latest.current.undo();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <section aria-label="Titles to answer" className="mx-auto w-(--deck)">
      <div className="deck-face relative isolate mb-9 w-full">
        <div className="absolute inset-0 grid place-items-center rounded-panel border border-dashed border-line-strong p-6 text-center text-quiet">{empty}</div>
        <AnimatePresence initial={false}>
          {items.slice(0, 3).map((item, depth) => (
            <Card key={item.id} id={item.id} label={item.title} depth={depth} lean={lean} throws={throws} onRelease={answer}>
              {renderCard(item)}
            </Card>
          ))}
        </AnimatePresence>
      </div>
      <div className="relative left-1/2 grid w-[max(100%+1.5rem,17.5rem)] -translate-x-1/2 grid-cols-3 gap-2">
        <DeckButton label="Not for me" icon={<CloseIcon size={24} weight="bold" />} disabled={!top} onClick={() => answer('disliked')} />
        <DeckButton label="Not seen" icon={<HideIcon size={24} />} disabled={!top} onClick={() => answer('unseen')} />
        <DeckButton label="Loved it" icon={<LoveIcon size={24} weight="fill" />} disabled={!top} onClick={() => answer('loved')} strong />
      </div>
      <button type="button" disabled={!canUndo} onClick={undo} className="mx-auto mt-2 flex min-h-11 items-center gap-2 rounded-control px-4 text-[length:var(--text-sm)] text-quiet transition-opacity enabled:hover:text-foreground disabled:opacity-0">
        <UndoIcon aria-hidden size={17} /> Undo the last one
      </button>
      <p aria-live="polite" className="sr-only">{said}</p>
    </section>
  );
}

function DeckButton({ label, icon, onClick, disabled, strong = false }: { label: string; icon: ReactNode; onClick: () => void; disabled: boolean; strong?: boolean }) {
  return (
    <motion.button
      type="button"
      disabled={disabled}
      onClick={onClick}
      whileTap={{ scale: 1.06 }}
      className={cn('flex min-h-16 flex-col items-center justify-center gap-1 rounded-[1.375rem] text-[length:var(--text-xs)] font-semibold transition-colors disabled:opacity-40', strong ? 'bg-accent text-accent-foreground shadow-(--glass-amber-body) enabled:hover:bg-accent-strong' : 'glass text-foreground')}
    >
      <span aria-hidden>{icon}</span>
      {label}
    </motion.button>
  );
}

function Card({ id, label, depth, lean, throws, onRelease, children }: { id: string; label: string; depth: number; lean: MotionValue<number>; throws: RefObject<Map<string, Throw>>; onRelease: (answer: Answer, velocity: number) => void; children: ReactNode }) {
  const [present, remove] = usePresence();
  const reduce = useReducedMotion() ?? false;
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const opacity = useMotionValue(1);
  const slot = useSpring(depth, { stiffness: 380, damping: 34 });
  const grab = useRef(1);
  const running = useRef<AnimationPlaybackControls[]>([]);
  const isTop = depth === 0 && present;

  const behind = useTransform(() => Math.max(0, slot.get() - (depth > 0 ? lean.get() : 0)));
  const scale = useTransform(() => 1 - behind.get() * DEPTH.scale);
  const offset = useTransform(() => behind.get() * DEPTH.offset);
  const tilt = useTransform(() => (reduce ? 0 : Math.max(-18, Math.min(18, x.get() * 0.07 * grab.current))));
  const rotate = useSpring(tilt, { stiffness: 260, damping: 14, mass: 0.6 });
  const loved = useTransform(x, [THRESHOLD * 0.25, THRESHOLD], [0, 1]);
  const disliked = useTransform(x, [-THRESHOLD, -THRESHOLD * 0.25], [1, 0]);

  useEffect(() => {
    if (present) slot.set(depth);
  }, [depth, present, slot]);
  useEffect(() => (isTop ? x.on('change', (v) => lean.set(Math.min(1, Math.abs(v) / THRESHOLD))) : undefined), [isTop, lean, x]);

  const run = (...animations: AnimationPlaybackControls[]) => {
    for (const a of running.current) a.stop();
    running.current = animations;
  };
  // A card brought back by undo returns from the side it left. A card joining the stack fades in.
  useLayoutEffect(() => {
    const back = throws.current.get(id);
    throws.current.delete(id);
    opacity.set(0);
    if (back && !reduce) {
      if (back.answer === 'unseen') y.set(220);
      else x.set(back.answer === 'loved' ? 360 : -360);
      run(animate(x, 0, HOME), animate(y, 0, HOME), animate(opacity, 1, { duration: 0.2 }));
    } else run(animate(opacity, 1, { duration: 0.2 }));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once, when the card joins the deck
  }, []);
  useEffect(() => {
    if (present) return;
    const out = throws.current.get(id);
    const fade = animate(opacity, 0, { duration: reduce || !out ? 0.15 : 0.28 });
    if (!out || reduce) run(fade);
    else if (out.answer === 'unseen') run(animate(y, 220, { duration: 0.28, ease: [0.7, 0, 0.84, 0] }), fade);
    else {
      const side = out.answer === 'loved' ? 1 : -1;
      run(animate(x, side * 520, { ...FLING, velocity: out.velocity || side * 900 }), fade);
    }
    void fade.then(() => remove());
    // eslint-disable-next-line react-hooks/exhaustive-deps -- leaving is the only trigger
  }, [present]);

  const onDragEnd = (_e: unknown, { velocity }: PanInfo) => {
    const dx = x.get();
    const far = Math.abs(dx) > THRESHOLD;
    const flicked = Math.abs(velocity.x) > FLICK.velocity && Math.abs(dx) > FLICK.distance && Math.sign(velocity.x) === Math.sign(dx);
    if (far || flicked) onRelease(dx > 0 ? 'loved' : 'disliked', velocity.x);
    else run(animate(x, 0, { ...HOME, velocity: velocity.x }));
  };
  return (
    <motion.div inert={!isTop} data-behind={(present && depth > 0) || undefined} className="absolute inset-0 origin-bottom" style={{ scale, y: offset, zIndex: present ? 10 - depth : 20 }}>
      <motion.div
        role="group"
        aria-label={label}
        drag={isTop ? 'x' : false}
        dragMomentum={false}
        onPointerDown={(e: PointerEvent<HTMLDivElement>) => {
          const box = e.currentTarget.getBoundingClientRect();
          grab.current = e.clientY < box.top + box.height / 2 ? 1 : -1;
        }}
        onDragStart={() => run()}
        onDragEnd={onDragEnd}
        style={{ x, y, rotate, opacity }}
        className={cn('relative size-full overflow-hidden rounded-panel border border-line bg-raised shadow-(--shadow-raised) select-none', isTop && 'cursor-grab touch-pan-y active:cursor-grabbing')}
      >
        {children}
        <Stamp style={{ opacity: loved }} className="left-4 -rotate-12 border-accent text-accent">Loved it</Stamp>
        <Stamp style={{ opacity: disliked }} className="right-4 rotate-12 border-foreground text-foreground">Not for me</Stamp>
      </motion.div>
    </motion.div>
  );
}
const Stamp = ({ className, style, children }: { className: string; style: { opacity: MotionValue<number> }; children: ReactNode }) => (
  <motion.span aria-hidden style={style} className={cn('pointer-events-none absolute top-6 rounded-control border-3 bg-background px-3 py-1 text-[length:var(--text-lg)] font-semibold', className)}>
    {children}
  </motion.span>
);
