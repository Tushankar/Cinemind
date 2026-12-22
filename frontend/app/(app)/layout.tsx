import { Suspense, type ReactNode } from 'react';
import { Shell, Splash } from '@/components/shell/shell';

export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<Splash />}>
      <Shell>{children}</Shell>
    </Suspense>
  );
}
