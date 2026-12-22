import cookieParser from 'cookie-parser';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { env } from './config/env.js';
import { checkOrigin, errorHandler, notFoundHandler, requestId } from './middleware/index.js';
import { api } from './routes.js';

/**
 * The web app reaches the API through a same-origin rewrite, so no CORS headers are sent: a browser on any
 * other origin cannot read responses, and checkOrigin refuses its writes.
 */
export function createApp(): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', env().TRUST_PROXY_HOPS);
  app.use(requestId);
  app.use(helmet());
  app.use((_req, res, next) => {
    res.setHeader('cache-control', 'no-store'); // almost every response is personal
    next();
  });
  app.use(checkOrigin);
  app.use(express.json({ limit: '64kb' }));
  app.use(cookieParser());
  app.use('/api/v1', api);
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
