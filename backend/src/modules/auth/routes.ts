import { Router, type CookieOptions, type Response } from 'express';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { ACCESS_COOKIE, auth, limiter, ok, parse, REFRESH_COOKIE, requireAuth } from '../../middleware/index.js';
import { notFound } from '../../shared/errors.js';
import { toUserDto, User, type UserDoc } from '../users/model.js';
import * as service from './service.js';

const REFRESH_PATH = '/api/v1/auth';
const base = (): CookieOptions => ({ httpOnly: true, sameSite: 'lax', secure: env().NODE_ENV === 'production' });

function respond(res: Response, s: service.Session, status = 200): void {
  res.cookie(ACCESS_COOKIE, s.accessToken, { ...base(), path: '/', maxAge: env().ACCESS_TOKEN_TTL_MIN * 60_000 });
  if (s.refreshToken) {
    res.cookie(REFRESH_COOKIE, s.refreshToken, { ...base(), path: REFRESH_PATH, maxAge: env().REFRESH_TOKEN_TTL_DAYS * 86_400_000 });
  }
  // The access token is also returned for non-browser clients. The refresh token never leaves its cookie.
  ok(res, { user: toUserDto(s.user), accessToken: s.accessToken }, {}, status);
}

const email = z.string().trim().toLowerCase().pipe(z.email('Enter a valid email address').max(254));
const credentials = z.object({ email, password: z.string().min(1).max(200) });
const registration = z.object({
  email,
  // bcrypt reads only the first 72 bytes, so anything longer would be silently truncated.
  password: z
    .string()
    .min(10, 'Use at least 10 characters')
    .refine((p) => Buffer.byteLength(p) <= 72, 'Use at most 72 bytes'),
  displayName: z.string().trim().min(1).max(60),
  /** Guessed by the browser, so "where to watch" is right from the start. Settings can change it. */
  region: z.string().regex(/^[A-Z]{2}$/).optional(),
});
const profileUpdate = z
  .object({
    displayName: z.string().trim().min(1).max(60),
    region: z.string().regex(/^[A-Z]{2}$/),
    defaultLanguage: z.string().regex(/^[a-z]{2,3}$/),
    excludeWatchedByDefault: z.boolean(),
    defaultExploreRatio: z.number().min(0).max(0.5),
    onboardingStatus: z.enum(['in_progress', 'skipped']),
  })
  .partial()
  .strict();

const refreshCookie = (cookies: unknown) => (cookies as Record<string, string | undefined>)[REFRESH_COOKIE];

export const authRoutes = Router();
const strict = limiter(10);

authRoutes.post('/register', strict, async (req, res) => respond(res, await service.register(parse(registration, req.body)), 201));
authRoutes.post('/login', strict, async (req, res) => {
  const { email: address, password } = parse(credentials, req.body);
  respond(res, await service.login(address, password));
});
authRoutes.post('/refresh', limiter(60), async (req, res) => respond(res, await service.refresh(refreshCookie(req.cookies))));
authRoutes.post('/logout', async (req, res) => {
  await service.logout(refreshCookie(req.cookies));
  res.clearCookie(ACCESS_COOKIE, { ...base(), path: '/' });
  res.clearCookie(REFRESH_COOKIE, { ...base(), path: REFRESH_PATH });
  ok(res, { signedOut: true });
});
authRoutes.get('/me', requireAuth, async (_req, res) => {
  const user = await User.findById(auth(res).userId).lean<UserDoc>();
  if (!user) throw notFound('Account');
  ok(res, toUserDto(user));
});
authRoutes.patch('/me', requireAuth, async (req, res) => {
  const { displayName, onboardingStatus, ...preferences } = parse(profileUpdate, req.body);
  const set = {
    ...(displayName !== undefined && { displayName }),
    ...(onboardingStatus !== undefined && { onboardingStatus }),
    ...Object.fromEntries(Object.entries(preferences).map(([k, v]) => [`preferences.${k}`, v])),
  };
  const user = await User.findByIdAndUpdate(auth(res).userId, { $set: set }, { returnDocument: 'after', runValidators: true }).lean<UserDoc>();
  if (!user) throw notFound('Account');
  ok(res, toUserDto(user));
});
