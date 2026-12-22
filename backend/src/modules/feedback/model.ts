import { Schema, model, type Types } from 'mongoose';
import { EVENT_TYPES, type EventType } from '../../shared/constants.js';
import type { MediaType } from '../../shared/contracts.js';
import type { ProfileEdits, TitleFeatures, TraitSentiment } from '../taste-profile/learning/types.js';

/** Append-only. Only `processing` and `extracted` are ever written after insert. */
export interface FeedbackEventDoc {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  idempotencyKey: string;
  eventType: EventType;
  target: { mediaType: MediaType; mediaId: Types.ObjectId } | null;
  payload: {
    rating?: number;
    liked?: boolean;
    progressPercent?: number;
    reasonCodes?: string[];
    text?: string;
    query?: string;
    preferenceEdits?: ProfileEdits;
    recommendationSetId?: string;
    correctedTo?: 'rating' | 'like' | 'dislike';
  };
  supersedesEventId: Types.ObjectId | null;
  /** The title as it was when learned from, so replays are reproducible after metadata changes. */
  features: TitleFeatures | null;
  extracted: { sentiments: TraitSentiment[]; extractorVersion: string } | null;
  processing: { state: 'pending' | 'processed'; processedAt: Date | null; appliedProfileVersion: number | null };
  occurredAt: Date;
  createdAt: Date;
}
const schema = new Schema<FeedbackEventDoc>(
  {
    userId: { type: Schema.Types.ObjectId, required: true },
    idempotencyKey: { type: String, required: true },
    eventType: { type: String, enum: EVENT_TYPES, required: true },
    target: {
      type: new Schema({ mediaType: String, mediaId: Schema.Types.ObjectId }, { _id: false }),
      default: null,
    },
    payload: { type: Schema.Types.Mixed, default: () => ({}) },
    supersedesEventId: { type: Schema.Types.ObjectId, default: null },
    features: { type: Schema.Types.Mixed, default: null },
    extracted: { type: Schema.Types.Mixed, default: null },
    processing: {
      type: new Schema(
        { state: { type: String, default: 'pending' }, processedAt: { type: Date, default: null }, appliedProfileVersion: { type: Number, default: null } },
        { _id: false },
      ),
      default: () => ({}),
    },
    occurredAt: { type: Date, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false }, minimize: false, collection: 'feedbackEvents' },
);
schema.index({ userId: 1, idempotencyKey: 1 }, { unique: true });
schema.index({ userId: 1, occurredAt: -1 });
schema.index({ userId: 1, 'target.mediaId': 1, eventType: 1 });
schema.index({ 'processing.state': 1, createdAt: 1 });
// An event can be corrected once; later corrections supersede the correction.
schema.index({ supersedesEventId: 1 }, { unique: true, partialFilterExpression: { supersedesEventId: { $type: 'objectId' } } });
export const FeedbackEvent = model<FeedbackEventDoc>('FeedbackEvent', schema);
