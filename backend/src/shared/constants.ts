export const MEDIA_TYPES = ['movie', 'series'] as const;
export const FORMATS = ['movie', 'tv_series', 'miniseries', 'documentary', 'standalone', 'franchise'] as const;
export const PACINGS = ['slow_burn', 'moderate', 'fast_paced'] as const;
export const ENDINGS = ['satisfying', 'open', 'twist', 'ambiguous', 'bleak', 'bittersweet'] as const;

/** Story traits with display labels. Titles may also carry traits discovered later. */
export const STORY_TRAITS: Record<string, string> = {
  plot_twists: 'Plot twists',
  nonlinear: 'Nonlinear storytelling',
  time_travel: 'Time travel',
  parallel_timelines: 'Parallel timelines',
  unreliable_narrator: 'Unreliable narrator',
  psychological_complexity: 'Psychological complexity',
  strong_payoff: 'Strong payoff',
  suspense: 'Suspense',
  mystery_resolution: 'Mystery resolution',
  high_concept: 'High-concept premise',
  emotional: 'Emotional storytelling',
  world_building: 'World-building',
  realism: 'Realistic storytelling',
  unpredictability: 'Unpredictability',
  predictable_plot: 'Predictable plot',
  weak_ending: 'Weak ending',
  excessive_filler: 'Excessive filler',
};

export const GENRES: Record<string, string> = {
  mystery: 'Mystery',
  thriller: 'Thriller',
  'psychological-thriller': 'Psychological thriller',
  'science-fiction': 'Science fiction',
  action: 'Action',
  adventure: 'Adventure',
  crime: 'Crime',
  drama: 'Drama',
  romance: 'Romance',
  comedy: 'Comedy',
  horror: 'Horror',
  fantasy: 'Fantasy',
  war: 'War',
  survival: 'Survival',
  animation: 'Animation',
  documentary: 'Documentary',
  experimental: 'Experimental',
  family: 'Family',
  history: 'History',
  music: 'Music',
  western: 'Western',
};

export const REJECT_REASONS = [
  'not_interested',
  'not_in_mood',
  'too_slow',
  'too_long',
  'wrong_genre',
  'wrong_language',
  'predictable',
  'weak_ending',
  'already_seen',
] as const;
export type RejectReason = (typeof REJECT_REASONS)[number];

export const EVENT_TYPES = [
  'rating',
  'like',
  'dislike',
  'completed',
  'abandoned',
  'saved',
  'unsaved',
  'rejected',
  'rec_clicked',
  'rec_ignored',
  'written_feedback',
  'search_query',
  'explicit_preference_edit',
  'onboarding_seed',
  'correction',
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export const PREFERENCE_GROUPS = ['genre', 'trait', 'pacing', 'format', 'ending', 'country', 'language', 'person'] as const;
export type PreferenceGroup = (typeof PREFERENCE_GROUPS)[number];
