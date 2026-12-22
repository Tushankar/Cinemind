import type { Metadata } from 'next';
import Link from 'next/link';
import { Brand } from '@/components/shell/brand';
import { Lost } from '@/components/shell/lost';

export const metadata: Metadata = { title: 'Page not found' };

/** Any address the app does not know. It sits outside the signed-in shell, so it brings its own way home. */
export default function NotFound() {
  return (
    <main className="page flex min-h-dvh flex-col py-8">
      <Link href="/" aria-label="CineMind, home" className="w-fit rounded-control"><Brand /></Link>
      <Lost />
    </main>
  );
}
