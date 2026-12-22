'use client';
import { AnimatePresence, animate, motion, useReducedMotion } from 'motion/react';
import { useLayoutEffect, useRef, useState } from 'react';
import { cn } from '@/lib/cn';
import { EASE_OUT, SPRING_LAYOUT, SPRING_SWAP } from './ease';

interface Glyph { id: number; char: string }
interface Morph {
  text: string;
  glyphs: Glyph[];
  nextId: number;
  /** For each new or leaving letter, the letter that stays which it travels with. */
  enterWith: Map<number, number>;
  leaveWith: Map<number, number>;
  enterOrder: Map<number, number>;
  leaveOrder: Map<number, number>;
}
const LETTER = { type: 'spring', stiffness: 520, damping: 22, mass: 0.6 } as const;
const RISE = 8;

/** Index pairs (old, new) of the letters both strings share, in order. */
function shared(a: string[], b: string[]): [number, number][] {
  const cols = b.length + 1;
  const table = new Uint16Array((a.length + 1) * cols);
  const at = (i: number, j: number) => table[i * cols + j] ?? 0;
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) table[i * cols + j] = a[i] === b[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
  const pairs: [number, number][] = [];
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    if (a[i] === b[j]) pairs.push([i++, j++]);
    else if (at(i + 1, j) >= at(i, j + 1)) i++;
    else j++;
  }
  return pairs;
}

function nearestKept(index: number, ids: number[], kept: Set<number>, first: 1 | -1): number | undefined {
  for (const step of [first, -first]) {
    for (let k = index + step; k >= 0 && k < ids.length; k += step) if (kept.has(ids[k]!)) return ids[k];
  }
  return undefined;
}

const start = (text: string): Morph => {
  const glyphs = Array.from(text, (char, id) => ({ id, char }));
  return { text, glyphs, nextId: glyphs.length, enterWith: new Map(), leaveWith: new Map(), enterOrder: new Map(), leaveOrder: new Map() };
};

function next(before: Morph, text: string): Morph {
  const chars = Array.from(text);
  const reuse = new Map(shared(before.glyphs.map((g) => g.char), chars).map(([o, n]) => [n, before.glyphs[o]!.id]));
  let nextId = before.nextId;
  const glyphs = chars.map((char, i) => ({ id: reuse.get(i) ?? nextId++, char }));
  const kept = new Set(reuse.values());
  const oldIds = before.glyphs.map((g) => g.id);
  const newIds = glyphs.map((g) => g.id);
  const tie = (ids: number[], first: 1 | -1) => {
    const ties = new Map<number, number>();
    ids.forEach((id, i) => {
      const anchor = kept.has(id) ? undefined : nearestKept(i, ids, kept, first);
      if (anchor !== undefined) ties.set(id, anchor);
    });
    return ties;
  };
  const order = (ids: number[]) => new Map(ids.filter((id) => !kept.has(id)).map((id, i) => [id, i]));
  return { text, glyphs, nextId, enterWith: tie(newIds, -1), leaveWith: tie(oldIds, 1), enterOrder: order(newIds), leaveOrder: order([...oldIds].reverse()) };
}

function drawnX(el: HTMLElement): number {
  const { transform } = getComputedStyle(el);
  return transform && transform !== 'none' ? new DOMMatrixReadOnly(transform).m41 : 0;
}

/**
 * One label turning into another. Letters both share glide to their new place, the rest drop out and spring in.
 * `text` is a prop, not a child, so a button that crossfades changed labels leaves this one alone.
 */
export function TextMorph({ text, className }: { text: string; className?: string }) {
  const still = Boolean(useReducedMotion());
  const [morph, setMorph] = useState(() => start(text));
  let current = morph;
  if (morph.text !== text) {
    current = next(morph, text);
    setMorph(current);
  }
  const root = useRef<HTMLSpanElement>(null);
  const nodes = useRef(new Map<number, HTMLSpanElement>());
  const layout = useRef(new Map<number, number>());
  const [width, setWidth] = useState<number>();

  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const origin = el.getBoundingClientRect().left;
    const now = new Map<number, number>();
    for (const g of current.glyphs) {
      const node = nodes.current.get(g.id);
      if (node) now.set(g.id, node.getBoundingClientRect().left - origin - drawnX(node));
    }
    const before = layout.current;
    layout.current = now;
    setWidth(el.offsetWidth);
    if (still || before.size === 0) return;
    const travel = (id: number) => (now.get(id) ?? 0) - (before.get(id) ?? now.get(id) ?? 0);
    for (const g of current.glyphs) {
      const node = nodes.current.get(g.id);
      if (!node) continue;
      const anchor = current.enterWith.get(g.id);
      const from = before.has(g.id) ? drawnX(node) - travel(g.id) : anchor === undefined ? 0 : -travel(anchor);
      if (Math.abs(from) > 0.5) animate(node, { x: [from, 0] }, SPRING_LAYOUT);
    }
    for (const [id, anchor] of current.leaveWith) {
      const node = nodes.current.get(id);
      const by = now.has(anchor) ? travel(anchor) : 0;
      if (node && Math.abs(by) > 0.5) animate(node, { x: drawnX(node) + by }, SPRING_LAYOUT);
    }
  }, [current, still]);

  return (
    <motion.span initial={false} animate={width === undefined ? {} : { width }} transition={still ? { duration: 0 } : SPRING_SWAP} className={cn('inline-block whitespace-pre', className)}>
      <span className="sr-only">{text}</span>
      <span ref={root} aria-hidden className="relative inline-flex whitespace-pre">
        <AnimatePresence initial={false} mode="popLayout" custom={current}>
          {current.glyphs.map((g) => (
            <motion.span
              key={g.id}
              ref={(node: HTMLSpanElement | null) => {
                if (node) nodes.current.set(g.id, node);
                else nodes.current.delete(g.id);
              }}
              className="inline-block"
              custom={current}
              variants={{
                enter: { opacity: 0, y: still ? 0 : RISE },
                shown: (m: Morph) => {
                  const delay = still ? 0 : (m.enterOrder.get(g.id) ?? 0) * 0.035;
                  return { opacity: 1, y: 0, transition: { y: { ...LETTER, delay }, opacity: { duration: 0.16, ease: EASE_OUT, delay } } };
                },
                gone: (m: Morph) => {
                  const delay = still ? 0 : (m.leaveOrder.get(g.id) ?? 0) * 0.02;
                  return { opacity: 0, y: still ? 0 : RISE, transition: { y: { ...LETTER, delay }, opacity: { duration: 0.12, ease: EASE_OUT, delay } } };
                },
              }}
              initial="enter"
              animate="shown"
              exit="gone"
            >
              {g.char}
            </motion.span>
          ))}
        </AnimatePresence>
      </span>
    </motion.span>
  );
}
