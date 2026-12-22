/** Tells the glass under a press where it was touched, once for the whole page instead of once per control. */
export function followTouch() {
  const mark = (e: PointerEvent) => {
    const el = e.target instanceof Element ? e.target.closest<HTMLElement>('.glass, .glass-host') : null;
    if (!el) return;
    const box = el.getBoundingClientRect();
    el.style.setProperty('--tx', `${Math.round(e.clientX - box.left)}px`);
    el.style.setProperty('--ty', `${Math.round(e.clientY - box.top)}px`);
  };
  document.addEventListener('pointerdown', mark, { passive: true });
  return () => document.removeEventListener('pointerdown', mark);
}
