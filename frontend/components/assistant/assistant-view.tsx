'use client';
import { useQueryClient } from '@tanstack/react-query';
import { BorderBeam } from 'border-beam';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent, type ReactNode, type Ref } from 'react';
import type { AssistantMessageDto, ConversationDto, IntentDto, MemorySuggestionDto } from '@shared/contracts';
import { GENRES, STORY_TRAITS } from '@shared/constants';
import { BottomSheet } from '@/components/arc/bottom-sheet/bottom-sheet';
import { Button } from '@/components/arc/button/button';
import { EmptyState } from '@/components/arc/empty-state/empty-state';
import { HoldToConfirm } from '@/components/arc/hold-to-confirm/hold-to-confirm';
import { useToastStack } from '@/components/arc/toast-stack/toast-stack';
import { AddIcon, CheckIcon, DeleteIcon, HistoryIcon } from '@/components/icons';
import { SendGlyph } from '@/components/motion/glyphs';
import { Orb } from '@/components/motion/orb';
import { del, newKey, post } from '@/lib/api';
import { cn } from '@/lib/cn';
import { ago, inCountry, languageName, list, lower, PACE, titleHref } from '@/lib/format';
import { askAssistant, useConversation, useConversations, useEditProfile, useHealth, useProfile } from '@/lib/queries';
import { Picks } from '../media/pick';
import { Bone, ErrorState } from '../ui/state';

const STARTERS = ['A Korean thriller I will not see coming', 'Something quiet and beautiful, under two hours', 'A series like the last thing I loved', 'What do you know about my taste?'];

export function AssistantView() {
  const params = useSearchParams();
  const router = useRouter();
  const path = usePathname();
  const qc = useQueryClient();
  const id = params.get('c');
  const { data: health } = useHealth();
  const { data, error, refetch } = useConversation(id);
  const [pending, setPending] = useState<string | null>(null);
  const [failed, setFailed] = useState<{ text: string; reason: string } | null>(null);
  const question = useRef<HTMLParagraphElement>(null);
  const open = (c: string | null) => router.replace(c ? `${path}?c=${c}` : path, { scroll: false });
  const messages = id ? (data?.messages ?? []) : [];
  const count = messages.length;
  const asked = pending || failed ? -1 : messages.findLastIndex((m) => m.role === 'user');

  // The newest question goes to the top, so an answer is read from its first line.
  useEffect(() => {
    if (count || pending) question.current?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }, [count, pending, id]);

  const ask = async (text: string) => {
    setPending(text);
    setFailed(null);
    try {
      let target = id;
      if (!target) {
        const made = await post<ConversationDto>('/assistant/conversations');
        target = made.id;
        qc.setQueryData(['conversation', target], { ...made, messages: [] } satisfies ConversationDto);
      }
      const added = await askAssistant(target, text);
      qc.setQueryData<ConversationDto>(['conversation', target], (c) => c && { ...c, messages: [...c.messages, ...added] });
      void qc.invalidateQueries({ queryKey: ['conversations'] });
      if (target !== id) open(target);
    } catch (e) {
      setFailed({ text, reason: e instanceof Error ? e.message : 'Something went wrong.' });
    } finally {
      setPending(null);
    }
  };

  if (health && !health.providers.openai) {
    return <div className="page grid min-h-[70dvh] place-content-center"><EmptyState title="The assistant is switched off" description="It needs an OpenAI key in the server settings. Your picks, ratings and everything else work without it." /></div>;
  }
  return (
    <div className="page grid h-[calc(100dvh-var(--header)-var(--nav-bottom))] grid-rows-[minmax(0,1fr)] gap-10 lg:grid-cols-[15.5rem_minmax(0,1fr)]">
      <aside aria-label="Conversations" className="hidden min-h-0 flex-col gap-4 py-6 lg:flex"><Conversations current={id} open={open} /></aside>
      <section aria-label="Assistant" className="flex min-h-0 min-w-0 flex-col">
        <h1 className="sr-only">Assistant</h1>
        <div className="flex items-center justify-between gap-2 py-2 lg:hidden">
          <BottomSheet title="Conversations" detents={[0.7]} trigger={<Button variant="ghost" size="sm"><HistoryIcon aria-hidden size={18} />Earlier</Button>}><Conversations current={id} open={open} /></BottomSheet>
          {id && <Button variant="ghost" size="sm" onClick={() => open(null)}><AddIcon aria-hidden size={18} />New</Button>}
        </div>
        <div className="-mx-(--gutter) min-h-0 flex-1 overflow-y-auto px-(--gutter)">
          <div role="log" aria-live="polite" aria-busy={pending !== null} className="mx-auto flex min-h-full max-w-[50rem] flex-col gap-8 py-6">
            {id && error && !data ? <ErrorState error={error} retry={() => void refetch()} /> : id && !data ? (
              <div role="status" aria-label="Loading conversation" className="space-y-6"><Bone className="ml-auto h-12 w-2/3" /><Bone className="h-24 w-4/5" /></div>
            ) : count === 0 && !pending && !failed ? <Start ask={(t) => void ask(t)} /> : messages.map((m, i) => <Message key={m.id} m={m} at={i === asked ? question : undefined} />)}
            {pending && <><Said ref={question}>{pending}</Said><Thinking /></>}
            {failed && (
              <>
                <Said ref={question}>{failed.text}</Said>
                <div role="alert" className="flex flex-wrap items-center gap-4 text-secondary"><p>{failed.reason}</p><Button size="sm" variant="secondary" onClick={() => void ask(failed.text)}>Try again</Button></div>
              </>
            )}
          </div>
        </div>
        <Composer busy={pending !== null} ask={(t) => void ask(t)} />
      </section>
    </div>
  );
}

function Start({ ask }: { ask: (text: string) => void }) {
  return (
    <div className="my-auto">
      <h2 className="rise max-w-[20ch] text-[length:var(--text-3xl)] leading-tight md:text-[length:var(--text-4xl)]">What are you in the mood for?</h2>
      <p className="rise mt-3 max-w-[52ch] text-secondary" style={{ '--i': 1 } as React.CSSProperties}>Describe it however you like. Answers come from your catalogue and are ranked by what you have loved and disliked.</p>
      <ul className="mt-8 grid list-none gap-3 sm:grid-cols-2">
        {STARTERS.map((s, i) => <li key={s} className="rise" style={{ '--i': i + 2 } as React.CSSProperties}><button type="button" onClick={() => ask(s)} className="glass press min-h-16 w-full rounded-surface px-5 py-4 text-left">{s}</button></li>)}
      </ul>
    </div>
  );
}

const Said = ({ children, ref }: { children: ReactNode; ref?: Ref<HTMLParagraphElement> | undefined }) => <p ref={ref} dir="auto" className="rise ml-auto scroll-mt-6 max-w-[85%] glass rounded-[1.375rem] rounded-br-[6px] px-5 py-3 whitespace-pre-wrap">{children}</p>;
const Thinking = () => (
  <p role="status" className="fade flex items-center gap-3 text-secondary">
    <Orb state="searching" small />
    Matching that with what I know about you
  </p>
);

function Message({ m, at }: { m: AssistantMessageDto; at: Ref<HTMLParagraphElement> | undefined }) {
  if (m.role === 'user') return <Said ref={at}>{m.content}</Said>;
  return (
    <div className="space-y-6">
      <div className="max-w-[62ch]">
        <p dir="auto" className="text-[length:var(--text-lg)] leading-relaxed whitespace-pre-wrap">{m.content}</p>
        {m.intent && <Understood intent={m.intent} />}
        {m.basedOn.length > 0 && (
          <p className="mt-2 text-[length:var(--text-sm)] text-quiet">From what you said about {m.basedOn.map((t, i) => <span key={t.mediaId}>{i > 0 && (i === m.basedOn.length - 1 ? ' and ' : ', ')}<Link className="link" href={titleHref({ mediaType: t.mediaType, id: t.mediaId })}>{t.title}</Link></span>)}.</p>
        )}
      </div>
      {m.suggestions.length > 0 && <ul className="grid max-w-[62ch] list-none gap-2">{m.suggestions.map((s) => <Memory key={s.label} s={s} />)}</ul>}
      {m.recommendations.length > 0 && <Picks items={m.recommendations} />}
    </div>
  );
}

/** What the request was taken to mean, so a misreading is easy to spot and correct. */
function Understood({ intent: i }: { intent: IntentDto }) {
  const kinds = i.mediaTypes.length === 1 ? (i.mediaTypes[0] === 'movie' ? 'films' : 'series') : null;
  const genre = (g: string) => lower(GENRES[g] ?? g);
  const wanted = [
    kinds,
    ...i.genres.map(genre),
    ...i.languages.map((l) => `in ${languageName(l)}`),
    ...i.countries.map((c) => `from ${inCountry(c)}`),
    i.pacing && i.pacing !== 'unknown' && PACE[i.pacing]?.toLowerCase(),
    ...i.traits.map((t) => lower(STORY_TRAITS[t as keyof typeof STORY_TRAITS] ?? t)),
    i.yearFrom && i.yearTo ? `${i.yearFrom} to ${i.yearTo}` : i.yearFrom ? `since ${i.yearFrom}` : i.yearTo ? `until ${i.yearTo}` : null,
    i.runtimeMax && `under ${i.runtimeMax} minutes`,
    ...i.anchorTitles.slice(0, 2).map((t) => `like ${t}`),
  ].filter((x): x is string => typeof x === 'string');
  const without = [...i.excludeGenres.map(genre), ...i.excludeLanguages.map((l) => `titles in ${languageName(l)}`), ...i.excludeCountries.map((c) => `titles from ${inCountry(c)}`), ...i.avoidTraits.map((t) => lower(STORY_TRAITS[t as keyof typeof STORY_TRAITS] ?? t))];
  if (!wanted.length && !without.length) return null;
  return <p className="mt-2 text-[length:var(--text-sm)] text-quiet">{wanted.length > 0 && `Looked for: ${list(wanted.slice(0, 7))}. `}{without.length > 0 && `Left out: ${list(without.slice(0, 5))}.`}</p>;
}

/** Something lasting the viewer mentioned. It is only learned once they say so. */
function Memory({ s }: { s: MemorySuggestionDto }) {
  const edit = useEditProfile();
  const { data: profile } = useProfile();
  const qc = useQueryClient();
  const { toast } = useToastStack();
  const [state, setState] = useState<'offered' | 'saving' | 'kept' | 'dismissed'>('offered');
  if (state === 'dismissed') return null;
  const accept = async () => {
    setState('saving');
    try {
      if (s.kind === 'reaction') {
        await post('/feedback', { idempotencyKey: newKey(), target: { mediaType: s.target.mediaType, mediaId: s.target.mediaId }, eventType: s.reaction });
        for (const k of ['profile', 'learning', 'analytics', 'history']) void qc.invalidateQueries({ queryKey: [k] });
      } else if (s.kind === 'preference') await edit.mutateAsync({ set: [{ group: s.group, key: s.key, affinity: s.affinity }] });
      else await edit.mutateAsync({ exclusions: { [s.list]: [...new Set([...(profile?.exclusions[s.list] ?? []), s.key])] } });
      setState('kept');
    } catch (e) {
      setState('offered');
      toast({ type: 'error', title: 'That was not saved', description: e instanceof Error ? e.message : 'Try again.' });
    }
  };
  return (
    <li className="fade flex flex-wrap items-center justify-between gap-3 glass rounded-[1.375rem] py-3 pr-3 pl-5">
      <span>{s.label}</span>
      {state === 'kept' ? <span role="status" className="flex min-h-9 items-center gap-2 px-2 text-[length:var(--text-sm)] font-medium text-accent"><CheckIcon aria-hidden size={17} weight="bold" />Remembered</span> : (
        <span className="flex gap-2"><Button size="sm" variant="ghost" onClick={() => setState('dismissed')}>No</Button><Button size="sm" loading={state === 'saving'} onClick={() => void accept()}>Remember</Button></span>
      )}
    </li>
  );
}

function Composer({ busy, ask }: { busy: boolean; ask: (text: string) => void }) {
  const [text, setText] = useState('');
  const send = (e?: FormEvent) => {
    e?.preventDefault();
    const t = text.trim();
    if (!t || busy) return;
    setText('');
    ask(t);
  };
  return (
    <form onSubmit={send} className="mx-auto w-full max-w-[50rem] shrink-0 pt-2 pb-4">
      <BorderBeam size="line" colorVariant="gold" theme="dark" staticColors active={busy} borderRadius={28}>
      <div className="flex items-end gap-2 glass rounded-[1.75rem] p-2 focus-within:[--rim-dim:var(--rim-amber-far)] focus-within:[--rim-far:var(--rim-amber)] focus-within:[--rim-lit:var(--rim-amber)]">
        <label htmlFor="ask" className="sr-only">Message</label>
        <textarea
          id="ask"
          rows={1}
          maxLength={1000}
          value={text}
          placeholder="Describe what you want to watch"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            // Enter also confirms a word while typing Japanese, Korean or Chinese.
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) send(e);
          }}
          className="field-sizing-content max-h-40 min-h-11 flex-1 resize-none bg-transparent px-4 py-2.5 outline-none placeholder:text-quiet"
        />
        <Button type="submit" iconOnly aria-label="Send" className="overflow-hidden" disabled={busy || !text.trim()}><SendGlyph sending={busy} /></Button>
      </div>
      </BorderBeam>
    </form>
  );
}

function Conversations({ current, open }: { current: string | null; open: (id: string | null) => void }) {
  const { data, error } = useConversations();
  const qc = useQueryClient();
  const { toast } = useToastStack();
  const [leaving, setLeaving] = useState<string | null>(null);
  const remove = async (id: string) => {
    try {
      await del(`/assistant/conversations/${id}`);
      if (id === current) open(null);
      void qc.invalidateQueries({ queryKey: ['conversations'] });
    } catch (e) {
      toast({ type: 'error', title: 'That was not deleted', description: e instanceof Error ? e.message : 'Try again.' });
    }
  };
  const kept = data?.filter((c) => c.title) ?? [];
  return (
    <>
      <Button variant="secondary" onClick={() => open(null)}><AddIcon aria-hidden size={18} />New conversation</Button>
      {error ? <p className="text-[length:var(--text-sm)] text-quiet">{error.message}</p> : !data ? <Bone className="h-32" /> : (
        <ul className="-mx-2 mt-3 min-h-0 flex-1 list-none overflow-y-auto px-2 lg:mt-0">
          {kept.map((c) => leaving === c.id ? (
            <li key={c.id} className="fade flex min-h-15 items-center gap-1" onKeyDown={(e) => e.key === 'Escape' && setLeaving(null)}>
              <HoldToConfirm autoFocus tone="danger" label="Hold to delete" confirmedLabel="Deleted" duration={900} onConfirm={() => void remove(c.id)} />
              <Button size="sm" variant="ghost" onClick={() => setLeaving(null)}>Keep</Button>
            </li>
          ) : (
            <li key={c.id} className="group relative">
              <button type="button" aria-current={c.id === current ? 'true' : undefined} onClick={() => open(c.id)} className={cn('w-full rounded-2xl py-2.5 pr-11 pl-3.5 text-left transition-colors hover:bg-(--glass-tint)', c.id === current && 'glass')}>
                <span dir="auto" className="block truncate text-[length:var(--text-sm)] font-medium">{c.title}</span>
                <span className="text-[length:var(--text-xs)] text-quiet">{ago(c.updatedAt)}</span>
              </button>
              <button type="button" aria-label={`Delete “${c.title}”`} onClick={() => setLeaving(c.id)} className="absolute top-1/2 right-0 grid size-11 -translate-y-1/2 place-items-center rounded-full text-quiet hover:text-danger focus-visible:opacity-100 lg:opacity-0 lg:group-hover:opacity-100"><DeleteIcon aria-hidden size={18} /></button>
            </li>
          ))}
          {!kept.length && <li className="px-3 text-[length:var(--text-sm)] text-quiet">Conversations you start are kept here.</li>}
        </ul>
      )}
    </>
  );
}
