# CineMind — Database Design (MongoDB Atlas)

**Database Name:** `cinemind` (strictly isolated from any other project database even when reusing an Atlas cluster).  
**ORM / ODM:** Mongoose with strict schemas, `timestamps: true`, `schemaVersion` fields on evolving domain documents, and explicit indexes created via versioned migration script (`scripts/sync-indexes.ts`).

---

## 1. Entity Relationship Overview

```mermaid
erDiagram
    users ||--|| tasteProfiles : has
    users ||--o{ tasteProfileSnapshots : versions
    users ||--o{ feedbackEvents : generates
    users ||--o{ watchHistory : tracks
    users ||--o{ watchlists : saves
    users ||--o{ recommendationHistory : receives
    users ||--o{ conversations : participates
    movies ||--o{ embeddings : indexed_by
    series ||--o{ seasons : contains
    seasons ||--o{ episodes : contains
    series ||--o{ embeddings : indexed_by
    movies ||--o{ feedbackEvents : targets
    series ||--o{ feedbackEvents : targets
    recommendationHistory ||--o{ feedbackEvents : attributes
```

---

## 2. Collections & Key Schema Details

### 2.1 `users`
- `_id`: ObjectId
- `email`: string (unique, lowercase, trimmed)
- `passwordHash`: string (never returned in API projections)
- `displayName`: string
- `role`: `'user' | 'admin'` (default `'user'`)
- `onboardingStatus`: `'not_started' | 'in_progress' | 'completed' | 'skipped'`
- `preferences`: `{ defaultLanguage: string, region: string, includeAdult: false, excludeWatchedByDefault: true, defaultExploreRatio: number }`
- `refreshTokenHashes`: `[{ tokenHash, familyId, expiresAt, createdAt, userAgent }]`
- `lastLoginAt`: Date
- Indexes: `{ email: 1 }` (unique), `{ 'refreshTokenHashes.expiresAt': 1 }`

### 2.2 `movies`
Global, language-agnostic movie catalogue records. **No fixed country/language whitelist.**
- `_id`: ObjectId
- `mediaType`: `'movie'`
- `canonicalKey`: string (unique deduplication key, e.g., `imdb:tt1375666` if known, else `tmdb:27205`)
- `externalIds`: `{ tmdbId: number, imdbId?: string, wikidataId?: string }`
- `title`: string (localized display title)
- `originalTitle`: string
- `alternativeTitles`: `[{ title: string, iso3166_1?: string, iso639_1?: string, type?: string }]`
- `overview`: string
- `tagline`: string
- `releaseDate`: Date | null
- `releaseYear`: number | null
- `regionalReleaseDates`: `[{ countryCode: string, date: Date, certification?: string, type?: number }]`
- `runtimeMinutes`: number | null
- `originalLanguage`: string (ISO 639-1, e.g., `en`, `ko`, `ta`, `fa`, `es`)
- `spokenLanguages`: `string[]` (ISO 639-1)
- `originCountries`: `string[]` (ISO 3166-1 alpha-2)
- `productionCountries`: `[{ code: string, name: string }]`
- `genres`: `[{ id: string, slug: string, name: string, source: 'tmdb' | 'inferred' }]`
- `keywords`: `string[]` (normalized lowercase TMDB keywords)
- `themes`: `string[]` (normalized storytelling/thematic tags)
- `storyTraits`:
  - `tags`: `[{ key: string, value: number (0..1), confidence: number (0..1), source: 'metadata' | 'llm' | 'user_feedback' }]`
  - `pacing`: `'slow_burn' | 'moderate' | 'fast_paced' | 'unknown'`
  - `pacingScore`: number | null (`0` slow → `1` fast)
  - `endingType`: `'satisfying' | 'open' | 'twist' | 'ambiguous' | 'bleak' | 'bittersweet' | 'unknown'`
  - `complexityScore`: number | null (`0..1`)
  - `extractedAt`: Date | null
  - `promptVersion`: string | null
- `cast`: `[{ personId: number, name: string, character?: string, order: number }]` (top 15 billed)
- `crew`: `[{ personId: number, name: string, job: string, department: string }]` (directors, writers, cinematographers, composers)
- `collection`: `{ tmdbCollectionId?: number, name?: string } | null` (identifies franchises vs standalone)
- `media`: `{ posterPath?: string, backdropPath?: string, trailerKey?: string }`
- `ratings`: **Strictly separated provenance!**
  - `tmdb`: `{ average: number, voteCount: number, popularity: number, fetchedAt: Date }`
  - `imdb`?: `{ average: number, voteCount: number, fetchedAt: Date }`
  - `rottenTomatoes`?: `{ criticsScore?: number, audienceScore?: number, fetchedAt: Date }`
  - `metacritic`?: `{ score?: number, fetchedAt: Date }`
- `watchProviders`: `[{ region: string, flatrate: string[], rent: string[], buy: string[], fetchedAt: Date }]`
- `isAdult`: boolean (default false)
- `provenance`: `{ primarySource: 'tmdb', sources: string[], lastSyncedAt: Date, detailLevel: 'summary' | 'full', contentHash: string, schemaVersion: number }`
- `embeddingStatus`: `{ model?: string, dimensions?: number, contentHash?: string, embeddedAt?: Date, state: 'pending' | 'ready' | 'stale' | 'failed' }`
- Indexes:
  - `{ 'externalIds.tmdbId': 1 }` (unique)
  - `{ 'externalIds.imdbId': 1 }` (unique, partialFilterExpression: string)
  - `{ canonicalKey: 1 }` (unique)
  - `{ originalLanguage: 1, releaseYear: -1 }`
  - `{ originCountries: 1, releaseYear: -1 }`
  - `{ 'genres.slug': 1, 'ratings.tmdb.voteCount': -1 }`
  - `{ 'storyTraits.tags.key': 1 }`
  - `{ keywords: 1 }`
  - `{ 'embeddingStatus.state': 1, 'provenance.lastSyncedAt': 1 }`
  - Atlas Text / Search index (or standard compound text index initially) on `title`, `originalTitle`, `alternativeTitles.title`, `overview`, `keywords`.

### 2.3 `series`, `seasons`, `episodes`
- **`series`**: mirrors `movies` metadata, provenance, ratings, `storyTraits`, `embeddingStatus`, plus:
  - `firstAirDate`, `lastAirDate`, `status` (`Returning Series`, `Ended`, `Canceled`, `In Production`)
  - `seriesType`: `'tv_series' | 'miniseries' | 'documentary_series' | 'anthology' | 'animation'`
  - `numberOfSeasons`, `numberOfEpisodes`, `episodeRunTimeMinutes: number[]`, `creators`, `networks`
  - Unique `{ 'externalIds.tmdbId': 1 }`, `{ canonicalKey: 1 }`, same language/country/genre indexes.
- **`seasons`**:
  - `seriesId` (ref), `tmdbSeasonId`, `seasonNumber`, `name`, `overview`, `airDate`, `episodeCount`, `posterPath`, `voteAverage`
  - Unique `{ seriesId: 1, seasonNumber: 1 }`.
- **`episodes`**:
  - `seriesId` (ref), `seasonId` (ref), `seasonNumber`, `episodeNumber`, `tmdbEpisodeId`, `name`, `overview`, `airDate`, `runtimeMinutes`, `stillPath`, `voteAverage`, `voteCount`
  - Unique `{ seriesId: 1, seasonNumber: 1, episodeNumber: 1 }`.

### 2.4 `embeddings` (Unified Vector Collection)
Consolidating vectors keeps Atlas Search index count to **1 index** (critical for M0/M2 clusters) and avoids bloating hot `movies`/`series` document scans.
- `_id`: ObjectId
- `entityType`: `'movie' | 'series' | 'user_taste_positive' | 'user_taste_negative' | 'feedback_note'`
- `entityId`: ObjectId (movie/series ID, user ID, or feedbackEvent ID)
- `userId`: ObjectId | null (set for user-scoped vectors)
- `mediaType`: `'movie' | 'series' | null`
- `model`: string (e.g., `text-embedding-3-large`)
- `dimensions`: number (e.g., `1536`)
- `vector`: `number[]`
- `textPreview`: string (structured metadata text actually embedded, capped)
- `contentHash`: string (SHA-256 of canonical input text; skips re-embedding when unchanged)
- `filters`: `{ genres: string[], originalLanguage?: string, originCountries: string[], releaseYear?: number, isAdult: boolean, voteCount?: number, storyTraitKeys: string[] }` (denormalized for Atlas `$vectorSearch` pre-filtering)
- `schemaVersion`: number
- Indexes:
  - `{ entityType: 1, entityId: 1, model: 1, dimensions: 1 }` (unique)
  - `{ userId: 1, entityType: 1 }`
  - **Atlas Vector Search Index (`cinemind_vector_index`):**
    - `vector`: cosine similarity, `numDimensions: 1536` (or `3072` per approval)
    - filter fields: `entityType`, `mediaType`, `filters.genres`, `filters.originalLanguage`, `filters.originCountries`, `filters.releaseYear`, `filters.isAdult`

### 2.5 `tasteProfiles`
One active multidimensional profile per user (`userId` unique).
- `_id`: ObjectId
- `userId`: ObjectId (unique)
- `version`: number (monotonically incremented on every learning/manual update)
- `positiveVectorRef`: `{ embeddingId?: ObjectId, sampleCount: number, totalWeight: number, updatedAt?: Date }`
- `negativeVectorRef`: `{ embeddingId?: ObjectId, sampleCount: number, totalWeight: number, updatedAt?: Date }`
- `genrePreferences`: Map/Array of `{ key, affinity (-1..+1), confidence (0..1), evidenceCount, lastUpdatedAt, userLocked?: boolean, explicitOverride?: number }`
- `storyTraitPreferences`: same structure for `plot_twists`, `nonlinear`, `time_travel`, `parallel_timelines`, `unreliable_narrator`, `psychological_complexity`, `strong_payoff`, `suspense`, `mystery_resolution`, `high_concept`, `emotional`, `world_building`, `realism`, `unpredictability`, plus dynamically discovered traits
- `pacingPreferences`: `{ slow_burn, moderate, fast_paced }` (each affinity + confidence + userLocked)
- `runtimePreference`: `{ preferredMin?: number, preferredMax?: number, toleranceWeight: number, confidence: number }`
- `formatPreference`: `{ standalone, franchise, movie, tv_series, miniseries, documentary }` (affinity + confidence)
- `endingPreference`: `{ satisfying, open, twist, ambiguous, bleak, bittersweet }` (affinity + confidence)
- `countryPreferences`: `[{ code: string, affinity, confidence, evidenceCount, excluded: boolean }]`
- `languagePreferences`: `[{ code: string, affinity, confidence, evidenceCount, excluded: boolean }]`
- `qualityPreferences`: `{ minRatingBias: number, hiddenGemAffinity: number (-1..+1), popularityTolerance: number (-1..+1), confidence: number }`
- `negativePreferences`:
  - `dislikedTraits`: `[{ key, strength (0..1), confidence, source }]`
  - `excludedGenres`: `string[]`
  - `excludedLanguages`: `string[]`
  - `excludedCountries`: `string[]`
  - `excludedTitleIds`: `ObjectId[]`
- `activeMood`: `{ text?: string, constraints?: Record<string, unknown>, setAt?: Date, expiresAt?: Date } | null`
- `seedExamples`: `{ liked: [{ mediaType, mediaId, weight, addedAt }], disliked: [{ mediaType, mediaId, weight, addedAt }] }`
- `stats`: `{ totalFeedbackEvents, ratingsCount, likesCount, dislikesCount, completionsCount, lastLearnedAt }`
- `schemaVersion`: number

### 2.6 `tasteProfileSnapshots`
Immutable history of profile states for rollback, learning timeline UI, and holdout replay evaluation.
- `userId`, `version`, `triggerEventId` (ref `feedbackEvents` | null), `triggerType` (`onboarding | feedback | correction | manual_edit | decay_job`), `diffSummary` (human-readable & structured deltas: field, before, after, reason), `profileSnapshot` (full snapshot or periodic full + deltas), `createdAt`.
- Index: `{ userId: 1, version: -1 }` (unique).

### 2.7 `feedbackEvents` (Immutable Event Log)
Never mutated or deleted on rating change; corrections append a new event with `supersedesEventId`.
- `_id`: ObjectId
- `userId`: ObjectId
- `idempotencyKey`: string (unique per user; prevents duplicate processing)
- `eventType`: `'rating' | 'like' | 'dislike' | 'completed' | 'abandoned' | 'saved' | 'unsaved' | 'rejected' | 'rec_clicked' | 'rec_ignored' | 'written_feedback' | 'search_query' | 'explicit_preference_edit' | 'onboarding_seed' | 'correction'`
- `target`: `{ mediaType?: 'movie' | 'series', mediaId?: ObjectId, tmdbId?: number } | null`
- `payload`: `{ rating?: number (1..10), progressPercent?: number, reasonCodes?: string[], text?: string, query?: string, preferenceEdits?: object, recommendationSetId?: ObjectId, position?: number }`
- `supersedesEventId`: ObjectId | null
- `signalStrength`: number (computed deterministically by learning policy)
- `extractedSignals`: `{ traits?: object[], sentiment?: string, extractorVersion?: string } | null`
- `processing`: `{ state: 'pending' | 'processed' | 'skipped' | 'failed', processedAt?: Date, appliedProfileVersion?: number, attempts: number, error?: string }`
- `occurredAt`: Date (client/actual event time, used for time decay)
- `createdAt`: Date
- Indexes:
  - `{ userId: 1, idempotencyKey: 1 }` (unique)
  - `{ userId: 1, occurredAt: -1 }`
  - `{ userId: 1, 'target.mediaId': 1, eventType: 1 }`
  - `{ 'processing.state': 1, createdAt: 1 }`

### 2.8 `watchHistory`
Current derived viewing state per user & title (history entries also allow rewatches via `sessions`).
- `userId`, `mediaType`, `mediaId`, `status`: `'completed' | 'in_progress' | 'abandoned' | 'rewatched'`
- `progressPercent`: number (`0..100`)
- `watchCount`: number
- `lastWatchedAt`: Date
- `sessions`: `[{ startedAt?, finishedAt?, status, progressPercent?, notes? }]`
- `latestRating`: number | null
- `latestReaction`: `'like' | 'dislike' | null`
- Indexes: `{ userId: 1, mediaType: 1, mediaId: 1 }` (unique), `{ userId: 1, status: 1, lastWatchedAt: -1 }`

### 2.9 `watchlists`
- `userId`, `mediaType`, `mediaId`, `priority`: `'high' | 'normal' | 'low'`, `source`: `'manual' | 'assistant' | 'for_you'`, `notes?`, `addedAt`
- Indexes: `{ userId: 1, mediaType: 1, mediaId: 1 }` (unique), `{ userId: 1, addedAt: -1 }`

### 2.10 `recommendationHistory`
Records every recommendation slate served for attribution, deduping/anti-repetition, and offline metrics (`Precision@K`, `NDCG@K`, acceptance rate).
- `userId`, `source`: `'for_you' | 'assistant' | 'similar' | 'hidden_gems' | 'explore'`
- `conversationId?`, `messageId?`
- `requestContext`: `{ query?, parsedIntent?, mood?, activeFilters? }`
- `profileVersion`: number
- `scoringConfigVersion`: string
- `items`: `[{ rank, mediaType, mediaId, tmdbId, finalScore, scoreBreakdown, diversityPenalty, explorationBucket: boolean, explanation?, explanationSource: 'template' | 'llm', interactionState?: 'shown' | 'clicked' | 'saved' | 'liked' | 'disliked' | 'rejected' | 'ignored' }]`
- `createdAt`
- Indexes: `{ userId: 1, createdAt: -1 }`, `{ userId: 1, 'items.mediaId': 1, createdAt: -1 }`

### 2.11 `conversations`
Compact conversational history with structured context state so we never resend the full transcript to GPT.
- `userId`, `title`, `rollingSummary`: string, `activeIntent`: structured JSON (last constraints/anchor titles/mood), `messages`: `[{ id, role: 'user' | 'assistant', content, extractedIntent?, recommendationSetId?, tokensUsed?, createdAt }]`, `isArchived`, `updatedAt`
- Indexes: `{ userId: 1, updatedAt: -1 }`

### 2.12 `ingestionJobs` & `learningJobs`
- Common fields: `jobType`, `status`: `'queued' | 'leased' | 'succeeded' | 'failed' | 'dead_letter'`, `payload`, `idempotencyKey` (unique where applicable), `priority`, `attempts`, `maxAttempts`, `runAfter`, `leasedBy`, `leaseExpiresAt`, `progress`: `{ total, completed, failed }`, `metrics`, `lastError`, `startedAt`, `finishedAt`.
- Indexes: `{ status: 1, runAfter: 1, priority: -1 }`, `{ leaseExpiresAt: 1 }`

### 2.13 `modelConfigurations`
Versioned scoring weights, learning parameters, and prompt/embedding configs so experiments and rollbacks are auditable.
- `configKey`: string (e.g., `scoring_weights`, `learning_policy`, `prompt_intent_parser`, `prompt_explanation`)
- `version`: string (unique per `configKey`)
- `isActive`: boolean
- `config`: mixed JSON (weights, decay half-life, MMR λ, prompt template)
- `evaluationNotes`: string
- `createdAt`, `activatedAt`
- Indexes: `{ configKey: 1, version: 1 }` (unique), `{ configKey: 1, isActive: 1 }`

---

## 3. Deduplication Strategy

1. Primary external key: `externalIds.tmdbId` (scoped separately in `movies` vs `series`).
2. Cross-provider canonical key: prefer `imdb:${imdbId}` whenever IMDb ID is returned from TMDB `external_ids` or OMDb, otherwise `tmdb:${tmdbId}`.
3. Ingestion uses atomic `findOneAndUpdate` upserts keyed by `canonicalKey` (with pre-check on `externalIds.tmdbId`) so concurrent jobs never create duplicate documents.
4. Merging updates preserves richer fields and never overwrites `user_feedback`-derived story traits or distinct provider ratings.
