import { randomUUID } from 'node:crypto';
import { Schema, model, type Model, type Types } from 'mongoose';
import { logger } from '../config/logger.js';

export type JobStatus = 'queued' | 'leased' | 'succeeded' | 'failed' | 'dead_letter';
export interface JobRecord {
  _id: Types.ObjectId;
  jobType: string;
  status: JobStatus;
  payload: Record<string, unknown>;
  /** Set while queued or leased, so the same work cannot be queued twice. Cleared when it finishes. */
  activeKey?: string;
  priority: number;
  attempts: number;
  maxAttempts: number;
  runAfter: Date;
  leasedBy: string | null;
  leaseExpiresAt: Date | null;
  progress: { total: number; completed: number; failed: number };
  metrics: Record<string, unknown>;
  lastError: string | null;
  finishedAt: Date | null;
  createdAt: Date;
}

function jobSchema(collection: string) {
  const schema = new Schema<JobRecord>(
    {
      jobType: { type: String, required: true },
      status: { type: String, default: 'queued' },
      payload: { type: Schema.Types.Mixed, default: () => ({}) },
      activeKey: String,
      priority: { type: Number, default: 0 },
      attempts: { type: Number, default: 0 },
      maxAttempts: { type: Number, default: 4 },
      runAfter: { type: Date, default: () => new Date() },
      leasedBy: { type: String, default: null },
      leaseExpiresAt: { type: Date, default: null },
      progress: {
        type: new Schema({ total: { type: Number, default: 0 }, completed: { type: Number, default: 0 }, failed: { type: Number, default: 0 } }, { _id: false }),
        default: () => ({}),
      },
      metrics: { type: Schema.Types.Mixed, default: () => ({}) },
      lastError: { type: String, default: null },
      finishedAt: { type: Date, default: null },
    },
    { timestamps: true, minimize: false, collection },
  );
  schema.index({ status: 1, runAfter: 1, priority: -1 });
  schema.index({ leaseExpiresAt: 1 });
  schema.index({ activeKey: 1 }, { unique: true, partialFilterExpression: { activeKey: { $type: 'string' } } });
  // Finished jobs are kept for 30 days for diagnostics.
  schema.index({ finishedAt: 1 }, { expireAfterSeconds: 30 * 86_400 });
  return schema;
}

export const IngestionJob = model<JobRecord>('IngestionJob', jobSchema('ingestionJobs'));
export const LearningJob = model<JobRecord>('LearningJob', jobSchema('learningJobs'));

export interface JobContext {
  payload: Record<string, unknown>;
  progress: (p: Partial<JobRecord['progress']>) => Promise<void>;
}
export type JobHandler = (ctx: JobContext) => Promise<Record<string, unknown> | void>;

const handlers = new Map<string, { queue: Model<JobRecord>; run: JobHandler }>();

export function registerJob(jobType: string, queue: Model<JobRecord>, run: JobHandler): void {
  handlers.set(jobType, { queue, run });
}

export async function enqueue(
  jobType: string,
  payload: Record<string, unknown>,
  opts: { key?: string; priority?: number; delayMs?: number } = {},
): Promise<JobRecord> {
  const handler = handlers.get(jobType);
  if (!handler) throw new Error(`Unknown job type: ${jobType}`);
  const activeKey = opts.key ? `${jobType}:${opts.key}` : undefined;
  try {
    const doc = await handler.queue.create({
      jobType,
      payload,
      priority: opts.priority ?? 0,
      runAfter: new Date(Date.now() + (opts.delayMs ?? 0)),
      ...(activeKey && { activeKey }),
    });
    wake();
    return doc.toObject();
  } catch (err) {
    if ((err as { code?: number }).code !== 11000 || !activeKey) throw err;
    const active = await handler.queue.findOne({ activeKey }).lean<JobRecord>();
    return active ?? enqueue(jobType, payload, opts); // it finished in between
  }
}

const WORKER_ID = randomUUID();
const LEASE_MS = 60_000;
const POLL_MS = 3_000;

async function leaseNext(queue: Model<JobRecord>): Promise<JobRecord | null> {
  const now = new Date();
  return queue
    .findOneAndUpdate(
      { $or: [{ status: 'queued', runAfter: { $lte: now } }, { status: 'leased', leaseExpiresAt: { $lt: now } }] },
      { $set: { status: 'leased', leasedBy: WORKER_ID, leaseExpiresAt: new Date(now.getTime() + LEASE_MS) }, $inc: { attempts: 1 } },
      { sort: { priority: -1, runAfter: 1 }, returnDocument: 'after' },
    )
    .lean<JobRecord>();
}

/** Runs one job if any is due. Exported so tests can drive the queue deterministically. */
export async function runNextJob(queue: Model<JobRecord>): Promise<JobRecord | null> {
  const job = await leaseNext(queue);
  if (!job) return null;
  const mine = { _id: job._id, leasedBy: WORKER_ID, status: 'leased' as const };
  const heartbeat = setInterval(() => {
    queue.updateOne(mine, { $set: { leaseExpiresAt: new Date(Date.now() + LEASE_MS) } }).catch(() => undefined);
  }, LEASE_MS / 3);
  heartbeat.unref();
  try {
    if (job.attempts > job.maxAttempts) throw new Error('Worker stopped repeatedly while running this job');
    const handler = handlers.get(job.jobType);
    if (!handler) throw new Error(`No handler for ${job.jobType}`);
    const metrics = await handler.run({
      payload: job.payload,
      progress: async (p) => {
        const set = Object.fromEntries(Object.entries(p).map(([k, v]) => [`progress.${k}`, v]));
        await queue.updateOne(mine, { $set: set });
      },
    });
    await queue.updateOne(mine, {
      $set: { status: 'succeeded', finishedAt: new Date(), metrics: metrics ?? {}, lastError: null, leasedBy: null },
      $unset: { activeKey: 1 },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const dead = job.attempts >= job.maxAttempts;
    logger.warn({ job: job.jobType, attempt: job.attempts, dead, err: message }, 'Job failed');
    await queue.updateOne(mine, {
      $set: {
        status: dead ? 'dead_letter' : 'queued',
        lastError: message.slice(0, 500),
        leasedBy: null,
        leaseExpiresAt: null,
        runAfter: new Date(Date.now() + 5_000 * 3 ** job.attempts),
        ...(dead && { finishedAt: new Date() }),
      },
      ...(dead && { $unset: { activeKey: 1 } }),
    });
  } finally {
    clearInterval(heartbeat);
  }
  return queue.findById(job._id).lean<JobRecord>();
}

let running = false;
let wakers: (() => void)[] = [];
const wake = () => {
  wakers.forEach((w) => w());
  wakers = [];
};
const idle = () =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, POLL_MS);
    timer.unref();
    wakers.push(() => {
      clearTimeout(timer);
      resolve();
    });
  });

let loops: Promise<void>[] = [];
export function startWorkers(): void {
  if (running) return;
  running = true;
  // Separate queues, so a long catalogue import never delays learning. Several ingestion loops, so it never
  // delays the details of a title someone just opened.
  loops = [IngestionJob, IngestionJob, IngestionJob, LearningJob].map(async (queue) => {
    while (running) {
      try {
        if (!(await runNextJob(queue))) await idle();
      } catch (err) {
        logger.error({ err }, 'Job loop error');
        await idle();
      }
    }
  });
}

export async function stopWorkers(): Promise<void> {
  running = false;
  wake();
  await Promise.race([Promise.all(loops), new Promise((r) => setTimeout(r, 5_000))]);
}
