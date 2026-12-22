'use client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MotionConfig } from 'motion/react';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { ToastStack, ToastStackProvider } from '@/components/arc/toast-stack/toast-stack';
import { QuickActionsProvider } from '@/components/media/quick-actions';
import '@/hooks/use-install';
import { ApiError, isOffline, SIGNED_OUT } from '@/lib/api';
import { clearPrivateData } from '@/lib/session';
import { followTouch } from '@/lib/touch-light';

export function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { staleTime: 30_000, gcTime: 30 * 60_000, refetchOnWindowFocus: false, retry: (count, err) => count < 2 && (isOffline(err) || (err instanceof ApiError && err.status >= 500 && err.code !== 'PROVIDER_KEY_MISSING')) },
        },
      }),
  );
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    const leave = () => {
      if (/^\/(login|register|offline)/.test(pathname)) return;
      clearPrivateData(client);
      router.replace(`/login?next=${encodeURIComponent(pathname)}`);
    };
    window.addEventListener(SIGNED_OUT, leave);
    return () => window.removeEventListener(SIGNED_OUT, leave);
  }, [client, router, pathname]);

  useEffect(() => followTouch(), []);
  useEffect(() => {
    if (process.env.NODE_ENV === 'production' && 'serviceWorker' in navigator) void navigator.serviceWorker.register('/sw.js');
  }, []);

  return (
    <QueryClientProvider client={client}>
      <MotionConfig reducedMotion="user">
        <ToastStackProvider duration={6000}>
          <QuickActionsProvider>{children}</QuickActionsProvider>
          <ToastStack position="bottom-right" className="app-toasts" />
        </ToastStackProvider>
      </MotionConfig>
    </QueryClientProvider>
  );
}
