'use client';
import type { LearningEntryDto, PreferenceChange } from '@shared/contracts';
import { Button } from '@/components/arc/button/button';
import { FallingIcon, RisingIcon } from '@/components/icons';
import { ago } from '@/lib/format';
import { useLearning } from '@/lib/queries';
import { BesideArtwork, EmptyShelf } from '../media/artwork';
import { Bone, ErrorState } from '../ui/state';

/** A dated record of every change, with the size of each step in words. */
export function LearningTab() {
  const { data, error, refetch, hasNextPage, isFetchingNextPage, fetchNextPage } = useLearning();
  if (error && !data) return <ErrorState error={error} retry={() => void refetch()} />;
  if (!data) return <div role="status" aria-label="Loading" className="max-w-[52rem] space-y-5">{Array.from({ length: 5 }, (_, i) => <Bone key={i} className="h-20" />)}</div>;
  if (!data.items.length) return <EmptyShelf from={6} title="Nothing learned yet" description="Every rating, reaction and choice is written down here, with what it changed." />;
  return (
    <BesideArtwork from={6}>
      <ol className="list-none">{data.items.map((e) => <Entry key={e.id} entry={e} />)}</ol>
      {hasNextPage && <Button className="mt-6" variant="secondary" loading={isFetchingNextPage} onClick={() => void fetchNextPage()}>Show earlier</Button>}
    </BesideArtwork>
  );
}

const step = (c: PreferenceChange) => Math.abs(c.affinityAfter - c.affinityBefore);
const size = (d: number) => (d >= 0.3 ? 'a lot' : d >= 0.1 ? 'somewhat' : 'slightly');
function Entry({ entry }: { entry: LearningEntryDto }) {
  const moved = entry.changes.filter((c) => step(c) >= 0.005).sort((a, b) => step(b) - step(a));
  return (
    <li className="grid gap-x-8 gap-y-2 border-b border-line-subtle py-5 sm:grid-cols-[7.5rem_minmax(0,1fr)]">
      <time dateTime={entry.createdAt} className="text-[length:var(--text-sm)] text-quiet">{ago(entry.createdAt)}</time>
      <div>
        <p>{entry.summary}</p>
        {moved.length > 0 && (
          <ul className="mt-3 flex list-none flex-wrap gap-x-5 gap-y-2 text-[length:var(--text-sm)]">
            {moved.slice(0, 8).map((c) => {
              const up = c.affinityAfter > c.affinityBefore;
              const Arrow = up ? RisingIcon : FallingIcon;
              return <li key={`${c.group}${c.key}`} className="flex items-center gap-1.5 text-secondary"><Arrow aria-hidden size={18} className={up ? 'text-chart-liked' : 'text-chart-disliked'} />{c.label} {size(step(c))} {up ? 'up' : 'down'}</li>;
            })}
          </ul>
        )}
      </div>
    </li>
  );
}
