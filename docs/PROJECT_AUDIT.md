# CineMind — Project Audit (Phase 0)

**Audit Date:** 2026-12-21  
**Workspace:** `c:\Users\tusha\OneDrive\Desktop\movie recom`  
**Repository State:** Empty greenfield directory (no source files, no `package.json`, no `.git` repository).

---

## 1. Repository Inspection Summary

| Area | Status | Findings |
|---|---|---|
| Root directory & structure | Empty | Zero files or subdirectories present. |
| Git repository | Missing | No `.git` directory initialized yet. |
| Frontend architecture | Not started | No Next.js, React, or UI code exists. |
| Backend architecture | Not started | No Express, TypeScript, or API code exists. |
| Package dependencies | Not started | No `package.json` or lockfile exists. |
| Environment configuration | Not started | No `.env` or `.env.example` exists in this repo. |
| Database connection & models | Not started | No MongoDB client, Mongoose schemas, or indexes exist. |
| APIs & integrations | Not started | No TMDB, OMDb, or OpenAI integrations exist. |
| Design components | Not started | No design tokens, typography, or component library exist. |
| Authentication | Not started | No user accounts, sessions, or JWT auth exist. |
| Movie data & metadata | Not started | No seed scripts, ingestion jobs, or cached records exist. |
| PWA configuration | Not started | No manifest, service worker, or app icons exist. |
| Build & deployment config | Not started | No `tsconfig.json`, Docker, CI, or hosting config exists. |
| Existing tests | Not started | No unit, integration, E2E, or eval suites exist. |

---

## 2. Classification Against Specification

1. **What already exists:** Nothing in the target workspace (`movie recom`). A separate sibling project on the machine (`Ai Job` — *Local WorkMan / EU Job Portal*) contains reusable **environment credentials** (checked by variable name only; no secrets copied or logged).
2. **What is working:** Local developer toolchain (verified below).
3. **What is incomplete:** Entire application (Phases 1–7).
4. **What is architecturally incorrect:** N/A (greenfield). We can design cleanly from day one with no legacy migration debt.
5. **What can be reused:**
   - Developer machine toolchain (`node`, `npm`, `pnpm`, `python`, `git`, `docker`).
   - Verified external service credentials referenced in `C:\Users\tusha\OneDrive\Desktop\Ai Job\server\.env` (subject to user approval and database isolation — see Section 4).
   - Proven local conventions from `Ai Job`: Express 5 + Mongoose + MongoDB Atlas + OpenAI SDK.
6. **What must be implemented:** Everything in Phases 1–7 (monorepo scaffolding, auth, TMDB ingestion, MongoDB schemas + Vector Search, full PWA UI, multidimensional taste intelligence, immutable feedback-learning pipeline, hybrid recommendation engine, conversational AI + RAG, evaluation harness, QA & deployment docs).

---

## 3. Verified Local Toolchain

| Tool | Status | Version / Path |
|---|---|---|
| `node` | Installed | `v24.19.0` (`C:\Program Files\nodejs\node.exe`) |
| `npm` | Installed | `11.17.0` |
| `pnpm` | Installed | `11.23.0` |
| `yarn` | Not installed | — |
| `python` / `py` | Installed | `Python 3.14.7` (available for offline eval/analysis if ever needed) |
| `git` | Installed | `2.55.0.windows.4` |
| `docker` | Installed | `29.7.2` |
| `mongosh` | Not installed | Optional; MongoDB Atlas web UI or Node scripts cover inspection/migrations |

---

## 4. Environment & Credential Audit (`EU Jobs` / `Ai Job` Folder)

Checked the sibling EU Jobs folders on the Desktop (variable **names and format hints only** — zero secret values read into documentation or logs):

- `EU Jobs interview demo\` — no `.env` files found (demo videos & captions only).
- `EU Jobs sample agreements\` — no `.env` files found (PDFs only).
- `Ai Job\` (*Local WorkMan — EU Job Portal*) — contains:
  - `client\.env.local` (`VERCEL_OIDC_TOKEN` only; not relevant).
  - `server\.env` and `server\.env.production`.

### Relevant Variables Found in `Ai Job\server\.env`

| Variable | Status | Safe Structural Notes | CineMind Suitability |
|---|---|---|---|
| `MONGODB_URI` | **SET** (len 117) | `mongodb+srv://` Atlas SRV URI with an explicit 6-character database path and query parameters | **Reusable ONLY with an isolated database name** (e.g., `cinemind`) via `MONGODB_DB_NAME=cinemind` or separate DB path/cluster so EU Jobs data is never touched. |
| `OPENAI_API_KEY` | **SET** (len 164) | Standard OpenAI project key (`sk-proj-*` format) | **Reusable** (or create a dedicated CineMind project key for isolated billing/rate limits). |
| `OPENAI_MODEL` | **SET** | `gpt-5.5` | **Verify live access in Phase 1/5 smoke test**; keep env-configurable. |
| `OPENAI_FAST_MODEL` | **SET** | `gpt-5.4-mini` | Good candidate for intent extraction & lightweight structured parsing; keep env-configurable. |
| `OPENAI_EMBEDDING_MODEL` | **SET** | `text-embedding-3-large` | Supports Matryoshka dimension reduction (`1536` or `3072`). Recommend confirming Atlas tier & storage cap before choosing final vector dimension. |
| `OPENAI_TRANSCRIBE_MODEL` | **SET** (len 22) | Configured in `Ai Job` | Optional future voice-search feature; not required for Phases 1–5. |
| `GOOGLE_PLACES_API_KEY` | SET | Places API | Not needed for CineMind. |
| `STRIPE_*`, `SMTP_*`, `JWT_SECRET`, etc. | SET | App-specific to EU Jobs | **Do NOT reuse `JWT_SECRET` or `FILE_URL_SECRET`**; generate fresh cryptographically random secrets for CineMind. |

### Missing Credentials Required for CineMind

| Variable | Provider | Required? | Purpose |
|---|---|---|---|
| `TMDB_API_READ_ACCESS_TOKEN` (or `TMDB_API_KEY`) | The Movie Database (TMDB) | **Yes (Phase 1)** | Primary global movie, TV series, season, episode, credit, keyword, release-date, and poster/backdrop metadata provider. |
| `OMDB_API_KEY` | OMDb API | Optional (recommended) | External IMDb / Rotten Tomatoes / Metacritic ratings kept strictly distinct from TMDB ratings. |
| `WATCHMODE_API_KEY` | Watchmode | Optional (later) | Regional streaming availability beyond TMDB watch providers. |

> [!CAUTION]
> **No secrets have been copied into this repository yet.** During Phase 1 (after approval), we will create `backend/.env.example` (committed) and `backend/.env` (gitignored), and initialize `.gitignore` before any `git add`.

---

## 5. Key Audit Constraints & Risks

1. **Empty repo requires disciplined baseline:** Initialize Git, `.gitignore`, TypeScript strict configs, linting/formatting, and root workspace scripts before feature work.
2. **Atlas tier constraints (unknown until Phase 1 check):** If the existing Atlas cluster is `M0` (free tier), storage is capped at 512 MB and Search/Vector Search index count is limited (typically 3). Our database design intentionally consolidates vectors into a **single `embeddings` collection** with pre-filter metadata to stay within tight index limits and avoid bloat.
3. **Database isolation:** Sharing the same `MONGODB_URI` string without overriding the database name would write CineMind collections into the EU Jobs database. Connection code must explicitly pass `dbName: env.MONGODB_DB_NAME` (defaulting to `cinemind`, refusing to start if it matches anything unexpected or is missing in production).
4. **TMDB coverage & licensing:** TMDB has strong global coverage including Indian regional, Korean, Japanese, European, Iranian, Turkish, Latin American, and independent cinema, though older, micro-budget, or hyper-regional titles may have sparse keywords/overviews or missing entries. TMDB requires visible attribution in the app UI (e.g., footer/about/movie details) and compliance with its API terms.
5. **Model ID verification:** Because `OPENAI_MODEL=gpt-5.5` and `OPENAI_FAST_MODEL=gpt-5.4-mini` are configured in `Ai Job\server\.env`, Phase 1 will include a non-destructive provider capability check (never fabricating success if a model name or quota errors out).
