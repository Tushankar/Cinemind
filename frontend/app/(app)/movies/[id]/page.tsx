import type { Metadata } from 'next';
import { TitleView } from '@/components/media/title-view';

export const metadata: Metadata = { title: 'Film' };
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <TitleView mediaType="movie" id={(await params).id} />;
}
