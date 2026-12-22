import { randomBytes, randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { jwtVerify, SignJWT } from 'jose';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { AppError } from '../../shared/errors.js';
import { sha256 } from '../../utils/misc.js';
import { User, type UserDoc } from '../users/model.js';
import type { GoogleIdentity } from './google.js';

const BCRYPT_COST = 12;
const MAX_SESSIONS = 10;
/** Two tabs can refresh at the same moment; within this window a repeat is a race, not theft. */
const REUSE_GRACE_MS = 10_000;
const ISSUER = 'cinemind';
const secret = () => new TextEncoder().encode(env().JWT_SECRET);

export interface Session {
  user: UserDoc;
  accessToken: string;
  /** Null when a concurrent request already rotated the cookie. */
  refreshToken: string | null;
}

const signAccess = (user: Pick<UserDoc, '_id' | 'role'>) =>
  new SignJWT({ role: user.role })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(String(user._id))
    .setIssuer(ISSUER)
    .setIssuedAt()
    .setExpirationTime(`${env().ACCESS_TOKEN_TTL_MIN}m`)
    .sign(secret());

export async function verifyAccess(token: string): Promise<{ userId: string; role: 'user' | 'admin' }> {
  try {
    const { payload } = await jwtVerify(token, secret(), { issuer: ISSUER, algorithms: ['HS256'] });
    return { userId: payload.sub!, role: payload.role === 'admin' ? 'admin' : 'user' };
  } catch {
    throw new AppError('UNAUTHORIZED', 'Your session has expired. Please sign in again.');
  }
}

async function issue(user: UserDoc, familyId: string = randomUUID()): Promise<Session> {
  const refreshToken = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + env().REFRESH_TOKEN_TTL_DAYS * 86_400_000);
  await User.updateOne({ _id: user._id }, { $pull: { refreshTokens: { expiresAt: { $lt: new Date() } } } });
  await User.updateOne(
    { _id: user._id },
    { $push: { refreshTokens: { $each: [{ tokenHash: sha256(refreshToken), familyId, expiresAt, usedAt: null }], $slice: -MAX_SESSIONS * 4 } } },
  );
  return { user, accessToken: await signAccess(user), refreshToken };
}

/** The first account becomes the owner. Later ones need registration to be open. */
async function roleForNewAccount(): Promise<UserDoc['role']> {
  if ((await User.countDocuments()) === 0) return 'admin';
  if (env().ALLOW_PUBLIC_REGISTRATION) return 'user';
  throw new AppError('FORBIDDEN', 'Registration is closed. This CineMind already has an owner.');
}

export async function register(input: { email: string; password: string; displayName: string; region?: string | undefined }): Promise<Session> {
  const role = await roleForNewAccount();
  const passwordHash = await bcrypt.hash(input.password, BCRYPT_COST);
  try {
    const { email, displayName, region } = input;
    const user = await User.create({ email, displayName, ...(region && { preferences: { region } }), passwordHash, role, lastLoginAt: new Date() });
    return await issue(user.toObject());
  } catch (err) {
    if ((err as { code?: number }).code !== 11000) throw err;
    if ((err as { keyPattern?: object }).keyPattern && 'role' in (err as { keyPattern: object }).keyPattern) {
      return register(input); // lost the race to be the first account; apply the normal rules
    }
    throw new AppError('CONFLICT', 'An account with this email already exists.');
  }
}

/** Compared against when the email is unknown, so response time does not reveal which emails exist. */
const DUMMY_HASH = bcrypt.hashSync(randomUUID(), BCRYPT_COST);

/** `link` is a Google account waiting for this password before it may open the same CineMind account. */
export async function login(email: string, password: string, link?: GoogleIdentity | null): Promise<Session> {
  const user = await User.findOne({ email }).select('+passwordHash').lean<UserDoc>();
  const ok = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !ok) throw new AppError('UNAUTHORIZED', 'Email or password is incorrect.');
  await User.updateOne({ _id: user._id }, { $set: { lastLoginAt: new Date(), ...(link?.email === user.email && { googleId: link.googleId }) } });
  return issue(user);
}

/**
 * Null means the email already belongs to an account with a password. Nobody proved that address when the account
 * was made, so joining the two silently would let whoever registered it first share the account with its real owner.
 */
export async function loginWithGoogle(who: GoogleIdentity, region?: string): Promise<Session | null> {
  const known = await User.findOneAndUpdate({ googleId: who.googleId }, { $set: { lastLoginAt: new Date() } }, { returnDocument: 'after' }).lean<UserDoc>();
  if (known) return issue(known);
  if (await User.exists({ email: who.email })) return null;
  const role = await roleForNewAccount();
  try {
    const user = await User.create({ ...who, ...(region && { preferences: { region } }), role, lastLoginAt: new Date() });
    return await issue(user.toObject());
  } catch (err) {
    if ((err as { code?: number }).code !== 11000) throw err;
    return loginWithGoogle(who, region); // someone else got there first; decide again with their account in place
  }
}

export async function refresh(token: string | undefined): Promise<Session> {
  const expired = new AppError('UNAUTHORIZED', 'Your session has expired. Please sign in again.');
  if (!token) throw expired;
  const tokenHash = sha256(token);
  const now = new Date();
  // Claiming the token is atomic, so of two simultaneous requests exactly one rotates it.
  const claimed = await User.findOneAndUpdate(
    { refreshTokens: { $elemMatch: { tokenHash, usedAt: null, expiresAt: { $gt: now } } } },
    { $set: { 'refreshTokens.$.usedAt': now } },
    { returnDocument: 'after' },
  )
    .select('+refreshTokens')
    .lean<UserDoc>();
  if (claimed) {
    return issue(claimed, claimed.refreshTokens.find((t) => t.tokenHash === tokenHash)!.familyId);
  }

  const owner = await User.findOne({ 'refreshTokens.tokenHash': tokenHash }).select('+refreshTokens').lean<UserDoc>();
  const used = owner?.refreshTokens.find((t) => t.tokenHash === tokenHash);
  if (!owner || !used?.usedAt) throw expired;
  if (now.getTime() - used.usedAt.getTime() < REUSE_GRACE_MS) {
    return { user: owner, accessToken: await signAccess(owner), refreshToken: null };
  }
  logger.warn({ userId: String(owner._id) }, 'Refresh token reuse detected; session family revoked');
  await User.updateOne({ _id: owner._id }, { $pull: { refreshTokens: { familyId: used.familyId } } });
  throw expired;
}

export async function logout(token: string | undefined): Promise<void> {
  if (!token) return;
  const tokenHash = sha256(token);
  const user = await User.findOne({ 'refreshTokens.tokenHash': tokenHash }).select('+refreshTokens').lean<UserDoc>();
  const familyId = user?.refreshTokens.find((t) => t.tokenHash === tokenHash)?.familyId;
  if (user && familyId) await User.updateOne({ _id: user._id }, { $pull: { refreshTokens: { familyId } } });
}
