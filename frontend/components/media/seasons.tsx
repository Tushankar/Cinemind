'use client';
import { DownCaret } from '@/components/icons';
import { Accordion } from 'radix-ui';
import { useState } from 'react';
import type { MediaDetailDto } from '@shared/contracts';
import { date, minutes, plural } from '@/lib/format';
import { useSeason } from '@/lib/queries';
import { Bone } from '../ui/state';
import { Section } from './title-view';

type SeasonRef = NonNullable<MediaDetailDto['series']>['seasons'][number];
export function Seasons({ id, seasons }: { id: string; seasons: SeasonRef[] }) {
  const [open, setOpen] = useState('');
  return (
    <Section title="Seasons">
      <Accordion.Root type="single" collapsible value={open} onValueChange={setOpen} className="border-t border-line">
        {seasons.map((s) => (
          <Accordion.Item key={s.seasonNumber} value={String(s.seasonNumber)} className="border-b border-line">
            <Accordion.Header>
              <Accordion.Trigger className="group flex min-h-14 w-full items-center gap-4 text-left">
                <span className="font-medium">{s.name}</span>
                <span className="text-[length:var(--text-sm)] text-quiet">{[plural(s.episodeCount, 'episode'), s.airDate?.slice(0, 4)].filter(Boolean).join(', ')}</span>
                <DownCaret aria-hidden size={18} className="ml-auto text-quiet transition-transform duration-200 group-data-[state=open]:rotate-180" />
              </Accordion.Trigger>
            </Accordion.Header>
            <Accordion.Content><Episodes id={id} season={s.seasonNumber} open={open === String(s.seasonNumber)} /></Accordion.Content>
          </Accordion.Item>
        ))}
      </Accordion.Root>
    </Section>
  );
}

function Episodes({ id, season, open }: { id: string; season: number; open: boolean }) {
  const { data, error } = useSeason(id, season, open);
  if (error) return <p role="alert" className="pb-5 text-[length:var(--text-sm)] text-secondary">{error.message}</p>;
  if (!data) return <div role="status" aria-label="Loading episodes" className="space-y-3 pb-5"><Bone className="h-5 w-2/3" /><Bone className="h-5 w-1/2" /></div>;
  if (!data.episodes.length) return <p className="pb-5 text-[length:var(--text-sm)] text-quiet">No episode list yet.</p>;
  return (
    <ol className="fade list-none space-y-4 pb-6">
      {data.episodes.map((e) => (
        <li key={e.episodeNumber} className="grid grid-cols-[2rem_minmax(0,1fr)] gap-3">
          <span className="text-quiet tabular-nums">{e.episodeNumber}</span>
          <div>
            <p dir="auto" className="font-medium">{e.name}</p>
            <p className="text-[length:var(--text-xs)] text-quiet">{[date(e.airDate), minutes(e.runtimeMinutes)].filter(Boolean).join(', ')}</p>
            {e.overview && (
              <details className="mt-1 text-[length:var(--text-sm)] text-secondary">
                <summary className="flex min-h-9 w-fit items-center text-quiet hover:text-foreground">Read the summary</summary>
                <p dir="auto" className="max-w-[65ch]">{e.overview}</p>
              </details>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}
