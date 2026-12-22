import path from 'node:path';
import type { NextConfig } from 'next';

const root = path.join(import.meta.dirname, '..');
const api = (process.env.API_ORIGIN ?? 'http://127.0.0.1:4000').replace(/\/$/, '');
const dev = process.env.NODE_ENV !== 'production';

/** Artwork comes straight from TMDB's CDN and trailers from YouTube. Everything else is this origin. */
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' https://image.tmdb.org data: blob:",
  "font-src 'self'",
  // The service worker fetches posters itself to keep a few for offline reading.
  `connect-src 'self' https://image.tmdb.org${dev ? ' ws:' : ''}`,
  'frame-src https://www.youtube-nocookie.com',
  "worker-src 'self'",
  "manifest-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ');

const config: NextConfig = {
  poweredByHeader: false,
  turbopack: { root },
  outputFileTracingRoot: root,
  images: { loader: 'custom', loaderFile: './lib/image-loader.ts' },
  // The browser only ever talks to this origin, so cookies stay first-party and no key reaches the client.
  rewrites: async () => [{ source: '/api/v1/:path*', destination: `${api}/api/v1/:path*` }],
  headers: async () => [
    {
      source: '/:path*',
      headers: [
        { key: 'Content-Security-Policy', value: csp },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
      ],
    },
    { source: '/sw.js', headers: [{ key: 'Cache-Control', value: 'no-cache' }] },
  ],
};
export default config;
