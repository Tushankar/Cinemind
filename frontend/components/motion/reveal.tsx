'use client';
import type { ReactNode } from 'react';
import { useReveal } from '@/hooks/use-reveal';
import { cn } from '@/lib/cn';

/** Rises into place the first time it is scrolled to. */
export function Reveal({ children, className }: { children: ReactNode; className?: string }) {
  return <div ref={useReveal<HTMLDivElement>()} className={cn('reveal', className)}>{children}</div>;
}
