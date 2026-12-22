import type { UserStateDto } from '../../shared/contracts.js';
import { wasWatched, WatchHistory, type WatchHistoryDoc } from '../watch-history/model.js';
import { Watchlist } from '../watchlist/model.js';

export const emptyUserState = (): UserStateDto => ({ inWatchlist: false, watchStatus: null, progressPercent: null, rating: null, reaction: null });

export async function userStates(userId: string, mediaIds: string[]): Promise<Map<string, UserStateDto>> {
  const [history, saved] = await Promise.all([
    WatchHistory.find({ userId, mediaId: { $in: mediaIds } }).lean<WatchHistoryDoc[]>(),
    Watchlist.find({ userId, mediaId: { $in: mediaIds } }).select('mediaId').lean(),
  ]);
  const out = new Map(mediaIds.map((id) => [id, emptyUserState()]));
  for (const h of history) {
    Object.assign(out.get(String(h.mediaId))!, {
      watchStatus: wasWatched(h) ? h.status : null,
      progressPercent: wasWatched(h) ? h.progressPercent : null,
      rating: h.latestRating,
      reaction: h.latestReaction,
    } satisfies Partial<UserStateDto>);
  }
  for (const s of saved) out.get(String(s.mediaId))!.inWatchlist = true;
  return out;
}
