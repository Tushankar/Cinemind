import { Schema, model, type Types } from 'mongoose';
import type { MediaType, RecommendationDto } from '../../shared/contracts.js';
import type { Breakdown } from './engine/types.js';

export type Outcome = 'shown' | 'clicked' | 'saved' | 'liked' | 'disliked' | 'rejected' | 'ignored';
export type SlateSource = 'for_you' | 'assistant' | 'similar' | 'hidden_gems';
export interface SlateItem {
  rank: number;
  mediaType: MediaType;
  mediaId: Types.ObjectId;
  title: string;
  finalScore: number;
  scoreBreakdown: Breakdown;
  diversityPenalty: number;
  explorationBucket: string | null;
  confidence: RecommendationDto['confidence'];
  explanation: RecommendationDto['explanation'];
  outcome: Outcome;
}
export interface RecommendationHistoryDoc {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  source: SlateSource;
  conversationId: Types.ObjectId | null;
  /** Identifies equivalent requests, so revisiting a page reuses its slate instead of counting as another exposure. */
  requestKey: string;
  requestContext: Record<string, unknown>;
  diagnostics: { candidates: number; dropped: Record<string, number>; semantic: boolean; learnedRanker: boolean };
  profileVersion: number;
  scoringConfigVersion: string;
  items: SlateItem[];
  createdAt: Date;
}
const schema = new Schema<RecommendationHistoryDoc>(
  {
    userId: { type: Schema.Types.ObjectId, required: true },
    source: { type: String, required: true },
    conversationId: { type: Schema.Types.ObjectId, default: null },
    requestKey: { type: String, default: '' },
    requestContext: { type: Schema.Types.Mixed, default: () => ({}) },
    diagnostics: { type: Schema.Types.Mixed, default: () => ({}) },
    profileVersion: { type: Number, required: true },
    scoringConfigVersion: { type: String, required: true },
    items: [
      new Schema<SlateItem>(
        {
          rank: Number,
          mediaType: String,
          mediaId: Schema.Types.ObjectId,
          title: String,
          finalScore: Number,
          scoreBreakdown: Schema.Types.Mixed,
          diversityPenalty: Number,
          explorationBucket: { type: String, default: null },
          confidence: String,
          explanation: Schema.Types.Mixed,
          outcome: { type: String, default: 'shown' },
        },
        { _id: false },
      ),
    ],
  },
  { timestamps: { createdAt: true, updatedAt: false }, minimize: false, collection: 'recommendationHistory' },
);
schema.index({ userId: 1, createdAt: -1 });
schema.index({ userId: 1, 'items.mediaId': 1, createdAt: -1 });
export const RecommendationHistory = model<RecommendationHistoryDoc>('RecommendationHistory', schema);

export interface ModelConfigDoc {
  configKey: string;
  version: string;
  isActive: boolean;
  config: unknown;
  evaluationNotes: string;
  activatedAt: Date | null;
}
const configSchema = new Schema<ModelConfigDoc>(
  {
    configKey: { type: String, required: true },
    version: { type: String, required: true },
    isActive: { type: Boolean, default: false },
    config: { type: Schema.Types.Mixed, required: true },
    evaluationNotes: { type: String, default: '' },
    activatedAt: { type: Date, default: null },
  },
  { timestamps: true, minimize: false, collection: 'modelConfigurations' },
);
configSchema.index({ configKey: 1, version: 1 }, { unique: true });
configSchema.index({ configKey: 1, isActive: 1 });
export const ModelConfig = model<ModelConfigDoc>('ModelConfig', configSchema);
