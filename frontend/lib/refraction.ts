/**
 * How a pane of glass bends what is behind it, drawn as a displacement map for an SVG filter.
 * Method: Snell's law over a squircle bevel, as described at https://kube.io/blog/liquid-glass-css-svg/. The code is our own.
 */
export interface Pane {
  width: number;
  height: number;
  radius: number;
  /** Width in px of the curved band along the rim. */
  bezel: number;
  /** Thickness in px under the bevel. Thicker glass bends more. */
  depth: number;
  /** How much the flat middle enlarges what is behind it. */
  zoom: number;
}
export interface Refraction {
  href: string;
  scale: number;
}

const GLASS = 1.5;
const STEPS = 128;
const bevel = (t: number) => (1 - (1 - Math.min(1, Math.max(0, t))) ** 4) ** 0.25;

/** Inward shift in px at each step from the rim to the flat middle. */
function shifts(bezel: number, depth: number) {
  const rise = bezel * 0.8;
  return Array.from({ length: STEPS }, (_, i) => {
    const t = (i + 0.5) / STEPS;
    const tilt = Math.atan(((bevel(t + 0.002) - bevel(t - 0.002)) / 0.004) * (rise / bezel));
    return Math.tan(tilt - Math.asin(Math.sin(tilt) / GLASS)) * (bevel(t) * rise + depth);
  });
}

const made = new Map<string, Refraction>();

export function refraction({ width, height, radius, bezel, depth, zoom }: Pane): Refraction | null {
  const w = Math.round(width);
  const h = Math.round(height);
  if (w < 8 || h < 8) return null;
  const r = Math.min(radius, w / 2, h / 2);
  const band = Math.min(bezel, h / 2, w / 2);
  const key = [w, h, Math.round(r), band, depth, zoom].join();
  const known = made.get(key);
  if (known) return known;

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const shift = shifts(band, depth);
  const pull = 1 - 1 / zoom;
  const most = Math.max(...shift) + (pull * Math.max(w, h)) / 2;
  const image = ctx.createImageData(w, h);
  const px = image.data;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = x + 0.5 - w / 2;
      const dy = y + 0.5 - h / 2;
      const qx = Math.abs(dx) - (w / 2 - r);
      const qy = Math.abs(dy) - (h / 2 - r);
      const corner = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
      const inside = r - corner - Math.min(Math.max(qx, qy), 0);
      let sx = -dx * pull;
      let sy = -dy * pull;
      if (inside < band) {
        const m = shift[Math.min(STEPS - 1, Math.max(0, Math.floor((inside / band) * STEPS)))]!;
        const nx = corner > 0 ? Math.max(qx, 0) / corner : qx > qy ? 1 : 0;
        const ny = corner > 0 ? Math.max(qy, 0) / corner : qx > qy ? 0 : 1;
        sx -= Math.sign(dx) * nx * m;
        sy -= Math.sign(dy) * ny * m;
      }
      const i = (y * w + x) * 4;
      px[i] = 127.5 + (127.5 * sx) / most;
      px[i + 1] = 127.5 + (127.5 * sy) / most;
      px[i + 2] = 128;
      px[i + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  const result = { href: canvas.toDataURL(), scale: most * 2 };
  if (made.size > 160) made.clear();
  made.set(key, result);
  return result;
}

/** Only Chromium can bend a backdrop. Other browsers accept the syntax and then draw nothing at all, so they have to be told apart by name. */
let able: boolean | undefined;
export function canRefract() {
  able ??= /Chrome\/\d/.test(navigator.userAgent)
    && !matchMedia('(prefers-reduced-transparency: reduce)').matches
    && !matchMedia('(prefers-contrast: more)').matches;
  return able;
}
