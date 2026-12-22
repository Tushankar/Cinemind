import type { LearningEvent, LearningPolicy } from './types.js';

export const DEFAULT_POLICY: LearningPolicy = {
  baseRate: 0.22,
  maxStep: 0.45,
  halfLifeDays: 180,
  kappa: 2.8,
  // 1 - exp(-1.2 / 2.8) = 0.349, just under the 0.35 one-movie ceiling.
  perTitleEvidenceCap: 1.2,
  // Disliking one Korean film says little about Korean cinema; disliking a thriller says more about thrillers.
  attribution: { genre: 1, trait: 1, pacing: 0.8, format: 0.4, ending: 0.7, country: 0.4, language: 0.4, person: 0.8 },
};

export interface Signal {
  weight: number;
  polarity: number;
  /** Explicit opinions may pull an affinity in either direction. Implicit engagement may only reinforce. */
  explicit: boolean;
}

/** Symmetric around 5.5: 10 -> +1, 1 -> -1. */
export const ratingPolarity = (rating: number) => (rating - 5.5) / 4.5;

/** Whole-title signal for an event, or null when the event says nothing lasting about taste. */
export function signalFor(event: LearningEvent): Signal | null {
  switch (event.type) {
    case 'rating':
      return event.rating === undefined ? null : { weight: 1, polarity: ratingPolarity(event.rating), explicit: true };
    case 'like':
      return { weight: 0.8, polarity: 1, explicit: true };
    case 'dislike':
      return { weight: 0.8, polarity: -1, explicit: true };
    case 'onboarding_seed':
      return { weight: 0.65, polarity: event.liked === false ? -1 : 1, explicit: true };
    case 'rejected': {
      const reasons = event.reasons ?? [];
      // Tonight's mood and "I've seen it" are not dislikes.
      if (reasons.includes('not_in_mood') || reasons.includes('already_seen')) return null;
      return { weight: reasons.length ? 0.75 : 0.6, polarity: -0.8, explicit: true };
    }
    case 'saved':
      return { weight: 0.25, polarity: 0.5, explicit: false };
    case 'completed':
      return { weight: 0.2, polarity: 0.2, explicit: false };
    case 'abandoned': {
      const p = event.progressPercent;
      const deliberate = p !== undefined && p >= 15 && p <= 60;
      return { weight: 0.35, polarity: deliberate ? -0.45 : -0.35, explicit: false };
    }
    case 'rec_clicked':
      return { weight: 0.1, polarity: 0.3, explicit: false };
    case 'rec_ignored':
      return { weight: 0.03, polarity: -0.15, explicit: false };
    case 'written_feedback': // learned through its extracted sentiments only
    case 'explicit_preference_edit':
    case 'search_query':
    case 'unsaved':
      return null;
  }
}

export const WRITTEN_FEEDBACK_WEIGHT = 0.85;
