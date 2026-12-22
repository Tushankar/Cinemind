import type { Metadata } from 'next';
import { WatchlistView } from '@/components/library/library-view';

export const metadata: Metadata = { title: 'Watchlist' };
export default function Page() {
  return <WatchlistView />;
}
