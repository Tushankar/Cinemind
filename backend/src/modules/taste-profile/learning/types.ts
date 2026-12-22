import type { PreferenceGroup, EventType, RejectReason } from '../../../shared/constants.js';

/** Everything the learner needs to know about a title, frozen onto the event when it is processed. */
export interface TitleFeatures {
  mediaId: string;
  genres: string[];
  traits: { key: string; value: number; confidence: number }[];
  pacing: string | null;
  ending: string | null;
  runtimeMinutes: number | null;
  countries: string[];
  language: string | null;
  people: string[];
  formats: string[];
}

export interface TraitSentiment {
  group: PreferenceGroup;
  key: string;
  polarity: number;
  confidence: number;
}

export interface PreferenceEdit {
  group: PreferenceGroup;
  key: string;
  /** null clears the learned value back to neutral. */
  affinity?: number | null;
  locked?: boolean;
}

export interface ProfileEdits {
  set?: PreferenceEdit[];
  exclusions?: { genres?: string[]; languages?: string[]; countries?: string[] };
  runtime?: { min?: number | null; max?: number | null };
  hiddenGemAffinity?: number;
  origin?: 'onboarding' | 'manual';
}

/** An effective event: corrections already resolved to the value they now stand for. */
export interface LearningEvent {
  id: string;
  type: Exclude<EventType, 'correction'>;
  occurredAt: number;
  rating?: number;
  liked?: boolean;
  progressPercent?: number;
  reasons?: RejectReason[];
  sentiments?: TraitSentiment[];
  edits?: ProfileEdits;
  features?: TitleFeatures;
}

export interface Preference {
  affinity: number;
  /** Exponentially decayed evidence as of lastUpdatedAt. Confidence is derived from it. */
  evidence: number;
  evidenceCount: number;
  lastUpdatedAt: number;
  locked: boolean;
}

export interface ProfileState {
  preferences: Record<PreferenceGroup, Record<string, Preference>>;
  runtime: { mean: number | null; weight: number; lastUpdatedAt: number; min: number | null; max: number | null };
  exclusions: { genres: string[]; languages: string[]; countries: string[] };
  hiddenGemAffinity: number;
  stats: { ratings: number; likes: number; dislikes: number; completions: number; events: number };
  lastEventAt: number;
}

export interface Change {
  group: PreferenceGroup;
  key: string;
  affinityBefore: number;
  affinityAfter: number;
  confidenceBefore: number;
  confidenceAfter: number;
}

export interface LearningPolicy {
  baseRate: number;
  maxStep: number;
  halfLifeDays: number;
  kappa: number;
  /** Total evidence one title may contribute to any dimension, however many events it gets. */
  perTitleEvidenceCap: number;
  /** How strongly an opinion about a whole title is attributed to each kind of dimension. */
  attribution: Record<PreferenceGroup, number>;
}
