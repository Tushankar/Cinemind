'use client';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useMemo, useState, type ReactNode } from 'react';
import type { FacetDto } from '@shared/contracts';
import { BottomSheet, BottomSheetClose } from '@/components/arc/bottom-sheet/bottom-sheet';
import { Button } from '@/components/arc/button/button';
import { ChipGroup } from '@/components/arc/chip-group/chip-group';
import { EmptyState } from '@/components/arc/empty-state/empty-state';
import { MorphSelect } from '@/components/arc/morph-select/morph-select';
import { CloseIcon, FilterIcon } from '@/components/icons';
import { useMediaQuery } from '@/hooks/use-media-query';
import { list, languageName, plural } from '@/lib/format';
import { useExplore, useFacets, useMe, useProfile, type ExploreFilters } from '@/lib/queries';
import { TitleGrid } from '../media/title-grid';
import { Segmented } from '../ui/segmented';
import { Bone, PageHeading } from '../ui/state';
import { Toggle } from '../ui/toggle';

const TYPES = [{ value: 'all', label: 'Any type' }, { value: 'movie', label: 'Films' }, { value: 'series', label: 'Series' }, { value: 'miniseries', label: 'Miniseries' }, { value: 'documentary', label: 'Documentaries' }] as const;
const SORTS = [{ value: 'relevance', label: 'Most popular' }, { value: 'rating', label: 'Highest rated' }, { value: 'newest', label: 'Newest' }, { value: 'hidden_gems', label: 'Hidden gems' }] as const;
const LISTS = ['genres', 'countries', 'languages', 'traits'] as const;
const SINGLES = ['yearFrom', 'yearTo', 'runtimeMax', 'minRating'] as const;

/** The address bar holds every filter, so a view can be shared, bookmarked and returned to. */
function useFilters() {
  const params = useSearchParams();
  const router = useRouter();
  const path = usePathname();
  const at = params.toString();
  const arrived = useMemo((): ExploreFilters => {
    const many = (k: string) => params.get(k)?.split(',').filter(Boolean) ?? [];
    const one = (k: string) => params.get(k) ?? '';
    return { mediaType: params.get('mediaType') ?? 'all', sort: params.get('sort') ?? 'relevance', genres: many('genres'), countries: many('countries'), languages: many('languages'), traits: many('traits'), yearFrom: one('yearFrom'), yearTo: one('yearTo'), runtimeMax: one('runtimeMax'), minRating: one('minRating'), includeWatched: one('includeWatched') };
  }, [params]);
  // The address follows a moment after a press. Until it does, the latest choice counts, so two quick presses never undo each other.
  const [ahead, setAhead] = useState<{ q: string; filters: ExploreFilters } | null>(null);
  if (ahead?.q === at) setAhead(null);
  const filters = ahead?.filters ?? arrived;
  const set = (patch: Partial<ExploreFilters>) => {
    const q = new URLSearchParams();
    const next = { ...filters, ...patch };
    for (const [k, v] of Object.entries(next)) {
      const value = Array.isArray(v) ? v.join(',') : String(v);
      if (value && value !== 'all' && value !== 'relevance') q.set(k, value);
    }
    setAhead(q.toString() === at ? null : { q: q.toString(), filters: next });
    router.replace(`${path}${q.size ? `?${q.toString()}` : ''}`, { scroll: false });
  };
  const clear = () => {
    setAhead(null);
    router.replace(path, { scroll: false });
  };
  const count = LISTS.reduce((n, k) => n + filters[k].length, 0) + SINGLES.filter((k) => filters[k]).length;
  return { filters, set, clear, count };
}
type Filters = ReturnType<typeof useFilters>;

export function ExploreView() {
  const f = useFilters();
  const { filters, set, clear, count: narrowed } = f;
  const pages = useExplore(filters);
  const { data: facets } = useFacets();
  const { data: profile } = useProfile();
  const { data: me } = useMe();
  const wide = useMediaQuery('(min-width: 1120px)');
  const seenToo = filters.includeWatched ? filters.includeWatched === 'true' : me?.preferences.excludeWatchedByDefault === false;
  const count = pages.data && !pages.isPlaceholderData ? plural(pages.data.total, 'title') : null;
  const label = (k: (typeof LISTS)[number], key: string) => facets?.[k].find((x) => x.key === key)?.label ?? key;
  const chosen = [
    ...LISTS.flatMap((k) => filters[k].map((key) => ({ id: `${k}${key}`, text: label(k, key), off: () => set({ [k]: filters[k].filter((x) => x !== key) }) }))),
    ...(filters.yearFrom || filters.yearTo ? [{ id: 'years', text: filters.yearFrom && filters.yearTo ? `${filters.yearFrom} to ${filters.yearTo}` : filters.yearFrom ? `Since ${filters.yearFrom}` : `Until ${filters.yearTo}`, off: () => set({ yearFrom: '', yearTo: '' }) }] : []),
    ...(filters.runtimeMax ? [{ id: 'runtime', text: `Under ${filters.runtimeMax} min`, off: () => set({ runtimeMax: '' }) }] : []),
    ...(filters.minRating ? [{ id: 'rating', text: `${filters.minRating} or higher`, off: () => set({ minRating: '' }) }] : []),
  ];
  const hidden = profile?.exclusions.languages.filter((l) => !filters.languages.includes(l)) ?? [];
  return (
    <div className="page">
      <PageHeading title="Explore">{count ? `${count} ${narrowed ? 'match' : `from around the world${seenToo ? '' : ' that you have not seen'}`}` : 'Films and series from around the world'}</PageHeading>
      <div className="flex flex-wrap items-center gap-2 pb-6">
        <div className="lg:hidden">
          <BottomSheet title="Filters" detents={[0.88]} trigger={<Button variant="secondary" className="px-3.5!"><FilterIcon aria-hidden size={18} />Filters{narrowed > 0 && ` (${narrowed})`}</Button>}>
            <Panel {...f} facets={facets} seenToo={seenToo} />
            <div className="sticky bottom-0 mt-6 bg-(--surface-raised) py-3"><BottomSheetClose asChild><Button size="lg" className="w-full">Show {count ?? 'titles'}</Button></BottomSheetClose></div>
          </BottomSheet>
        </div>
        {wide ? <Segmented label="Type" value={filters.mediaType} options={TYPES} onChange={(mediaType) => set({ mediaType })} /> : <MorphSelect hideLabel label="Type" items={[...TYPES]} value={filters.mediaType} onValueChange={(mediaType) => set({ mediaType })} panelWidth={190} />}
        <MorphSelect hideLabel label="Sort by" align={wide ? 'end' : 'start'} className="lg:ml-auto" items={[...SORTS]} value={filters.sort} onValueChange={(sort) => set({ sort })} panelWidth={190} />
      </div>
      <div className="grid gap-10 lg:grid-cols-[15.5rem_minmax(0,1fr)]">
        <aside aria-label="Filters" className="hidden lg:block"><Panel {...f} facets={facets} seenToo={seenToo} /></aside>
        <div className="min-w-0">
          {chosen.length > 0 && (
            <ul className="mb-6 flex list-none flex-wrap items-center gap-2" aria-label="Active filters">
              {chosen.map((c) => (
                <li key={c.id}><button type="button" data-on="true" aria-label={`Remove ${c.text}`} onClick={c.off} className="glass press flex min-h-11 items-center gap-2 rounded-full px-4 text-[length:var(--text-sm)] font-medium md:min-h-9">{c.text}<CloseIcon aria-hidden size={14} weight="bold" /></button></li>
              ))}
              <li><button type="button" onClick={clear} className="min-h-11 rounded-control px-3 text-[length:var(--text-sm)] text-quiet hover:text-foreground md:min-h-9">Clear all</button></li>
            </ul>
          )}
          {hidden.length > 0 && (
            <p className="mb-6 text-[length:var(--text-sm)] text-quiet">{list(hidden.slice(0, 3).map(languageName))}{hidden.length > 3 && ` and ${hidden.length - 3} more languages`} {hidden.length === 1 ? 'is' : 'are'} hidden, as you asked. <Link className="link" href="/taste?tab=choices">Change this</Link></p>
          )}
          <TitleGrid
            pages={pages}
            media={(m) => m}
            empty={<EmptyState title="No titles match all of that" description="Every filter has to fit at once. Removing one usually brings plenty back." action={<Button onClick={clear}>Clear filters</Button>} />}
          />
        </div>
      </div>
    </div>
  );
}

function Panel({ filters, set, facets, seenToo }: Filters & { facets: ReturnType<typeof useFacets>['data']; seenToo: boolean }) {
  if (!facets) return <div role="status" aria-label="Loading filters" className="space-y-4">{Array.from({ length: 6 }, (_, i) => <Bone key={i} className="h-9" />)}</div>;
  const options = (xs: FacetDto[]) => xs.map((x) => ({ value: x.key, label: x.label }));
  // Chosen values lead, so one picked from deep in the list stays in view.
  const ordered = (xs: FacetDto[], on: string[]) => options([...xs].sort((a, b) => Number(on.includes(b.key)) - Number(on.includes(a.key))));
  const decades = [...facets.decades].sort((a, b) => Number(b.key) - Number(a.key));
  return (
    <div className="space-y-7">
      {([['genres', 'Genre', 10], ['countries', 'Country', 8], ['languages', 'Language', 8], ['traits', 'Storytelling', 8]] as const).map(([k, title, max]) => facets[k].length > 0 && (
        <Group key={k} title={title}><ChipGroup label={title} options={ordered(facets[k], filters[k])} value={filters[k]} onValueChange={(v) => set({ [k]: v })} maxVisible={max} /></Group>
      ))}
      <Group title="Decade">
        <One label="Decade" value={filters.yearFrom && filters.yearTo ? filters.yearFrom : ''} max={6} options={decades.map((d) => ({ value: d.key, label: d.label }))} onChange={(v) => set(v ? { yearFrom: v, yearTo: String(Number(v) + 9) } : { yearFrom: '', yearTo: '' })} />
      </Group>
      <Group title="Length"><One label="Length" value={filters.runtimeMax} options={['90', '120', '150'].map((v) => ({ value: v, label: `Under ${v} min` }))} onChange={(runtimeMax) => set({ runtimeMax })} /></Group>
      <Group title="Rating"><One label="Rating" value={filters.minRating} options={['6', '7', '8'].map((v) => ({ value: v, label: `${v} or higher` }))} onChange={(minRating) => set({ minRating })} /></Group>
      <Toggle visible label="Include what I have seen" checked={seenToo} onChange={(on) => set({ includeWatched: String(on) })} />
    </div>
  );
}
const Group = ({ title, children }: { title: string; children: ReactNode }) => <section><h2 className="mb-3 text-[length:var(--text-base)] tracking-normal">{title}</h2>{children}</section>;
/** One choice or none. */
const One = ({ label, value, options, onChange, max }: { label: string; value: string; options: { value: string; label: string }[]; onChange: (v: string) => void; max?: number }) => (
  <ChipGroup label={label} multiple={false} options={options} value={value ? [value] : []} onValueChange={(v) => onChange(v[0] ?? '')} {...(max && { maxVisible: max })} />
);
