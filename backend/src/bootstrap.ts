import { enqueue } from './jobs/runner.js';
import { registerEmbeddingJobs } from './modules/embeddings/service.js';
import { registerFeedbackJobs } from './modules/feedback/service.js';
import { registerIngestionJobs } from './modules/ingestion/jobs.js';
import { registerRecommendationJobs } from './modules/recommendations/jobs.js';

export function registerAllJobs(): void {
  registerIngestionJobs();
  registerEmbeddingJobs();
  registerFeedbackJobs();
  registerRecommendationJobs();
}

const DAILY = ['forget_passing', 'tmdb_lifetime', 'enrich_backlog', 'mark_ignored', 'train_ranker'];

export async function runMaintenance(): Promise<void> {
  for (const job of ['recover_pending_events', ...DAILY]) await enqueue(job, {}, { key: 'maintenance', priority: -5 });
}
