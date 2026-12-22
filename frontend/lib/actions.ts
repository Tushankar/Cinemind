'use client';
import { useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import type { FeedbackResultDto, MediaCardDto, UserStateDto } from '@shared/contracts';
import type { RejectReason } from '@shared/constants';
import { useToastStack } from '@/components/arc/toast-stack/toast-stack';
import { call, del, newKey, post } from './api';
import { taught } from './format';
import { setPassed, setState, stateOf } from './user-state';

type Title = Pick<MediaCardDto, 'id' | 'mediaType' | 'title' | 'user'>;
const target = (m: Title) => ({ mediaType: m.mediaType, mediaId: m.id });
const LEARNED_FROM = ['profile', 'learning', 'analytics', 'feedback', 'history', 'watchlist'];
/** Lists that leave out what has been answered. They are read again on the next visit, not while someone is using them. */
const SUGGESTED_IN = ['discover', 'explore', 'similar'];

/** Every way of reacting to a title. Each shows its effect at once, says what it taught, and can be undone. */
export function useTitleActions() {
  const qc = useQueryClient();
  const { toast } = useToastStack();

  return useMemo(() => {
    const settle = () => {
      for (const k of LEARNED_FROM) void qc.invalidateQueries({ queryKey: [k] });
      for (const k of SUGGESTED_IN) void qc.invalidateQueries({ queryKey: [k], refetchType: 'none' });
    };
    const failed = (err: unknown) => toast({ type: 'error', title: 'That was not saved', description: err instanceof Error ? err.message : 'Try again.' });

    async function act<T>(m: Title, change: Partial<UserStateDto>, send: () => Promise<T>, done?: (result: T, undo: (send: () => Promise<unknown>) => () => void) => void) {
      const before = stateOf(m);
      setState(m, change);
      try {
        const result = await send();
        settle();
        done?.(result, (reverse) => () => {
          setState(m, before);
          reverse().then(settle, (err: unknown) => {
            setState(m, { ...before, ...change });
            failed(err);
          });
        });
        return true;
      } catch (err) {
        setState(m, before);
        failed(err);
        return false;
      }
    }
    const feedback = (m: Title, body: object) => post<FeedbackResultDto>('/feedback', { idempotencyKey: newKey(), target: target(m), ...body });
    const path = (m: Title, kind: string) => `/feedback/${m.mediaType}/${m.id}/${kind}`;
    /** Sends a removed title's state again, in order: finishing a title also takes it off the watchlist, so that goes last. */
    async function restore(m: Title, was: UserStateDto) {
      const log = (status: 'completed' | 'in_progress' | 'abandoned') =>
        post('/history', { ...target(m), idempotencyKey: newKey(), status, ...(status !== 'completed' && was.progressPercent !== null && { progressPercent: was.progressPercent }) });
      if (was.watchStatus) await log(was.watchStatus === 'rewatched' ? 'completed' : was.watchStatus);
      if (was.watchStatus === 'rewatched') await log('completed');
      if (was.rating) await feedback(m, { eventType: 'rating', rating: was.rating });
      if (was.reaction) await feedback(m, { eventType: was.reaction });
      if (was.inWatchlist) await post('/watchlist', target(m));
    }

    return {
      rate(m: Title, rating: number) {
        const before = stateOf(m);
        if (!rating) return act(m, { rating: null }, () => del<FeedbackResultDto>(path(m, 'rating')), (_r, undo) =>
          toast({ type: 'info', title: 'Rating removed', ...(before.rating && { action: { label: 'Undo', onClick: undo(() => feedback(m, { eventType: 'rating', rating: before.rating })) } }) }),
        );
        return act(m, { rating, watchStatus: before.watchStatus ?? 'completed' }, () => feedback(m, { eventType: 'rating', rating }), (r, undo) =>
          toast({
            type: 'success',
            title: `You gave ${m.title} ${rating} out of 10`,
            description: taught(r.changes),
            action: { label: 'Undo', onClick: undo(() => (before.rating ? feedback(m, { eventType: 'rating', rating: before.rating }) : del(path(m, 'rating')))) },
          }),
        );
      },
      react(m: Title, reaction: 'like' | 'dislike') {
        const before = stateOf(m);
        if (before.reaction === reaction) return act(m, { reaction: null }, () => del<FeedbackResultDto>(path(m, 'reaction')), (_r, undo) =>
          toast({ type: 'info', title: 'Reaction removed', action: { label: 'Undo', onClick: undo(() => feedback(m, { eventType: reaction })) } }),
        );
        return act(m, { reaction, watchStatus: before.watchStatus ?? (reaction === 'like' ? 'completed' : null) }, () => feedback(m, { eventType: reaction }), (r, undo) =>
          toast({
            type: 'success',
            title: reaction === 'like' ? `You liked ${m.title}` : `${m.title} was not for you`,
            description: taught(r.changes),
            action: { label: 'Undo', onClick: undo(() => (before.reaction ? feedback(m, { eventType: before.reaction }) : del(path(m, 'reaction')))) },
          }),
        );
      },
      save(m: Title, saved: boolean, source: 'manual' | 'assistant' | 'for_you' = 'manual') {
        const add = () => post('/watchlist', { ...target(m), source });
        const remove = () => del(`/watchlist/${m.mediaType}/${m.id}`);
        return act(m, { inWatchlist: saved }, saved ? add : remove, (_r, undo) =>
          toast({ type: 'success', title: saved ? `Saved ${m.title}` : `Removed ${m.title}`, action: { label: 'Undo', onClick: undo(saved ? remove : add) } }),
        );
      },
      watched(m: Title, status: 'completed' | 'in_progress' | 'abandoned' = 'completed') {
        const words = { completed: `Marked ${m.title} as watched`, in_progress: `Watching ${m.title}`, abandoned: `Stopped watching ${m.title}` };
        return act(
          m,
          { watchStatus: status, ...(status === 'completed' && { inWatchlist: false }) },
          () => post('/history', { ...target(m), idempotencyKey: newKey(), status }),
          (_r, undo) => toast({ type: 'success', title: words[status], ...(status === 'completed' && { description: 'How was it? A rating teaches the most.' }), action: { label: 'Undo', onClick: undo(() => del(`/history/${m.mediaType}/${m.id}`)) } }),
        );
      },
      /** Takes the title out of the history, along with the rating and reaction that go with it. Undo puts all of it back. */
      forget(m: Title) {
        const before = stateOf(m);
        const lost = [before.rating && 'rating', before.reaction && 'reaction'].filter(Boolean).join(' and ');
        return act(m, { watchStatus: null, rating: null, reaction: null }, () => del(`/history/${m.mediaType}/${m.id}`), (_r, undo) =>
          toast({
            type: 'info',
            title: `Removed ${m.title} from your history`,
            ...(lost && { description: `Your ${lost} went with it.` }),
            action: { label: 'Undo', onClick: undo(() => restore(m, before)) },
          }),
        );
      },
      /** Hides a recommendation. A named reason teaches only what was named. */
      async pass(m: Title, reasonCodes: RejectReason[], offer?: { label: string; onClick: () => void }) {
        setPassed(m.id, true);
        try {
          const r = await feedback(m, { eventType: 'rejected', reasonCodes });
          settle();
          toast({
            type: 'success',
            title: `${m.title} is off your list`,
            description: taught(r.changes) || 'You will not see it here again for now.',
            action: offer ?? {
              label: 'Undo',
              onClick: () => {
                setPassed(m.id, false);
                del(path(m, 'rejected')).then(settle, failed);
              },
            },
          });
        } catch (err) {
          setPassed(m.id, false);
          failed(err);
        }
      },
      async note(m: Title, text: string) {
        try {
          await feedback(m, { eventType: 'written_feedback', text });
          toast({ type: 'success', title: 'Note saved', description: 'It is read for what you liked and disliked, then used in your picks.' });
          // The note is read by a background job, so what it taught shows up a little later.
          setTimeout(settle, 6_000);
          return true;
        } catch (err) {
          failed(err);
          return false;
        }
      },
      /** Opening a recommendation is a weak hint of interest. Losing one is not worth an error. */
      opened: (m: Title) => void call('/feedback', { method: 'POST', body: { idempotencyKey: `open:${m.id}:${new Date().toISOString().slice(0, 10)}`, target: target(m), eventType: 'rec_clicked' } }).catch(() => undefined),
    };
  }, [qc, toast]);
}
