import mongoose, { Schema, model, type PipelineStage, type Types } from 'mongoose';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import type { MediaType } from '../../shared/contracts.js';
import { cosine } from '../../utils/misc.js';

const { Binary } = mongoose.mongo;
type PackedVector = InstanceType<typeof Binary>;
/** BSON float32 vectors take about 6 KB at 1536 dimensions, against 20 KB as an array of doubles. Atlas indexes both. */
export const packVector = (v: ArrayLike<number>): PackedVector => Binary.fromFloat32Array(Float32Array.from(v));
export const unpackVector = (v: PackedVector): Float32Array => v.toFloat32Array();

export interface EmbeddingDoc {
  _id: Types.ObjectId;
  entityType: 'movie' | 'series' | 'user_taste_positive' | 'user_taste_negative';
  entityId: Types.ObjectId;
  userId: Types.ObjectId | null;
  mediaType: MediaType | null;
  model: string;
  dimensions: number;
  vector: PackedVector;
  contentHash: string | null;
  weight?: number;
  sampleCount?: number;
  filters: { genres: string[]; originalLanguage: string | null; originCountries: string[]; releaseYear: number | null; isAdult: boolean };
}
const schema = new Schema<EmbeddingDoc>(
  {
    entityType: { type: String, required: true },
    entityId: { type: Schema.Types.ObjectId, required: true },
    userId: { type: Schema.Types.ObjectId, default: null },
    mediaType: { type: String, default: null },
    model: { type: String, required: true },
    dimensions: { type: Number, required: true },
    vector: { type: Schema.Types.Mixed, required: true },
    contentHash: { type: String, default: null },
    weight: Number,
    sampleCount: Number,
    filters: { type: Schema.Types.Mixed, default: () => ({}) },
  },
  { timestamps: true, minimize: false, collection: 'embeddings', suppressReservedKeysWarning: true },
);
schema.index({ entityType: 1, entityId: 1, model: 1, dimensions: 1 }, { unique: true });
schema.index({ userId: 1, entityType: 1 });
export const Embedding = model<EmbeddingDoc>('Embedding', schema);

export const VECTOR_INDEX = 'cinemind_vector_index';
export const vectorIndexDefinition = () => ({
  name: VECTOR_INDEX,
  type: 'vectorSearch',
  definition: {
    fields: [
      { type: 'vector', path: 'vector', numDimensions: env().EMBEDDING_DIMENSIONS, similarity: 'cosine' },
      ...['entityType', 'model', 'mediaType', 'filters.genres', 'filters.originalLanguage', 'filters.originCountries', 'filters.releaseYear', 'filters.isAdult'].map(
        (path) => ({ type: 'filter', path }),
      ),
    ],
  },
});

export interface VectorQuery {
  vector: ArrayLike<number>;
  limit: number;
  mediaTypes?: MediaType[];
  genres?: string[];
  languages?: string[];
  countries?: string[];
  /** Left out before the limit applies, so hidden titles do not use up the places. */
  without?: { ids: ReadonlySet<string>; genres: string[]; languages: string[]; countries: string[] };
}
export interface VectorHit {
  id: string;
  mediaType: MediaType;
  score: number;
}
export interface VectorSearchAdapter {
  readonly mode: 'atlas' | 'memory_fallback';
  search(q: VectorQuery): Promise<VectorHit[]>;
}

/** Vectors from another model or size are never comparable, so every query pins both. */
export const currentSpace = () => ({ model: env().OPENAI_EMBEDDING_MODEL, dimensions: env().EMBEDDING_DIMENSIONS });

function assertDimensions(v: ArrayLike<number>): void {
  if (v.length !== env().EMBEDDING_DIMENSIONS) {
    throw new Error(`Query vector has ${v.length} dimensions; this deployment uses ${env().EMBEDDING_DIMENSIONS}`);
  }
}

export class AtlasVectorSearchAdapter implements VectorSearchAdapter {
  readonly mode = 'atlas' as const;
  async search(q: VectorQuery): Promise<VectorHit[]> {
    assertDimensions(q.vector);
    const filter: Record<string, unknown>[] = [
      { entityType: { $in: q.mediaTypes?.length ? q.mediaTypes : ['movie', 'series'] } },
      { model: currentSpace().model },
      { 'filters.isAdult': false },
    ];
    if (q.genres?.length) filter.push({ 'filters.genres': { $in: q.genres } });
    if (q.languages?.length) filter.push({ 'filters.originalLanguage': { $in: q.languages } });
    if (q.countries?.length) filter.push({ 'filters.originCountries': { $in: q.countries } });
    const { without } = q;
    if (without?.genres.length) filter.push({ 'filters.genres': { $nin: without.genres } });
    if (without?.languages.length) filter.push({ 'filters.originalLanguage': { $nin: without.languages } });
    if (without?.countries.length) filter.push({ 'filters.originCountries': { $nin: without.countries } });
    // The index cannot filter by id, so ask for enough to still fill the list once those are taken out.
    const limit = Math.min(1_000, q.limit + (without?.ids.size ?? 0));
    const rows = await Embedding.aggregate<{ entityId: Types.ObjectId; mediaType: MediaType; score: number }>([
      {
        $vectorSearch: {
          index: VECTOR_INDEX,
          path: 'vector',
          queryVector: Array.from(q.vector),
          numCandidates: Math.min(10_000, limit * 15),
          limit,
          filter: { $and: filter },
        },
      },
      { $project: { entityId: 1, mediaType: 1, score: { $meta: 'vectorSearchScore' } } },
    ]);
    // Atlas reports cosine as (1 + cos) / 2.
    return rows
      .map((r) => ({ id: String(r.entityId), mediaType: r.mediaType, score: 2 * r.score - 1 }))
      .filter((h) => !without?.ids.has(h.id))
      .slice(0, q.limit);
  }
}

/** Below this the average is mostly the few titles themselves. */
const MIN_FOR_MEAN = 50;

interface CachedVector {
  id: string;
  mediaType: MediaType;
  vector: Float32Array;
  filters: EmbeddingDoc['filters'];
}

/** Every title vector for the current space, held as Float32 (about 6 KB per title at 1536 dimensions). */
class VectorCache {
  private common: { of: Map<string, CachedVector>; mean: Float32Array } | null = null;
  private entries: Map<string, CachedVector> | null = null;
  private loading: Promise<Map<string, CachedVector>> | null = null;
  private space = '';

  invalidate(): void {
    this.entries = null;
    this.loading = null;
  }
  async all(): Promise<Map<string, CachedVector>> {
    const space = JSON.stringify(currentSpace());
    if (space !== this.space) this.invalidate();
    this.space = space;
    if (this.entries) return this.entries;
    const loading = (this.loading ??= this.load());
    const entries = await loading;
    if (this.loading === loading) [this.entries, this.loading] = [entries, null];
    return entries;
  }
  /** The average title. Subtracting it leaves what is distinctive about each one. Null for a tiny catalogue. */
  async mean(): Promise<Float32Array | null> {
    const entries = await this.all();
    if (entries.size < MIN_FOR_MEAN) return null;
    if (this.common?.of !== entries) {
      const sum = new Float64Array(env().EMBEDDING_DIMENSIONS);
      for (const { vector } of entries.values()) for (let i = 0; i < sum.length; i++) sum[i]! += vector[i]!;
      this.common = { of: entries, mean: Float32Array.from(sum, (x) => x / entries.size) };
    }
    return this.common.mean;
  }
  private async load(): Promise<Map<string, CachedVector>> {
    const map = new Map<string, CachedVector>();
    const cursor = Embedding.find({ entityType: { $in: ['movie', 'series'] }, ...currentSpace() })
      .select('entityId mediaType vector filters')
      .lean<EmbeddingDoc[]>()
      .cursor();
    for await (const e of cursor) {
      const id = String(e.entityId);
      map.set(id, { id, mediaType: e.mediaType!, vector: unpackVector(e.vector), filters: e.filters });
    }
    return map;
  }
}
export const vectorCache = new VectorCache();

export class InMemoryCosineAdapter implements VectorSearchAdapter {
  readonly mode = 'memory_fallback' as const;
  async search(q: VectorQuery): Promise<VectorHit[]> {
    assertDimensions(q.vector);
    const hits: VectorHit[] = [];
    const { without } = q;
    for (const e of (await vectorCache.all()).values()) {
      const f = e.filters;
      if (f.isAdult) continue;
      if (q.mediaTypes?.length && !q.mediaTypes.includes(e.mediaType)) continue;
      if (q.genres?.length && !q.genres.some((g) => f.genres.includes(g))) continue;
      if (q.languages?.length && !(f.originalLanguage && q.languages.includes(f.originalLanguage))) continue;
      if (q.countries?.length && !q.countries.some((c) => f.originCountries.includes(c))) continue;
      if (without) {
        if (without.ids.has(e.id)) continue;
        if (without.genres.some((g) => f.genres.includes(g))) continue;
        if (f.originalLanguage && without.languages.includes(f.originalLanguage)) continue;
        if (without.countries.some((c) => f.originCountries.includes(c))) continue;
      }
      hits.push({ id: e.id, mediaType: e.mediaType, score: cosine(q.vector, e.vector) });
    }
    return hits.sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1)).slice(0, q.limit);
  }
}

let adapter: { impl: VectorSearchAdapter; reason: string | null } | null = null;

/** Chooses the vector backend once at startup. The choice and the reason for it are shown on /health. */
export async function initVectorSearch(): Promise<void> {
  const mode = env().VECTOR_SEARCH_MODE;
  if (mode === 'memory') {
    adapter = { impl: new InMemoryCosineAdapter(), reason: 'VECTOR_SEARCH_MODE=memory' };
    return;
  }
  let reason: string;
  try {
    // Mongoose's stage types do not include $listSearchIndexes yet.
    const stage = { $listSearchIndexes: { name: VECTOR_INDEX } } as unknown as PipelineStage;
    const indexes = await Embedding.aggregate<{ name: string; queryable: boolean }>([stage]);
    if (indexes[0]?.queryable) {
      adapter = { impl: new AtlasVectorSearchAdapter(), reason: null };
      return;
    }
    reason = indexes.length ? `Index ${VECTOR_INDEX} is still building` : `Index ${VECTOR_INDEX} does not exist (run npm run indexes)`;
  } catch {
    reason = 'This MongoDB deployment does not support Atlas Vector Search';
  }
  if (mode === 'atlas') throw new Error(`VECTOR_SEARCH_MODE=atlas but vector search is unavailable: ${reason}`);
  logger.warn({ reason }, 'Vector search is using the in-memory fallback');
  adapter = { impl: new InMemoryCosineAdapter(), reason };
}

export const vectorSearch = (): VectorSearchAdapter => (adapter ??= { impl: new InMemoryCosineAdapter(), reason: 'not initialised' }).impl;
export const vectorSearchStatus = () => ({ mode: vectorSearch().mode, reason: adapter!.reason });

export async function vectorsFor(ids: Iterable<string>): Promise<Map<string, Float32Array>> {
  const all = await vectorCache.all();
  const out = new Map<string, Float32Array>();
  for (const id of ids) {
    const v = all.get(id);
    if (v) out.set(id, v.vector);
  }
  return out;
}
