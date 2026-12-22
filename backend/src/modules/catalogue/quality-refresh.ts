import type { AnyBulkWriteOperation } from 'mongoose';
import { bayesianQuality } from '../recommendations/engine/quality.js';
import { mediaModel, type MediaDoc } from './models.js';

const BATCH = 500;

/**
 * Quality is stored with each title so the database can sort by it. A new formula would otherwise reach only titles
 * imported after it, and old and new scores would compete in one list. Runs at start and writes only what differs.
 */
export async function refreshQuality(): Promise<number> {
  let changed = 0;
  for (const mediaType of ['movie', 'series'] as const) {
    const Model = mediaModel(mediaType);
    let batch: AnyBulkWriteOperation<MediaDoc>[] = [];
    const flush = async () => {
      if (!batch.length) return;
      changed += (await Model.bulkWrite(batch, { ordered: false, timestamps: false })).modifiedCount;
      batch = [];
    };
    for await (const doc of Model.find().select('ratings quality').lean<Pick<MediaDoc, '_id' | 'ratings' | 'quality'>[]>().cursor()) {
      const { quality } = bayesianQuality(doc.ratings ?? {});
      if (Math.abs(quality - (doc.quality ?? 0)) < 1e-9) continue;
      // Matching the old value leaves alone a title that an import has just rescored.
      batch.push({ updateOne: { filter: { _id: doc._id, quality: doc.quality }, update: { $set: { quality } } } });
      if (batch.length >= BATCH) await flush();
    }
    await flush();
  }
  return changed;
}
