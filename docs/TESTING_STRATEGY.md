# CineMind — Testing & Evaluation Strategy

## 1. Test Pyramid & Tooling

| Layer | Tooling | Scope | Target Runtime |
|---|---|---|---|
| **Unit Tests** | Vitest (TypeScript native, fast) | Pure recommendation engine (scoring, filtering, Bayesian quality, MMR diversity, exploration), pure learning math (signal weights, EMA, decay, confidence saturation, correction replay), Zod schemas, deduplication keys, RAG ID validator. | < 5s |
| **Integration Tests** | Vitest + Supertest + `mongodb-memory-server` (or isolated `cinemind_test` DB) | Auth/cookie rotation, unique indexes, TMDB/OMDb/OpenAI adapters (mocked HTTP via MSW/nock — never hitting paid APIs in CI), immutable feedback pipeline end-to-end, API error envelopes, background job leasing & retry. | < 30s |
| **Recommendation Eval** | Custom TS replay harness (`backend/tests/eval/`) | Chronological holdout replay against historical `feedbackEvents` (strictly zero temporal leakage!). | < 10s |
| **E2E & Visual/Responsive QA** | Playwright (desktop `1440x900` + mobile `390x844`) | Auth, onboarding, global explorer filters, movie details, feedback changing next `/for-you` slate, watchlist, history, AI assistant flow, PWA manifest/SW registration, offline fallback page. | ~60s |
| **Static & Build Checks** | `tsc --noEmit`, ESLint, `next build` | Zero TS errors, clean production bundles, no client-side secret leaks (`grep`/bundle check). | < 30s |

---

## 2. Critical Test Matrix (Mapping to Specification Part 15)

| Requirement | Test Coverage |
|---|---|
| Authentication | Register, duplicate email `409`, login, refresh rotation & reuse detection, logout invalidation, unauthenticated `401`, cross-user isolation `403/404`. |
| Movie ingestion & dedupe | Upsert same movie via TMDB ID & IMDb ID across concurrent jobs → single doc; distinct provider ratings preserved; missing poster/overview handled gracefully. |
| Search & global catalogue filters | Multi-language original titles, alternative titles, non-Hollywood countries (`IN`, `KR`, `JP`, `IR`, `FR`, `TR`, `ES`, `BR`), year/runtime/mediaType facets. |
| Recommendation scoring | Positive trait alignment boosts score; deterministic repeatability given fixed profile + config; high-popularity low-fit blockbuster loses to lower-popularity high-fit match. |
| Positive & negative preferences | Disliked traits/genres/countries penalize/exclude; rejected movies never resurface; temporary mood overrides pacing without mutating permanent profile. |
| Feedback learning & corrections | Duplicate `idempotencyKey` ignored; rating `9` raises trait affinity modestly (1-movie confidence cap); rating correction `9 -> 3` appends new event with `supersedesEventId` and lowers affinity without deleting history; `userLocked` dims remain untouched. |
| Embedding generation | Content hash skips unchanged docs; batch chunking respects API limits; mixed model/dimension vectors refused at query time. |
| Vector retrieval | Adapter contract tested against both `InMemoryCosineAdapter` and (when Atlas configured) smoke test on `$vectorSearch` pre-filters. |
| RAG grounding & AI validation | Hallucinated movie IDs stripped/rejected by Zod + candidate-set validator; missing `OPENAI_API_KEY` returns template fallback on explanations / `503 PROVIDER_KEY_MISSING` on freeform chat, never fake success. |
| Watch history & watchlist | Add/remove/update progress, `saved` boosts weakly vs `rating`, `completed` ≠ high satisfaction, `excludeWatchedByDefault` toggles cleanly. |
| PWA & offline | Valid `manifest.webmanifest`, icons present (192/512/maskable/apple-touch), SW registers, `/offline` served when disconnected, private `/api/v1/taste/*` responses excluded from SW cache, mobile viewport overflow = 0. |

---

## 3. Recommendation Quality Metrics (Real Computation Only)

Computed only from real chronological holdout evaluation (`train`: events before cutoff $t_c$; `test`: events $\ge t_c$ where `rating >= 7` or `like` count as relevant positives):

- **Precision@K** ($K \in \{5, 10, 20\}$): fraction of top-$K$ recs rated positively in holdout.
- **Recall@K**: fraction of holdout positives retrieved in top-$K$.
- **NDCG@K**: graded relevance using actual user rating (`1..10`) discounted by log rank.
- **Diversity (ILD)**: Intra-List Distance (`1 - avg pairwise Sim(m_i, m_j)`) across embedding/genre/country features.
- **Novelty**: average self-information $-\log_2(p_{\text{popularity}}(m))$ confirming recs don't collapse onto blockbusters.
- **Catalogue Coverage**: % of ingested eligible titles appearing in at least one recommendation slate across evaluation slices.
- **Feedback Acceptance Rate**: live ratio of `(liked + saved + rating >= 7) / (shown recommendations with explicit outcome)`.

**Zero Leakage Rule:** Holdout items are strictly excluded from `tasteProfiles`, `user_taste_positive`/`negative` centroids, item-item similarity tables, and `storyTraits` user-feedback tags during replay. If fewer than 10 chronological positive holdout items exist, the evaluator reports `status: "insufficient_data"` and exact sample counts — never synthetic metrics.

---

## 4. Performance Benchmarks (Recorded When Executed)

Track actual measured numbers in `docs/DEVELOPMENT_STATUS.md` during Phases 4 and 7:
- `/discover/explore` p50/p95 latency (with & without indexes)
- `/recommendations/for-you` p50/p95 latency (with `explain=false` vs `explain=true`)
- Vector search query latency at 1k / 5k / 10k embedded titles
- Feedback event ingestion + incremental learning latency
- Lighthouse PWA, Performance, Accessibility scores on mobile preset
