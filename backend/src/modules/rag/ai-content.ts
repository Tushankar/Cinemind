import { env } from '../../config/env.js';
import { countryLabel, labelFor, languageLabel } from '../../shared/labels.js';
import { sha256 } from '../../utils/misc.js';
import type { MediaDoc } from '../catalogue/models.js';
import { deriveTraits } from '../ingestion/normalize.js';

/** The facts about a title that may be sent to an AI provider. */
export interface AiView {
  title: string;
  year: number | null;
  countries: string[];
  language: string | null;
  genres: string[];
  directors: string[];
  cast: string[];
  themes: string[];
  traits: string[];
  summary: string;
}

type AiSource = Pick<MediaDoc, 'openData' | 'genres' | 'keywords' | 'storyTraits'> & Partial<MediaDoc>;

/**
 * The single gate between the catalogue and any AI provider. TMDB's API terms prohibit using their content
 * "in connection with ... a machine learning (ML) or artificial intelligence (AI) based Application", so by
 * default only the openly licensed slice of a record passes. Returns null when a title has no open data.
 */
export function aiView(m: AiSource): AiView | null {
  const allowAll = env().TMDB_AI_USE_PERMITTED;
  const f = allowAll ? m : m.openData?.fields;
  const genres = allowAll ? m.genres : m.openData?.genres;
  const keywords = allowAll ? m.keywords : m.openData?.keywords;
  if (!f?.title) return null;
  // TMDB's overview is a short plot line and Wikipedia's a long introduction: together they say more than either.
  const overviews = [f.overview, m.openData?.fields?.overview].map((x) => x?.trim()).filter(Boolean);
  const summary = [...new Set(overviews)].join('\n').slice(0, 1_500);
  // Metadata-derived traits are recomputed from permitted text; stored ones may reflect TMDB keywords.
  const traits = [
    ...deriveTraits(keywords ?? [], summary).map((t) => t.key),
    ...m.storyTraits.tags.filter((t) => t.source === 'llm' && t.confidence >= 0.4).map((t) => t.key),
  ];
  return {
    title: f.title,
    year: f.releaseDate ? new Date(f.releaseDate).getUTCFullYear() : null,
    countries: (f.originCountries ?? []).map(countryLabel),
    language: f.originalLanguage ? languageLabel(f.originalLanguage) : null,
    genres: (genres ?? []).map((g) => g.name),
    directors: (f.crew ?? []).filter((c) => c.job === 'Director').map((c) => c.name),
    cast: (f.cast ?? []).slice(0, 5).map((c) => c.name),
    themes: (keywords ?? []).slice(0, 15),
    traits: [...new Set(traits)].map((k) => labelFor('trait', k)),
    summary,
  };
}

/** Canonical text for embedding. Null when there is not enough permitted text to be meaningful. */
export function aiDocument(m: AiSource): string | null {
  const v = aiView(m);
  if (!v || (!v.summary && v.themes.length < 3)) return null;
  const line = (name: string, xs: string[]) => (xs.length ? `${name}: ${xs.join(', ')}.` : '');
  return [
    `${v.title}${v.year ? ` (${v.year})` : ''}.`,
    line('Genres', v.genres),
    line('Storytelling', v.traits),
    line('Themes', v.themes),
    line('Origin', [...v.countries, ...(v.language ? [`${v.language} language`] : [])]),
    line('Directed by', v.directors),
    v.summary,
  ]
    .filter(Boolean)
    .join('\n');
}

export function aiContentHash(m: AiSource): string | null {
  const doc = aiDocument(m);
  return doc === null ? null : sha256(doc);
}
