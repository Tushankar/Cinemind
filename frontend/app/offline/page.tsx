import type { Metadata } from 'next';
import { OfflineView } from '@/components/shell/offline-view';

export const metadata: Metadata = { title: 'Offline' };
export default function Page() {
  return <OfflineView />;
}
