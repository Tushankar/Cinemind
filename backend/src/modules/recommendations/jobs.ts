import { LearningJob, registerJob } from '../../jobs/runner.js';
import { mediaModel, type MediaDoc } from '../catalogue/models.js';
import { recordEvent } from '../feedback/service.js';
import { User } from '../users/model.js';
import { scoringConfig } from './config-store.js';
import { trainRanker, type LabelledItem, type TrainingResult } from './engine/ltr.js';
import { ModelConfig, RecommendationHistory, type RecommendationHistoryDoc } from './model.js';
import { ignoredTitles, rankerKey } from './service.js';

export async function labelledItems(userId: string): Promise<LabelledItem[]> {
  const slates = await RecommendationHistory.find({ userId }).sort({ createdAt: 1 }).lean<RecommendationHistoryDoc[]>();
  return slates.flatMap((s) => {
    // A slate nobody reacted to says nothing about which of its titles was better.
    if (!s.items.some((i) => i.outcome === 'liked' || i.outcome === 'saved')) return [];
    return s.items
      .filter((i) => i.outcome !== 'clicked')
      .map((i): LabelledItem => ({ slateId: String(s._id), at: s.createdAt.getTime(), breakdown: i.scoreBreakdown, label: i.outcome === 'liked' || i.outcome === 'saved' ? 1 : 0 }));
  });
}

export async function trainForUser(userId: string): Promise<TrainingResult> {
  const { config } = await scoringConfig();
  const result = trainRanker(await labelledItems(userId), config.weights);
  const configKey = rankerKey(userId);
  if (result.status === 'rejected') await ModelConfig.updateMany({ configKey }, { $set: { isActive: false } });
  if (result.status === 'trained') {
    const version = new Date().toISOString();
    const notes = `Holdout pair accuracy ${result.ranker.holdoutAccuracy.toFixed(3)} against ${result.ranker.baselineAccuracy.toFixed(3)} for the hand-set weights`;
    await ModelConfig.create({ configKey, version, isActive: true, config: result.ranker, evaluationNotes: notes, activatedAt: new Date() });
    await ModelConfig.updateMany({ configKey, version: { $ne: version } }, { $set: { isActive: false } });
  }
  return result;
}

export function registerRecommendationJobs(): void {
  registerJob('mark_ignored', LearningJob, async () => {
    let marked = 0;
    for (const { _id } of await User.find().select('_id').lean()) {
      const userId = String(_id);
      for (const mediaId of await ignoredTitles(userId)) {
        const movie = await mediaModel('movie').findById(mediaId).select('mediaType').lean<MediaDoc>();
        const target = { mediaType: movie ? ('movie' as const) : ('series' as const), mediaId };
        if (!movie && !(await mediaModel('series').exists({ _id: mediaId }))) continue;
        const r = await recordEvent(userId, { idempotencyKey: `ignored:${mediaId}`, eventType: 'rec_ignored', target });
        if (!r.duplicate) marked++;
      }
    }
    return { marked };
  });
  registerJob('train_ranker', LearningJob, async () => {
    const results: Record<string, string> = {};
    for (const { _id } of await User.find().select('_id').lean()) results[String(_id)] = (await trainForUser(String(_id))).status;
    return results;
  });
}
