'use client';
import Link from 'next/link';
import { useEffect, useState, ViewTransition, type ReactNode } from 'react';
import type { MediaDetailDto, MediaType } from '@shared/contracts';
import { Button } from '@/components/arc/button/button';
import { Dialog, DialogContent, DialogTrigger } from '@/components/arc/dialog/dialog';
import { EmptyState } from '@/components/arc/empty-state/empty-state';
import { GlassPane } from '@/components/glass/pane';
import { DownCaret, PlayIcon } from '@/components/icons';
import { DislikeGlyph, LikeGlyph, SaveGlyph, SeenGlyph, WatchingGlyph } from '@/components/motion/glyphs';
import { useTitleActions } from '@/lib/actions';
import { ApiError } from '@/lib/api';
import { cn } from '@/lib/cn';
import { countryName, date, inCountry, languageName, minutes, PACE, plural } from '@/lib/format';
import { useSimilar, useTitle } from '@/lib/queries';
import { rememberTitle } from '@/lib/session';
import { useUserState } from '@/lib/user-state';
import { LinkButton } from '../ui/link-button';
import { Bone, ErrorState } from '../ui/state';
import { Backdrop } from './backdrop';
import { MediaRow, RowSkeleton } from './media-row';
import { Poster } from './poster';
import { Choice } from './quick-actions';
import { Rate } from './rate';
import { Seasons } from './seasons';

export function TitleView({ mediaType, id }: { mediaType: MediaType; id: string }) {
  const { data, error, refetch } = useTitle(mediaType, id);
  useEffect(() => {
    if (!data) return;
    document.title = `${data.title}${data.year ? ` (${data.year})` : ''} | CineMind`;
    rememberTitle(data);
  }, [data]);
  if (error && !data) {
    if (!(error instanceof ApiError && error.status === 404)) return <ErrorState error={error} retry={() => void refetch()} />;
    return (
      <div role="alert" className="page py-10">
        <EmptyState title="This title is not here" description="It may have been removed, or the link is wrong." action={<LinkButton href="/discover">Go to Discover</LinkButton>} />
      </div>
    );
  }
  if (!data) return <TitleSkeleton id={id} />;
  return <Title media={data} />;
}

/**
 * Phones show the whole wide picture and let the poster overlap its lower edge, so the title, the rating and Save all fit
 * on the first screen. Larger screens fill the header with it. The skeleton shares this frame, so nothing jumps.
 */
const HERO = {
  picture: 'absolute inset-x-0 -top-(--header) -z-10 h-[calc(min(56.25vw,50vh)+var(--header))] md:h-[calc(100%+var(--header))]',
  frame: 'page grid grid-cols-1 gap-6 pb-8 md:grid-cols-[17rem_minmax(0,1fr)] md:gap-10',
  belowPicture: 'pt-[min(38vw,34vh)] md:pt-[min(30vh,16rem)]',
  noPicture: 'pt-8 md:pt-12',
};

function TitleSkeleton({ id }: { id: string }) {
  return (
    <div role="status" aria-label="Loading title" className="relative isolate">
      <div className={cn(HERO.picture, 'shimmer bg-surface')} />
      <div className={cn(HERO.frame, HERO.belowPicture)}>
        <ViewTransition name={`poster-${id}`}><Bone className="aspect-[2/3] w-24 rounded-poster md:w-full" /></ViewTransition>
        <div className="space-y-4 md:self-end"><Bone className="h-10 w-2/3" /><Bone className="h-4 w-1/3" /><Bone className="h-24 w-full max-w-[60ch]" /></div>
      </div>
    </div>
  );
}

function Title({ media }: { media: MediaDetailDto }) {
  const m = media;
  const s = m.series;
  const similar = useSimilar(m.mediaType, m.id);
  const years = s?.firstAirDate ? `${s.firstAirDate.slice(0, 4)}${s.lastAirDate && s.lastAirDate.slice(0, 4) !== s.firstAirDate.slice(0, 4) ? ` to ${s.lastAirDate.slice(0, 4)}` : ''}` : m.year;
  const line = [years, m.countries.map(countryName).join(', '), s ? s.numberOfSeasons && plural(s.numberOfSeasons, 'season') : minutes(m.runtimeMinutes)].filter(Boolean);
  const directors = m.crew.filter((c) => c.job === 'Director').map((c) => c.name);
  const makers = s?.creators.length ? s.creators : directors;
  return (
    <article>
      <div className="relative isolate">
        <div className={HERO.picture}><Backdrop path={m.backdropPath} priority /></div>
        <div className={cn(HERO.frame, m.backdropPath ? HERO.belowPicture : HERO.noPicture)}>
          <div className="hidden md:block">
            <ViewTransition name={`poster-${m.id}`}><Poster title={m.title} path={m.posterPath} mediaType={m.mediaType} priority sizes="272px" className="shadow-(--shadow-floating)" /></ViewTransition>
          </div>
          <div className="min-w-0 self-end">
            <div className="flex items-end gap-4">
              <div className="w-24 shrink-0 md:hidden">
                <Poster title={m.title} path={m.posterPath} mediaType={m.mediaType} priority sizes="96px" className="shadow-(--shadow-floating)" />
              </div>
              <div className="min-w-0">
                <h1 dir="auto" className="text-[length:var(--text-3xl)] leading-[1.1] md:text-[length:var(--text-5xl)] md:leading-[1.06]">{m.title}</h1>
                {m.originalTitle && m.originalTitle !== m.title && <p dir="auto" className="mt-1.5 text-secondary md:mt-2 md:text-[length:var(--text-lg)]">{m.originalTitle}</p>}
                <p className="mt-2 text-[length:var(--text-sm)] text-secondary md:mt-3 md:text-[length:var(--text-base)]">{line.join(', ')}</p>
              </div>
            </div>
            {m.genres.length > 0 && (
              <ul className="mt-4 flex list-none flex-wrap gap-2">
                {m.genres.map((g) => <li key={g.slug}><Link href={`/explore?genres=${g.slug}`} className="glass-host press flex min-h-11 items-center rounded-full px-4 text-[length:var(--text-sm)] text-foreground md:min-h-9"><GlassPane />{g.name}</Link></li>)}
              </ul>
            )}
            <Reactions media={m} />
          </div>
        </div>
      </div>

      <div className="page grid gap-x-16 gap-y-10 pt-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0 space-y-10">
          <section>
            {m.tagline && <p dir="auto" className="mb-3 text-[length:var(--text-xl)] leading-snug font-medium text-secondary">{m.tagline}</p>}
            <p dir="auto" className="max-w-[68ch] text-[length:var(--text-lg)] leading-relaxed">{m.overview || 'No plot summary is available for this title yet.'}</p>
            {m.trailerKey && <Trailer title={m.title} videoKey={m.trailerKey} />}
          </section>
          {s && s.seasons.length > 0 && <Seasons id={m.id} seasons={s.seasons} />}
          <Storytelling media={m} />
          {m.cast.length > 0 && (
            <Section title="Cast">
              <ul className="grid list-none gap-x-8 gap-y-3 sm:grid-cols-2">
                {m.cast.slice(0, 12).map((c) => (
                  <li key={`${c.name}${c.character}`} className="flex justify-between gap-4 border-b border-line-subtle pb-3 text-[length:var(--text-sm)]">
                    <Link href={`/search?q=${encodeURIComponent(c.name)}`} className="font-medium hover:text-accent">{c.name}</Link>
                    {c.character && <span className="text-right text-quiet">{c.character}</span>}
                  </li>
                ))}
              </ul>
            </Section>
          )}
          <Note media={m} />
        </div>
        <aside className="space-y-8 text-[length:var(--text-sm)]">
          <Ratings media={m} />
          <dl className="grid gap-4">
            {makers.length > 0 && <Fact name={s?.creators.length ? 'Created by' : 'Directed by'}>{makers.map((n, i) => <span key={n}>{i > 0 && ', '}<Link className="link" href={`/search?q=${encodeURIComponent(n)}`}>{n}</Link></span>)}</Fact>}
            {m.language && <Fact name="Original language"><Link className="link" href={`/explore?languages=${m.language}`}>{languageName(m.language)}</Link></Fact>}
            {m.pacing !== 'unknown' && <Fact name="Pace">{PACE[m.pacing]}</Fact>}
            {s ? <><Fact name="Status">{s.status ?? 'Unknown'}</Fact>{s.networks.length > 0 && <Fact name="Network">{s.networks.join(', ')}</Fact>}</> : m.releaseDate && <Fact name="Released">{date(m.releaseDate)}</Fact>}
            {m.collection && <Fact name="Part of">{m.collection}</Fact>}
          </dl>
          <WhereToWatch media={m} />
          <Sources media={m} />
        </aside>
      </div>

      <div className="mt-8">
        {similar.data ? similar.data.items.length > 0 && <MediaRow title={`More like ${m.title}`} items={similar.data.items.map((r) => r.media)} /> : similar.error ? null : <RowSkeleton />}
      </div>
    </article>
  );
}

function Reactions({ media }: { media: MediaDetailDto }) {
  const state = useUserState(media);
  const a = useTitleActions();
  const seen = state.watchStatus === 'completed' || state.watchStatus === 'rewatched';
  return (
    <div className="mt-6 space-y-5">
      <Rate media={media} size="lg" />
      <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
        <Choice on={state.reaction === 'like'} glyph={LikeGlyph} label="Liked it" onClick={() => void a.react(media, 'like')} />
        <Choice on={state.reaction === 'dislike'} glyph={DislikeGlyph} label="Not for me" onClick={() => void a.react(media, 'dislike')} />
        <Choice on={state.inWatchlist} glyph={SaveGlyph} label={state.inWatchlist ? 'Saved' : 'Save'} onClick={() => void a.save(media, !state.inWatchlist)} />
        <Choice on={seen} glyph={SeenGlyph} label={seen ? 'Watched' : 'Mark watched'} onClick={() => void (seen ? a.forget(media) : a.watched(media))} />
        {!seen && state.watchStatus !== 'abandoned' && <Choice className="col-span-2" on={state.watchStatus === 'in_progress'} glyph={WatchingGlyph} label={state.watchStatus === 'in_progress' ? 'I stopped watching' : 'Watching now'} onClick={() => void a.watched(media, state.watchStatus === 'in_progress' ? 'abandoned' : 'in_progress')} />}
      </div>
    </div>
  );
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section><h2 className="mb-4 text-[length:var(--text-xl)]">{title}</h2>{children}</section>;
}
const Fact = ({ name, children }: { name: string; children: ReactNode }) => <div><dt className="text-quiet">{name}</dt><dd className="mt-0.5">{children}</dd></div>;

/** Scores from different sources mean different things, so each keeps its own name and scale. */
function Ratings({ media: { ratings: r } }: { media: MediaDetailDto }) {
  const rows = [
    r.tmdb && { name: 'TMDB', score: r.tmdb.average.toFixed(1), of: 'out of 10', note: plural(r.tmdb.voteCount, 'vote') },
    r.imdb && { name: 'IMDb', score: r.imdb.average.toFixed(1), of: 'out of 10', note: plural(r.imdb.voteCount, 'vote') },
    r.rottenTomatoes?.criticsScore !== undefined && { name: 'Rotten Tomatoes', score: `${r.rottenTomatoes.criticsScore}%`, of: 'of critics', note: '' },
    r.metacritic?.score !== undefined && { name: 'Metacritic', score: String(r.metacritic.score), of: 'out of 100', note: '' },
  ].filter((x) => !!x);
  if (!rows.length) return null;
  return (
    <dl className="grid gap-3">
      {rows.map((x) => (
        <div key={x.name} className="flex items-baseline justify-between gap-4 border-b border-line-subtle pb-3">
          <dt className="text-quiet">{x.name}</dt>
          <dd className="text-right"><span className="text-[length:var(--text-lg)] font-semibold tabular-nums">{x.score}</span> <span className="text-quiet">{x.of}{x.note && `, ${x.note}`}</span></dd>
        </div>
      ))}
    </dl>
  );
}

function WhereToWatch({ media }: { media: MediaDetailDto }) {
  const here = media.watchProviders[0];
  if (!here || !(here.flatrate.length || here.rent.length || here.buy.length)) return null;
  return (
    <section>
      <h2 className="mb-3 text-[length:var(--text-lg)]">Where to watch in {inCountry(here.region)}</h2>
      <dl className="grid gap-3">
        {here.flatrate.length > 0 && <Fact name="Included with">{here.flatrate.join(', ')}</Fact>}
        {here.rent.length > 0 && <Fact name="Rent">{here.rent.join(', ')}</Fact>}
        {here.buy.length > 0 && <Fact name="Buy">{here.buy.join(', ')}</Fact>}
      </dl>
      <p className="mt-3 text-quiet">Viewing options by <a className="link" href="https://www.justwatch.com" target="_blank" rel="noreferrer">JustWatch</a>.</p>
    </section>
  );
}

function Sources({ media }: { media: MediaDetailDto }) {
  if (!media.sources.length) return null;
  const names = { tmdb: 'TMDB', wikimedia: 'Wikipedia and Wikidata' };
  return (
    <p className="text-quiet">
      Details from{' '}
      {media.sources.map((s, i) => <span key={s.name}>{i > 0 && ' and '}{s.url ? <a className="link" href={s.url} target="_blank" rel="noreferrer">{names[s.name]}</a> : names[s.name]}{s.name === 'wikimedia' && ` (${s.licence})`}</span>)}.
      {media.refreshing && ' Fetching more now.'}
    </p>
  );
}

/** Traits are safe to show. Themes and endings can give a story away, so they stay folded until asked for. */
function Storytelling({ media }: { media: MediaDetailDto }) {
  const known = media.storyTraits.filter((t) => t.confidence >= 0.3 && !['plot_twists', 'weak_ending', 'predictable_plot', 'excessive_filler'].includes(t.key)).slice(0, 6);
  const hidden = [...new Set([...media.themes, ...media.keywords])].slice(0, 18);
  if (!known.length && !hidden.length) return null;
  return (
    <Section title="How it tells its story">
      {known.length > 0 && (
        <ul className="grid max-w-[34rem] list-none gap-3">
          {known.map((t, i) => (
            <li key={t.key} className="grid grid-cols-[minmax(0,13rem)_minmax(0,1fr)] items-center gap-4 text-[length:var(--text-sm)]">
              <span>{t.label}</span>
              <span aria-hidden className="h-1.5 rounded-full bg-raised"><span className="bar-in block h-full rounded-full bg-secondary" style={{ width: `${Math.round(t.value * 100)}%`, '--i': i } as React.CSSProperties} /></span>
            </li>
          ))}
        </ul>
      )}
      {hidden.length > 0 && (
        <details className="group mt-5">
          <summary className="flex min-h-11 w-fit list-none items-center gap-2 rounded-control text-[length:var(--text-sm)] text-secondary hover:text-foreground"><DownCaret aria-hidden size={16} className="transition-transform group-open:rotate-180" />Show themes, which may include spoilers</summary>
          <p className="fade mt-2 max-w-[68ch] text-[length:var(--text-sm)] text-secondary">{hidden.join(', ')}</p>
        </details>
      )}
    </Section>
  );
}

function Trailer({ title, videoKey }: { title: string; videoKey: string }) {
  return (
    <Dialog>
      <DialogTrigger asChild><Button variant="secondary" size="lg" className="mt-6"><PlayIcon aria-hidden size={18} weight="fill" />Watch the trailer</Button></DialogTrigger>
      <DialogContent title={`${title}, trailer`} className="trailer-dialog" aria-describedby={undefined}>
        <iframe className="aspect-video w-full rounded-control" src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoKey)}?autoplay=1`} title={`${title} trailer`} allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen />
      </DialogContent>
    </Dialog>
  );
}

function Note({ media }: { media: MediaDetailDto }) {
  const { note } = useTitleActions();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Section title="What did you think?">
      <form
        className="max-w-[44rem]"
        onSubmit={(e) => {
          e.preventDefault();
          setBusy(true);
          void note(media, text.trim()).then((saved) => {
            setBusy(false);
            if (saved) setText('');
          });
        }}
      >
        <label htmlFor="note" className="text-secondary">In your own words. &ldquo;Loved the mystery, but the ending fell flat&rdquo; teaches more than a number can.</label>
        <textarea id="note" className="field mt-3 min-h-28" maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} />
        <Button className="mt-3" type="submit" variant="secondary" loading={busy} disabled={text.trim().length < 3}>Save note</Button>
      </form>
    </Section>
  );
}
