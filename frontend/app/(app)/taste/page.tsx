import type { Metadata } from 'next';
import { TasteView } from '@/components/taste/taste-view';

export const metadata: Metadata = { title: 'Your taste' };
export default function Page() {
  return <TasteView />;
}
