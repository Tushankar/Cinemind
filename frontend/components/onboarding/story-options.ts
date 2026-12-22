import type { PaceExamplesDto } from '@shared/contracts';
import { STORY_TRAITS } from '@shared/constants';

export const PACES: { value: keyof PaceExamplesDto; label: string; note: string }[] = [
  { value: 'slow_burn', label: 'Slow burn', note: 'Takes its time' },
  { value: 'moderate', label: 'Steady', note: 'Always moving' },
  { value: 'fast_paced', label: 'Fast', note: 'Never lets up' },
];
/** Flaws such as a weak ending are learned from reactions. Nobody picks them from a list of things to enjoy. */
const FLAWS = ['predictable_plot', 'weak_ending', 'excessive_filler'];
export const ENJOYABLE = Object.entries(STORY_TRAITS).filter(([k]) => !FLAWS.includes(k)).map(([value, label]) => ({ value, label }));
