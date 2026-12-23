import { useEffect, useRef } from 'react';

const waiting = new Map<Element, () => void>();
let observer: IntersectionObserver | undefined;
/** One observer for every card on the page. */
const watch = () =>
  (observer ??= new IntersectionObserver(
    (entries) => {
      for (const e of entries) if (e.isIntersecting) waiting.get(e.target)?.();
    },
    { rootMargin: '0px 0px -6% 0px' },
  ));

/** Holds an entrance (`.reveal` in app/motion.css) until the element is scrolled into view. It plays once. */
export function useReveal<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const stop = () => {
      waiting.delete(el);
      watch().unobserve(el);
    };
    waiting.set(el, () => {
      el.dataset.seen = '';
      stop();
    });
    watch().observe(el);
    return stop;
  }, []);
  return ref;
}
