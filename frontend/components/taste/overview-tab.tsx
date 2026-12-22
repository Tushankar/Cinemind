'use client';
import { useState } from 'react';
import type { AnalyticsDto, EvaluationDto, TasteProfileDto } from '@shared/contracts';
import { Button } from '@/components/arc/button/button';
import { plural } from '@/lib/format';
import { useAnalytics, useEvaluation } from '@/lib/queries';
import { Meter } from '../ui/meter';
import { Segmented } from '../ui/segmented';
import { Bone, ErrorState } from '../ui/state';
import { Preferences } from './preferences';

const NONE: AnalyticsDto['films'] = [];

export function OverviewTab({ profile }: { profile: TasteProfileDto }) {
  const { data, error, refetch } = useAnalytics();
  return (
    <div className="grid grid-cols-1 gap-x-16 gap-y-14 lg:grid-cols-[minmax(0,1fr)_21rem]">
      <Preferences profile={profile} films={data?.films ?? NONE} />
      <div className="space-y-12">
        {error && !data ? <ErrorState error={error} retry={() => void refetch()} /> : !data ? <div role="status" aria-label="Loading charts" className="space-y-6"><Bone className="h-44" /><Bone className="h-60" /></div> : (
          <>
            <RatingChart data={data.ratingDistribution} />
            <Origins data={data} />
            <Readiness data={data} />
          </>
        )}
      </div>
    </div>
  );
}

function RatingChart({ data }: { data: AnalyticsDto['ratingDistribution'] }) {
  const total = data.reduce((n, d) => n + d.count, 0);
  const max = Math.max(1, ...data.map((d) => d.count));
  if (!total) return null;
  const mean = data.reduce((n, d) => n + d.rating * d.count, 0) / total;
  return (
    <section>
      <h2 className="text-[length:var(--text-xl)]">How you rate</h2>
      <p className="mt-1 text-[length:var(--text-sm)] text-quiet">{plural(total, 'title')}, {mean.toFixed(1)} out of 10 on average</p>
      <ul className="mt-5 flex list-none gap-2">
        {data.map((d, i) => (
          <li key={d.rating} className="min-w-0 flex-1 text-center text-[length:var(--text-xs)] tabular-nums">
            <span aria-hidden className={d.count ? 'text-secondary' : 'invisible'}>{d.count}</span>
            {/* Ten glass channels that fill like a mixing desk, so an unused score still has a place. */}
            <span aria-hidden className="mx-auto mt-1.5 flex h-28 max-w-3.5 items-end overflow-hidden rounded-full bg-(--glass-tint-hover) shadow-(--glass-well)">{d.count > 0 && <span className="bar-up block w-full rounded-full bg-chart-liked" style={{ height: `${Math.max(12.5, (d.count / max) * 100)}%`, '--i': i } as React.CSSProperties} />}</span>
            <span aria-hidden className="mt-2 block text-quiet">{d.rating}</span>
            <span className="sr-only">{d.rating} out of 10: {plural(d.count, 'title')}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

const ORIGINS = [{ value: 'countries', label: 'Countries' }, { value: 'languages', label: 'Languages' }, { value: 'decades', label: 'Decades' }] as const;
function Origins({ data }: { data: AnalyticsDto }) {
  const [by, setBy] = useState<(typeof ORIGINS)[number]['value']>('countries');
  const rows = by === 'decades' ? data.decades : data[by].slice(0, 7);
  if (!data.countries.length) return null;
  const max = Math.max(...rows.map((r) => r.count));
  return (
    <section>
      <h2 className="mb-4 text-[length:var(--text-xl)]">What you have seen</h2>
      <Segmented label="Group by" value={by} options={ORIGINS} onChange={setBy} />
      <ul key={by} className="mt-5 grid list-none gap-4">
        {rows.map((r, i) => (
          <li key={r.key} className="text-[length:var(--text-sm)]">
            <p className="flex justify-between gap-4"><span className="truncate">{r.label}</span><span className="text-secondary tabular-nums">{r.count}</span></p>
            <Meter className="mt-2" share={r.count / max} index={i} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Says plainly what already works and what still needs more ratings. */
function Readiness({ data }: { data: AnalyticsDto }) {
  const [asked, setAsked] = useState(false);
  const { data: result, error, isFetching } = useEvaluation(asked);
  const { acceptance: a } = data;
  return (
    <section>
      <h2 className="text-[length:var(--text-xl)]">How far it has come</h2>
      {a.rate !== null && a.withOutcome >= 5 && <p className="mt-1 text-[length:var(--text-sm)] text-quiet">You liked or saved {a.positive} of the {a.withOutcome} suggestions you reacted to.</p>}
      <ul className="mt-5 grid list-none gap-5">
        {data.readiness.filter((r) => r.key !== 'collaborative').map((r) => {
          const full = r.active || r.have >= r.need;
          return (
            <li key={r.key}>
              <p className="flex justify-between gap-4 text-[length:var(--text-sm)]"><span className="font-medium">{r.label}</span><span className="text-quiet tabular-nums">{full ? 'Ready' : `${r.have} of ${r.need}`}</span></p>
              <Meter className="mt-2" share={r.have / r.need} />
              <p className="mt-2 text-[length:var(--text-xs)] text-quiet">{r.note}</p>
            </li>
          );
        })}
      </ul>
      <div className="mt-6">
        {result ? <Accuracy result={result} /> : <Button variant="secondary" loading={isFetching} onClick={() => setAsked(true)}>Measure how accurate it is</Button>}
        {error && <p role="alert" className="mt-3 text-[length:var(--text-sm)] text-secondary">{error.message}</p>}
      </div>
    </section>
  );
}

function Accuracy({ result }: { result: EvaluationDto }) {
  if (result.status !== 'ok') return <p role="status" className="fade rounded-panel bg-surface px-5 py-4 text-[length:var(--text-sm)] text-secondary">Not enough to measure yet: {result.holdoutPositives} of the {result.required} recent favourites this needs. Guessing a number now would mislead you.</p>;
  return (
    <div role="status" className="fade rounded-panel bg-surface px-5 py-4 text-[length:var(--text-sm)]">
      <p className="text-secondary">Your latest {plural(result.holdoutPositives, 'favourite')} were hidden, and the engine was asked to find them from everything before.</p>
      <dl className="mt-3 grid gap-1.5">{Object.entries(result.metrics).map(([k, v]) => <div key={k} className="flex justify-between gap-4"><dt className="text-quiet">{k}</dt><dd className="tabular-nums">{v.toFixed(2)}</dd></div>)}</dl>
    </div>
  );
}
