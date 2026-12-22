import { Schema, model, type Types } from 'mongoose';
import type { MemorySuggestionDto, TitleRef } from '../../shared/contracts.js';
import type { Intent } from './intent.js';

export interface StoredMessage {
  _id: Types.ObjectId;
  role: 'user' | 'assistant';
  content: string;
  intent: Intent | null;
  recommendationSetId: Types.ObjectId | null;
  basedOn: TitleRef[];
  suggestions: MemorySuggestionDto[];
  createdAt: Date;
}
export interface ConversationDoc {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  title: string;
  /** The running request. This, not the transcript, is what the model sees each turn. */
  activeIntent: Intent | null;
  messages: StoredMessage[];
  isArchived: boolean;
  updatedAt: Date;
}
const schema = new Schema<ConversationDoc>(
  {
    userId: { type: Schema.Types.ObjectId, required: true },
    title: { type: String, default: 'New conversation' },
    activeIntent: { type: Schema.Types.Mixed, default: null },
    messages: [
      new Schema<StoredMessage>({
        role: String,
        content: String,
        intent: { type: Schema.Types.Mixed, default: null },
        recommendationSetId: { type: Schema.Types.ObjectId, default: null },
        basedOn: { type: Schema.Types.Mixed, default: () => [] },
        suggestions: { type: Schema.Types.Mixed, default: () => [] },
        createdAt: { type: Date, default: () => new Date() },
      }),
    ],
    isArchived: { type: Boolean, default: false },
  },
  { timestamps: true, minimize: false, collection: 'conversations' },
);
schema.index({ userId: 1, updatedAt: -1 });
export const Conversation = model<ConversationDoc>('Conversation', schema);
