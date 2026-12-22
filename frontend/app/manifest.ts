import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'CineMind',
    short_name: 'CineMind',
    description: 'Films and series from every country, chosen for your taste.',
    start_url: '/for-you',
    scope: '/',
    display: 'standalone',
    background_color: '#0a0e16',
    theme_color: '#0a0e16',
    categories: ['entertainment'],
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    shortcuts: [
      { name: 'Search', url: '/search' },
      { name: 'Watchlist', url: '/watchlist' },
      { name: 'Ask the assistant', url: '/assistant' },
    ],
  };
}
