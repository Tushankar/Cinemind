import { DEFAULT_SCORING_CONFIG, SCORING_VERSION } from './engine/config.js';
import { COMPONENTS, type ScoringConfig } from './engine/types.js';
import { ModelConfig, type ModelConfigDoc } from './model.js';

const DEFAULTS: { configKey: string; version: string; config: unknown }[] = [{ configKey: 'scoring_weights', version: SCORING_VERSION, config: DEFAULT_SCORING_CONFIG }];
/** Built-in versions are named v1, v2... Anything else was set by hand and is never replaced. */
const isBuiltIn = (version: string) => /^v\d+$/.test(version);

export async function seedModelConfigs(): Promise<void> {
  for (const { configKey, version, config } of DEFAULTS) {
    const active = await ModelConfig.findOne({ configKey, isActive: true }).lean<ModelConfigDoc>();
    if (active && (active.version === version || !isBuiltIn(active.version))) continue;
    await ModelConfig.updateMany({ configKey }, { $set: { isActive: false } });
    await ModelConfig.updateOne({ configKey, version }, { $set: { config, isActive: true, activatedAt: new Date() } }, { upsert: true });
  }
}

export async function scoringConfig(): Promise<{ version: string; config: ScoringConfig }> {
  const doc = await ModelConfig.findOne({ configKey: 'scoring_weights', isActive: true }).lean<ModelConfigDoc>();
  if (!doc) return { version: 'builtin', config: DEFAULT_SCORING_CONFIG };
  const config = doc.config as ScoringConfig;
  // A hand-set config may predate a component. A missing weight must count as zero, not break every score.
  const zero = Object.fromEntries(COMPONENTS.map((c) => [c, 0])) as ScoringConfig['weights'];
  return { version: doc.version, config: { ...DEFAULT_SCORING_CONFIG, ...config, weights: { ...zero, ...config.weights } } };
}
