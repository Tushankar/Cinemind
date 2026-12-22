import { Schema, model, type Types } from 'mongoose';
import type { MediaType } from '../../shared/contracts.js';

export type WatchStatus = 'completed' | 'in_progress' | 'abandoned' | 'rewatched';
export interface WatchHistoryDoc {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  mediaType: MediaType;
  mediaId: Types.ObjectId;
  status: WatchStatus;
  /** True when inferred from a rating rather than logged. Withdrawing the rating then removes it. */
  implied: boolean;
  /** False when all that is known is that it is "not for me". That is an opinion, not a claim to have watched it. */
  seen: boolean;
  progressPercent: number;
  watchCount: number;
  lastWatchedAt: Date;
  sessions: { finishedAt: Date; status: WatchStatus; progressPercent: number }[];
  latestRating: number | null;
  latestReaction: 'like' | 'dislike' | null;
}
const schema = new Schema<WatchHistoryDoc>(
  {
    userId: { type: Schema.Types.ObjectId, required: true },
    mediaType: { type: String, enum: ['movie', 'series'], required: true },
    mediaId: { type: Schema.Types.ObjectId, required: true },
    status: { type: String, required: true },
    implied: { type: Boolean, default: false },
    seen: { type: Boolean, default: true },
    progressPercent: { type: Number, default: 0 },
    watchCount: { type: Number, default: 0 },
    lastWatchedAt: { type: Date, required: true },
    sessions: [new Schema({ finishedAt: Date, status: String, progressPercent: Number }, { _id: false })],
    latestRating: { type: Number, default: null },
    latestReaction: { type: String, default: null },
  },
  { timestamps: true, collection: 'watchHistory' },
);
schema.index({ userId: 1, mediaType: 1, mediaId: 1 }, { unique: true });
schema.index({ userId: 1, status: 1, lastWatchedAt: -1 });
/** Rows for titles that were watched, or taken to be. The others only carry an opinion. */
export const WATCHED = { $or: [{ implied: false }, { seen: { $ne: false } }] };
export const wasWatched = (h: Pick<WatchHistoryDoc, 'implied' | 'seen'>) => !h.implied || h.seen !== false;
export const WatchHistory = model<WatchHistoryDoc>('WatchHistory', schema);
