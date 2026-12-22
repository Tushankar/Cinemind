'use client';
import Image from 'next/image';
import { useState } from 'react';
import type { MediaType } from '@shared/contracts';
import { FilmIcon, SeriesIcon } from '@/components/icons';
import { cn } from '@/lib/cn';

interface PosterProps {
  title: string;
  path: string | null;
  mediaType: MediaType;
  sizes?: string;
  priority?: boolean;
  className?: string;
}
/** Always 2:3, so nothing shifts while artwork loads. A missing poster becomes a title card, not a broken image. */
export function Poster({ title, path, mediaType, sizes = '(min-width: 860px) 200px, 44vw', priority = false, className }: PosterProps) {
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const Mark = mediaType === 'series' ? SeriesIcon : FilmIcon;
  return (
    <div className={cn('relative aspect-[2/3] w-full overflow-hidden rounded-poster bg-raised', path && state === 'loading' && !priority && 'shimmer', className)}>
      {(!path || state === 'failed') && (
        <div className="absolute inset-0 flex flex-col justify-between p-[8%] text-quiet">
          <Mark aria-hidden size={24} weight="duotone" />
          <span dir="auto" className="line-clamp-5 text-[length:clamp(0.75rem,9cqw,1rem)] leading-snug font-medium text-secondary">
            {title}
          </span>
        </div>
      )}
      {path && state !== 'failed' && (
        <Image
          fill
          alt=""
          src={`poster:${path}`}
          sizes={sizes}
          preload={priority}
          onLoad={() => setState('ready')}
          onError={() => setState('failed')}
          draggable={false}
          className={cn('object-cover transition-[opacity,scale] duration-500 ease-(--ease-standard) motion-reduce:transition-none', state === 'ready' || priority ? 'scale-100 opacity-100' : 'scale-[1.05] opacity-0')}
        />
      )}
    </div>
  );
}
