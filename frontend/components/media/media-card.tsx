'use client';
import Link from 'next/link';
import { useState, ViewTransition, type ReactNode } from 'react';
import type { MediaCardDto } from '@shared/contracts';
import { MoreIcon, RatingIcon, SaveIcon, SeenIcon, PlayIcon } from '@/components/icons';
import { DislikeGlyph, LikeGlyph, SaveGlyph, SeenGlyph } from '@/components/motion/glyphs';
import { Tilt } from '@/components/motion/tilt';
import { useReveal } from '@/hooks/use-reveal';
import { useTitleActions } from '@/lib/actions';
import { cn } from '@/lib/cn';
import { languageName, titleHref } from '@/lib/format';
import { hasSeen, useUserState } from '@/lib/user-state';
import { Poster } from './poster';
import { useQuickActions } from './quick-actions';

interface MediaCardProps {
  media: MediaCardDto;
  priority?: boolean;
  sizes?: string;
  /** Position in its row or grid, for the entrance stagger. */
  index?: number;
  suggested?: boolean;
  /** For narrow grids: artwork and title only. */
  compact?: boolean;
  /** Lays the card on its side: the title and this text stand in one column next to the poster. */
  beside?: ReactNode;
  children?: ReactNode;
}

export const facts = (m: Pick<MediaCardDto, 'year' | 'language' | 'mediaType'>) => [m.year, m.language && languageName(m.language), m.mediaType === 'series' && 'series'].filter(Boolean).join(', ');

export function MediaCard({ media, priority = false, sizes, index = 0, suggested = false, compact = false, beside, children }: MediaCardProps) {
  const state = useUserState(media);
  const seen = hasSeen(state);
  const watching = state.watchStatus === 'in_progress';
  const card = useReveal<HTMLElement>();
  const actions = useTitleActions();
  const openQuick = useQuickActions();
  // Named only once chosen: the same title may sit in two rows, and two elements may not share a transition name.
  const [chosen, setChosen] = useState(false);
  const poster = <Poster title={media.title} path={media.posterPath} mediaType={media.mediaType} priority={priority} {...(sizes && { sizes })} />;
  return (
    <article ref={card} className={cn('reveal group relative min-w-0', beside && 'grid grid-cols-[7.5rem_minmax(0,1fr)] items-start gap-x-4')} style={{ '--i': Math.min(index, 8) } as React.CSSProperties}>
      <div className="relative">
        <Tilt>
        <Link
          href={titleHref(media)}
          aria-label={`${media.title}${media.year ? `, ${media.year}` : ''}`}
          className="block rounded-poster"
          onClick={() => {
            setChosen(true);
            if (suggested) actions.opened(media);
          }}
        >
          {chosen ? <ViewTransition name={`poster-${media.id}`}>{poster}</ViewTransition> : poster}
        </Link>
        </Tilt>
        {(state.rating !== null || state.inWatchlist || seen || watching) && (
          <div className="pointer-events-none absolute inset-x-2 top-2 flex flex-wrap gap-1.5">
            {state.rating !== null && (
              <span className="flex items-center gap-1 rounded-full bg-background px-2 py-0.5 text-[length:var(--text-xs)] font-semibold text-accent">
                <RatingIcon aria-hidden size={13} weight="fill" />
                <span className="sr-only">You rated this </span>
                {state.rating}
              </span>
            )}
            {state.inWatchlist && (
              <span className="grid size-6 place-items-center rounded-full bg-background text-accent">
                <SaveIcon aria-hidden size={15} weight="fill" />
                <span className="sr-only">In your watchlist</span>
              </span>
            )}
            {(seen || watching) && (
              <span className="badge-in flex min-h-6 items-center gap-1 rounded-full bg-background px-2 text-[length:var(--text-xs)] font-semibold text-foreground">
                {seen ? <SeenIcon aria-hidden size={15} weight="fill" className="text-accent" /> : <PlayIcon aria-hidden size={14} weight="fill" className="text-accent" />}
                {/* A rating already says it was seen, so there the eye is enough. */}
                <span className={cn(seen && (state.rating !== null || compact) && 'sr-only')}>{seen ? 'Watched' : 'Watching'}</span>
              </span>
            )}
          </div>
        )}
        {!compact && <div className="absolute inset-x-2 bottom-2 hidden translate-y-1 justify-between isolate rounded-full p-1 opacity-0 transition-[opacity,transform] duration-150 group-focus-within:translate-y-0 group-focus-within:opacity-100 group-hover:translate-y-0 group-hover:opacity-100 motion-reduce:transform-none [@media(hover:hover)]:flex"><span aria-hidden className="glass-pane glass-panel" />
          <CardButton label={`Like ${media.title}`} on={state.reaction === 'like'} onClick={() => void actions.react(media, 'like')}><LikeGlyph on={state.reaction === 'like'} /></CardButton>
          <CardButton label={`Not for me: ${media.title}`} on={state.reaction === 'dislike'} onClick={() => void actions.react(media, 'dislike')}><DislikeGlyph on={state.reaction === 'dislike'} /></CardButton>
          <CardButton label={`${state.inWatchlist ? 'Remove' : 'Save'} ${media.title}`} on={state.inWatchlist} onClick={() => void actions.save(media, !state.inWatchlist, suggested ? 'for_you' : 'manual')}><SaveGlyph on={state.inWatchlist} /></CardButton>
          {!beside && <CardButton label={seen ? `Remove ${media.title} from watched` : `Mark ${media.title} as watched`} on={seen} onClick={() => void (seen ? actions.forget(media) : actions.watched(media))}><SeenGlyph on={seen} /></CardButton>}
          <CardButton label={`Rate ${media.title} and more`} onClick={() => openQuick(media, { suggested })}><MoreIcon size={20} weight="bold" /></CardButton>
        </div>}
      </div>
      <div className={cn('flex items-start gap-1', !beside && 'mt-2.5')}>
        <div className="min-w-0 flex-1">
          <h3 dir="auto" className={cn('line-clamp-2 leading-snug font-medium tracking-normal', beside ? 'text-[length:var(--text-base)]' : 'text-[length:var(--text-sm)]')}>{media.title}</h3>
          <p className="mt-0.5 truncate text-[length:var(--text-xs)] text-quiet">{facts(media)}</p>
          {beside && <div className="mt-2 text-[length:var(--text-sm)]">{beside}</div>}
        </div>
        {!compact && <button type="button" aria-label={`Rate, save or react to ${media.title}`} onClick={() => openQuick(media, { suggested })} className="-mt-2 -mr-2 grid size-11 shrink-0 place-items-center rounded-full text-quiet active:bg-muted [@media(hover:hover)]:hidden">
          <MoreIcon aria-hidden size={22} weight="bold" />
        </button>}
      </div>
      {children}
    </article>
  );
}

function CardButton({ label, on = false, onClick, children }: { label: string; on?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-label={label} aria-pressed={on} onClick={onClick} className="press grid h-9 flex-1 place-items-center rounded-full text-secondary hover:bg-muted hover:text-foreground">
      {children}
    </button>
  );
}
