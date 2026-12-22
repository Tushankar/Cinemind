'use client';
import Image from 'next/image';
import { useEffect, useState } from 'react';

/** Wide artwork that changes with what is in front. The next still appears only once it has loaded, over the last one, so there is never a gap. */
export function ShiftingBackdrop({ path }: { path: string | null }) {
  const [shown, setShown] = useState(path);
  const [wanted, setWanted] = useState(path);
  // Flicking through a row should not download a still for every title it passes.
  useEffect(() => {
    const t = setTimeout(() => setWanted(path), 160);
    return () => clearTimeout(t);
  }, [path]);
  const layers = [...new Set([shown, wanted])].filter((p): p is string => p !== null);
  return (
    <div aria-hidden className="absolute inset-x-0 -top-(--header) bottom-0 -z-10 overflow-hidden bg-background">
      {layers.map((p) => <Still key={p} path={p} first={p === shown} onShown={() => setShown(p)} />)}
      <div className="absolute inset-0 bg-background/15" />
      {/* On phones the words sit below the covers, so the still ends where they begin. */}
      <div className="absolute inset-0 bg-linear-to-t from-background from-42% via-background/75 via-60% to-transparent md:top-1/3 md:from-0% md:via-background/50 md:via-50%" />
      <div className="absolute inset-0 hidden bg-linear-to-r from-background via-background/55 to-transparent md:block" />
    </div>
  );
}

function Still({ path, first, onShown }: { path: string; first: boolean; onShown: () => void }) {
  const [ready, setReady] = useState(false);
  return (
    <Image fill alt="" src={`backdrop:${path}`} sizes="100vw" loading="eager" onLoad={() => setReady(true)} onTransitionEnd={() => !first && onShown()} className={`object-cover object-[50%_20%] transition-opacity duration-700 motion-reduce:duration-1 ${ready ? 'opacity-100' : 'opacity-0'}`} />
  );
}
