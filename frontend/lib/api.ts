import type { Envelope, ErrorEnvelope } from '@shared/contracts';

export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 0,
    readonly details?: unknown,
  ) {
    super(message);
  }
}
export const isOffline = (e: unknown) => e instanceof ApiError && e.code === 'OFFLINE';

/** Fired when the session cannot be renewed, so the app can return to sign-in from anywhere. */
export const SIGNED_OUT = 'cinemind:signed-out';

/** crypto.randomUUID needs HTTPS or localhost. A phone testing over the local network has neither. */
export function newKey(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
}

type Params = Record<string, string | number | boolean | null | undefined | readonly string[]>;
export function query(params: Params): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)) continue;
    q.set(k, Array.isArray(v) ? v.join(',') : String(v));
  }
  const s = q.toString();
  return s ? `?${s}` : '';
}

async function send(path: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(`/api/v1${path}`, { ...init, credentials: 'same-origin' });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    throw new ApiError('OFFLINE', 'CineMind cannot be reached. Check your connection and try again.');
  }
}

let renewal: Promise<boolean> | null = null;
/** Many requests can find the session expired together. They share one renewal. */
const renew = () =>
  (renewal ??= send('/auth/refresh', { method: 'POST' })
    .then((r) => r.ok)
    .finally(() => {
      renewal = null;
    }));

export interface CallOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  body?: unknown;
  signal?: AbortSignal;
}

export async function call<T>(path: string, { method = 'GET', body, signal }: CallOptions = {}): Promise<Envelope<T>> {
  const init: RequestInit = { method, ...(signal && { signal }), ...(body !== undefined && { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }) };
  let res = await send(path, init);
  const signingIn = /^\/auth\/(login|register|refresh)$/.test(path);
  if (res.status === 401 && !signingIn) {
    if (await renew()) res = await send(path, init);
    if (res.status === 401) window.dispatchEvent(new Event(SIGNED_OUT));
  }
  const json = (await res.json().catch(() => null)) as Envelope<T> | ErrorEnvelope | null;
  if (json && 'data' in json && res.ok) return json;
  if (json && 'error' in json) throw new ApiError(json.error.code, json.error.message, res.status, json.error.details);
  // The proxy answers without our envelope when the API process is down.
  throw new ApiError('OFFLINE', 'CineMind cannot be reached. Check your connection and try again.', res.status);
}

export const get = async <T>(path: string, signal?: AbortSignal) => (await call<T>(path, signal ? { signal } : {})).data;
export const post = async <T>(path: string, body: unknown = {}) => (await call<T>(path, { method: 'POST', body })).data;
export const patch = async <T>(path: string, body: unknown) => (await call<T>(path, { method: 'PATCH', body })).data;
export const del = async <T>(path: string) => (await call<T>(path, { method: 'DELETE' })).data;
