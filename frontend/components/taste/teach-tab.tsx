'use client';
import { useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { useRef, useState } from 'react';
import type { FeedbackResultDto, MediaCardDto, TasteProfileDto } from '@shared/contracts';
import { Button } from '@/components/arc/button/button';
import { useToastStack } from '@/components/arc/toast-stack/toast-stack';
import { del, newKey, post } from '@/lib/api';
import { taught } from '@/lib/format';
import { useOnboardingTitles } from '@/lib/queries';
import { setState } from '@/lib/user-state';
import { BesideArtwork } from '../media/artwork';
import { Poster } from '../media/poster';
import { DeckCard } from '../onboarding/deck-card';
import { SwipeDeck, type Answer } from '../onboarding/swipe-deck';
import { TitleSearch } from '../onboarding/title-search';
import { Bone, ErrorState } from '../ui/state';

interface Given {
  media: MediaCardDto;
  answer: Answer;
  /** What the answer changed, once the engine has said so. */
  lesson: string | null;
}

/** The onboarding deck, for whenever there are five spare minutes. Each answer teaches at once and says what it taught. */
export function TeachTab({ profile }: { profile: TasteProfileDto }) {
  const qc = useQueryClient();
  const { toast } = useToastStack();
  // Fixed for the visit: the deck must not reshuffle because an answer moved the profile.
  const [query, setQuery] = useState(() => ({ genres: [], languages: profile.preferences.filter((p) => p.group === 'language' && p.affinity > 0.35).map((p) => p.key), excludeLanguages: profile.exclusions.languages }));
  const { data, error, refetch, isFetching } = useOnboardingTitles(query, true);
  const [given, setGiven] = useState<Given[]>([]);
  /** Answers on their way to the server. True once saved. */
  const sent = useRef(new Map<string, Promise<boolean>>());
  const answered = new Set(given.map((g) => g.media.id));
  const deck = (data ?? []).filter((m) => !answered.has(m.id));
  const refresh = () => ['profile', 'learning', 'analytics', 'history', 'feedback'].forEach((k) => void qc.invalidateQueries({ queryKey: [k] }));
  const drop = (id: string) => setGiven((g) => g.filter((x) => x.media.id !== id));

  const give = (media: MediaCardDto, answer: Answer) => {
    setGiven((g) => [...g.filter((x) => x.media.id !== media.id), { media, answer, lesson: null }]);
    if (answer === 'unseen') return;
    const reaction = answer === 'loved' ? 'like' : 'dislike';
    setState(media, { reaction, ...(reaction === 'like' && { watchStatus: 'completed' }) });
    const saved = post<FeedbackResultDto>('/feedback', { idempotencyKey: newKey(), target: { mediaType: media.mediaType, mediaId: media.id }, eventType: reaction }).then(
      (r) => {
        setGiven((g) => g.map((x) => (x.media.id === media.id ? { ...x, lesson: taught(r.changes) } : x)));
        refresh();
        return true;
      },
      (e: unknown) => {
        drop(media.id);
        setState(media, { reaction: null, watchStatus: null });
        toast({ type: 'error', title: 'That was not saved', description: e instanceof Error ? e.message : 'Try again.' });
        return false;
      },
    );
    sent.current.set(media.id, saved);
  };
  const takeBack = (g: Given) => {
    drop(g.media.id);
    if (g.answer === 'unseen') return;
    setState(g.media, { reaction: null, watchStatus: null });
    // A quick undo can overtake the answer it undoes, so it waits its turn.
    void Promise.resolve(sent.current.get(g.media.id)).then((saved) => (saved ? del(`/history/${g.media.mediaType}/${g.media.id}`) : undefined)).then(refresh, () => toast({ type: 'error', title: 'That could not be undone', description: 'Open the title to change your reaction.' }));
  };
  const lessons = given.filter((g) => g.answer !== 'unseen').reverse();
  const last = given.at(-1);
  return (
    <BesideArtwork from={24}>
      <div className="deck-size grid gap-10 [--deck-around:32rem] md:grid-cols-[minmax(0,20rem)_minmax(0,1fr)] md:gap-16">
        {error && !data ? <ErrorState error={error} retry={() => void refetch()} /> : data ? (
          <SwipeDeck
            items={deck}
            renderCard={(m) => <DeckCard media={m} />}
            onAnswer={give}
            onUndo={() => last && takeBack(last)}
            canUndo={given.length > 0}
            empty={<span className="grid justify-items-center gap-4">That was the whole pile.<Button size="sm" loading={isFetching} onClick={() => { setGiven([]); setQuery((q) => ({ ...q })); void refetch(); }}>Deal another</Button></span>}
          />
        ) : <Bone className="mx-auto deck-face w-(--deck) rounded-panel" />}
        <div className="max-w-[40rem] space-y-9">
          <TitleSearch chosen={(id) => given.some((g) => g.media.id === id && g.answer === 'loved')} onToggle={(m) => { const g = given.find((x) => x.media.id === m.id); if (g?.answer === 'loved') takeBack(g); else give(m, 'loved'); }} />
          <section aria-label="What your answers taught">
            <h2 className="mb-1 text-[length:var(--text-lg)]">{lessons.length ? 'What that taught' : 'Swipe right if you loved it, left if you dislike it'}</h2>
            {!lessons.length && <p className="text-secondary">Not watched it? Tap &ldquo;Not seen&rdquo; and it teaches nothing. Every other answer changes your picks right away, and this list says how.</p>}
            <ul className="mt-4 grid list-none gap-4">
              <AnimatePresence initial={false} mode="popLayout">
                {lessons.slice(0, 6).map(({ media, answer, lesson }) => (
                  <motion.li key={media.id} layout initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ type: 'spring', visualDuration: 0.3, bounce: 0 }} className="flex items-start gap-4">
                    <div className="w-11 shrink-0"><Poster title={media.title} path={media.posterPath} mediaType={media.mediaType} sizes="44px" /></div>
                    <div className="min-w-0 text-[length:var(--text-sm)]">
                      <p className="font-medium">{answer === 'loved' ? 'Loved' : 'Not for you:'} {media.title}</p>
                      {lesson === null ? <Bone className="mt-2 h-4 w-56" /> : <p className="fade text-secondary">{lesson || 'Noted. It takes a few more like it to change anything.'}</p>}
                    </div>
                  </motion.li>
                ))}
              </AnimatePresence>
            </ul>
          </section>
        </div>
      </div>
    </BesideArtwork>
  );
}
