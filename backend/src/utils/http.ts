import pLimit, { type LimitFunction } from 'p-limit';
import { env } from '../config/env.js';
import { AppError } from '../shared/errors.js';

export interface HttpClientOptions {
  name: string;
  concurrency: number;
  timeoutMs?: number;
  retries?: number;
  /** Provider's published allowance. Read per request because it can depend on configuration. */
  perMinute?: () => number;
  /** Test hooks. */
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
export const COOL_DOWN_MS = 60_000;
const FAILURES_BEFORE_COOL_DOWN = 3;

/** Exponential backoff with full jitter, honouring Retry-After when the provider sends one. */
export function backoffMs(attempt: number, retryAfter: string | null, random = Math.random): number {
  const seconds = retryAfter ? Number(retryAfter) : NaN;
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, 30_000);
  return Math.round(Math.min(8_000, 400 * 2 ** attempt) * (0.5 + random() / 2));
}

/**
 * JSON client with a timeout, retries, a concurrency cap, pacing, and in-flight GET deduplication.
 * A provider that keeps failing is left alone for a minute, so callers fail fast instead of queueing.
 */
export class HttpClient {
  private readonly limit: LimitFunction;
  private readonly inFlight = new Map<string, Promise<unknown>>();
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  /** Start times of requests in the last minute. */
  private started: number[] = [];
  private pausedUntil = 0;
  private coolingUntil = 0;
  private failures = 0;

  constructor(private readonly opts: HttpClientOptions) {
    this.limit = pLimit(opts.concurrency);
    this.now = opts.now ?? Date.now;
    this.sleep = opts.sleep ?? wait;
  }

  getJson<T>(url: URL, headers: Record<string, string> = {}): Promise<T> {
    const key = url.toString();
    const existing = this.inFlight.get(key);
    if (existing) return existing as Promise<T>;
    const request = this.limit(() => this.attempt<T>(url, headers)).finally(() => this.inFlight.delete(key));
    this.inFlight.set(key, request);
    return request;
  }

  /** Waits for a rate-limit pause to end and for a free slot in the last minute's allowance. */
  private async turn(): Promise<void> {
    for (;;) {
      const now = this.now();
      if (now < this.coolingUntil) throw new AppError('PROVIDER_UNAVAILABLE', `${this.opts.name} is not responding; trying again in a minute`);
      this.started = this.started.filter((t) => now - t < 60_000);
      const allowance = this.opts.perMinute?.() ?? Infinity;
      const free = this.started.length < allowance ? now : this.started[this.started.length - allowance]! + 60_000;
      const start = Math.max(free, this.pausedUntil);
      if (start <= now) {
        this.started.push(now);
        return;
      }
      await this.sleep(start - now);
    }
  }

  private async attempt<T>(url: URL, headers: Record<string, string>): Promise<T> {
    const { name, retries = 3, timeoutMs = 15_000 } = this.opts;
    for (let i = 0; ; i++) {
      await this.turn();
      let retryAfter: string | null = null;
      let limited = false;
      let reason: string;
      try {
        const res = await fetch(url, {
          headers: { accept: 'application/json', 'user-agent': env().HTTP_USER_AGENT, ...headers },
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (res.ok) {
          const body = (await res.json()) as T;
          this.failures = 0;
          return body;
        }
        if (res.status === 404) throw new AppError('NOT_FOUND', `${name} has no such record`);
        if (res.status !== 429 && res.status < 500) {
          throw new AppError('PROVIDER_UNAVAILABLE', `${name} rejected the request (HTTP ${res.status})`);
        }
        limited = res.status === 429;
        retryAfter = res.headers.get('retry-after');
        reason = `HTTP ${res.status}`;
      } catch (err) {
        if (err instanceof AppError) throw err;
        reason = err instanceof Error ? err.name : 'network error';
      }
      const delay = backoffMs(i, retryAfter);
      if (i >= retries) {
        if (limited || ++this.failures >= FAILURES_BEFORE_COOL_DOWN) {
          this.coolingUntil = this.now() + COOL_DOWN_MS;
          this.failures = 0;
        }
        throw new AppError('PROVIDER_UNAVAILABLE', `${name} is unavailable (${reason})`);
      }
      // A rate limit applies to every request, not only the one that hit it.
      if (limited) this.pausedUntil = Math.max(this.pausedUntil, this.now() + delay);
      else await this.sleep(delay);
    }
  }
}
