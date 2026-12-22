'use client';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { FacetDto } from '@shared/contracts';
import { Button } from '@/components/arc/button/button';
import { SearchIcon } from '@/components/icons';
import { useDebounced } from '@/hooks/use-debounced';
import { plural, titleHref } from '@/lib/format';
import { useFacets, useFindTitles } from '@/lib/queries';
import { recentTitles } from '@/lib/session';
import { BesideArtwork, EmptyShelf } from '../media/artwork';
import { MediaCard } from '../media/media-card';
import { Poster } from '../media/poster';
import { Segmented } from '../ui/segmented';
import { ErrorState, PosterGridSkeleton } from '../ui/state';

const TYPES = [{ value: 'all', label: 'All' }, { value: 'movie', label: 'Films' }, { value: 'series', label: 'Series' }] as const;

export function SearchView() {
  const params = useSearchParams();
  const router = useRouter();
  const path = usePathname();
  const asked = params.get('q') ?? '';
  const type = params.get('type') ?? 'all';
  const [text, setText] = useState(asked);
  // A link to another search changes the address without remounting this page.
  const [seen, setSeen] = useState(asked);
  if (asked !== seen) {
    setSeen(asked);
    if (asked !== text.trim()) setText(asked);
  }
  const [submitted, setSubmitted] = useState('');
  const settled = useDebounced(text.trim(), 250);
  useEffect(() => {
    if (settled !== asked && settled === text.trim()) router.replace(`${path}${settled ? `?q=${encodeURIComponent(settled)}${type === 'all' ? '' : `&type=${type}`}` : ''}`, { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the address follows the settled text, not the other way round
  }, [settled]);
  const { q, live, data, stale, looking, error, retry } = useFindTitles(text, type, submitted);
  const setType = (t: string) => router.replace(`${path}?q=${encodeURIComponent(text.trim())}${t === 'all' ? '' : `&type=${t}`}`, { scroll: false });
  return (
    <div className="page pt-8 md:pt-12">
      <h1 className="sr-only">Search</h1>
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          setSubmitted(text.trim());
        }}
        className="relative max-w-[46rem]"
      >
        <SearchIcon aria-hidden size={22} className="absolute top-1/2 left-5 -translate-y-1/2 text-quiet" />
        <input type="search" autoFocus={!asked} aria-label="Search films, series and people" placeholder="A title or a person" autoComplete="off" enterKeyHint="search" maxLength={120} className="field h-14 rounded-full pl-13 text-[length:var(--text-lg)]" value={text} onChange={(e) => setText(e.target.value)} />
      </form>
      {q ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3 py-6">
            <p aria-live="polite" className="text-quiet">{!data || stale || (looking && !data.items.length) ? 'Searching' : `${plural(data.total, 'title')} for “${q}”${looking ? ', looking for more' : ''}`}</p>
            <Segmented label="Type" value={type} options={TYPES} onChange={setType} />
          </div>
          {data?.liveError && <p role="status" className="mb-6 rounded-panel bg-raised px-5 py-3 text-[length:var(--text-sm)] text-secondary">{data.liveError}</p>}
          {error && !data ? <ErrorState error={error} retry={retry} /> : !data || (looking && !stale && !data.items.length) ? <PosterGridSkeleton count={12} /> : (
            <div className={stale ? 'opacity-50 transition-opacity' : 'transition-opacity'}>
              <ul className="poster-grid list-none">{data.items.map((m, i) => <li key={m.id} className="min-w-0"><MediaCard media={m} index={i} priority={i < 6} /></li>)}</ul>
              {!stale && !data.items.length && <EmptyShelf title={`Nothing found for “${q}”`} description="Check the spelling, or try the title in its original language." />}
              {!stale && (!live || looking) && (
                <div className="grid justify-items-center gap-3 py-12 text-center">
                  <p className="text-secondary">Not what you meant? Rarer titles take a little longer to find.</p>
                  <Button variant="secondary" size="lg" loading={looking} onClick={() => setSubmitted(text.trim())}>Search every source</Button>
                </div>
              )}
            </div>
          )}
        </>
      ) : <Start />}
    </div>
  );
}

function Start() {
  const { data: facets } = useFacets();
  const [recent] = useState(recentTitles);
  return (
    <BesideArtwork from={30} className="pt-10">
      <div className="space-y-10">
        {recent.length > 0 && (
          <section>
            <h2 className="mb-4 text-[length:var(--text-xl)]">Recently opened</h2>
            <ul className="scroll-strip list-none gap-3 md:flex-nowrap!">
              {recent.slice(0, 10).map((t) => <li key={t.id} className="w-24"><Link href={titleHref(t)} aria-label={t.title} className="block rounded-poster"><Poster title={t.title} path={t.posterPath} mediaType={t.mediaType} sizes="96px" /></Link></li>)}
            </ul>
          </section>
        )}
        {facets && ([['Genres', 'genres', 12], ['Languages', 'languages', 14], ['Countries', 'countries', 14], ['Decades', 'decades', 8]] as const).map(([title, k, n]) => (
          <section key={k}>
            <h2 className="mb-4 text-[length:var(--text-xl)]">{title}</h2>
            <ul className="flex list-none flex-wrap gap-2.5">{facets[k].slice(0, n).map((f) => <li key={f.key}><Link href={browse(k, f)} className="glass press flex min-h-11 items-center rounded-full px-4 text-[length:var(--text-sm)] font-medium">{f.label}</Link></li>)}</ul>
          </section>
        ))}
        <Link href="/explore" className="link inline-flex min-h-11 items-center">All filters</Link>
      </div>
    </BesideArtwork>
  );
}
const browse = (k: string, f: FacetDto) => (k === 'decades' ? `/explore?yearFrom=${f.key}&yearTo=${Number(f.key) + 9}` : `/explore?${k}=${f.key}`);
