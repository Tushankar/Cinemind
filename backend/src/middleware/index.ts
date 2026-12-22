import { randomUUID } from 'node:crypto';
import type { ErrorRequestHandler, Request, RequestHandler, Response } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import type { z } from 'zod';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { verifyAccess } from '../modules/auth/service.js';
import type { Envelope } from '../shared/contracts.js';
import { AppError } from '../shared/errors.js';

export interface AuthContext {
  userId: string;
  role: 'user' | 'admin';
}
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Locals {
      requestId: string;
      auth?: AuthContext;
    }
  }
}

export const ACCESS_COOKIE = 'cinemind_access';
export const REFRESH_COOKIE = 'cinemind_refresh';

export const requestId: RequestHandler = (_req, res, next) => {
  res.locals.requestId = randomUUID();
  res.setHeader('x-request-id', res.locals.requestId);
  next();
};

export const requireAuth: RequestHandler = async (req, res, next) => {
  const bearer = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
  const token = bearer ?? (req.cookies as Record<string, string>)[ACCESS_COOKIE];
  if (!token) throw new AppError('UNAUTHORIZED', 'Please sign in.');
  res.locals.auth = await verifyAccess(token);
  next();
};

export const requireAdmin: RequestHandler = (_req, res, next) => {
  if (res.locals.auth?.role !== 'admin') throw new AppError('FORBIDDEN', 'Only the owner can do this.');
  next();
};

/** Cookies are SameSite=Lax; this also rejects cross-origin writes from browsers that ignore it. */
export const checkOrigin: RequestHandler = (req, _res, next) => {
  const origin = req.headers.origin;
  if (origin && !['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !env().WEB_ORIGIN.includes(origin)) {
    throw new AppError('FORBIDDEN', 'Cross-origin request refused.');
  }
  next();
};

export function limiter(perMinute: number, by: 'ip' | 'user' = 'ip'): RequestHandler {
  return rateLimit({
    windowMs: 60_000,
    limit: () => (env().NODE_ENV === 'test' ? 100_000 : perMinute),
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: (req, res) => (by === 'user' && (res).locals.auth?.userId) || ipKeyGenerator(req.ip ?? ''),
    handler: () => {
      throw new AppError('RATE_LIMITED', 'Too many requests. Please wait a moment.');
    },
  });
}

export function parse<T extends z.ZodType>(schema: T, input: unknown): z.infer<T> {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const details = result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
  throw new AppError('VALIDATION_ERROR', details[0] ? `${details[0].path || 'request'}: ${details[0].message}` : 'Invalid request', details);
}

export const auth = (res: Response): AuthContext => {
  if (!res.locals.auth) throw new AppError('UNAUTHORIZED', 'Please sign in.');
  return res.locals.auth;
};

export function ok<T>(res: Response, data: T, meta: Envelope<T>['meta'] = {}, status = 200): void {
  res.status(status).json({ data, meta: { ...meta, requestId: res.locals.requestId } } satisfies Envelope<T>);
}

export const notFoundHandler: RequestHandler = (req: Request) => {
  throw new AppError('NOT_FOUND', `No route for ${req.method} ${req.path}`);
};

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  const status = (err as { status?: number }).status;
  const known =
    err instanceof AppError
      ? err
      : status === 400 || status === 413
        ? new AppError('VALIDATION_ERROR', status === 413 ? 'Request body is too large.' : 'Request body is not valid JSON.')
        : null;
  if (!known) logger.error({ err, requestId: res.locals.requestId, method: req.method, path: req.path }, 'Unhandled error');
  const e = known ?? new AppError('INTERNAL_ERROR', 'Something went wrong on our side.');
  if (res.headersSent) return;
  res.status(e.status).json({
    error: { code: e.code, message: e.message, ...(e.details !== undefined && { details: e.details }) },
    requestId: res.locals.requestId,
  });
};
