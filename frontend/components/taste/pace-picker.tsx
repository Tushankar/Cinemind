'use client';
import { useReducedMotion } from 'motion/react';
import Image from 'next/image';
import { useEffect, useState } from 'react';
import type { PaceExampleDto, PaceExamplesDto, Pacing } from '@shared/contracts';
import { RadioDrop } from '@/components/glass/radio-drop';
import { cn } from '@/lib/cn';
import { usePaceExamples } from '@/lib/queries';
import { PACES } from '../onboarding/story-options';

interface Hidden {
  genres: string[];
  languages: string[];
}
interface Props {
  value: Pacing | null;
  onChange: (value: Pacing | null) => void;
  /** Nothing the viewer has hidden is used as an example. */
  hidden: Hidden;
}
/** How long each still is held and how softly it gives way, so a card moves the way its films do. All of them stop within five seconds. */
const CUT: Record<keyof PaceExamplesDto, { hold: number; fade: number; stills: number }> = {
  slow_burn: { hold: 1650, fade: 1300, stills: 3 },
  moderate: { hold: 1150, fade: 450, stills: 4 },
  fast_paced: { hold: 460, fade: 0, stills: 6 },
};

/** Three stills to choose between. Pressing the chosen one clears it. */
export function PacePicker({ value, onChange, hidden }: Props) {
  const { data } = usePaceExamples();
  return (
    <div className="@container">
      <div role="radiogroup" aria-label="Pace" className="grid gap-3 @lg:grid-cols-3">
        {PACES.map((p) => {
          const films = (data?.[p.value] ?? []).filter((f) => !hidden.languages.includes(f.language ?? '') && !f.genres.some((g) => hidden.genres.includes(g)));
          return <PaceCard key={p.value} pace={p} films={films} on={value === p.value} dim={value !== null && value !== p.value} onPress={() => onChange(value === p.value ? null : p.value)} />;
        })}
      </div>
    </div>
  );
}

function PaceCard({ pace, films, on, dim, onPress }: { pace: (typeof PACES)[number]; films: PaceExampleDto[]; on: boolean; dim: boolean; onPress: () => void }) {
  const still = useReducedMotion() ?? false;
  const [plays, setPlays] = useState(0);
  const play = () => !still && setPlays((n) => n + 1);
  const first = films[0];
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      onClick={() => {
        if (!on) play();
        onPress();
      }}
      onPointerEnter={(e) => e.pointerType === 'mouse' && !on && play()}
      className="glass-rim press relative isolate flex min-h-34 flex-col justify-end overflow-hidden rounded-surface bg-raised p-4 text-left @lg:min-h-64"
    >
      <Stills key={films.map((f) => f.backdropPath).join()} films={films} pace={pace.value} plays={plays} dim={dim} />
      <span aria-hidden className="absolute inset-0 -z-10 bg-linear-to-t from-background/95 via-background/45 via-55% to-transparent" />
      <span className="block text-[length:var(--text-xl)] leading-tight font-semibold">{pace.label}</span>
      <span className="mt-1 block text-[length:var(--text-sm)] text-foreground/85 @lg:min-h-[2lh]">{pace.note}{first && `, like ${first.title}`}</span>
      <span aria-hidden className={cn('pointer-events-none absolute inset-0 rounded-[inherit] inset-ring-2 transition-colors duration-200', on ? 'inset-ring-accent' : 'inset-ring-transparent')} />
      <RadioDrop on={on} className="absolute top-3 right-3" />
    </button>
  );
}

function Stills({ films, pace, plays, dim }: { films: PaceExampleDto[]; pace: keyof PaceExamplesDto; plays: number; dim: boolean }) {
  const cut = CUT[pace];
  const shown = films.slice(0, cut.stills);
  const [at, setAt] = useState(0);
  // The other stills wait for the first, so the cards themselves appear as early as they can.
  const [ready, setReady] = useState(false);
  const count = shown.length;
  useEffect(() => {
    if (!plays || count < 2) return;
    let i = 0;
    const timer = setInterval(() => {
      i += 1;
      setAt(i % count);
      if (i === count) clearInterval(timer);
    }, cut.hold);
    return () => clearInterval(timer);
  }, [plays, count, cut.hold]);
  return (
    <span aria-hidden className={cn('absolute inset-0 -z-10 transition-opacity duration-300', dim ? 'opacity-60' : 'opacity-100')}>
      {shown.map((f, i) => (i === 0 || ready) && (
        <Image
          key={f.backdropPath}
          fill
          alt=""
          src={`backdrop:${f.backdropPath}`}
          sizes="260px"
          draggable={false}
          onLoad={() => i === 0 && setReady(true)}
          className="object-cover object-[50%_30%] motion-reduce:transition-none!"
          // The next still covers the last one, so a soft change never shows the card behind them.
          style={{ opacity: i === 0 || i === at ? 1 : 0, transition: `opacity ${cut.fade}ms ease-in-out` }}
        />
      ))}
    </span>
  );
}
