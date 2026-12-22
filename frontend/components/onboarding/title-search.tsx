'use client';
import { useState } from 'react';
import type { MediaCardDto } from '@shared/contracts';
import { AddIcon, CheckIcon, SearchIcon } from '@/components/icons';
import { useDebounced } from '@/hooks/use-debounced';
import { cn } from '@/lib/cn';
import { useSearch } from '@/lib/queries';
import { facts } from '../media/media-card';
import { Poster } from '../media/poster';
import { Bone } from '../ui/state';

/** Finds a title the viewer already loves. Typing looks in the catalogue, and submitting asks outside sources too. */
export function TitleSearch({ chosen, onToggle }: { chosen: (id: string) => boolean; onToggle: (m: MediaCardDto) => void }) {
  const [text, setText] = useState('');
  const [submitted, setSubmitted] = useState('');
  const settled = useDebounced(text.trim(), 250);
  const live = submitted !== '' && submitted === text.trim();
  const q = live ? submitted : settled;
  const { data, isFetching, error } = useSearch(q, 'all', live);
  const open = q.length > 0 && text.trim().length > 0;
  return (
    <div>
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          setSubmitted(text.trim());
        }}
      >
        <label htmlFor="loved-search" className="mb-2 block text-[length:var(--text-sm)] font-medium">Add ones you already love</label>
        <div className="relative">
          <SearchIcon aria-hidden size={19} className="absolute top-1/2 left-4 -translate-y-1/2 text-quiet" />
          <input id="loved-search" type="search" className="field rounded-full pl-11" placeholder="A film or series, in any language" autoComplete="off" value={text} onChange={(e) => setText(e.target.value)} />
        </div>
      </form>
      {open && (
        <div aria-busy={isFetching} className="fade mt-3">
          {error ? (
            <p role="alert" className="text-[length:var(--text-sm)] text-secondary">{error.message}</p>
          ) : !data ? (
            <div className="grid gap-2" role="status" aria-label="Searching"><Bone className="h-16" /><Bone className="h-16" /></div>
          ) : (
            <>
              <ul className={cn('grid list-none gap-1 transition-opacity', isFetching && 'opacity-60')}>
                {data.items.slice(0, 5).map((m) => {
                  const on = chosen(m.id);
                  return (
                    <li key={m.id}>
                      <button type="button" aria-pressed={on} onClick={() => onToggle(m)} className="flex min-h-16 w-full items-center gap-3 rounded-control p-1.5 pr-3 text-left transition-colors hover:bg-raised">
                        <span className="w-10 shrink-0"><Poster title={m.title} path={m.posterPath} mediaType={m.mediaType} sizes="40px" /></span>
                        <span className="min-w-0 flex-1">
                          <span dir="auto" className="block truncate text-[length:var(--text-sm)] font-medium">{m.title}</span>
                          <span className="block truncate text-[length:var(--text-xs)] text-quiet">{facts(m)}</span>
                        </span>
                        <span aria-hidden className={cn('grid size-8 shrink-0 place-items-center rounded-full border transition-colors', on ? 'border-accent bg-accent text-accent-foreground' : 'border-line-strong text-secondary')}>{on ? <CheckIcon size={16} weight="bold" /> : <AddIcon size={16} weight="bold" />}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
              {data.items.length === 0 && <p className="text-[length:var(--text-sm)] text-secondary">{live ? `No title called “${q}” was found.` : `“${q}” is not in the catalogue yet.`}</p>}
              {data.liveError && <p className="mt-2 text-[length:var(--text-sm)] text-quiet">{data.liveError}</p>}
              {!live && <button type="button" onClick={() => setSubmitted(text.trim())} className="link mt-1 min-h-11 text-[length:var(--text-sm)] text-secondary">Not there? Look further afield</button>}
            </>
          )}
        </div>
      )}
    </div>
  );
}
