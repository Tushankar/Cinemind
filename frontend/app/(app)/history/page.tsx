import type { Metadata } from 'next';
import { HistoryView } from '@/components/library/library-view';

export const metadata: Metadata = { title: 'History' };
export default function Page() {
  return <HistoryView />;
}
