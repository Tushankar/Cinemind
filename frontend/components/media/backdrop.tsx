'use client';
import Image from 'next/image';
import { useState } from 'react';

/** Wide artwork behind a heading. The fade below is there for text contrast, not decoration. */
export function Backdrop({ path, priority = false }: { path: string | null; priority?: boolean }) {
  const [ready, setReady] = useState(false);
  if (!path) return null;
  return (
    <div aria-hidden className="absolute inset-0 -z-10 overflow-hidden bg-surface">
      <Image fill alt="" src={`backdrop:${path}`} sizes="100vw" preload={priority} onLoad={() => setReady(true)} className={`object-cover object-[50%_22%] transition-opacity duration-500 ${ready ? 'opacity-100' : 'opacity-0'}`} />
      <div className="absolute inset-0 bg-linear-to-t from-background via-background/70 to-background/10" />
      <div className="absolute inset-0 hidden bg-linear-to-r from-background/85 via-background/25 to-transparent md:block" />
    </div>
  );
}
