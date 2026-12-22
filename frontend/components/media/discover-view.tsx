'use client';
import Image from 'next/image';
import Link from 'next/link';
import { useState } from 'react';
import type { MediaCardDto } from '@shared/contracts';
import { PhotoStrip } from '@/components/motion/photo-strip';
import { countryName, languageName, minutes, titleHref } from '@/lib/format';
import { useDiscover, useFacets } from '@/lib/queries';
import { LinkButton } from '../ui/link-button';
import { Bone, ErrorState, PageHeading } from '../ui/state';
import { MediaRow, Row, RowSkeleton } from './media-row';
import { SaveButton } from './save-button';

const STILLS = 5;

export function DiscoverView() {
  const { data, error, refetch } = useDiscover();
  const [today] = useState(() => Math.floor(Date.now() / 86_400_000));
  const heading = <PageHeading title="Discover">Five films to step into, changed every day.</PageHeading>;
  if (error && !data) return <div className="page">{heading}<ErrorState error={error} retry={() => void refetch()} /></div>;
  if (!data) {
    return (
      <>
        <div className="page">{heading}<div role="status" aria-label="Loading"><Bone className="strip rounded-surface" /></div></div>
        <RowSkeleton />
        <RowSkeleton />
      </>
    );
  }
  // Only titles with artwork wide enough to lead a page, turned over once a day.
  const wide = data.flatMap((s) => (s.id === 'spotlight' || s.id === 'acclaimed' ? s.items : [])).filter((m, i, all) => m.backdropPath && m.overview && all.findIndex((x) => x.id === m.id) === i);
  const from = (today * STILLS) % Math.max(1, wide.length);
  const stills = [...wide.slice(from), ...wide.slice(0, from)].slice(0, STILLS);
  return (
    <>
      <div className="page">
        {heading}
        {stills.length > 0 && <PhotoStrip label="Today's five" items={stills.map((m, i) => ({ id: m.id, label: m.title, still: <Still path={m.backdropPath!} first={i === 0} />, body: <Feature media={m} /> }))} />}
      </div>
      <div className="pt-4">
        {data.map((s) => <MediaRow key={s.id} title={s.title} description={s.description} items={s.items} />)}
        <Browse />
      </div>
    </>
  );
}

const Still = ({ path, first }: { path: string; first: boolean }) => <Image fill alt="" src={`backdrop:${path}`} sizes="(min-width: 860px) 58rem, 100vw" preload={first} loading="eager" className="object-cover object-[50%_25%]" />;

function Feature({ media }: { media: MediaCardDto }) {
  const line = [media.year, media.countries.slice(0, 2).map(countryName).join(' and '), minutes(media.runtimeMinutes)].filter(Boolean).join(', ');
  return (
    <>
      <h2 dir="auto" className="line-clamp-2 text-[length:var(--text-3xl)] leading-[1.06] md:text-[length:var(--text-4xl)]">{media.title}</h2>
      <p className="mt-2 text-[length:var(--text-sm)] text-secondary">{line}</p>
      <p className="mt-2 line-clamp-2 max-w-[56ch] text-secondary max-md:text-[length:var(--text-sm)]">{media.overview}</p>
      <div className="mt-4 flex flex-wrap gap-2 md:mt-5 md:gap-3">
        <LinkButton href={titleHref(media)}>See details</LinkButton>
        <SaveButton media={media} size="md" />
      </div>
    </>
  );
}

function Browse() {
  const { data } = useFacets();
  if (!data) return null;
  const tiles = [
    { title: 'Browse by country', param: 'countries', items: data.countries, name: (k: string, label: string) => label || countryName(k) },
    { title: 'Browse by language', param: 'languages', items: data.languages, name: (k: string, label: string) => label || languageName(k) },
    { title: 'Browse by genre', param: 'genres', items: data.genres, name: (_k: string, label: string) => label },
  ];
  return (
    <>
      {tiles.map((t) => (
        <Row key={t.param} title={t.title}>
          {t.items.slice(0, 30).map((f) => (
            <li key={f.key} className="shrink-0 snap-start">
              <Link href={`/explore?${t.param}=${f.key}`} className="glass press flex h-16 min-w-32 flex-col justify-center rounded-surface px-5">
                <span className="text-[length:var(--text-sm)] font-medium">{t.name(f.key, f.label)}</span>
                <span className="text-[length:var(--text-xs)] text-quiet">{f.count.toLocaleString('en')} titles</span>
              </Link>
            </li>
          ))}
        </Row>
      ))}
    </>
  );
}
