import type { Metadata } from 'next';
import { TitleView } from '@/components/media/title-view';

export const metadata: Metadata = { title: 'Series' };
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <TitleView mediaType="series" id={(await params).id} />;
}
