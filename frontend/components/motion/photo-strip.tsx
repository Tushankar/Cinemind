'use client';
import { useState, type ReactNode } from 'react';

export interface StripItem {
  id: string;
  label: string;
  still: ReactNode;
  body: ReactNode;
}
/**
 * Stills cropped to slivers, with one open. Pointing at another opens it and the rest give up exactly what it takes,
 * so the row never changes size and the one under the pointer can only grow. Touch and keyboard press to open.
 */
export function PhotoStrip({ items, label }: { items: StripItem[]; label: string }) {
  const [open, setOpen] = useState(0);
  return (
    <ul className="strip" aria-label={label}>
      {items.map((it, i) => {
        const on = i === open;
        return (
          <li key={it.id} className="strip-panel" data-open={on || undefined} data-near={Math.abs(i - open)} onPointerEnter={(e) => e.pointerType === 'mouse' && setOpen(i)}>
            <div aria-hidden className="strip-still">{it.still}</div>
            <button type="button" className="strip-open" aria-expanded={on} aria-label={it.label} onClick={() => setOpen(i)}><span aria-hidden dir="auto">{it.label}</span></button>
            <div inert={!on} className="strip-body">{it.body}</div>
          </li>
        );
      })}
    </ul>
  );
}
