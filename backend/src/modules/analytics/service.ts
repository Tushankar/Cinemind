import type { AnalyticsDto, FacetDto, JudgedFilmDto, PreferenceDto, SceneDto } from '../../shared/contracts.js';
import { countryLabel, labelFor, languageLabel } from '../../shared/labels.js';
import { toFeatures } from '../catalogue/mappers.js';
import { Movie, Series, type MediaDoc } from '../catalogue/models.js';
import type { Exclusions } from '../discovery/service.js';
import { MIN_HOLDOUT_POSITIVES } from '../recommendations/engine/evaluate.js';
import { buildPairs, MIN_PAIRS } from '../recommendations/engine/ltr.js';
import { labelledItems } from '../recommendations/jobs.js';
import { ModelConfig, RecommendationHistory, type RecommendationHistoryDoc } from '../recommendations/model.js';
import { rankerKey } from '../recommendations/service.js';
import { loadProfile, preferenceDtos } from '../taste-profile/service.js';
import { User } from '../users/model.js';
import { wasWatched, WatchHistory, type WatchHistoryDoc } from '../watch-history/model.js';

const tally = (keys: (string | null)[], label: (k: string) => string): FacetDto[] => {
  const counts = new Map<string, number>();
  for (const k of keys) if (k) counts.set(k, (counts.get(k) ?? 0) + 1);
  return [...counts].map(([key, count]) => ({ key, label: label(key), count })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
};

/** What each judged title says about the viewer's taste. Titles rated in the middle say nothing either way. */
function judged(history: WatchHistoryDoc[], media: MediaDoc[]): JudgedFilmDto[] {
  const byId = new Map(media.map((m) => [String(m._id), m]));
  const score = (h: WatchHistoryDoc) => h.latestRating ?? (h.latestReaction === 'like' ? 8 : h.latestReaction === 'dislike' ? 2 : 5.5);
  return history.map((h) => ({ m: byId.get(String(h.mediaId)), score: score(h) }))
    .filter((x): x is { m: MediaDoc; score: number } => !!x.m && (x.score >= 7 || x.score <= 4))
    .sort((a, b) => b.score - a.score)
    .slice(0, 300)
    .map(({ m, score }) => {
      const f = toFeatures(m);
      const named = { genre: f.genres, trait: f.traits.map((t) => t.key), pacing: [f.pacing], ending: [f.ending], format: f.formats, country: f.countries, language: [f.language], person: f.people };
      return { id: f.mediaId, mediaType: m.mediaType, title: m.title, posterPath: m.posterPath, liked: score >= 7, keys: Object.entries(named).flatMap(([g, ks]) => ks.flatMap((k) => (k ? [`${g}:${k}`] : []))) };
    });
}

const PATHS: Partial<Record<PreferenceDto['group'], string>> = {
  genre: 'genres.slug', trait: 'storyTraits.tags.key', pacing: 'storyTraits.pacing', ending: 'storyTraits.endingType', country: 'originCountries', language: 'originalLanguage', person: 'crew.name',
};
/** Gives each preference a still of its own, strongest first, so the best match goes to what matters most. */
async function scenesFor(prefs: PreferenceDto[], films: JudgedFilmDto[], media: MediaDoc[], exclusions: Exclusions): Promise<Record<string, SceneDto>> {
  const still = new Map(media.map((m) => [String(m._id), m.backdropPath]));
  const used = new Set<string>();
  const out: Record<string, SceneDto> = {};
  const usable = { isAdult: false, backdropPath: { $ne: null } };
  const wanted = { ...usable, 'genres.slug': { $nin: exclusions.genres }, originalLanguage: { $nin: exclusions.languages }, originCountries: { $nin: exclusions.countries } };
  const famous = await Promise.all(prefs.map(async (p) => {
    const path = PATHS[p.group];
    if (!path) return [];
    const find = (M: typeof Movie) => M.find({ $and: [p.affinity > 0 ? wanted : usable, { [path]: p.key }] }).sort({ popularity: -1 }).limit(12).select('title backdropPath popularity').lean<MediaDoc[]>();
    return (await Promise.all([find(Movie), find(Series)])).flat().sort((a, b) => b.popularity - a.popularity);
  }));
  prefs.forEach((p, i) => {
    const id = `${p.group}:${p.key}`;
    const mine = films.filter((f) => f.liked === p.affinity > 0 && f.keys.includes(id)).map((f) => ({ title: f.title, backdropPath: still.get(f.id) ?? null, yours: true }));
    const like = famous[i]!.map((m) => ({ title: m.title, backdropPath: m.backdropPath, yours: false }));
    const pick = [...mine, ...like].find((s) => s.backdropPath && !used.has(s.backdropPath));
    if (!pick?.backdropPath) return;
    used.add(pick.backdropPath);
    out[id] = { ...pick, backdropPath: pick.backdropPath };
  });
  return out;
}

export async function analytics(userId: string): Promise<AnalyticsDto> {
  const history = await WatchHistory.find({ userId }).lean<WatchHistoryDoc[]>();
  const ids = history.map((h) => h.mediaId);
  const fields = 'mediaType title posterPath backdropPath originCountries originalLanguage releaseYear genres storyTraits runtimeMinutes crew series collectionName provenance';
  const media = (await Promise.all([Movie.find({ _id: { $in: ids } }).select(fields).lean<MediaDoc[]>(), Series.find({ _id: { $in: ids } }).select(fields).lean<MediaDoc[]>()])).flat();
  const watched = new Set(history.filter(wasWatched).map((h) => String(h.mediaId)));
  const seen = media.filter((m) => watched.has(String(m._id)));
  const slates = await RecommendationHistory.find({ userId }).select('items.outcome items.explorationBucket').lean<RecommendationHistoryDoc[]>();
  const items = slates.flatMap((s) => s.items);
  const good = (o: string) => o === 'liked' || o === 'saved';
  const withOutcome = items.filter((i) => ['liked', 'saved', 'disliked', 'rejected'].includes(i.outcome));
  const positive = withOutcome.filter((i) => good(i.outcome)).length;

  const { state } = await loadProfile(userId);
  const strength = (p: { affinity: number; confidence: number }) => Math.abs(p.affinity) * p.confidence;
  const ranked = preferenceDtos(state, Date.now()).sort((a, b) => strength(b) - strength(a));
  const prefs = ranked.filter((p) => p.group !== 'person');
  const films = judged(history, media);
  const drawn = [...prefs.slice(0, 60), ...ranked.filter((p) => p.group === 'person').slice(0, 30)].filter((p) => Math.abs(p.affinity) >= 0.03);

  const rated = history.filter((h) => h.latestRating !== null || h.latestReaction !== null).length;
  const pairs = buildPairs(await labelledItems(userId)).length;
  const ranker = await ModelConfig.exists({ configKey: rankerKey(userId), isActive: true });
  const users = await User.countDocuments();
  const positives = history.filter((h) => (h.latestRating ?? 0) >= 7 || h.latestReaction === 'like').length;

  return {
    films,
    scenes: await scenesFor(drawn, films, media, state.exclusions),
    ratingDistribution: Array.from({ length: 10 }, (_, i) => ({ rating: i + 1, count: history.filter((h) => h.latestRating === i + 1).length })),
    countries: tally(seen.flatMap((m) => m.originCountries), countryLabel),
    languages: tally(seen.map((m) => m.originalLanguage), languageLabel),
    decades: tally(seen.map((m) => (m.releaseYear ? String(Math.floor(m.releaseYear / 10) * 10) : null)), (k) => `${k}s`).sort((a, b) => Number(a.key) - Number(b.key)),
    genres: tally(seen.flatMap((m) => m.genres.map((g) => g.slug)), (k) => labelFor('genre', k)),
    strongestPositive: prefs.filter((p) => p.affinity > 0.05).slice(0, 8),
    strongestNegative: prefs.filter((p) => p.affinity < -0.05).slice(0, 8),
    acceptance: { shown: items.length, withOutcome: withOutcome.length, positive, rate: withOutcome.length ? positive / withOutcome.length : null },
    exploration: { shown: items.filter((i) => i.explorationBucket).length, positive: items.filter((i) => i.explorationBucket && good(i.outcome)).length },
    readiness: [
      { key: 'knn', label: 'Similar-title comparison', have: rated, need: 5, active: rated >= 5, note: 'Compares each title with ones you have judged.' },
      {
        key: 'evaluation',
        label: 'Measured accuracy',
        have: positives,
        need: MIN_HOLDOUT_POSITIVES,
        active: false,
        note: `Needs ${MIN_HOLDOUT_POSITIVES} favourites among your most recent 30% of activity, so expect about 35 in total.`,
      },
      { key: 'ltr', label: 'Learned ranking', have: pairs, need: MIN_PAIRS, active: ranker !== null, note: 'Used only if it beats the hand-set weights on picks it has not seen.' },
      { key: 'collaborative', label: 'Learning from other viewers', have: users, need: 50, active: false, note: 'Not built. It means nothing with a single viewer.' },
    ],
  };
}
