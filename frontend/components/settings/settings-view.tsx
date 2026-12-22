'use client';
import { useMemo, useState, type ReactNode } from 'react';
import type { UserDto } from '@shared/contracts';
import { Button } from '@/components/arc/button/button';
import { MorphSelect } from '@/components/arc/morph-select/morph-select';
import { useToastStack } from '@/components/arc/toast-stack/toast-stack';
import { useInstall } from '@/hooks/use-install';
import { countryName, plural } from '@/lib/format';
import { useEditMe, useHealth, useMe } from '@/lib/queries';
import { REGIONS } from '@/lib/region';
import { BesideArtwork } from '../media/artwork';
import { LinkButton } from '../ui/link-button';
import { Segmented } from '../ui/segmented';
import { Bone, PageHeading } from '../ui/state';
import { Toggle } from '../ui/toggle';

const SURPRISE = [{ value: '0.05', label: 'Hardly any' }, { value: '0.15', label: 'A few' }, { value: '0.3', label: 'Plenty' }] as const;

export function SettingsView() {
  const { data: me } = useMe();
  return (
    <BesideArtwork className="page">
      <PageHeading title="Settings" />
      <div className="max-w-[46rem] divide-y divide-line-subtle">
        {me && <Account me={me} />}
        <Item title="Your taste" note="Genres, languages, countries and storytelling you enjoy or never want to see."><LinkButton variant="secondary" href="/taste?tab=choices">Change your choices</LinkButton></Item>
        <Install />
        <Service />
      </div>
    </BesideArtwork>
  );
}

function Item({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <section className="grid items-start gap-x-10 gap-y-4 py-7 sm:grid-cols-[minmax(0,1fr)_minmax(0,18rem)]">
      <div><h2 className="text-[length:var(--text-base)] tracking-normal">{title}</h2>{note && <p className="mt-1 max-w-[48ch] text-[length:var(--text-sm)] text-quiet">{note}</p>}</div>
      <div>{children}</div>
    </section>
  );
}

function Account({ me }: { me: UserDto }) {
  const edit = useEditMe();
  const { toast } = useToastStack();
  const [name, setName] = useState(me.displayName);
  const save = (body: object) => edit.mutate(body, { onSuccess: () => toast({ type: 'success', title: 'Saved' }), onError: (e) => toast({ type: 'error', title: 'That was not saved', description: e.message }) });
  const regions = useMemo(() => [...new Set([...REGIONS, me.preferences.region])].map((code) => ({ code, name: countryName(code) })).sort((a, b) => a.name.localeCompare(b.name)), [me.preferences.region]);
  // The stored value may sit between two steps, so the nearest one is shown.
  const surprise = SURPRISE.reduce((best, s) => (Math.abs(Number(s.value) - me.preferences.defaultExploreRatio) < Math.abs(Number(best.value) - me.preferences.defaultExploreRatio) ? s : best)).value;
  return (
    <>
      <Item title="Name" note={`Signed in as ${me.email}`}>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); save({ displayName: name.trim() }); }}>
          <input aria-label="Name" className="field" value={name} maxLength={60} required onChange={(e) => setName(e.target.value)} />
          <Button type="submit" variant="secondary" disabled={!name.trim() || name.trim() === me.displayName}>Save</Button>
        </form>
      </Item>
      <Item title="Where you watch" note="Decides which streaming services are shown for a title.">
        <MorphSelect hideLabel label="Where you watch" searchable searchPlaceholder="Find a country" items={regions.map((r) => ({ value: r.code, label: r.name }))} value={me.preferences.region} onValueChange={(region) => save({ region })} />
      </Item>
      <Item title="Surprises" note="How much of each list steps outside your usual taste. It is how CineMind finds things you did not know you like.">
        <Segmented label="Surprises" value={surprise} options={SURPRISE} onChange={(v) => save({ defaultExploreRatio: Number(v) })} />
      </Item>
      <Item title="Suggest titles again after you have seen them" note="Off by default: anything you have watched, rated or passed on stays out of every suggestion.">
        <Toggle label="Suggest titles again after you have seen them" checked={!me.preferences.excludeWatchedByDefault} onChange={(on) => save({ excludeWatchedByDefault: !on })} />
      </Item>
    </>
  );
}

function Install() {
  const i = useInstall();
  if (i.state === 'unavailable') return null;
  return (
    <Item title="Install CineMind" note={i.state === 'ios' ? 'In Safari, tap Share, then Add to Home Screen.' : 'Opens from your home screen in its own window, and keeps recently opened titles readable offline.'}>
      {i.state === 'ready' ? <Button variant="secondary" onClick={i.install}>Install</Button> : i.state === 'installed' ? <p className="text-secondary">Installed</p> : null}
    </Item>
  );
}

function Service() {
  const { data, error } = useHealth();
  if (error) return <Item title="Service"><p className="text-secondary">{error.message}</p></Item>;
  if (!data) return <div className="py-7"><Bone className="h-24" /></div>;
  const rows = [
    ['Catalogue', `${plural(data.catalogue.movies, 'film')}, ${data.catalogue.series.toLocaleString('en')} series`],
    ['AI assistant and explanations', data.providers.openai ? 'On' : 'Off, no key set'],
    ['Posters, trailers and streaming services', data.providers.tmdb ? 'On' : 'Off, no key set'],
    ['Worldwide titles', data.providers.wikimedia ? 'On' : 'Off'],
  ] as const;
  return (
    <section className="py-7">
      <h2 className="text-[length:var(--text-base)] tracking-normal">Service</h2>
      <dl className="mt-4 grid gap-2.5 text-[length:var(--text-sm)]">{rows.map(([k, v]) => <div key={k} className="flex justify-between gap-6"><dt className="text-quiet">{k}</dt><dd className="text-right">{v}</dd></div>)}</dl>
    </section>
  );
}
