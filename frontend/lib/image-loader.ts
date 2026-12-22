import type { ImageLoaderProps } from 'next/image';

/** TMDB serves fixed widths. Picks the smallest that covers the request, so no image passes through this server. */
const SIZES = { poster: [92, 154, 185, 342, 500, 780], backdrop: [300, 780, 1280] };

export default function tmdbLoader({ src, width }: ImageLoaderProps): string {
  const [kind, path] = src.split(':') as [keyof typeof SIZES, string | undefined];
  const sizes = path ? SIZES[kind] : undefined;
  if (!sizes) return src;
  return `https://image.tmdb.org/t/p/w${sizes.find((s) => s >= width) ?? sizes.at(-1)}${path}`;
}
