import type { EventType } from '../../../shared/constants.js';
import type { LearningEvent, ProfileEdits, TitleFeatures, TraitSentiment } from './types.js';
import type { RejectReason } from '../../../shared/constants.js';

/** The stored shape of an event, reduced to what learning needs. */
export interface RawEvent {
  id: string;
  eventType: EventType;
  occurredAt: number;
  supersedesEventId: string | null;
  payload: {
    rating?: number;
    liked?: boolean;
    progressPercent?: number;
    reasonCodes?: string[];
    preferenceEdits?: ProfileEdits;
    /** For corrections: what the superseded event now stands for. Absent means "retracted". */
    correctedTo?: 'rating' | 'like' | 'dislike';
  };
  features?: TitleFeatures;
  sentiments?: TraitSentiment[];
}

/**
 * Resolves corrections. A superseded event is dropped and its correction stands in its place, dated when
 * the correction was made.
 */
export function effectiveEvents(events: RawEvent[]): LearningEvent[] {
  const superseded = new Set(events.map((e) => e.supersedesEventId).filter((x): x is string => x !== null));
  const out: LearningEvent[] = [];
  for (const e of events) {
    if (superseded.has(e.id)) continue;
    const type = e.eventType === 'correction' ? e.payload.correctedTo : e.eventType;
    if (!type) continue;
    out.push({
      id: e.id,
      type,
      occurredAt: e.occurredAt,
      ...(e.payload.rating !== undefined && { rating: e.payload.rating }),
      ...(e.payload.liked !== undefined && { liked: e.payload.liked }),
      ...(e.payload.progressPercent !== undefined && { progressPercent: e.payload.progressPercent }),
      ...(e.payload.reasonCodes && { reasons: e.payload.reasonCodes as RejectReason[] }),
      ...(e.payload.preferenceEdits && { edits: e.payload.preferenceEdits }),
      ...(e.features && { features: e.features }),
      ...(e.sentiments && { sentiments: e.sentiments }),
    });
  }
  return out;
}
