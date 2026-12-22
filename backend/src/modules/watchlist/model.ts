import { Schema, model, type Types } from 'mongoose';
import type { MediaType } from '../../shared/contracts.js';

export interface WatchlistDoc {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  mediaType: MediaType;
  mediaId: Types.ObjectId;
  priority: 'high' | 'normal' | 'low';
  source: 'manual' | 'assistant' | 'for_you';
  addedAt: Date;
}
const schema = new Schema<WatchlistDoc>(
  {
    userId: { type: Schema.Types.ObjectId, required: true },
    mediaType: { type: String, enum: ['movie', 'series'], required: true },
    mediaId: { type: Schema.Types.ObjectId, required: true },
    priority: { type: String, enum: ['high', 'normal', 'low'], default: 'normal' },
    source: { type: String, default: 'manual' },
    addedAt: { type: Date, default: () => new Date() },
  },
  { collection: 'watchlists' },
);
schema.index({ userId: 1, mediaType: 1, mediaId: 1 }, { unique: true });
schema.index({ userId: 1, addedAt: -1 });
export const Watchlist = model<WatchlistDoc>('Watchlist', schema);
