/**
 * Paper thrown once, for a moment worth marking. After beUI's Confetti (see LICENSE): one canvas that exists only while
 * pieces are in the air. Colours come from the app's tokens, and nothing is drawn for people who ask for less motion.
 */
interface Piece { x: number; y: number; vx: number; vy: number; turn: number; spin: number; flip: number; flipBy: number; sway: number; w: number; h: number; color: string; born: number; life: number }
const GRAVITY = 0.22;
const DRAG = 0.94;
const FADE_MS = 600;

export function confetti(from: Element, count = 70): void {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const ratio = Math.min(devicePixelRatio || 1, 2);
  const [width, height] = [innerWidth, innerHeight];
  canvas.setAttribute('aria-hidden', 'true');
  Object.assign(canvas.style, { position: 'fixed', inset: '0', width: '100%', height: '100%', pointerEvents: 'none', zIndex: '60' });
  canvas.width = width * ratio;
  canvas.height = height * ratio;
  ctx.scale(ratio, ratio);
  document.body.append(canvas);

  const tokens = getComputedStyle(document.documentElement);
  const colors = ['--accent', '--accent-strong', '--foreground', '--chart-disliked'].map((t) => tokens.getPropertyValue(t).trim());
  const box = from.getBoundingClientRect();
  const start = performance.now();
  let pieces: Piece[] = Array.from({ length: count }, (_, i) => {
    const angle = ((90 + (Math.random() - 0.5) * 80) * Math.PI) / 180;
    const speed = 11 + Math.random() * 10;
    const w = 5 + Math.random() * 5;
    return { x: box.left + box.width / 2, y: box.top + box.height / 2, vx: Math.cos(angle) * speed, vy: -Math.sin(angle) * speed, turn: Math.random() * 6.3, spin: (Math.random() - 0.5) * 0.24, flip: Math.random() * 3, flipBy: 0.06 + Math.random() * 0.1, sway: Math.random() * 6.3, w, h: w * (1.4 + Math.random() * 0.6), color: colors[i % colors.length]!, born: start + Math.random() * 70, life: 2_400 + Math.random() * 1_000 };
  });
  let last = start;
  const frame = (now: number) => {
    const step = Math.min(Math.max(0, (now - last) / 16.67), 3);
    last = Math.max(last, now);
    ctx.clearRect(0, 0, width, height);
    pieces = pieces.filter((p) => {
      const age = now - p.born;
      if (age < 0) return true;
      if (age > p.life || p.y > height + 40) return false;
      const drag = DRAG ** step;
      p.vx *= drag;
      p.vy = p.vy * drag + GRAVITY * step;
      p.sway += 0.08 * step;
      p.x += (p.vx + Math.sin(p.sway) * 0.7) * step;
      p.y += p.vy * step;
      p.turn += p.spin * step;
      p.flip += p.flipBy * step;
      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, (p.life - age) / FADE_MS));
      ctx.translate(p.x, p.y);
      ctx.rotate(p.turn);
      ctx.scale(1, Math.cos(p.flip));
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      ctx.restore();
      return true;
    });
    if (pieces.length) requestAnimationFrame(frame);
    else canvas.remove();
  };
  requestAnimationFrame(frame);
}
