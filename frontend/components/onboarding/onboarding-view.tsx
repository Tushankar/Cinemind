'use client';
import { useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { MediaCardDto, MediaType, Pacing, TasteProfileDto, UserDto } from '@shared/contracts';
import { GENRES } from '@shared/constants';
import { Button } from '@/components/arc/button/button';
import { ChipGroup } from '@/components/arc/chip-group/chip-group';
import { GlassPane } from '@/components/glass/pane';
import { BackIcon, CloseIcon, LoveIcon } from '@/components/icons';
import { confetti } from '@/components/motion/confetti';
import { Orb } from '@/components/motion/orb';
import { useDebounced } from '@/hooks/use-debounced';
import { newKey, post } from '@/lib/api';
import { cn } from '@/lib/cn';
import { inclination, languageName, leadingWith, list, plural } from '@/lib/format';
import { useEditMe, useFacets, useFeed, useMe, useOnboardingTitles } from '@/lib/queries';
import { MediaCard } from '../media/media-card';
import { Poster } from '../media/poster';
import { Brand } from '../shell/brand';
import { Splash } from '../shell/shell';
import { PacePicker } from '../taste/pace-picker';
import { PreferencePicker, type Choices } from '../taste/preference-picker';
import { Bone, ErrorState } from '../ui/state';
import { PosterStrip, PosterWall } from './poster-wall';
import { DeckCard } from './deck-card';
import { ENJOYABLE } from './story-options';
import { SwipeDeck, type Answer } from './swipe-deck';
import { TitleSearch } from './title-search';

const STORE = 'cinemind:onboarding';
const STRONG_START = 5;
const STEPS = ['welcome', 'genres', 'languages', 'story', 'titles', 'result'] as const;
interface Answered {
  id: string;
  mediaType: MediaType;
  title: string;
  posterPath: string | null;
  answer: Answer;
}
interface Draft {
  /** Sent with the final answer, so a retry after a dropped connection is never counted twice. */
  key: string;
  step: number;
  genres: Choices;
  languages: Choices;
  pacing: Pacing | null;
  traits: string[];
  answers: Answered[];
}
const blank = (): Draft => ({ key: newKey(), step: 0, genres: { love: [], hide: [] }, languages: { love: [], hide: [] }, pacing: null, traits: [], answers: [] });
function restore(): Draft {
  try {
    return { ...blank(), ...(JSON.parse(localStorage.getItem(STORE) ?? '{}') as Partial<Draft>) };
  } catch {
    return blank();
  }
}

export function OnboardingView() {
  const { data: me, error, refetch } = useMe();
  if (error && !me) return <main className="page grid min-h-dvh place-content-center"><ErrorState error={error} retry={() => void refetch()} /></main>;
  return me ? <Flow me={me} /> : <Splash />;
}

function Flow({ me }: { me: UserDto }) {
  const router = useRouter();
  const editMe = useEditMe();
  const [draft, setDraft] = useState(restore);
  const [direction, setDirection] = useState(1);
  // Someone who already finished changes their answers under Taste. Checked once, because finishing here also sets it.
  const [done] = useState(me.onboardingStatus === 'completed');
  useEffect(() => {
    if (done) router.replace('/taste?tab=choices');
  }, [done, router]);
  useEffect(() => {
    try {
      localStorage.setItem(STORE, JSON.stringify(draft));
    } catch {
      // Progress is then kept only until the page closes.
    }
  }, [draft]);
  const heading = useRef<HTMLDivElement>(null);
  const change = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const go = (by: number) => {
    setDirection(by);
    change({ step: Math.max(0, Math.min(STEPS.length - 1, draft.step + by)) });
    window.scrollTo({ top: 0 });
  };
  const leave = () => editMe.mutate({ onboardingStatus: 'skipped' }, {
    onSuccess: () => {
      localStorage.removeItem(STORE);
      router.replace('/for-you');
    },
  });

  const step = STEPS[draft.step] ?? 'welcome';
  // The artwork follows the choices: pick Korean mysteries and the wall fills with them.
  const picks = useDebounced(useMemo(() => ({ genres: draft.genres.love, languages: draft.languages.love, excludeLanguages: draft.languages.hide }), [draft.genres.love, draft.languages]), 350);
  const { data: titles, error: titlesError, refetch } = useOnboardingTitles(picks, step !== 'result');
  const [art, setArt] = useState<MediaCardDto[]>([]);
  if (titles && titles.length > 0 && titles !== art) setArt(titles);

  if (done) return <Splash />;
  const body = {
    welcome: <Welcome name={me.displayName} start={() => go(1)} skip={leave} busy={editMe.isPending} />,
    genres: <Genres draft={draft} change={change} />,
    languages: <Languages draft={draft} change={change} />,
    story: <Story draft={draft} change={change} />,
    titles: <Titles draft={draft} change={change} titles={titles} error={titlesError} retry={() => void refetch()} />,
    result: <Result draft={draft} me={me} />,
  }[step];
  const choosing = draft.step > 0 && draft.step < STEPS.length - 1;
  const withWall = step === 'genres' || step === 'languages' || step === 'story';
  return (
    <div className="flex min-h-dvh flex-col">
      {choosing && (
        <header className="sticky top-0 z-20 h-(--header) pt-[env(safe-area-inset-top)]">
          <div aria-hidden className="edge-top" />
          <div className="page flex h-full items-center gap-3">
            <button type="button" aria-label="Back" onClick={() => go(-1)} className="glass-host press grid size-11 shrink-0 place-items-center rounded-full shadow-(--shadow-bar) md:size-12"><GlassPane kind="bar" /><BackIcon aria-hidden size={21} /></button>
            <ol aria-label={`Step ${draft.step} of ${STEPS.length - 2}`} className="glass-host flex h-11 max-w-sm flex-1 list-none items-center gap-1.5 rounded-full px-5 shadow-(--shadow-bar) md:h-12">
              <GlassPane kind="bar" />
              {STEPS.slice(1, -1).map((s, i) => (
                <li key={s} aria-hidden className="h-1.5 flex-1 overflow-hidden rounded-full bg-(--glass-tint-hover)">
                  <motion.span className="block size-full origin-left rounded-full bg-accent" initial={false} animate={{ scaleX: i < draft.step ? 1 : 0 }} transition={{ type: 'spring', visualDuration: 0.4, bounce: 0 }} />
                </li>
              ))}
            </ol>
            <button type="button" onClick={leave} disabled={editMe.isPending} className="glass-host press ml-auto h-11 shrink-0 rounded-full px-5 text-[length:var(--text-sm)] font-medium shadow-(--shadow-bar) md:h-12"><GlassPane kind="bar" />Skip for now</button>
          </div>
        </header>
      )}
      <main className="relative isolate flex flex-1 flex-col">
        {step === 'welcome' && art.length > 0 && <WelcomeArt titles={art} />}
        <div className={cn('flex-1', choosing && 'page', withWall && 'md:grid md:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] md:gap-16 lg:grid-cols-[minmax(0,1fr)_minmax(0,30rem)]')}>
          <AnimatePresence mode="wait" initial={false} custom={direction}>
            <motion.div
              key={step}
              ref={heading}
              custom={direction}
              variants={{ enter: (d: number) => ({ opacity: 0, x: d * 28 }), here: { opacity: 1, x: 0 }, gone: (d: number) => ({ opacity: 0, x: d * -28 }) }}
              initial="enter"
              animate="here"
              exit="gone"
              transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
              onAnimationComplete={(name) => {
                // Moves reading focus to the new step once it is in place.
                if (name === 'here' && draft.step > 0) heading.current?.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
              }}
              className={cn(choosing && 'pt-3 pb-32 md:pt-8')}
            >
              {withWall && step !== 'story' && art.length > 0 && <div className="mb-6"><PosterStrip titles={art} /></div>}
              {body}
            </motion.div>
          </AnimatePresence>
          {/* The wall runs behind both bars, which is what gives their glass something to bend. */}
          {withWall && <div className="relative -mt-(--header) hidden md:block"><PosterWall titles={art} columns={3} className="sticky! top-0 h-dvh" /></div>}
        </div>
        {choosing && (
          <div className="step-bar fixed inset-x-0 bottom-0 z-20 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:px-6 md:pb-5">
            <div aria-hidden className="edge-bottom" />
            <div className="glass-host mx-auto flex min-h-16 max-w-2xl items-center justify-between gap-4 rounded-full p-1.5 pl-6 shadow-(--shadow-bar)">
              <GlassPane kind="bar" />
              <p aria-live="polite" className="text-[length:var(--text-sm)] leading-snug font-medium">{summary(step, draft)}</p>
              <Button size="lg" onClick={() => go(1)}>{step === 'titles' ? 'See my first picks' : 'Continue'}</Button>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

function summary(step: (typeof STEPS)[number], d: Draft): string {
  const said = (c: Choices) => [c.love.length && `${c.love.length} chosen`, c.hide.length && `${c.hide.length} hidden`].filter(Boolean).join(', ') || 'Nothing chosen yet, which is fine';
  if (step === 'genres') return said(d.genres);
  if (step === 'languages') return said(d.languages);
  if (step === 'story') return d.traits.length + (d.pacing ? 1 : 0) ? `${d.traits.length + (d.pacing ? 1 : 0)} chosen` : 'Nothing chosen yet, which is fine';
  const loved = d.answers.filter((a) => a.answer === 'loved').length;
  return loved === 0 ? 'Five you love makes a strong start' : loved < STRONG_START ? `${loved} loved, ${STRONG_START - loved} more makes a strong start` : `${loved} loved. More still helps`;
}

const Heading = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className="mb-6 max-w-[56ch]">
    <h1 tabIndex={-1} className="text-[length:var(--text-3xl)] leading-tight outline-none md:text-[length:var(--text-4xl)]">{title}</h1>
    <p className="mt-2.5 text-secondary">{children}</p>
  </div>
);

function WelcomeArt({ titles }: { titles: MediaCardDto[] }) {
  return (
    <div aria-hidden className="absolute inset-0 -z-10 overflow-hidden">
      <PosterWall titles={titles} columns={6} className="absolute inset-y-0 -inset-x-[45%] md:inset-x-0" />
      {/* Darkens the artwork under the words so they stay readable. */}
      <div className="absolute inset-0 bg-linear-to-t from-background from-30% via-background/70 via-55% to-background/10 md:bg-linear-to-r md:from-20%" />
      <div className="absolute inset-x-0 top-0 h-32 bg-linear-to-b from-background to-transparent" />
    </div>
  );
}
function Welcome({ name, start, skip, busy }: { name: string; start: () => void; skip: () => void; busy: boolean }) {
  return (
    <div className="page flex min-h-dvh flex-col justify-between pt-[max(1.5rem,env(safe-area-inset-top))] pb-[max(2rem,env(safe-area-inset-bottom))]">
      <Brand />
      <div className="max-w-[34rem] md:my-auto md:pb-16">
        <h1 className="rise text-[length:var(--text-4xl)] leading-[1.06] md:text-[length:var(--text-5xl)]">Hello, {name}. What do you love to watch?</h1>
        <p className="rise mt-4 text-[length:var(--text-lg)] text-secondary" style={{ '--i': 2 } as React.CSSProperties}>Pick a few genres, languages and favourites. They shape your first recommendations, and you can change any of them later.</p>
        <div className="rise mt-8 flex flex-wrap items-center gap-3" style={{ '--i': 4 } as React.CSSProperties}>
          <Button size="lg" onClick={start}>Start with genres</Button>
          <Button size="lg" variant="ghost" loading={busy} onClick={skip}>Skip for now</Button>
        </div>
      </div>
    </div>
  );
}

interface StepProps {
  draft: Draft;
  change: (patch: Partial<Draft>) => void;
}
const ChipBones = () => <div role="status" aria-label="Loading choices" className="flex flex-wrap gap-2.5">{Array.from({ length: 14 }, (_, i) => <Bone key={i} className="h-11 w-28 rounded-full" />)}</div>;

function Genres({ draft, change }: StepProps) {
  const { data, error, refetch } = useFacets();
  return (
    <>
      <Heading title="Which genres do you enjoy?">Choose as many as you like. Switch to &ldquo;Never show me&rdquo; for the ones you would rather not see at all.</Heading>
      {error && !data ? <ErrorState error={error} retry={() => void refetch()} /> : data ? <PreferencePicker noun="genre" options={data.genres} value={draft.genres} onChange={(genres) => change({ genres })} /> : <ChipBones />}
    </>
  );
}
function Languages({ draft, change }: StepProps) {
  const { data, error, refetch } = useFacets();
  return (
    <>
      <Heading title="And which languages?">A hidden language disappears from everything suggested to you, films and series alike. You can still find one by searching for its title.</Heading>
      {error && !data ? <ErrorState error={error} retry={() => void refetch()} /> : data ? <PreferencePicker noun="language" options={data.languages} value={draft.languages} onChange={(languages) => change({ languages })} /> : <ChipBones />}
    </>
  );
}

function Story({ draft, change }: StepProps) {
  return (
    <>
      <Heading title="How do you like a story told?">This is what separates two thrillers with the same genre and very different evenings.</Heading>
      <PacePicker value={draft.pacing} onChange={(pacing) => change({ pacing })} hidden={{ genres: draft.genres.hide, languages: draft.languages.hide }} />
      <h2 className="mt-8 mb-3 text-[length:var(--text-lg)]">I am drawn to</h2>
      <ChipGroup className="chips-large" label="Storytelling you enjoy" options={ENJOYABLE} value={draft.traits} onValueChange={(traits) => change({ traits })} />
    </>
  );
}

function Titles({ draft, change, titles, error, retry }: StepProps & { titles: MediaCardDto[] | undefined; error: Error | null; retry: () => void }) {
  const { answers } = draft;
  const seen = new Set(answers.map((a) => a.id));
  const deck = (titles ?? []).filter((t) => !seen.has(t.id));
  const loved = answers.filter((a) => a.answer === 'loved');
  const add = (m: MediaCardDto, answer: Answer) => change({ answers: [...answers.filter((a) => a.id !== m.id), { id: m.id, mediaType: m.mediaType, title: m.title, posterPath: m.posterPath, answer }] });
  const remove = (id: string) => change({ answers: answers.filter((a) => a.id !== id) });
  return (
    <>
      <Heading title="Which have you loved?">Swipe right if you loved it, left only if you dislike it. Not watched it? Tap &ldquo;Not seen&rdquo;, and it changes nothing.</Heading>
      <div className="deck-size grid gap-10 md:grid-cols-[minmax(0,20rem)_minmax(0,1fr)] md:gap-16">
        {error && !titles ? <ErrorState error={error} retry={retry} /> : titles ? (
          <SwipeDeck
            items={deck}
            renderCard={(m) => <DeckCard media={m} />}
            onAnswer={add}
            onUndo={() => change({ answers: answers.slice(0, -1) })}
            canUndo={answers.length > 0}
            empty="That is everyone in this pile. Add more by name, or continue."
          />
        ) : <Bone className="mx-auto deck-face w-(--deck) rounded-panel" />}
        <div className="space-y-8">
          <TitleSearch chosen={(id) => loved.some((a) => a.id === id)} onToggle={(m) => (loved.some((a) => a.id === m.id) ? remove(m.id) : add(m, 'loved'))} />
          <section aria-label="Titles you loved">
            <h2 className="mb-3 text-[length:var(--text-base)]">Your favourites</h2>
            <ul className="grid max-w-[36rem] list-none grid-cols-5 gap-3">
              <AnimatePresence mode="popLayout" initial={false}>
                {loved.map((a) => (
                  <motion.li key={a.id} layout initial={{ opacity: 0, scale: 0.7 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.7 }} transition={{ type: 'spring', visualDuration: 0.3, bounce: 0.25 }} className="relative">
                    <Poster title={a.title} path={a.posterPath} mediaType={a.mediaType} sizes="112px" />
                    <button type="button" aria-label={`Remove ${a.title}`} onClick={() => remove(a.id)} className="absolute -top-3 -right-3 grid size-11 place-items-center rounded-full"><span className="grid size-6 place-items-center rounded-full border border-line-strong bg-raised"><CloseIcon aria-hidden size={12} weight="bold" /></span></button>
                  </motion.li>
                ))}
              </AnimatePresence>
              {/* Five places to fill, because five is what makes a strong start. */}
              {Array.from({ length: Math.max(0, STRONG_START - loved.length) }, (_, i) => (
                <li key={i} aria-hidden className="glass-rim relative grid aspect-[2/3] place-items-center rounded-poster bg-(--glass-tint) text-quiet shadow-(--glass-well)"><LoveIcon size={22} /></li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </>
  );
}

function Result({ draft, me }: { draft: Draft; me: UserDto }) {
  const qc = useQueryClient();
  const router = useRouter();
  const [profile, setProfile] = useState<TasteProfileDto | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [attempt, setAttempt] = useState(0);
  const loved = draft.answers.filter((a) => a.answer === 'loved');
  const disliked = draft.answers.filter((a) => a.answer === 'disliked');
  const sent = useRef(-1);
  useEffect(() => {
    if (sent.current === attempt) return;
    sent.current = attempt;
    const target = ({ id, mediaType }: Answered) => ({ mediaId: id, mediaType });
    post<TasteProfileDto>('/onboarding/complete', {
      idempotencyKey: draft.key,
      liked: loved.slice(0, 50).map(target),
      disliked: disliked.slice(0, 50).map(target),
      genres: draft.genres.love,
      languages: draft.languages.love.slice(0, 20),
      traits: draft.traits,
      pacing: draft.pacing,
      exclusions: { genres: draft.genres.hide, languages: draft.languages.hide },
    }).then(
      (p) => {
        qc.setQueryData(['profile'], p);
        qc.setQueryData(['me'], { ...me, onboardingStatus: 'completed' } satisfies UserDto);
        for (const key of ['discover', 'feed', 'explore', 'history']) void qc.invalidateQueries({ queryKey: [key] });
        localStorage.removeItem(STORE);
        setProfile(p);
      },
      (err: unknown) => setError(err instanceof Error ? err : new Error('Your answers could not be saved.')),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the answers are final here; only a retry sends them again
  }, [attempt]);

  if (error) return <div className="page grid min-h-dvh place-content-center"><ErrorState error={error} retry={() => { setError(null); setAttempt(attempt + 1); }} /></div>;
  return (
    <div className="page grid min-h-dvh content-center py-12">
      {profile ? <Learned profile={profile} enter={() => router.replace('/for-you')} /> : <Learning art={loved} line={loved.length ? `Reading what ${loved.length === 1 ? loved[0]!.title : `${loved.length} favourites`} ${loved.length === 1 ? 'is' : 'are'} made of` : 'Setting up your taste'} />}
    </div>
  );
}

function Learning({ art, line }: { art: Answered[]; line: string }) {
  return (
    <div role="status" className="grid justify-items-center gap-10 text-center">
      <div aria-hidden className="relative flex h-44 items-center justify-center">
        {art.slice(-5).map((a, i, all) => (
          <motion.div key={a.id} className="absolute w-24" initial={{ opacity: 0, x: 0, rotate: 0, scale: 0.8 }} animate={{ opacity: 1, x: (i - (all.length - 1) / 2) * 58, rotate: (i - (all.length - 1) / 2) * 6, scale: 1 }} transition={{ type: 'spring', visualDuration: 0.6, bounce: 0.25, delay: i * 0.07 }}>
            <Poster title={a.title} path={a.posterPath} mediaType={a.mediaType} sizes="96px" className="shadow-(--shadow-floating)" />
          </motion.div>
        ))}
      </div>
      <div>
        <p className="text-[length:var(--text-xl)] font-semibold">{line}</p>
        <div className="mt-5"><Orb state="weaving" /></div>
      </div>
    </div>
  );
}

function Learned({ profile, enter }: { profile: TasteProfileDto; enter: () => void }) {
  const { data, error } = useFeed({ source: 'for-you', mediaType: 'all', explain: false });
  const mark = useRef<SVGSVGElement>(null);
  useEffect(() => {
    // Timed to the moment the tick finishes drawing.
    const t = setTimeout(() => mark.current && confetti(mark.current), 480);
    return () => clearTimeout(t);
  }, []);
  const top = profile.preferences.filter((p) => p.affinity > 0.1 && p.group !== 'format').sort((a, b) => b.affinity * b.confidence - a.affinity * a.confidence);
  const words = leadingWith(top, 4).map(inclination);
  const hidden = [...profile.exclusions.genres.map((g) => GENRES[g] ?? g), ...profile.exclusions.languages.map(languageName)];
  // The first impression should be the surest picks. Deliberate detours wait for the full list.
  const picks = data?.items.filter((r) => !r.exploration).slice(0, 6);
  return (
    <div className="mx-auto w-full max-w-[64rem]">
      <svg ref={mark} aria-hidden viewBox="0 0 24 24" className="success-check mb-5 size-12 text-accent"><path d="M5 12.5l4.6 4.6L19.5 7" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
      <h1 className="rise max-w-[22ch] text-[length:var(--text-3xl)] leading-tight md:text-[length:var(--text-4xl)]">{words.length ? `You lean towards ${list(words)}.` : 'Ready when you are.'}</h1>
      <p className="rise mt-3 max-w-[60ch] text-secondary" style={{ '--i': 1 } as React.CSSProperties}>
        {words.length ? 'That is a first impression, and every rating sharpens it.' : 'Your list starts broad. Rate a few titles and it becomes yours.'}
        {hidden.length > 0 && ` ${hidden.length > 4 ? plural(hidden.length, 'choice') : list(hidden)} will stay hidden, as you asked.`}
      </p>
      <section aria-label="Your first picks" className="mt-10 min-h-64">
        {picks ? (
          <ul className="grid list-none grid-cols-3 gap-4 md:grid-cols-6">
            {picks.map((r, i) => <li key={r.media.id} className="max-md:nth-[n+4]:hidden"><MediaCard media={r.media} suggested compact index={i} sizes="(min-width: 860px) 160px, 30vw" /></li>)}
          </ul>
        ) : error ? <p className="text-secondary">Your answers are saved. The first picks will be on the next page.</p> : (
          <div role="status" aria-label="Choosing your first picks" className="grid grid-cols-3 gap-4 md:grid-cols-6">{Array.from({ length: 6 }, (_, i) => <Bone key={i} className="aspect-[2/3] rounded-poster" />)}</div>
        )}
      </section>
      <Button size="lg" className="mt-8" onClick={enter}>See all my picks</Button>
    </div>
  );
}
