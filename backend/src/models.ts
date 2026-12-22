import type { Model } from 'mongoose';
import { IngestionJob, LearningJob } from './jobs/runner.js';
import { Conversation } from './modules/ai-assistant/model.js';
import { Episode, Movie, Season, Series } from './modules/catalogue/models.js';
import { Embedding } from './modules/embeddings/store.js';
import { AiUsage } from './modules/embeddings/usage.js';
import { FeedbackEvent } from './modules/feedback/model.js';
import { ModelConfig, RecommendationHistory } from './modules/recommendations/model.js';
import { TasteProfile, TasteSnapshot } from './modules/taste-profile/model.js';
import { User } from './modules/users/model.js';
import { WatchHistory } from './modules/watch-history/model.js';
import { Watchlist } from './modules/watchlist/model.js';

export const ALL_MODELS = [
  User, Movie, Series, Season, Episode, Embedding, TasteProfile, TasteSnapshot, FeedbackEvent, WatchHistory, Watchlist,
  RecommendationHistory, Conversation, IngestionJob, LearningJob, ModelConfig, AiUsage,
] as unknown as Model<unknown>[];

/** Creates missing indexes. Never drops one: that stays a manual decision. */
export async function ensureIndexes(): Promise<void> {
  for (const model of ALL_MODELS) await model.createIndexes();
}
