'use client';
import { useEffect, useId, useRef, useState } from 'react';
import { cn } from '@/lib/cn';
import { canRefract, refraction, type Refraction } from '@/lib/refraction';

/** Thin glass for bars and buttons, thick glass for things that hold text, and the clear lens that marks a choice on the move. */
const KINDS = {
  bar: { bezel: 26, depth: 30, zoom: 1, prism: true },
  button: { bezel: 16, depth: 18, zoom: 1, prism: false },
  panel: { bezel: 22, depth: 34, zoom: 1, prism: false },
  lens: { bezel: 11, depth: 7, zoom: 1.07, prism: true },
} as const;
export type GlassKind = keyof typeof KINDS;

type Filtered = Refraction & { width: number; height: number };

/**
 * The material itself. It fills its parent, which needs `glass-host`, and sits behind the parent's content.
 * It starts as frosted glass and gains real refraction once its size is known, where the browser can draw it.
 */
export function GlassPane({ kind = 'button', className }: { kind?: GlassKind; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const id = `glass${useId().replace(/\W/g, '')}`;
  const [map, setMap] = useState<Filtered | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || !canRefract()) return;
    let timer = 0;
    const draw = () => {
      const width = el.offsetWidth;
      const height = el.offsetHeight;
      const { bezel, depth, zoom } = KINDS[kind];
      const next = refraction({ width, height, radius: parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0, bezel, depth, zoom });
      setMap(next && { ...next, width, height });
    };
    // While a surface is still growing it stays frosted. The bend belongs to its final shape.
    const watch = new ResizeObserver(() => {
      clearTimeout(timer);
      // The old map is the old size, and would leave the rest of the surface bare.
      setMap((m) => (m && m.width === el.offsetWidth && m.height === el.offsetHeight ? m : null));
      timer = window.setTimeout(draw, 60);
    });
    watch.observe(el);
    return () => {
      watch.disconnect();
      clearTimeout(timer);
    };
  }, [kind]);
  const { prism } = KINDS[kind];
  return (
    <span ref={ref} aria-hidden className={cn('glass-pane', `glass-${kind}`, className)} style={map ? ({ '--bend': `url(#${id})` } as React.CSSProperties) : undefined}>
      {map && (
        <svg width="0" height="0" className="absolute">
          <filter id={id} x="0" y="0" width={map.width} height={map.height} filterUnits="userSpaceOnUse" primitiveUnits="userSpaceOnUse" colorInterpolationFilters="sRGB">
            <feImage href={map.href} x="0" y="0" width={map.width} height={map.height} preserveAspectRatio="none" result="map" />
            {prism ? (
              // Red bends least and blue most, which is what puts the faint colour on the edge of real glass.
              <>
                <feDisplacementMap in="SourceGraphic" in2="map" scale={map.scale * 0.965} xChannelSelector="R" yChannelSelector="G" result="r" />
                <feColorMatrix in="r" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="red" />
                <feDisplacementMap in="SourceGraphic" in2="map" scale={map.scale} xChannelSelector="R" yChannelSelector="G" result="g" />
                <feColorMatrix in="g" values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0" result="green" />
                <feDisplacementMap in="SourceGraphic" in2="map" scale={map.scale * 1.035} xChannelSelector="R" yChannelSelector="G" result="b" />
                <feColorMatrix in="b" values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0" result="blue" />
                <feBlend in="red" in2="green" mode="screen" result="rg" />
                <feBlend in="rg" in2="blue" mode="screen" />
              </>
            ) : (
              <feDisplacementMap in="SourceGraphic" in2="map" scale={map.scale} xChannelSelector="R" yChannelSelector="G" />
            )}
          </filter>
        </svg>
      )}
    </span>
  );
}
