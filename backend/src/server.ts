import { createApp } from './app.js';
import { registerAllJobs, runMaintenance } from './bootstrap.js';
import { connectDb, disconnectDb } from './config/db.js';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { startWorkers, stopWorkers } from './jobs/runner.js';
import { ensureIndexes } from './models.js';
import { refreshQuality } from './modules/catalogue/quality-refresh.js';
import { initVectorSearch } from './modules/embeddings/store.js';
import { seedModelConfigs } from './modules/recommendations/config-store.js';

async function main(): Promise<void> {
  const { PORT, JOBS_ENABLED } = env();
  await connectDb();
  await ensureIndexes();
  await seedModelConfigs();
  const rescored = await refreshQuality();
  if (rescored) logger.info({ titles: rescored }, 'Saved quality scores brought up to date');
  await initVectorSearch();
  registerAllJobs();

  let maintenance: NodeJS.Timeout | undefined;
  if (JOBS_ENABLED) {
    startWorkers();
    await runMaintenance();
    maintenance = setInterval(() => void runMaintenance().catch((err: unknown) => logger.error({ err }, 'Maintenance failed')), 24 * 3_600_000);
  }
  const server = createApp().listen(PORT, () => logger.info({ port: PORT }, 'API ready'));
  server.on('error', (err) => {
    logger.error({ err }, 'API server error');
    process.exit(1);
  });

  let stopping = false;
  const stop = (signal: string) => {
    if (stopping) return;
    stopping = true;
    logger.info({ signal }, 'Shutting down');
    clearInterval(maintenance);
    setTimeout(() => process.exit(1), 12_000).unref();
    server.close(() => {
      void stopWorkers()
        .then(disconnectDb)
        .then(() => process.exit(0));
    });
    server.closeIdleConnections();
  };
  process.on('SIGINT', () => stop('SIGINT'));
  process.on('SIGTERM', () => stop('SIGTERM'));
}

main().catch((err: unknown) => {
  logger.error(err instanceof Error ? err.message : err, 'Startup failed');
  process.exit(1);
});
