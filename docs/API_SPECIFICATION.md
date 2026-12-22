# CineMind — REST API Specification (`/api/v1`)

All endpoints return JSON using a consistent envelope:
- Success: `{ "data": ..., "meta"?: { "page", "limit", "total", "requestId" } }`
- Error: `{ "error": { "code": "VALIDATION_ERROR", "message": "...", "details"?: ... }, "requestId": "..." }`

Auth: Bearer JWT access token or HTTP-only `cinemind_access` + `cinemind_refresh` cookies (SameSite=Lax, Secure in prod). All user-scoped routes require auth; public health endpoint does not.

---

## 1. Health & System
| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/health` | No | Liveness/readiness: MongoDB connection, vector adapter mode (`atlas` vs `memory_fallback`), TMDB/OpenAI configuration flags (never secrets). |

## 2. Authentication (`/auth`)
| Method | Path | Description |
|---|---|---|
| `POST` | `/auth/register` | Create user account + initial empty `tasteProfile` (`version: 0`). |
| `POST` | `/auth/login` | Authenticate, issue short-lived access token & rotating HTTP-only refresh cookie. |
| `POST` | `/auth/refresh` | Rotate refresh token and issue new access token. |
| `POST` | `/auth/logout` | Revoke active refresh token family and clear cookies. |
| `GET` | `/auth/me` | Return current user profile + onboarding status + preferences. |
| `PATCH` | `/auth/me` | Update display name, region, default language, `excludeWatchedByDefault`, exploration ratio. |
| `GET` | `/auth/options` | Which sign-in methods are set up besides email: `{ google: boolean }`. Public. |
| `GET` | `/auth/google` | Sends the browser to Google (authorization code flow with PKCE). Optional `next` (a path on this site) and `region`. |
| `GET` | `/auth/google/callback` | Google returns here. Starts the session and redirects to the app, or to `/login?google=link\|cancelled\|expired\|closed\|failed`. `link` means the email already has a password account: signing in with that password once connects the two. |

## 3. Movies, Series & Global Discovery (`/movies`, `/series`, `/discover`, `/search`)
| Method | Path | Description |
|---|---|---|
| `GET` | `/discover` | Curated home feed sections (global highlights, hidden gems, trending with diversity, recent additions). Query: `region`, `language`, `page`. |
| `GET` | `/discover/explore` | Faceted global explorer. Query: `mediaType` (`all\|movie\|series\|miniseries\|documentary`), `genres`, `countries`, `languages`, `yearFrom`, `yearTo`, `runtimeMax`, `minRating`, `sort` (`relevance\|rating\|newest\|hidden_gems`), `page`, `limit`. |
| `GET` | `/discover/facets` | Live counts of available genres, origin countries, languages, decades, and story traits in the catalogue (never a hardcoded country whitelist). |
| `GET` | `/search` | Catalogue search. `wide=true` (sent when typing pauses with few results) also asks TMDB; `submit=true` asks every source. Query: `q`, `mediaType`, `language`, `country`, `year`, `page`, `wide`, `submit`. |
| `GET` | `/movies/:id` | Full movie details (`id` accepts Mongo ObjectId or `tmdb:<num>`). Triggers background sync if summary-only/stale. Includes user's watch/watchlist/rating status & distinct `ratings`. |
| `GET` | `/movies/:id/similar` | Personalized similar movies (embedding + trait + filter ranked). |
| `GET` | `/series/:id` | Full TV series details including seasons summary and user status. |
| `GET` | `/series/:id/seasons/:seasonNumber` | Season & episode breakdown. |

## 4. Onboarding & Taste Profile (`/onboarding`, `/taste`)
| Method | Path | Description |
|---|---|---|
| `GET` | `/onboarding/candidates` | Diverse global movie seed grid (multiple regions/eras/genres) for onboarding calibration. |
| `POST` | `/onboarding/complete` | Submit selected liked/disliked/rated titles, genres, story traits, pacing, languages, exclusions (all optional/skippable). Emits `onboarding_seed` / `rating` events and builds initial profile. |
| `GET` | `/taste/profile` | Current multidimensional `tasteProfile` with affinities, confidence scores, locked flags, active mood, and stats. |
| `PATCH` | `/taste/profile` | Manual profile edit (affinity overrides, locks, exclusions, runtime/format preferences). Recorded as `explicit_preference_edit` event + snapshot. |
| `POST` | `/taste/mood` | Set or clear temporary `activeMood` (with TTL). |
| `GET` | `/taste/history` | Paginated `tasteProfileSnapshots` showing what changed, version delta, trigger event, and reason. |
| `GET` | `/taste/analytics` | Aggregated breakdowns (rating distribution, country/language/decade spread, strong positive/negative traits, exploration ratio). |

## 5. Feedback, Watchlist & Watch History (`/feedback`, `/watchlist`, `/history`)
| Method | Path | Description |
|---|---|---|
| `POST` | `/feedback` | Submit immutable feedback event (`rating`, `like`, `dislike`, `rejected`, `written_feedback`, `rec_clicked`, `rec_ignored`, `correction`). Requires `idempotencyKey`. Returns updated `profileVersion` and summary diff. |
| `GET` | `/feedback` | Paginated feedback log (filter by `eventType`, `mediaId`, `minRating`). |
| `GET` | `/watchlist` | Current user's saved items (filter by `mediaType`, `priority`, `genre`, `sort`). |
| `POST` | `/watchlist` | Add movie/series to watchlist (emits `saved` feedback event). |
| `DELETE` | `/watchlist/:mediaType/:mediaId` | Remove from watchlist (emits `unsaved` event). |
| `GET` | `/history` | Paginated watch history (`completed`, `in_progress`, `abandoned`, `rewatched`). |
| `POST` | `/history` | Log or update watch progress/completion/abandonment (emits corresponding feedback signal). |

## 6. Recommendations (`/recommendations`)
| Method | Path | Description |
|---|---|---|
| `GET` | `/recommendations/for-you` | Personalized hybrid feed (Stages A–F). Query: `limit`, `mediaType`, `diversity` (`0..1`), `exploreRatio`, `includeWatched`, `explain` (`true\|false`). Saves `recommendationHistory`. |
| `GET` | `/recommendations/hidden-gems` | Lower-popularity international & indie recommendations high on personal taste match. |
| `GET` | `/recommendations/history` | Past recommendation slates with rank, score breakdown, explanation, and interaction outcomes. |
| `GET` | `/recommendations/evaluation` | Actual offline holdout/replay metrics (`Precision@K`, `Recall@K`, `NDCG@K`, diversity, novelty, catalogue coverage, acceptance rate) — returns `insufficient_data` when sample count is below threshold, never fabricated scores. |

## 7. Conversational AI Assistant (`/assistant`)
| Method | Path | Description |
|---|---|---|
| `POST` | `/assistant/conversations` | Create a new conversation thread. |
| `GET` | `/assistant/conversations` | List user's conversations. |
| `GET` | `/assistant/conversations/:id` | Load messages + active structured intent + linked recommendation slates. |
| `POST` | `/assistant/conversations/:id/messages` | Send natural-language prompt. Executes: intent extraction → merge w/ active intent → load taste profile → retrieve/filter/rank/MMR → RAG grounded explanation → save `recommendationHistory` → return prose + structured cards. |
| `DELETE` | `/assistant/conversations/:id` | Archive/delete conversation. |

## 8. Ingestion & Admin Jobs (`/admin/jobs` — authenticated `admin` role or single-user owner)
| Method | Path | Description |
|---|---|---|
| `POST` | `/admin/jobs/ingest` | Enqueue global/regional/genre/seed TMDB ingestion job (`202 Accepted`). |
| `POST` | `/admin/jobs/embeddings` | Enqueue batched embedding generation for `pending`/`stale` records (`202 Accepted`). |
| `POST` | `/admin/jobs/traits` | Enqueue story-trait enrichment job (`202 Accepted`). |
| `GET` | `/admin/jobs` | List job queue status, progress counts, and errors. |
| `GET` | `/admin/jobs/:id` | Poll individual job status. |
| `GET` | `/admin/ai-usage` | AI calls, tokens and cost per day, purpose and model, with the daily limit. Query: `days` (`1..90`). |
| `POST` | `/admin/evaluation/run` | Trigger replay evaluation against immutable feedback history. |

---

## 9. Versioning & Error Codes
Standard error codes: `UNAUTHORIZED`, `FORBIDDEN`, `NOT_FOUND`, `VALIDATION_ERROR`, `CONFLICT`, `RATE_LIMITED`, `PROVIDER_UNAVAILABLE`, `PROVIDER_KEY_MISSING`, `INTERNAL_ERROR`.

Missing API keys (e.g., `TMDB_API_READ_ACCESS_TOKEN` or `OPENAI_API_KEY`) return `503` with `PROVIDER_KEY_MISSING` and a clear actionable message — never fake mock responses.
