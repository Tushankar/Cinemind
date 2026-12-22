'use client';
import { useRef, type PointerEvent } from 'react';
import { LinkButton } from '../ui/link-button';

/** A dark screen with one lamp. The words are legible without it; the light only finds them. After beUI's spotlight page. */
export function Lost() {
  const screen = useRef<HTMLDivElement>(null);
  const follow = (e: PointerEvent) => {
    const el = screen.current;
    if (!el || e.pointerType === 'touch') return;
    const box = el.getBoundingClientRect();
    el.dataset.held = '';
    el.style.setProperty('--lx', `${(((e.clientX - box.left) / box.width) * 100).toFixed(1)}%`);
    el.style.setProperty('--ly', `${(((e.clientY - box.top) / box.height) * 100).toFixed(1)}%`);
  };
  return (
    <div ref={screen} onPointerMove={follow} className="lamp-room relative my-auto grid place-items-center py-16 text-center">
      <p aria-hidden className="lamp-dark">404</p>
      <p aria-hidden className="lamp-lit">404</p>
      <h1 className="mt-4 text-[length:var(--text-3xl)] md:text-[length:var(--text-4xl)]">This page is not here</h1>
      <p className="mt-3 mb-7 max-w-[44ch] text-secondary">The link may be old or mistyped. Nothing you rated or saved is affected.</p>
      <LinkButton href="/" size="lg" className="mx-auto">Go to your picks</LinkButton>
    </div>
  );
}
