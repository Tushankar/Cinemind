'use client';
import Image from 'next/image';
import Link from 'next/link';
import { useRef, useState } from 'react';
import type { JudgedFilmDto, PreferenceDto, SceneDto, TasteProfileDto } from '@shared/contracts';
import { BottomSheet } from '@/components/arc/bottom-sheet/bottom-sheet';
import { Button } from '@/components/arc/button/button';
import { Dialog, DialogContent } from '@/components/arc/dialog/dialog';
import { useToastStack } from '@/components/arc/toast-stack/toast-stack';
import { DeleteIcon, PasswordIcon } from '@/components/icons';
import { LockGlyph } from '@/components/motion/glyphs';
import { useMediaQuery } from '@/hooks/use-media-query';
import { cn } from '@/lib/cn';
import { plural, sureness } from '@/lib/format';
import { useEditProfile } from '@/lib/queries';
import { EmptyShelf } from '../media/artwork';
import { Poster } from '../media/poster';
import { LinkButton } from '../ui/link-button';
import { Segmented } from '../ui/segmented';

const GROUPS = [
  { value: 'all', label: 'Strongest', groups: null },
  { value: 'genre', label: 'Genres', groups: ['genre'] },
  { value: 'story', label: 'Storytelling', groups: ['trait', 'pacing', 'ending', 'format'] },
  { value: 'place', label: 'Languages and countries', groups: ['language', 'country'] },
  { value: 'people', label: 'People', groups: ['person'] },
] as const;
type GroupValue = (typeof GROUPS)[number]['value'];
const MOST = 60;
/** True of nearly everything, so they say nothing about anyone's taste. */
const PLAIN = ['movie', 'standalone'];
/** One leading scene with two beside it, then rows of four and six. Rank decides the row, strength decides the share of it. */
const LEAD = 3;
const SECOND = 4;
const THIRD = 6;
const FIRST = LEAD + SECOND + THIRD;
const id = (p: PreferenceDto) => `${p.group}:${p.key}`;
const strength = (p: PreferenceDto) => Math.abs(p.affinity) * p.confidence;
type Scenes = Record<string, SceneDto>;
type Open = (p: PreferenceDto, from: HTMLElement) => void;

/** Taste as a wall of scenes. Each preference is a still from a title that taught it, and what matters more takes up more of the wall. */
export function Preferences({ profile, films, scenes }: { profile: TasteProfileDto; films: JudgedFilmDto[]; scenes: Scenes }) {
  const [group, setGroup] = useState<GroupValue>('all');
  const [more, setMore] = useState(false);
  const [chosen, setChosen] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  const edit = useEditProfile();
  const { toast } = useToastStack();
  const wide = useMediaQuery('(min-width: 860px)');
  const wanted: readonly string[] | null = GROUPS.find((g) => g.value === group)!.groups;
  const all = profile.preferences.filter((p) => (wanted ? wanted.includes(p.group) : p.group !== 'person') && !(p.group === 'format' && PLAIN.includes(p.key)) && Math.abs(p.affinity) >= 0.03).sort((a, b) => strength(b) - strength(a)).slice(0, MOST);
  const liked = all.filter((p) => p.affinity > 0);
  const avoided = all.filter((p) => p.affinity < 0).slice(0, more ? MOST : THIRD);
  const shown = liked.slice(0, more ? MOST : FIRST);
  const rows: PreferenceDto[][] = [];
  for (let i = LEAD, size = SECOND; i < shown.length; i += size, size = THIRD) {
    if (i > LEAD) size = THIRD;
    rows.push(shown.slice(i, i + size));
  }
  const show: Open = (p, from) => {
    opener.current = from;
    setChosen(id(p));
    setOpen(true);
  };
  const returnFocus = (event: Event) => {
    // A forgotten preference takes its tile with it. The browser's own handling is right then.
    if (!opener.current?.isConnected) return;
    event.preventDefault();
    opener.current.focus({ preventScroll: true });
  };
  // Kept here rather than in the panel, which is gone by the time the answer comes back.
  const forget = (p: PreferenceDto) => {
    setOpen(false);
    const send = (change: { affinity: number | null; locked?: boolean }, onSuccess?: () => void) =>
      edit.mutate({ set: [{ group: p.group, key: p.key, ...change }] }, { onError: (e) => toast({ type: 'error', title: 'That was not saved', description: e.message }), ...(onSuccess && { onSuccess }) });
    send({ affinity: null }, () => toast({ type: 'info', title: `Forgot ${p.label}`, description: 'It can be learned again from new ratings.', action: { label: 'Undo', onClick: () => send({ affinity: p.affinity, locked: p.locked }) } }));
  };
  const current = profile.preferences.find((p) => id(p) === chosen);
  const body = current && <Memory p={current} scene={scenes[id(current)]} films={films.filter((f) => f.liked === current.affinity > 0 && f.keys.includes(id(current)))} forget={() => forget(current)} />;
  return (
    <section aria-labelledby="moves" className="@container">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-x-10 gap-y-5">
        <div>
          <h2 id="moves" className="text-[length:var(--text-xl)]">What moves your picks</h2>
          <p className="mt-1 text-[length:var(--text-sm)] text-quiet">The bigger the scene, the more it counts. Open one to change it.</p>
        </div>
        <div className="scroll-strip"><Segmented label="Kind of preference" value={group} options={GROUPS} onChange={(g) => { setGroup(g); setMore(false); }} /></div>
      </div>
      {all.length === 0 && <EmptyShelf from={6} title="Nothing learned here yet" description="Rate a few titles you know and this fills with scenes from them." action={<LinkButton href="/taste?tab=teach">Teach it</LinkButton>} />}
      <ul key={group} aria-label="More of this" className="list-none space-y-2">
        {shown.length > 0 && (
          <li>
            <ul className="grid list-none grid-cols-2 gap-2 @3xl:h-104 @3xl:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)] @3xl:grid-rows-2">
              {shown.slice(0, LEAD).map((p, i) => <Scene key={id(p)} p={p} scene={scenes[id(p)]} open={show} index={i} size={i ? 'large' : 'lead'} className={i === 0 ? cn('col-span-2 h-72 @3xl:col-span-1 @3xl:row-span-2 @3xl:h-auto', shown.length === 1 && '@3xl:col-span-2') : cn('h-40 @3xl:h-auto', shown.length === 2 && 'col-span-2 @3xl:col-span-1 @3xl:row-span-2')} />)}
            </ul>
          </li>
        )}
        {rows.map((row, r) => <li key={r}><Row row={row} scenes={scenes} open={show} from={LEAD + r * 4} size={r ? 'small' : 'medium'} /></li>)}
      </ul>
      {avoided.length > 0 && (
        <div className="mt-10">
          <h3 className="mb-3 text-[length:var(--text-lg)]">What you steer away from</h3>
          <Row row={avoided} scenes={scenes} open={show} from={0} size="small" />
        </div>
      )}
      {!more && (liked.length > FIRST || all.length - liked.length > THIRD) && <Button className="mt-6" variant="secondary" onClick={() => setMore(true)}>Show everything it knows</Button>}
      {wide ? (
        <Dialog open={open} onOpenChange={setOpen}>{current && <DialogContent title={current.label} aria-describedby={undefined} onCloseAutoFocus={returnFocus}>{body}</DialogContent>}</Dialog>
      ) : (
        <BottomSheet open={open} onOpenChange={setOpen} title={current?.label ?? 'Preference'} detents={[0.82]} onCloseAutoFocus={returnFocus}>{body}</BottomSheet>
      )}
    </section>
  );
}

function Row({ row, scenes, open, from, size }: { row: PreferenceDto[]; scenes: Scenes; open: Open; from: number; size: Size }) {
  // The weakest scene still needs room for its name, so shares start from an equal split and stretch from there.
  const most = Math.max(...row.map(strength));
  return (
    <ul className="grid list-none grid-cols-2 gap-2 @3xl:flex">
      {row.map((p, i) => <Scene key={id(p)} p={p} scene={scenes[id(p)]} open={open} index={from + i} size={size} className={cn(size === 'medium' ? 'h-32 @3xl:h-48' : 'h-26 @3xl:h-32', '@3xl:min-w-0 @3xl:basis-0', row.length % 2 === 1 && i === row.length - 1 && 'max-@3xl:col-span-2')} grow={1 + (1.6 * strength(p)) / most} />)}
    </ul>
  );
}

type Size = 'lead' | 'large' | 'medium' | 'small';
const LETTERING: Record<Size, string> = {
  lead: 'text-[length:var(--text-4xl)] @3xl:text-[length:var(--text-5xl)]',
  large: 'text-[length:var(--text-xl)] @3xl:text-[length:var(--text-3xl)]',
  medium: 'text-[length:var(--text-lg)] @3xl:text-[length:var(--text-2xl)]',
  small: 'text-[length:var(--text-base)] @3xl:text-[length:var(--text-lg)]',
};
const WIDTHS: Record<Size, string> = { lead: '(min-width: 860px) 780px, 100vw', large: '(min-width: 860px) 500px, 50vw', medium: '(min-width: 860px) 340px, 50vw', small: '(min-width: 860px) 230px, 50vw' };

function Scene({ p, scene, open, index, size, className, grow }: { p: PreferenceDto; scene: SceneDto | undefined; open: Open; index: number; size: Size; className: string; grow?: number }) {
  const avoided = p.affinity < 0;
  return (
    <li className={cn('rise', className)} style={{ '--i': index, ...(grow !== undefined && { flexGrow: grow }) } as React.CSSProperties}>
      <button type="button" onClick={(e) => open(p, e.currentTarget)} className={cn('group glass-rim relative isolate flex size-full flex-col justify-end overflow-hidden rounded-surface bg-raised text-left', size === 'lead' ? 'p-5 @3xl:p-8' : size === 'large' ? 'p-4 @3xl:p-6' : 'p-3.5 @3xl:p-4')}>
        {scene && (
          <span aria-hidden className={cn('absolute inset-0 -z-10', avoided && 'brightness-75 grayscale')}>
            <Image key={scene.backdropPath} fill alt="" src={`backdrop:${scene.backdropPath}`} sizes={WIDTHS[size]} className="fade object-cover object-[50%_25%] transition-transform duration-700 ease-(--ease-standard) group-hover:scale-105 motion-reduce:transition-none" />
          </span>
        )}
        <span aria-hidden className="absolute inset-0 -z-10 bg-linear-to-t from-background/90 via-background/35 via-55% to-transparent" />
        <span className={cn('block leading-[1.05] font-semibold text-balance [overflow-wrap:anywhere]', LETTERING[size])}>{p.label}</span>
        {scene && <span className={cn('mt-1 line-clamp-1 text-foreground/80', size === 'small' ? 'text-[length:var(--text-xs)]' : 'text-[length:var(--text-sm)]')}>{scene.yours ? 'because of' : 'like'} {scene.title}</span>}
        {p.locked && <PasswordIcon aria-label="Locked" size={size === 'lead' ? 24 : 18} weight="fill" className="absolute top-3.5 right-3.5 text-accent" />}
      </button>
    </li>
  );
}

const AMOUNTS = [
  { value: 'less', label: 'Less', affinity: -0.5 },
  { value: 'some', label: 'A little', affinity: 0.25 },
  { value: 'more', label: 'More', affinity: 0.55 },
  { value: 'lots', label: 'A lot', affinity: 0.9 },
] as const;
const amountOf = (affinity: number) => AMOUNTS.reduce((best, a) => (Math.abs(a.affinity - affinity) < Math.abs(best.affinity - affinity) ? a : best)).value;

/** One preference, opened: what taught it, and the controls to correct it. */
function Memory({ p, scene, films, forget }: { p: PreferenceDto; scene: SceneDto | undefined; films: JudgedFilmDto[]; forget: () => void }) {
  const edit = useEditProfile();
  const { toast } = useToastStack();
  // Shows the choice at once. It falls back to what is stored if saving fails.
  const [picked, setPicked] = useState<(typeof AMOUNTS)[number]['value'] | null>(null);
  const failed = (e: Error) => {
    setPicked(null);
    toast({ type: 'error', title: 'That was not saved', description: e.message });
  };
  const set = (change: { affinity?: number; locked?: boolean }) => edit.mutate({ set: [{ group: p.group, key: p.key, ...change }] }, { onError: failed });
  return (
    <div className="grid grid-cols-1 gap-6 pb-2">
      {scene && <div className="relative h-40 overflow-hidden rounded-surface"><Image fill alt="" src={`backdrop:${scene.backdropPath}`} sizes="(min-width: 860px) 480px, 100vw" className={cn('object-cover object-[50%_25%]', p.affinity < 0 && 'grayscale')} /></div>}
      <div>
        <h3 className="mb-3 font-medium">How much should it count?</h3>
        <Segmented label={`How much ${p.label} counts`} value={picked ?? amountOf(p.affinity)} options={AMOUNTS} onChange={(v) => { setPicked(v); set({ affinity: AMOUNTS.find((a) => a.value === v)!.affinity }); }} />
      </div>
      <div>
        <h3 className="font-medium">{films.length ? 'Learned from' : 'Learned from what you told it'}</h3>
        <p className="mt-0.5 text-[length:var(--text-sm)] text-quiet">{sureness(p.confidence)}, {plural(p.evidenceCount, 'signal')} so far</p>
        {films.length > 0 && (
          <ul className="mt-3 grid list-none grid-cols-5 gap-2.5">
            {films.slice(0, 5).map((f) => <li key={f.id}><Link href={`/${f.mediaType === 'movie' ? 'movies' : 'series'}/${f.id}`} aria-label={f.title} className="block rounded-poster"><Poster title={f.title} path={f.posterPath} mediaType={f.mediaType} sizes="90px" /></Link></li>)}
          </ul>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" aria-pressed={p.locked} onClick={() => set({ locked: !p.locked })}><LockGlyph on={p.locked} />{p.locked ? 'Locked' : 'Lock it as it is'}</Button>
        <Button variant="secondary" onClick={forget}><DeleteIcon aria-hidden size={18} />Forget it</Button>
      </div>
    </div>
  );
}
