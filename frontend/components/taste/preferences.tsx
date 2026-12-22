'use client';
import { AnimatePresence, motion } from 'motion/react';
import Link from 'next/link';
import { DropdownMenu } from 'radix-ui';
import { useMemo, useState } from 'react';
import type { JudgedFilmDto, PreferenceDto, TasteProfileDto } from '@shared/contracts';
import { Button } from '@/components/arc/button/button';
import { useToastStack } from '@/components/arc/toast-stack/toast-stack';
import { GlassPane } from '@/components/glass/pane';
import { DeleteIcon, FallingIcon, MoreIcon, PasswordIcon, RisingIcon } from '@/components/icons';
import { LockGlyph } from '@/components/motion/glyphs';
import { plural, sureness } from '@/lib/format';
import { useEditProfile } from '@/lib/queries';
import { Poster } from '../media/poster';
import { Meter } from '../ui/meter';
import { Segmented } from '../ui/segmented';

const GROUPS = [
  { value: 'all', label: 'Strongest', groups: null },
  { value: 'genre', label: 'Genres', groups: ['genre'] },
  { value: 'story', label: 'Storytelling', groups: ['trait', 'pacing', 'ending', 'format'] },
  { value: 'place', label: 'Languages and countries', groups: ['language', 'country'] },
  { value: 'people', label: 'People', groups: ['person'] },
] as const;
type GroupValue = (typeof GROUPS)[number]['value'];
const FIRST = 10;
const MOST = 60;
const FAN = 3;
const id = (p: PreferenceDto) => `${p.group}:${p.key}`;
const strength = (p: PreferenceDto) => Math.abs(p.affinity) * p.confidence;

/** Finds the films behind each preference. Films already standing for another one go last, so the page is not the same three posters over and over. */
function behind(shown: PreferenceDto[], films: JudgedFilmDto[]): Map<string, JudgedFilmDto[]> {
  const used = new Map<string, number>();
  return new Map(shown.map((p) => {
    const picks = films
      .filter((f) => f.liked === p.affinity > 0 && f.keys.includes(id(p)))
      .sort((a, b) => (used.get(a.id) ?? 0) - (used.get(b.id) ?? 0))
      .slice(0, FAN);
    picks.forEach((f) => used.set(f.id, (used.get(f.id) ?? 0) + 1));
    return [id(p), picks];
  }));
}

/** Every preference is a memory the viewer can read, correct, fix in place or remove. */
export function Preferences({ profile, films }: { profile: TasteProfileDto; films: JudgedFilmDto[] }) {
  const [group, setGroup] = useState<GroupValue>('all');
  const [more, setMore] = useState(false);
  const wanted: readonly string[] | null = GROUPS.find((g) => g.value === group)!.groups;
  const all = profile.preferences.filter((p) => (wanted ? wanted.includes(p.group) : p.group !== 'person') && Math.abs(p.affinity) >= 0.03).sort((a, b) => strength(b) - strength(a));
  const shown = all.slice(0, more ? MOST : FIRST);
  const top = Math.max(...shown.map((p) => Math.abs(p.affinity)));
  const posters = useMemo(() => behind(shown, films), [shown, films]);
  const sides = [
    { key: 'more', title: 'More of this', Icon: RisingIcon, items: shown.filter((p) => p.affinity > 0) },
    { key: 'less', title: 'Less of this', Icon: FallingIcon, items: shown.filter((p) => p.affinity < 0) },
  ].filter((s) => s.items.length);
  return (
    <section aria-labelledby="moves" className="@container">
      <h2 id="moves" className="text-[length:var(--text-xl)]">What moves your picks</h2>
      <p className="mt-1 mb-5 max-w-[60ch] text-[length:var(--text-sm)] text-quiet">Each one with the titles that taught it. Lock it to stop it changing, or remove it to start fresh.</p>
      <div className="scroll-strip mb-6"><Segmented label="Kind of preference" value={group} options={GROUPS} onChange={(g) => { setGroup(g); setMore(false); }} /></div>
      {shown.length === 0 && <p className="glass rounded-surface px-5 py-8 text-secondary">Nothing here yet. <Link className="link" href="/taste?tab=teach">Rate a few titles</Link> and this fills in.</p>}
      <div className="space-y-8">
        {sides.map(({ key, title, Icon, items }) => (
          <div key={key}>
            <h3 className="mb-3 flex items-center gap-2 text-[length:var(--text-sm)] font-medium text-secondary"><Icon aria-hidden size={18} className={key === 'more' ? 'text-chart-liked' : 'text-chart-disliked'} />{title}</h3>
            <ul className="grid list-none grid-cols-1 gap-3 @xl:grid-cols-2">
              <AnimatePresence initial={false} mode="popLayout">
                {items.map((p, i) => <Preference key={id(p)} p={p} index={i} share={Math.abs(p.affinity) / top} films={posters.get(id(p)) ?? []} />)}
              </AnimatePresence>
            </ul>
          </div>
        ))}
      </div>
      {all.length > FIRST && !more && <Button className="mt-5" variant="secondary" onClick={() => setMore(true)}>Show {Math.min(all.length, MOST) - FIRST} more</Button>}
    </section>
  );
}

function Preference({ p, index, share, films }: { p: PreferenceDto; index: number; share: number; films: JudgedFilmDto[] }) {
  const edit = useEditProfile();
  const { toast } = useToastStack();
  const liked = p.affinity > 0;
  const failed = (e: Error) => toast({ type: 'error', title: 'That was not saved', description: e.message });
  const lock = () => edit.mutate({ set: [{ group: p.group, key: p.key, locked: !p.locked }] }, { onError: failed });
  const forget = () =>
    edit.mutate({ set: [{ group: p.group, key: p.key, affinity: null }] }, {
      onError: failed,
      onSuccess: () => toast({ type: 'info', title: `Forgot ${p.label}`, description: 'It can be learned again from new ratings.', action: { label: 'Undo', onClick: () => edit.mutate({ set: [{ group: p.group, key: p.key, affinity: p.affinity, locked: p.locked }] }, { onError: failed }) } }),
    });
  const item = 'flex min-h-11 cursor-pointer items-center gap-3 rounded-full px-3.5 text-[length:var(--text-sm)] outline-none data-highlighted:bg-(--glass-lens)';
  return (
    <motion.li layout="position" exit={{ opacity: 0, scale: 0.94 }} transition={{ duration: 0.2 }} className="glass flex min-h-24 items-center gap-4 rounded-surface py-3 pr-1.5 pl-3">
      <Fan films={films} />
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-2 leading-tight font-semibold"><span className="line-clamp-2">{p.label}</span>{p.locked && <PasswordIcon aria-label="Locked" size={15} weight="fill" className="shrink-0 text-accent" />}</p>
        <Meter className="mt-2.5" share={share} index={index} tone={liked ? 'liked' : 'disliked'} />
        <p className="mt-2 text-[length:var(--text-xs)] text-quiet">{sureness(p.confidence)}, from {plural(p.evidenceCount, 'signal')}</p>
      </div>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger aria-label={`Change ${p.label}`} className="press grid size-11 shrink-0 place-items-center rounded-full text-quiet hover:text-foreground data-[state=open]:text-foreground"><MoreIcon aria-hidden size={22} weight="bold" /></DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content align="end" sideOffset={4} collisionPadding={12} className="glass-host glass-menu z-40 min-w-56 rounded-[1.375rem] p-1.5 shadow-(--shadow-floating)">
            <GlassPane kind="panel" />
            <DropdownMenu.Item className={item} onSelect={lock}><LockGlyph on={p.locked} />{p.locked ? 'Let it change again' : 'Lock it as it is'}</DropdownMenu.Item>
            <DropdownMenu.Item className={item} onSelect={forget}><DeleteIcon aria-hidden size={19} />Forget it</DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </motion.li>
  );
}

/** The titles that taught a preference, overlapping like a hand of cards. Something only chosen by hand has none yet. */
function Fan({ films }: { films: JudgedFilmDto[] }) {
  return (
    <ul aria-label="Learned from" className="flex w-23 shrink-0 list-none">
      {films.map((f, i) => (
        <li key={f.id} className="-ml-6 w-12 first:ml-0" style={{ zIndex: FAN - i }}>
          <Link href={`/${f.mediaType === 'movie' ? 'movies' : 'series'}/${f.id}`} aria-label={f.title} title={f.title} tabIndex={-1} className="block rounded-poster shadow-(--shadow-raised) ring-1 ring-background"><Poster title={f.title} path={f.posterPath} mediaType={f.mediaType} sizes="48px" className="rounded-[0.5rem]" /></Link>
        </li>
      ))}
      {!films.length && <li className="glass-rim relative grid aspect-[2/3] w-12 place-items-center rounded-[0.5rem] bg-(--glass-tint) text-quiet shadow-(--glass-well)"><span className="sr-only">Nothing rated yet</span></li>}
    </ul>
  );
}
