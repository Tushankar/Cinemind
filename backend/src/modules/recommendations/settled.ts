import { FeedbackEvent, type FeedbackEventDoc } from '../feedback/model.js';
import { effectiveEvents } from '../taste-profile/learning/events.js';
import { toRawEvent } from '../taste-profile/service.js';
import { WatchHistory } from '../watch-history/model.js';

/**
 * Titles there is no point in suggesting: started, finished or rated, and those the viewer turned down.
 * "Not in the mood" passes with the day, so it is not among them.
 */
export async function settledTitles(userId: string, opts: { includeWatched?: boolean } = {}): Promise<Set<string>> {
  const [watched, events] = await Promise.all([
    opts.includeWatched ? [] : WatchHistory.find({ userId }).select('mediaId').lean(),
    FeedbackEvent.find({ userId, target: { $ne: null }, eventType: { $in: ['rejected', 'dislike', 'onboarding_seed', 'correction'] } }).lean<FeedbackEventDoc[]>(),
  ]);
  const out = new Set(watched.map((w) => String(w.mediaId)));
  const target = new Map(events.map((e) => [String(e._id), String(e.target!.mediaId)]));
  for (const e of effectiveEvents(events.map(toRawEvent))) {
    const passing = e.reasons?.some((r) => r === 'not_in_mood' || r === 'already_seen') ?? false;
    if (e.type === 'dislike' || e.liked === false || (e.type === 'rejected' && !passing)) out.add(target.get(e.id)!);
  }
  return out;
}
