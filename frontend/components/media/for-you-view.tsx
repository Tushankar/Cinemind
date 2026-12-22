'use client';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import type { RecommendationDto } from '@shared/contracts';
import { Button } from '@/components/arc/button/button';
import { EmptyState } from '@/components/arc/empty-state/empty-state';
import { PassIcon } from '@/components/icons';
import { Stage } from '@/components/motion/stage';
import { useMediaQuery } from '@/hooks/use-media-query';
import { useTitleActions } from '@/lib/actions';
import { countryName, minutes, PACE, titleHref } from '@/lib/format';
import { useFeed, useHealth, useProfile, useRefreshFeed, type FeedOptions } from '@/lib/queries';
import { useOpenPicks } from '@/lib/user-state';
import { LinkButton } from '../ui/link-button';
import { Bone, ErrorState } from '../ui/state';
import { FeedControls } from './feed-controls';
import { Picks } from './pick';
import { Poster } from './poster';
import { useQuickActions } from './quick-actions';
import { Rate } from './rate';
import { RefreshButton } from './refresh-button';
import { SaveButton } from './save-button';
import { ShiftingBackdrop } from './shifting-backdrop';
import { Why } from './why';

const ON_STAGE = 9;

export function ForYouView() {
  const params = useSearchParams();
  const router = useRouter();
  const path = usePathname();
  const [explain, setExplain] = useState(false);
  const options: FeedOptions = { source: params.get('list') === 'hidden-gems' ? 'hidden-gems' : 'for-you', mediaType: params.get('type') ?? 'all', explain };
  const { data, error, refetch, isPlaceholderData } = useFeed(options);
  const { data: profile } = useProfile();
  const { data: health } = useHealth();
  const refresh = useRefreshFeed(options);
  const picks = useOpenPicks(data?.items ?? []);
  const go = (key: string, value: string, fallback: string) => {
    const next = new URLSearchParams(params);
    if (value === fallback) next.delete(key);
    else next.set(key, value);
    router.replace(`${path}${next.size ? `?${next.toString()}` : ''}`, { scroll: false });
  };
  // Reactions do not reshuffle the page under the viewer. They are told, and choose when.
  const learned = data && profile && profile.version > data.profileVersion;
  const written = data?.items.some((r) => r.explanation.source === 'llm');
  const busy = isPlaceholderData || refresh.isPending;

  const top = (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 pt-4 md:pt-8">
      <h1 className="text-[length:var(--text-2xl)] md:text-[length:var(--text-3xl)]">For you</h1>
      <div className="order-last w-full md:order-none md:mr-auto md:w-auto">
        <FeedControls list={options.source} type={options.mediaType} onList={(v) => go('list', v, 'for-you')} onType={(v) => go('type', v, 'all')} />
      </div>
      <RefreshButton busy={refresh.isPending} eager={Boolean(learned)} label={learned ? 'Update my picks' : 'New picks'} working={learned ? 'Updating' : 'Choosing'} onClick={() => refresh.mutate(!learned)} />
      <p role="status" className="sr-only">{learned && 'Your taste has moved since this list was made. You can update your picks.'}</p>
    </div>
  );
  if (error && !data) return <div className="page">{top}<ErrorState error={error} retry={() => void refetch()} /></div>;
  if (!data) return <div className="page">{top}<StageSkeleton /></div>;
  if (!picks.length) {
    return (
      <div className="page">
        {top}
        <EmptyState
          title={data.items.length ? 'You have answered every pick' : 'Nothing left to suggest here'}
          description={data.items.length ? 'Each answer was counted. The next list will use all of them.' : 'Every title that fits has been seen, passed on or hidden. Try another type, or loosen what you hide.'}
          action={data.items.length ? <Button onClick={() => refresh.mutate(true)}>Choose new picks</Button> : <LinkButton href="/taste?tab=choices">Review what is hidden</LinkButton>}
        />
      </div>
    );
  }
  return (
    <FeedStage key={data.id} picks={picks} busy={busy} top={top}
      ask={health?.providers.openai && !written && <Button variant="ghost" size="sm" loading={explain && isPlaceholderData} onClick={() => setExplain(true)}>Explain in more depth</Button>}
      intro={data.coldStart ? 'These start broad. Rate a few and they will quickly become yours.' : undefined}
    />
  );
}

interface FeedStageProps {
  picks: RecommendationDto[];
  busy: boolean;
  top: React.ReactNode;
  ask: React.ReactNode;
  intro?: string | undefined;
}
/** The best picks stand in depth, and the one in front sets the scene: its still, its title and why it was chosen. */
function FeedStage({ picks, busy, top, ask, intro }: FeedStageProps) {
  const router = useRouter();
  const { opened } = useTitleActions();
  const [at, setAt] = useState(0);
  const wide = useMediaQuery('(min-width: 860px)');
  const lead = picks.slice(0, ON_STAGE);
  const rest = picks.slice(ON_STAGE);
  const index = Math.min(at, lead.length - 1);
  const front = lead[index]!;
  return (
    <div aria-busy={busy} className={`transition-opacity duration-300 ${busy ? 'opacity-55' : ''}`}>
      <section aria-label="Your best picks" className="relative isolate overflow-x-clip pb-10 md:pb-14">
        <ShiftingBackdrop path={front.media.backdropPath} />
        <div className="page">
          <div className="relative z-20">
            {top}
            {intro && <p className="mt-3 max-w-[52ch] text-secondary">{intro}</p>}
          </div>
          <div className="grid items-center gap-x-12 gap-y-3 pt-2 md:grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)] md:pt-10">
            <Caption pick={front} index={index} ask={ask} />
            <Stage
              className="order-first md:order-none"
              lead={wide ? 'start' : 'center'}
              width={wide ? 264 : 236}
              label="Your best picks, one at a time"
              items={lead.map(({ media }) => ({ id: media.id, label: media.title, cover: <Poster title={media.title} path={media.posterPath} mediaType={media.mediaType} sizes="(min-width: 860px) 270px, 210px" priority={media === lead[0]?.media} /> }))}
              index={index}
              onIndexChange={setAt}
              onSelect={(i) => {
                const m = lead[i]?.media;
                if (!m) return;
                opened(m);
                router.push(titleHref(m));
              }}
            />
          </div>
        </div>
      </section>
      {rest.length > 0 && (
        <section aria-labelledby="more-picks" className="page pt-4">
          <h2 id="more-picks" className="mb-6 text-[length:var(--text-xl)]">More that fit</h2>
          <Picks items={rest} className="lg:grid-cols-3" />
        </section>
      )}
    </div>
  );
}

function Caption({ pick, index, ask }: { pick: RecommendationDto; index: number; ask: React.ReactNode }) {
  const { media } = pick;
  const openQuick = useQuickActions();
  const still = useReducedMotion();
  const [moved, setMoved] = useState({ index, from: 1 });
  if (moved.index !== index) setMoved({ index, from: index > moved.index ? 1 : -1 });
  const { from } = moved;
  const line = [media.year, media.countries.slice(0, 2).map(countryName).join(' and '), minutes(media.runtimeMinutes), media.mediaType === 'series' && 'series', media.pacing !== 'unknown' && PACE[media.pacing]?.toLowerCase()].filter(Boolean).join(', ');
  return (
    <div className="min-w-0 md:min-h-[27rem]">
      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={media.id} initial={still ? { opacity: 0 } : { opacity: 0, x: from * 18 }} animate={{ opacity: 1, x: 0 }} exit={still ? { opacity: 0 } : { opacity: 0, x: from * -10, transition: { duration: 0.1 } }} transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}>
          {pick.exploration && <p className="mb-2 font-medium text-accent">Something different</p>}
          <h2 dir="auto" className="line-clamp-3 text-[length:var(--text-3xl)] leading-[1.08] md:text-[length:var(--text-4xl)] lg:text-[length:var(--text-5xl)]">{media.title}</h2>
          <p className="mt-1.5 mb-3 text-[length:var(--text-sm)] text-secondary md:mt-2 md:mb-4">{line}</p>
          <div className="max-w-[54ch]"><Why explanation={pick.explanation} /></div>
          <div className="mt-5 flex flex-wrap items-center gap-2 md:mt-6 md:gap-3">
            <LinkButton href={titleHref(media)} size="lg">See details</LinkButton>
            <SaveButton media={media} source="for_you" />
            <Button size="lg" variant="ghost" onClick={() => openQuick(media, { suggested: true })}><PassIcon aria-hidden size={20} />Not this one</Button>
          </div>
          <div className="mt-6"><Rate media={media} label="Seen it? Rate it" /></div>
        </motion.div>
      </AnimatePresence>
      {ask && <div className="mt-2 -ml-3.5">{ask}</div>}
    </div>
  );
}

function StageSkeleton() {
  return (
    <div role="status" aria-label="Loading your picks" className="grid items-center gap-x-12 gap-y-8 pt-8 md:grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)] md:pt-14">
      <div className="order-last grid gap-4 md:order-none">
        <Bone className="h-12 w-4/5" />
        <Bone className="h-4 w-1/2" />
        <Bone className="mt-2 h-4 w-full max-w-[44ch]" />
        <Bone className="h-4 w-3/4 max-w-[36ch]" />
        <Bone className="mt-4 h-12 w-64 rounded-full" />
      </div>
      <div className="mx-auto w-44 md:mx-0 md:w-[16.5rem]"><Bone className="aspect-[2/3] rounded-poster" /></div>
    </div>
  );
}
