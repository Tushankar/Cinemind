'use client';
import type { ReactNode } from 'react';
import { Button } from '@/components/arc/button/button';
import { EmptyState } from '@/components/arc/empty-state/empty-state';
import { NoConnectionIcon, ProblemIcon } from '@/components/icons';
import { isOffline } from '@/lib/api';
import { cn } from '@/lib/cn';

export function ErrorState({ error, retry }: { error: unknown; retry?: () => void }) {
  const offline = isOffline(error);
  return (
    <div role="alert" className="py-10">
      <EmptyState
        icon={offline ? <NoConnectionIcon size={40} weight="duotone" aria-hidden /> : <ProblemIcon size={40} weight="duotone" aria-hidden />}
        title={offline ? 'No connection' : 'This did not load'}
        description={error instanceof Error ? error.message : 'Something went wrong.'}
        action={retry && <Button onClick={retry}>Try again</Button>}
      />
    </div>
  );
}

export function PageHeading({ title, children, actions }: { title: string; children?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4 pt-8 pb-6 md:pt-12">
      <div className="min-w-0 max-w-[62ch]">
        <h1 className="text-[length:var(--text-3xl)] leading-tight md:text-[length:var(--text-4xl)]">{title}</h1>
        {children && <p className="mt-2 text-balance text-secondary">{children}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-3">{actions}</div>}
    </header>
  );
}

export const Bone = ({ className }: { className?: string }) => <div aria-hidden className={cn('shimmer rounded-control bg-muted', className)} />;

export function PosterGridSkeleton({ count = 12 }: { count?: number }) {
  return (
    <div className="poster-grid" role="status" aria-label="Loading titles">
      {Array.from({ length: count }, (_, i) => (
        <div key={i}>
          <Bone className="aspect-[2/3] rounded-poster" />
          <Bone className="mt-3 h-4 w-3/4" />
          <Bone className="mt-2 h-3 w-1/2" />
        </div>
      ))}
    </div>
  );
}
