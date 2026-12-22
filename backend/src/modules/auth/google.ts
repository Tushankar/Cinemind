import { randomBytes } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify, SignJWT, type JWTPayload } from 'jose';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { AppError } from '../../shared/errors.js';
import { sha256 } from '../../utils/misc.js';

/**
 * Sign-in with Google: the authorization code flow with PKCE, run entirely by this server.
 * The browser only follows links, so no Google script is loaded and no Google token ever reaches the page.
 */
export const GOOGLE_CALLBACK = '/api/v1/auth/google/callback';
const FLOW_TTL = '10m';
const random = () => randomBytes(32).toString('base64url');

export interface GoogleIdentity {
  googleId: string;
  email: string;
  displayName: string;
}
interface Flow {
  state: string;
  nonce: string;
  verifier: string;
  next?: string | undefined;
  region?: string | undefined;
}

export const googleEnabled = () => Boolean(env().GOOGLE_CLIENT_ID && env().GOOGLE_CLIENT_SECRET);
function client(): { id: string; secret: string; redirectUri: string } {
  const { GOOGLE_CLIENT_ID: id, GOOGLE_CLIENT_SECRET: secret, WEB_ORIGIN } = env();
  if (!id || !secret) throw new AppError('PROVIDER_KEY_MISSING', 'Google sign-in is not set up.');
  return { id, secret, redirectUri: `${WEB_ORIGIN[0]}${GOOGLE_CALLBACK}` };
}

/** The issuer names the purpose, so none of these can ever pass as an access token or as each other. */
const key = () => new TextEncoder().encode(env().JWT_SECRET);
const seal = (purpose: string, data: object) =>
  new SignJWT(data as JWTPayload).setProtectedHeader({ alg: 'HS256' }).setIssuer(`cinemind:${purpose}`).setIssuedAt().setExpirationTime(FLOW_TTL).sign(key());
async function unseal<T>(purpose: string, token: string | undefined): Promise<T | null> {
  if (!token) return null;
  try {
    return (await jwtVerify(token, key(), { issuer: `cinemind:${purpose}`, algorithms: ['HS256'] })).payload as T;
  } catch {
    return null;
  }
}

/** Remembers a Google account that matched an existing email, until its owner proves it with their password. */
export const sealLink = (who: GoogleIdentity) => seal('google-link', who);
export const readLink = (token: string | undefined) => unseal<GoogleIdentity>('google-link', token);

export async function startGoogle(to: Pick<Flow, 'next' | 'region'>): Promise<{ url: string; flow: string }> {
  const { id, redirectUri } = client();
  const flow: Flow = { state: random(), nonce: random(), verifier: random(), ...to };
  const url = new URL(env().GOOGLE_AUTH_URL);
  url.search = new URLSearchParams({
    client_id: id,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    state: flow.state,
    nonce: flow.nonce,
    code_challenge: Buffer.from(sha256(flow.verifier), 'hex').toString('base64url'),
    code_challenge_method: 'S256',
    prompt: 'select_account',
  }).toString();
  return { url: url.href, flow: await seal('google-flow', flow) };
}

export const readFlow = (token: string | undefined) => unseal<Flow>('google-flow', token);

let keys: { url: string; get: ReturnType<typeof createRemoteJWKSet> } | undefined;
function googleKeys() {
  const url = env().GOOGLE_KEYS_URL;
  if (keys?.url !== url) keys = { url, get: createRemoteJWKSet(new URL(url)) };
  return keys.get;
}

const tokens = z.object({ id_token: z.string() });
const claims = z.object({ sub: z.string().min(1), email: z.string().toLowerCase().pipe(z.email().max(254)), email_verified: z.boolean(), name: z.string().optional(), nonce: z.string() });

/** Trades the one-time code for Google's signed statement of who this is, and checks every part of it. */
export async function identify(code: string, flow: Flow): Promise<GoogleIdentity> {
  const { id, secret, redirectUri } = client();
  const res = await fetch(env().GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code, client_id: id, client_secret: secret, redirect_uri: redirectUri, grant_type: 'authorization_code', code_verifier: flow.verifier }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new AppError('PROVIDER_UNAVAILABLE', `Google refused the sign-in code (${res.status}).`);
  const { id_token } = tokens.parse(await res.json());
  const { payload } = await jwtVerify(id_token, googleKeys(), {
    issuer: ['https://accounts.google.com', 'accounts.google.com'],
    audience: id,
    algorithms: ['RS256'],
    clockTolerance: 30,
  });
  const who = claims.parse(payload);
  if (who.nonce !== flow.nonce) throw new AppError('UNAUTHORIZED', 'This sign-in was started somewhere else.');
  if (!who.email_verified) throw new AppError('UNAUTHORIZED', 'Google has not verified this email address.');
  return { googleId: who.sub, email: who.email, displayName: (who.name?.trim() || who.email.split('@')[0]!).slice(0, 60) };
}
