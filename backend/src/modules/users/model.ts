import { Schema, model, type Types } from 'mongoose';
import type { UserDto } from '../../shared/contracts.js';

export interface RefreshToken {
  tokenHash: string;
  familyId: string;
  expiresAt: Date;
  /** Set once rotated. Presenting it again means the token was copied. */
  usedAt: Date | null;
}
export interface UserDoc {
  _id: Types.ObjectId;
  email: string;
  /** Missing for someone who has only ever signed in with Google. */
  passwordHash?: string;
  /** Google's permanent id for the account. Their email can change, this cannot. */
  googleId?: string;
  displayName: string;
  role: 'user' | 'admin';
  onboardingStatus: UserDto['onboardingStatus'];
  preferences: UserDto['preferences'];
  refreshTokens: RefreshToken[];
  lastLoginAt: Date | null;
}
const schema = new Schema<UserDoc>(
  {
    email: { type: String, required: true, lowercase: true, trim: true },
    passwordHash: { type: String, select: false },
    googleId: { type: String, select: false },
    displayName: { type: String, required: true },
    role: { type: String, enum: ['user', 'admin'], default: 'user' },
    onboardingStatus: { type: String, enum: ['not_started', 'in_progress', 'completed', 'skipped'], default: 'not_started' },
    preferences: {
      type: new Schema(
        {
          defaultLanguage: { type: String, default: 'en' },
          region: { type: String, default: 'US' },
          excludeWatchedByDefault: { type: Boolean, default: true },
          defaultExploreRatio: { type: Number, default: 0.15, min: 0, max: 0.5 },
        },
        { _id: false },
      ),
      default: () => ({}),
    },
    refreshTokens: {
      type: [new Schema<RefreshToken>({ tokenHash: String, familyId: String, expiresAt: Date, usedAt: { type: Date, default: null } }, { _id: false })],
      select: false,
      default: [],
    },
    lastLoginAt: { type: Date, default: null },
  },
  { timestamps: true, collection: 'users' },
);
schema.index({ email: 1 }, { unique: true });
schema.index({ googleId: 1 }, { unique: true, partialFilterExpression: { googleId: { $type: 'string' } } });
schema.index({ 'refreshTokens.tokenHash': 1 });
// Enforces a single owner even if two first registrations race.
schema.index({ role: 1 }, { unique: true, partialFilterExpression: { role: 'admin' }, name: 'single_owner' });
export const User = model<UserDoc>('User', schema);

export const toUserDto = (u: UserDoc): UserDto => ({
  id: String(u._id),
  email: u.email,
  displayName: u.displayName,
  role: u.role,
  onboardingStatus: u.onboardingStatus,
  preferences: {
    defaultLanguage: u.preferences.defaultLanguage,
    region: u.preferences.region,
    excludeWatchedByDefault: u.preferences.excludeWatchedByDefault,
    defaultExploreRatio: u.preferences.defaultExploreRatio,
  },
});
