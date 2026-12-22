# CineMind — System Architecture

## 1. Architectural Principles

1. **Deterministic Core, LLM at the Edges:** Candidate retrieval, hard filtering, weighted scoring, incremental preference updates, diversity reranking (MMR), and evaluation metrics run deterministically in pure TypeScript with zero LLM calls. OpenAI models handle only tasks requiring language understanding or generation: natural-language intent parsing, structured feedback trait extraction, movie-trait enrichment when metadata is sparse, and grounded explanations.
2. **Strict Separation of Concerns:** The recommendation engine (`backend/src/modules/recommendations/engine/`) and learning engine (`backend/src/modules/taste-profile/learning/`) are pure domain modules with no Express, HTTP, or React dependencies. They can be unit-tested, replayed offline, and benchmarked independently.
3. **Modular Monolith (No Microservices):** A clean single Express backend with well-bounded feature modules + in-process background job worker queue backed by MongoDB (`ingestionJobs`, `learningJobs`) avoids distributed-systems complexity while keeping heavy work out of request/response cycles.
4. **Server-Side Secrets Only:** All TMDB, OMDb, MongoDB, and OpenAI credentials live exclusively on the backend. The Next.js PWA communicates only with CineMind's REST API (or same-origin API rewrite/proxy).
5. **Grounded Truth:** Every movie/series recommended by the AI assistant must reference an actual MongoDB document ID backed by a verified provider ID (`tmdbId`). LLM outputs are validated via Zod schemas and cross-checked against retrieved candidate IDs before reaching the client.
6. **Provider Abstraction:** Metadata providers (`MetadataProvider`), LLM providers (`LlmProvider`), and embedding providers (`EmbeddingProvider`) sit behind clean TypeScript interfaces so swapping or adding providers requires minimal change.

---

## 2. High-Level Architecture

```mermaid
flowchart TB
    subgraph Client["Frontend (Next.js App Router + PWA)"]
        UI["Pages: Discover, For You, Assistant, Explorers, Details, Watchlist, History, Analytics, Settings"]
        SW["Service Worker & Manifest (App Shell, Offline Fallback, Recently Viewed Cache)"]
    end

    subgraph API["Backend (Node.js 24 + Express 5 + TypeScript + Zod)"]
        MW["Auth, Rate Limit, Request ID, Error Handler, Security Headers"]
        CTRL["REST Controllers (/api/v1/*)"]
        REC["Pure Recommendation Engine (Stages A-E)"]
        LEARN["Pure Incremental Learning Engine"]
        RAG["RAG Context Assembler & Explanation Validator (Stage F)"]
        ING["Ingestion & Trait Enrichment Services"]
        JOBS["MongoDB-Backed Background Job Runner"]
    end

    subgraph Data["MongoDB Atlas (Isolated DB: cinemind)"]
        COL["Relational/Document Collections (movies, series, users, tasteProfiles, feedbackEvents, ...)"]
        VEC["Unified embeddings Collection + Atlas Vector Search Index"]
    end

    subgraph External["External Providers (Server-Side Only)"]
        TMDB["TMDB API v3 (Primary Metadata)"]
        OMDB["OMDb API (Optional External Ratings)"]
        OAI["OpenAI API (Chat + Embeddings)"]
    end

    UI <--> SW
    UI <-->|"HTTPS JSON + HTTP-only Cookie"| MW
    MW --> CTRL
    CTRL --> REC
    CTRL --> LEARN
    CTRL --> RAG
    CTRL --> COL
    REC --> COL
    REC --> VEC
    LEARN --> COL
    RAG --> REC
    RAG --> OAI
    CTRL -->|"Enqueue"| JOBS
    JOBS --> ING
    ING --> TMDB
    ING --> OMDB
    ING --> OAI
    ING --> COL
    ING --> VEC
```

---

## 3. Repository Structure

Matches the specification's suggested layout with a root `package.json` using npm workspaces (or separate scripts coordinated from root; see Open Decisions in Phase 0 summary).

```text
cinemind/
├── frontend/
│   ├── app/                      # Next.js App Router pages & layouts
│   │   ├── (auth)/               # login, register
│   │   ├── onboarding/           # guided taste calibration flow
│   │   ├── discover/             # global discovery + mood entry
│   │   ├── for-you/              # personalized feed + diversity controls
│   │   ├── assistant/            # conversational AI movie assistant
│   │   ├── explore/              # global, genres, countries, languages
│   │   ├── movies/[id]/          # movie details + feedback actions
│   │   ├── series/[id]/          # TV series, seasons, episodes details
│   │   ├── watchlist/            # saved items with filters & sort
│   │   ├── history/              # watched/abandoned history & rec history
│   │   ├── ratings/              # ratings, likes/dislikes & written notes
│   │   ├── taste/                # taste intelligence & learning history
│   │   ├── search/               # instant hybrid search
│   │   ├── settings/             # profile, exclusions, PWA, provider info
│   │   └── offline/              # PWA offline fallback route
│   ├── components/
│   │   ├── ui/                   # shadcn/ui primitives (customized tokens)
│   │   ├── layout/               # desktop rail, mobile bottom nav, header
│   │   ├── media/                # poster cards (2:3 locked), backdrops, badges
│   │   └── feedback/             # quick-rate, reject-with-reason, save controls
│   ├── features/                 # feature-scoped containers & state
│   ├── hooks/                    # PWA install, network status, debounce, etc.
│   ├── lib/                      # api client, formatting, zod schemas
│   ├── services/                 # typed REST API wrappers
│   ├── styles/                   # design tokens & global Tailwind CSS
│   └── public/                   # manifest, icons, splash assets, sw.js
│
├── backend/
│   ├── src/
│   │   ├── config/               # env validation (Zod), db, logger, providers
│   │   ├── modules/
│   │   │   ├── auth/
│   │   │   ├── users/
│   │   │   ├── movies/
│   │   │   ├── series/           # series, seasons, episodes
│   │   │   ├── discovery/        # global/genre/country/language + hidden gems
│   │   │   ├── recommendations/
│   │   │   │   └── engine/       # PURE TS: candidates, filter, score, mmr, eval
│   │   │   ├── taste-profile/
│   │   │   │   └── learning/     # PURE TS: signals, decay, delta calculator
│   │   │   ├── feedback/         # immutable feedbackEvents + corrections
│   │   │   ├── watch-history/
│   │   │   ├── watchlist/
│   │   │   ├── ai-assistant/     # intent parser, session mood, refinement
│   │   │   ├── embeddings/       # batch embedder, vector query, local fallback
│   │   │   ├── rag/              # context retriever & grounding validator
│   │   │   ├── ingestion/        # TMDB/OMDb adapters, dedupe, trait enricher
│   │   │   └── analytics/        # taste breakdown, eval metrics, replay
│   │   ├── jobs/                 # MongoDB-leased background job runner
│   │   ├── middleware/           # auth, validate, errorHandler, rateLimit
│   │   ├── shared/               # domain types, errors, pagination, constants
│   │   ├── utils/                # cosine similarity, hashing, retry/backoff
│   │   └── server.ts
│   └── tests/
│       ├── unit/
│       ├── integration/
│       └── eval/                 # recommendation replay & Precision/NDCG tests
│
├── docs/                         # Phase 0 specs + DEVELOPMENT_STATUS.md
├── scripts/                      # index sync, seed/backfill, eval runner
└── README.md
```

---

## 4. Technology Stack Decisions

| Layer | Choice | Rationale |
|---|---|---|
| Frontend Framework | Next.js (App Router) + React + TypeScript | SSR/metadata for movie pages, image optimization, clean file routing, strong PWA compatibility. |
| Styling & UI | Tailwind CSS + shadcn/ui + Framer Motion | Full control over cinematic deep-charcoal/midnight-navy design tokens with accessible Radix primitives and restrained motion. |
| Data Fetching | TanStack Query | Caching, request deduplication, optimistic watchlist/feedback updates, stale-while-revalidate UX. |
| PWA | Web App Manifest + dedicated Service Worker (`sw.js` via `@serwist/next` or explicit Workbox/Cache API build) | Reliable installability (Android + iOS Add to Home Screen), offline shell, safe caching rules avoiding private API leaks. |
| Backend Runtime | Node.js 24 + Express 5 + TypeScript | Matches installed runtime and `Ai Job` conventions; native async error forwarding in Express 5. |
| Validation | Zod (shared contracts) | Strict runtime validation on env vars, REST bodies/queries, external API payloads, and structured LLM outputs. |
| Database | MongoDB Atlas + Mongoose | Document model fits multi-region titles, alternative titles, nested credits/traits, and evolving profile snapshots; Atlas Vector Search avoids running a separate vector DB. |
| Auth | Argon2id / bcrypt + Short-lived JWT Access Token + Rotating HTTP-only Refresh Cookie | Safe against XSS token exfiltration; cleanly scoped by `userId` for personal use today and multi-user later. |
| AI / LLM | OpenAI SDK (`OPENAI_MODEL`, `OPENAI_FAST_MODEL`) | Configurable models; fast model for intent extraction/structured JSON, main model for nuanced explanations & trait extraction. |
| Embeddings | OpenAI `text-embedding-3-large` (configurable `dimensions`: 1536 default recommendation, 3072 optional) | High semantic fidelity across multilingual cinema metadata; content-hash gated so unchanged docs are never re-embedded. |
| Metadata | TMDB API v3 (primary) + OMDb API (optional) | Broadest legitimate global catalogue; external ratings stored distinctly from TMDB vote averages. |
| Background Jobs | MongoDB-leased job worker (`ingestionJobs`, `learningJobs`) | Survives restarts, supports idempotent retries, rate limits, and zero Redis dependency at Phase 1–6 scale. |

---

## 5. Key Design Concerns

### 5.1 Image Optimization & TMDB Compliance
- Never proxy massive binary posters through Express; render TMDB CDN URLs (`https://image.tmdb.org/t/p/{size}{path}`) via Next.js `<Image>` with `w342`/`w500` for grids and `w780`/`w1280` for backdrops.
- Enforce `aspect-[2/3]` for posters and `aspect-video` for backdrops with styled charcoal fallback silhouettes when artwork is missing.
- Display required TMDB attribution notice in the footer and settings/about page.

### 5.2 Vector Search Portability & Atlas M0 Safety
- Consolidate embeddings in a single `embeddings` collection indexed by one Atlas Vector Search index (filtering on `entityType`, `mediaType`, `originalLanguage`, `originCountries`, `releaseYear`, `genres`).
- Provide a `VectorSearchAdapter` interface with two implementations:
  1. `AtlasVectorSearchAdapter` (`$vectorSearch` aggregation pipeline in production/Atlas).
  2. `InMemoryCosineAdapter` (unit/integration tests and fallback when Atlas index isn't provisioned yet, clearly flagged in health status & logs — never silently pretending to use Atlas).

### 5.3 Rate Limits, Timeouts & Resilience
- Every outbound HTTP call (`TMDB`, `OMDb`, `OpenAI`) uses `AbortSignal.timeout`, exponential backoff with jitter on `429`/`5xx`, and concurrency limits (`p-limit`).
- Request deduplication for concurrent identical TMDB fetches during browse/search.
- No bulk ingestion or batch embedding runs inside user-facing HTTP requests; endpoints enqueue jobs and return `202 Accepted` with a job ID.

### 5.4 Security Baseline
- `helmet` security headers, strict CORS origin allowlist, `express-rate-limit` (stricter on `/auth/*` and `/assistant/*`).
- Passwords hashed with `bcryptjs` (cost 12) or Node-compatible Argon2; refresh tokens stored hashed in MongoDB and rotated on refresh.
- Input sanitization: never pass raw user strings into MongoDB `$regex` unescaped or `$where`; validate all ObjectIds and filter enums via Zod.
- PWA service worker explicitly bypasses `/api/v1/auth/*`, `/api/v1/taste/*`, `/api/v1/assistant/*`, and mutating requests from persistent caches so private data is never exposed on shared devices.
- Database guard: startup validates `MONGODB_DB_NAME` is explicitly configured (e.g., `cinemind`) so credentials shared with another project cannot collide with another app's collections.
