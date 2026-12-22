# CineMind — Implementation Roadmap

Execution follows Phases 0 → 7 strictly in order. No major phase starts until the preceding phase satisfies its acceptance criteria and regression tests pass.

---

## Phase 0 — Repository Audit & System Design *(Current — Complete, Awaiting Approval)*
- **Objectives:** Inspect repository & local environment/credentials, produce architecture and execution docs, identify open decisions and required keys.
- **Deliverables:** `PROJECT_AUDIT.md`, `ARCHITECTURE.md`, `DATABASE_DESIGN.md`, `RECOMMENDATION_ENGINE.md`, `AI_LEARNING_SYSTEM.md`, `API_SPECIFICATION.md`, `TESTING_STRATEGY.md`, `IMPLEMENTATION_ROADMAP.md`, `DEVELOPMENT_STATUS.md`.
- **Gate:** User approval of architecture, DB isolation, embedding dimensions, auth, and env strategy.

## Phase 1 — Foundation
- **Objectives:** Bootstrap repository, database, auth, TMDB integration, core schemas, ingestion & search APIs.
- **Dependencies:** Phase 0 approval, `TMDB_API_READ_ACCESS_TOKEN` (or `TMDB_API_KEY`) for live TMDB tests, `MONGODB_URI` with isolated `MONGODB_DB_NAME=cinemind`.
- **Tasks:**
  1. Initialize Git, `.gitignore`, root workspace scripts, `frontend/` (Next.js TS + Tailwind) and `backend/` (Express 5 + TS + Zod + Vitest).
  2. Create `backend/.env.example` and validated env loader (`config/env.ts`) with DB-name isolation guard.
  3. Implement MongoDB connection, Mongoose schemas (core collections), and `scripts/sync-indexes.ts`.
  4. Implement auth (`register`, `login`, `refresh`, `logout`, `me`) with HTTP-only cookies + rotation + tests.
  5. Implement modular `MetadataProvider` (`TmdbProvider` primary, `OmdbProvider` optional stub/adapter).
  6. Implement `movies`, `series`, `seasons`, `episodes`, `discovery`, `search`, and MongoDB-leased `ingestionJobs` runner.
  7. Seed global diverse initial catalogue slice (multiple regions: US, IN/regional, KR, JP, CN/HK, FR, ES, DE, IT, Nordic, IR, TR, EG, Africa, LatAm, indie/documentaries) via real TMDB API when key is available.
- **Acceptance Criteria:** Build/lint/typecheck pass; auth + dedupe + ingestion + search tests pass; health endpoint confirms isolated DB connection; live TMDB query works (or clean `PROVIDER_KEY_MISSING` verified if key not yet supplied).

## Phase 2 — Complete PWA Interface
- **Objectives:** Build the cinematic design system, responsive navigation, all core browse/detail/list screens, and genuine installable PWA.
- **Dependencies:** Phase 1 complete.
- **Tasks:**
  1. Define design tokens (deep charcoal, midnight navy, restrained warm-amber/slate accents, refined display + body typography, zero neon/glassmorphism clutter).
  2. Build responsive shell (desktop left/top rail, mobile bottom nav, safe-area insets, network-offline banner).
  3. Implement pages: Discover, Global Explorer, Genre/Country/Language Explorers, Search, Movie Details, TV Series/Season/Episode Details, Watchlist, Watched History, Settings, Auth.
  4. Implement locked `2:3` poster cards, backdrop heroes, attribution footer, skeleton loaders, empty/error states.
  5. Build Web App Manifest, icons (`192`, `512`, `maskable`, `apple-touch-icon`), service worker (app-shell + recently viewed metadata cache, strict private-API exclusion), `/offline` fallback, Android install prompt + iOS Add-to-Home-Screen guide.
- **Acceptance Criteria:** All core screens backed by real Phase 1 APIs; zero dead buttons; responsive desktop (`1440px`) + tablet + mobile (`390px`) verified in Playwright; installable manifest & SW verified.

## Phase 3 — Personal Taste Intelligence
- **Objectives:** Multidimensional taste profile, onboarding, immutable feedback pipeline, incremental learning, corrections, and editing UI.
- **Dependencies:** Phase 2 complete.
- **Tasks:**
  1. Implement pure learning engine (`learning/`) with signal table, EMA update, time decay, confidence saturation, correction replay, and diff generator.
  2. Implement `feedbackEvents`, `tasteProfiles`, `tasteProfileSnapshots`, and `learningJobs`.
  3. Implement onboarding flow (skippable steps: favorite/disliked movies, ratings, genres, storytelling traits, pacing, languages, exclusions).
  4. Implement Ratings & Feedback UI, quick feedback widgets across cards/detail pages, Taste Intelligence Dashboard, manual profile overrides with `userLocked`, and Learning History timeline.
- **Acceptance Criteria:** Every feedback type persists idempotently; rating correction appends event without erasing history; single movie produces bounded low confidence; unit + integration tests prove profile deltas change predictably.

## Phase 4 — Hybrid Recommendation Engine & Embeddings
- **Objectives:** Batched embedding pipeline, vector search adapter, Stages A–E (candidates, filters, weighted scoring, item-item similarity, exploration, MMR diversity), and evaluation harness.
- **Dependencies:** Phase 3 complete + OpenAI key (for live embeddings) + Atlas Vector Search index creation.
- **Tasks:**
  1. Implement `EmbeddingProvider` (OpenAI + configurable dimensions), content-hash gating, batched `embeddings` job runner.
  2. Implement `AtlasVectorSearchAdapter` + `InMemoryCosineAdapter` fallback (with tests for both).
  3. Build pure engine stages A–E driven by active `modelConfigurations`.
  4. Build `/recommendations/for-you`, `/hidden-gems`, `/similar`, `/history`, and Personalized For You UI.
  5. Build chronological holdout replay evaluator (`Precision@K`, `Recall@K`, `NDCG@K`, diversity, novelty, coverage).
  6. Record actual latency & quality benchmarks.
- **Acceptance Criteria:** End-to-end test proves submitting real positive/negative feedback changes subsequent `/for-you` ranking; watched/rejected titles excluded; MMR diversity verified; zero-leakage evaluator works and reports real metrics or `insufficient_data`.

## Phase 5 — Conversational AI Assistant & RAG
- **Objectives:** Grounded natural-language movie assistant with structured intent parsing, session mood, RAG context retrieval, refinement, and validated explanations.
- **Dependencies:** Phase 4 complete + verified `OPENAI_MODEL` / `OPENAI_FAST_MODEL`.
- **Tasks:**
  1. Version-controlled prompt configs in `modelConfigurations`.
  2. Implement structured intent & constraint parser (`OPENAI_FAST_MODEL` + Zod).
  3. Implement rolling conversation state/summary (no full-transcript bloat).
  4. Implement Stage F RAG context assembler + explanation generator + deterministic template fallback.
  5. Strict grounding validator rejecting any unretrieved `mediaId`.
  6. Implement async written-feedback trait extractor feeding back into Phase 3 pipeline.
  7. Build AI Movie Assistant UI with structured movie cards, chips showing interpreted constraints, refinement prompts, and direct feedback buttons.
- **Acceptance Criteria:** Conversational queries like "fast-paced Korean thriller" or "like Mirage without watched movies" translate into real filtered/ranked results; follow-up refinement keeps prior context; zero hallucinated movie IDs.

## Phase 6 — Advanced Personalization & Taste Analytics
- **Objectives:** Data-gated advanced ranking, contextual exploration tuning, richer global discovery, complete analytics & evaluation UI.
- **Dependencies:** Phase 5 complete.
- **Tasks:**
  1. Story-trait LLM enrichment job (versioned prompts, cached on doc) for sparse international titles.
  2. Implement contextual bandit / tunable exploration buckets across genres/countries.
  3. Implement trainable pairwise/logistic learning-to-rank module (activates strictly when ≥ 150 labeled pairs exist; reports readiness otherwise).
  4. Document collaborative filtering readiness gate (deferred while single-user).
  5. Complete Taste Analytics & Recommendation History pages with real charts/metrics + evaluation runner trigger.
- **Acceptance Criteria:** Enriched traits visibly improve recall on international/niche queries; exploration buckets audited; analytics displays only real stored data.

## Phase 7 — Production Readiness
- **Objectives:** Full QA, security hardening, performance benchmarking, index verification, PWA/offline verification, deployment docs.
- **Dependencies:** Phase 6 complete.
- **Tasks:**
  1. Execute full unit, integration, eval, and Playwright E2E suites.
  2. Security audit (headers, CORS, cookies, rate limits, Zod validation, secret scan, npm audit).
  3. Database index & explain-plan check; Atlas Vector Search verification.
  4. Performance benchmark suite & mobile Lighthouse PWA check.
  5. Write `docs/DEPLOYMENT.md` and `docs/PRODUCTION_READINESS_REPORT.md` plus complete `README.md`.
- **Acceptance Criteria:** All Part 18 final acceptance criteria verified with evidence; known limitations (e.g., TMDB coverage boundaries, missing optional keys) explicitly documented.
