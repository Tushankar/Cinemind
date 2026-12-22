'use client';
import { createContext, useCallback, useContext, useRef, useState, type ComponentType, type ReactNode } from 'react';
import type { MediaCardDto } from '@shared/contracts';
import type { RejectReason } from '@shared/constants';
import { BottomSheet } from '@/components/arc/bottom-sheet/bottom-sheet';
import { Dialog, DialogContent } from '@/components/arc/dialog/dialog';
import { DislikeGlyph, LikeGlyph, SaveGlyph, SeenGlyph, type ToggleProps } from '@/components/motion/glyphs';
import { TextMorph } from '@/components/motion/text-morph';
import { useMediaQuery } from '@/hooks/use-media-query';
import { useTitleActions } from '@/lib/actions';
import { GlassPane } from '@/components/glass/pane';
import { cn } from '@/lib/cn';
import { languageName } from '@/lib/format';
import { useEditProfile, useProfile } from '@/lib/queries';
import { useUserState } from '@/lib/user-state';
import { Poster } from './poster';
import { Rate } from './rate';

interface OpenOptions {
  /** Also offer "take it off my list" with reasons, for titles the engine suggested. */
  suggested?: boolean;
}
const Context = createContext<(media: MediaCardDto, options?: OpenOptions) => void>(() => undefined);
export const useQuickActions = () => useContext(Context);

/** One panel for the whole app: a sheet on phones, a dialog on larger screens. */
export function QuickActionsProvider({ children }: { children: ReactNode }) {
  const [current, setCurrent] = useState<{ media: MediaCardDto; options: OpenOptions } | null>(null);
  const [open, setOpen] = useState(false);
  const wide = useMediaQuery('(min-width: 860px)');
  // The panel opens from any card, so it has no trigger of its own to hand focus back to.
  const opener = useRef<Element | null>(null);
  const show = useCallback((media: MediaCardDto, options: OpenOptions = {}) => {
    opener.current = document.activeElement;
    setCurrent({ media, options });
    setOpen(true);
  }, []);
  const close = () => setOpen(false);
  const returnFocus = (event: Event) => {
    const from = opener.current;
    // A title taken off the list takes its button with it. The browser's own handling is right then.
    if (!(from instanceof HTMLElement) || !from.isConnected || from === document.body) return;
    event.preventDefault();
    from.focus({ preventScroll: true });
  };
  const body = current && <QuickPanel key={current.media.id} {...current} close={close} />;
  return (
    <Context.Provider value={show}>
      {children}
      {wide ? (
        <Dialog open={open} onOpenChange={setOpen}>
          {current && (
            <DialogContent title={current.media.title} aria-describedby={undefined} onCloseAutoFocus={returnFocus}>
              {body}
            </DialogContent>
          )}
        </Dialog>
      ) : (
        <BottomSheet open={open} onOpenChange={setOpen} title={current?.media.title ?? 'Title'} detents={[current?.options.suggested ? 0.78 : 0.56]} onCloseAutoFocus={returnFocus}>
          {body}
        </BottomSheet>
      )}
    </Context.Provider>
  );
}

const REASONS: { code: RejectReason; label: string }[] = [
  { code: 'not_interested', label: 'Not interested' },
  { code: 'not_in_mood', label: 'Not tonight' },
  { code: 'already_seen', label: 'Seen it' },
  { code: 'too_slow', label: 'Too slow' },
  { code: 'too_long', label: 'Too long' },
  { code: 'wrong_genre', label: 'Wrong genre' },
  { code: 'wrong_language', label: 'Wrong language' },
];

function QuickPanel({ media, options, close }: { media: MediaCardDto; options: OpenOptions; close: () => void }) {
  const state = useUserState(media);
  const actions = useTitleActions();
  const pass = usePassWithOffer();
  return (
    <div className="grid gap-6 pb-2">
      <div className="flex gap-4">
        <div className="w-20 shrink-0">
          <Poster title={media.title} path={media.posterPath} mediaType={media.mediaType} sizes="80px" />
        </div>
        <div className="min-w-0 self-center">
          <Rate media={media} />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Choice on={state.reaction === 'like'} glyph={LikeGlyph} label="Liked it" onClick={() => void actions.react(media, 'like')} />
        <Choice on={state.reaction === 'dislike'} glyph={DislikeGlyph} label="Not for me" onClick={() => void actions.react(media, 'dislike')} />
        <Choice on={state.inWatchlist} glyph={SaveGlyph} label={state.inWatchlist ? 'Saved' : 'Save for later'} onClick={() => void actions.save(media, !state.inWatchlist, options.suggested ? 'for_you' : 'manual')} />
        <Choice on={state.watchStatus === 'completed' || state.watchStatus === 'rewatched'} glyph={SeenGlyph} label={state.watchStatus ? 'Watched' : 'Mark as watched'} onClick={() => void (state.watchStatus ? actions.forget(media) : actions.watched(media))} />
      </div>
      {options.suggested && (
        <fieldset className="border-t border-line pt-5">
          <legend className="float-left mb-3 w-full font-medium">Take it off my list because</legend>
          <div className="clear-both flex flex-wrap gap-2">
            {REASONS.map((r) => (
              <button
                key={r.code}
                type="button"
                className="glass press min-h-11 rounded-full px-4 text-[length:var(--text-sm)] text-foreground"
                onClick={() => {
                  close();
                  pass(media, r.code);
                }}
              >
                {r.label}
              </button>
            ))}
          </div>
        </fieldset>
      )}
    </div>
  );
}

/** "Wrong language" teaches a little. Hiding the language for good is a bigger step, so it is offered, not assumed. */
export function usePassWithOffer() {
  const { pass } = useTitleActions();
  const { data: profile } = useProfile();
  const edit = useEditProfile();
  return (media: MediaCardDto, code: RejectReason) => {
    const { language } = media;
    const hidden = profile?.exclusions.languages ?? [];
    const offer = code === 'wrong_language' && language && !hidden.includes(language)
      ? { label: `Hide all ${languageName(language)}`, onClick: () => edit.mutate({ exclusions: { languages: [...hidden, language] } }) }
      : undefined;
    void pass(media, [code], offer);
  };
}

/** Something to say about a title. The icon acts it out and the words follow. */
export function Choice({ on, glyph: Glyph, label, onClick, className }: { on: boolean; glyph: ComponentType<ToggleProps>; label: string; onClick: () => void; className?: string }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        'glass-host press flex min-h-12 items-center justify-center gap-2.5 rounded-full px-5 text-[length:var(--text-sm)] font-medium',
        on ? 'text-accent-foreground' : 'text-foreground',
        className,
      )}
    >
      <GlassPane className={on ? 'glass-on' : undefined} />
      {/* The glyphs paint themselves amber, which would vanish on an amber button. */}
      <span className={cn('contents', on && '[--accent:var(--accent-foreground)]')}><Glyph on={on} size={20} /></span>
      <TextMorph text={label} />
    </button>
  );
}
