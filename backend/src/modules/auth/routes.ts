import { Router, type CookieOptions, type Response } from 'express';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { ACCESS_COOKIE, auth, limiter, ok, parse, REFRESH_COOKIE, requireAuth } from '../../middleware/index.js';
import { logger } from '../../config/logger.js';
import { AppError, notFound } from '../../shared/errors.js';
import { toUserDto, User, type UserDoc } from '../users/model.js';
import { googleEnabled, identify, readFlow, readLink, sealLink, startGoogle } from './google.js';
import * as service from './service.js';

const REFRESH_PATH = '/api/v1/auth';
const base = (): CookieOptions => ({ httpOnly: true, sameSite: 'lax', secure: env().NODE_ENV === 'production' });

const GOOGLE_PATH = '/api/v1/auth/google';
const GOOGLE_COOKIE = 'cinemind_google';
const LINK_COOKIE = 'cinemind_google_link';
const LINK_PATH = '/api/v1/auth/login';
const TEN_MINUTES = 600_000;

function setSession(res: Response, s: service.Session): void {
  res.cookie(ACCESS_COOKIE, s.accessToken, { ...base(), path: '/', maxAge: env().ACCESS_TOKEN_TTL_MIN * 60_000 });
  if (s.refreshToken) {
    res.cookie(REFRESH_COOKIE, s.refreshToken, { ...base(), path: REFRESH_PATH, maxAge: env().REFRESH_TOKEN_TTL_DAYS * 86_400_000 });
  }
}
function respond(res: Response, s: service.Session, status = 200): void {
  setSession(res, s);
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

const readCookie = (cookies: unknown, name: string) => (cookies as Record<string, string | undefined>)[name];
const refreshCookie = (cookies: unknown) => readCookie(cookies, REFRESH_COOKIE);
/** Only a path on this site. Anything else could send someone elsewhere after signing in. */
const sitePath = z.string().max(500).regex(/^\/(?![/\\])/);
const googleStart = z.object({ next: sitePath.optional().catch(undefined), region: registration.shape.region.catch(undefined) });
const googleReturn = z.object({ code: z.string().min(1).max(2000), state: z.string().min(1).max(200) });

export const authRoutes = Router();
const strict = limiter(10);

authRoutes.post('/register', strict, async (req, res) => respond(res, await service.register(parse(registration, req.body)), 201));
authRoutes.post('/login', strict, async (req, res) => {
  const { email: address, password } = parse(credentials, req.body);
  const link = await readLink(readCookie(req.cookies, LINK_COOKIE));
  const session = await service.login(address, password, link);
  if (link) res.clearCookie(LINK_COOKIE, { ...base(), path: LINK_PATH });
  respond(res, session);
});

authRoutes.get('/options', (_req, res) => ok(res, { google: googleEnabled() }));
authRoutes.get('/google', limiter(30), async (req, res) => {
  const { url, flow } = await startGoogle(parse(googleStart, req.query));
  res.cookie(GOOGLE_COOKIE, flow, { ...base(), path: GOOGLE_PATH, maxAge: TEN_MINUTES });
  res.redirect(303, url);
});
/** Google sends the browser back here, so every outcome is a page rather than JSON. */
authRoutes.get('/google/callback', limiter(30), async (req, res) => {
  const flow = await readFlow(readCookie(req.cookies, GOOGLE_COOKIE));
  res.clearCookie(GOOGLE_COOKIE, { ...base(), path: GOOGLE_PATH });
  const go = (path: string) => res.redirect(303, `${env().WEB_ORIGIN[0]}${path}`);
  const back = (reason: string) => go(`/login?${new URLSearchParams({ google: reason, ...(flow?.next && { next: flow.next }) }).toString()}`);
  if (req.query.error === 'access_denied') return back('cancelled');
  const answer = googleReturn.safeParse(req.query);
  if (!flow || !answer.success || answer.data.state !== flow.state) return back('expired');
  try {
    const who = await identify(answer.data.code, flow);
    const session = await service.loginWithGoogle(who, flow.region);
    if (!session) {
      res.cookie(LINK_COOKIE, await sealLink(who), { ...base(), path: LINK_PATH, maxAge: TEN_MINUTES });
      return back('link');
    }
    setSession(res, session);
    go(session.user.onboardingStatus === 'not_started' ? '/onboarding' : (flow.next ?? '/for-you'));
  } catch (err) {
    if (err instanceof AppError && err.code === 'FORBIDDEN') return back('closed');
    logger.warn({ reason: err instanceof Error ? err.message : 'unknown', requestId: res.locals.requestId }, 'Google sign-in failed');
    back('failed');
  }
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
