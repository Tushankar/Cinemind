import { Schema, model, type Types } from 'mongoose';
import type { PreferenceGroup } from '../../shared/constants.js';
import type { Pacing } from '../../shared/contracts.js';
import { confidenceAt, emptyProfile } from './learning/engine.js';
import type { Change, ProfileState } from './learning/types.js';

interface StoredPreference {
  key: string;
  affinity: number;
  evidence: number;
  confidence: number;
  evidenceCount: number;
  lastUpdatedAt: Date;
  userLocked: boolean;
}
type GroupField =
  | 'genrePreferences'
  | 'storyTraitPreferences'
  | 'pacingPreferences'
  | 'formatPreferences'
  | 'endingPreferences'
  | 'countryPreferences'
  | 'languagePreferences'
  | 'peoplePreferences';
const FIELD: Record<PreferenceGroup, GroupField> = {
  genre: 'genrePreferences',
  trait: 'storyTraitPreferences',
  pacing: 'pacingPreferences',
  format: 'formatPreferences',
  ending: 'endingPreferences',
  country: 'countryPreferences',
  language: 'languagePreferences',
  person: 'peoplePreferences',
};
const GROUPS = Object.keys(FIELD) as PreferenceGroup[];

export interface Mood {
  text: string;
  pacing: Exclude<Pacing, 'unknown'> | null;
  setAt: Date;
  expiresAt: Date;
}
export type TasteProfileDoc = Record<GroupField, StoredPreference[]> & {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  version: number;
  runtimePreference: { mean: number | null; weight: number; lastUpdatedAt: Date; min: number | null; max: number | null };
  exclusions: ProfileState['exclusions'];
  hiddenGemAffinity: number;
  activeMood: Mood | null;
  stats: ProfileState['stats'];
  lastEventAt: Date;
};

const preference = new Schema<StoredPreference>(
  { key: String, affinity: Number, evidence: Number, confidence: Number, evidenceCount: Number, lastUpdatedAt: Date, userLocked: Boolean },
  { _id: false },
);
const schema = new Schema<TasteProfileDoc>(
  {
    userId: { type: Schema.Types.ObjectId, required: true },
    version: { type: Number, default: 0 },
    ...(Object.fromEntries(GROUPS.map((g) => [FIELD[g], [preference]])) as object),
    runtimePreference: { type: Schema.Types.Mixed },
    exclusions: { type: Schema.Types.Mixed },
    hiddenGemAffinity: { type: Number, default: 0 },
    activeMood: { type: Schema.Types.Mixed, default: null },
    stats: { type: Schema.Types.Mixed },
    lastEventAt: { type: Date },
  },
  { timestamps: true, minimize: false, collection: 'tasteProfiles' },
);
schema.index({ userId: 1 }, { unique: true });
export const TasteProfile = model<TasteProfileDoc>('TasteProfile', schema);

export function toState(doc: TasteProfileDoc | null): ProfileState {
  const state = emptyProfile();
  if (!doc) return state;
  for (const g of GROUPS) {
    for (const p of doc[FIELD[g]] ?? []) {
      state.preferences[g][p.key] = {
        affinity: p.affinity,
        evidence: p.evidence,
        evidenceCount: p.evidenceCount,
        lastUpdatedAt: p.lastUpdatedAt.getTime(),
        locked: p.userLocked,
      };
    }
  }
  if (doc.runtimePreference) state.runtime = { ...doc.runtimePreference, lastUpdatedAt: new Date(doc.runtimePreference.lastUpdatedAt).getTime() };
  if (doc.exclusions) state.exclusions = doc.exclusions;
  if (doc.stats) state.stats = doc.stats;
  state.hiddenGemAffinity = doc.hiddenGemAffinity ?? 0;
  state.lastEventAt = doc.lastEventAt?.getTime() ?? 0;
  return state;
}

export function fromState(state: ProfileState): Partial<TasteProfileDoc> {
  const groups = Object.fromEntries(
    GROUPS.map((g) => [
      FIELD[g],
      Object.entries(state.preferences[g]).map(([key, p]) => ({
        key,
        affinity: p.affinity,
        evidence: p.evidence,
        confidence: confidenceAt(p, p.lastUpdatedAt),
        evidenceCount: p.evidenceCount,
        lastUpdatedAt: new Date(p.lastUpdatedAt),
        userLocked: p.locked,
      })),
    ]),
  );
  return {
    ...groups,
    runtimePreference: { ...state.runtime, lastUpdatedAt: new Date(state.runtime.lastUpdatedAt) },
    exclusions: state.exclusions,
    hiddenGemAffinity: state.hiddenGemAffinity,
    stats: state.stats,
    lastEventAt: new Date(state.lastEventAt),
  };
}

export interface SnapshotDoc {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  version: number;
  triggerEventId: Types.ObjectId | null;
  triggerType: 'onboarding' | 'feedback' | 'correction' | 'manual_edit' | 'reprocessed';
  summary: string;
  changes: Change[];
  profile: Partial<TasteProfileDoc>;
  createdAt: Date;
}
const snapshotSchema = new Schema<SnapshotDoc>(
  {
    userId: { type: Schema.Types.ObjectId, required: true },
    version: { type: Number, required: true },
    triggerEventId: { type: Schema.Types.ObjectId, default: null },
    triggerType: { type: String, required: true },
    summary: { type: String, required: true },
    changes: { type: [Schema.Types.Mixed], default: [] } as never,
    profile: { type: Schema.Types.Mixed },
  },
  { timestamps: { createdAt: true, updatedAt: false }, minimize: false, collection: 'tasteProfileSnapshots' },
);
snapshotSchema.index({ userId: 1, version: -1 }, { unique: true });
export const TasteSnapshot = model<SnapshotDoc>('TasteSnapshot', snapshotSchema);
