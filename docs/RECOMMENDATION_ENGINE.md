# CineMind — Hybrid Recommendation Engine Design

**Location:** `backend/src/modules/recommendations/engine/`  
**Invariant:** Stages A–E are pure, deterministic, independently testable TypeScript modules with zero HTTP/UI/LLM coupling. Stage F (explanations) never invents titles or alters ranked membership.

---

## 1. Six-Stage Pipeline

```mermaid
flowchart LR
    A["Stage A: Candidate Generation"] --> B["Stage B: Hard Filtering"]
    B --> C["Stage C: Personalized Scoring"]
    C --> D["Stage D: Advanced Ranking & Exploration"]
    D --> E["Stage E: Diversity Reranking (MMR)"]
    E --> F["Stage F: Grounded Explanation (RAG + LLM)"]
```

---

## 2. Stage A — Candidate Generation (Target Pool: 250–600 Titles)

Candidates are unioned from multiple distinct generators (preserving `sources[]` provenance tags for each candidate):

1. **Positive Taste Semantic Retrieval:** Atlas `$vectorSearch` (or cosine fallback) against `embeddings` using the user's `user_taste_positive` centroid vector (filtered by mediaType / requested constraints).
2. **Anchor / Similar-Title Retrieval:** When the user asks "like *Mirage*" or browses a movie page, vector-search around the anchor title(s)' embeddings + TMDB `recommendations`/`similar` IDs already ingested (or enqueued if absent).
3. **Seed Positive Example Neighborhood:** Top-N neighbors from recent/highest-rated favorite movies (`>= 8/10` or explicit `like`).
4. **Metadata & Trait Match:** Indexed MongoDB query matching top preferred genres, `storyTraits.tags` (e.g. `plot_twists`, `nonlinear`, `psychological_complexity`), and preferred pacing.
5. **Global Discovery & Hidden Gems:** Queries targeting under-exposed regional/international cinema (`originCountries` / `originalLanguage` outside user's dominant region, modest vote counts above quality floor, high trait/semantic compatibility) — deliberately **not** sorted solely by TMDB popularity.
6. **Current Request Constraints:** Exact filter query parsed from conversational intent or UI explorer filters.
7. **Controlled Exploration Pool:** Small candidate slice from outside dominant genres/countries with strong narrative/quality metadata signals to prevent filter bubbles.

> [!NOTE]
> If a conversational query requests a specific film/region barely represented in the local MongoDB catalogue, the discovery service performs a bounded live TMDB search, upserts lightweight records, and marks background detail/embedding enrichment so results remain real and progressive.

---

### 2.1 Live candidates

The catalogue is kept small on purpose. For each new list, up to 22 questions built from the viewer's taste and request go to TMDB (`live.ts`): loved genres and languages, hidden gems, current titles, and titles related to recent favourites. The answers are ranked in two steps: a first look on the listing, then full details for at most 40 titles, scored beside the saved ones by the same rules. Each step has a time limit of 2 seconds. Late answers are kept in memory for next time, and without TMDB the list comes from the catalogue alone.

Only titles that are shown, opened or found by a search are stored, marked `passingSince`. A daily job removes them after 3 days unless someone reacted to, saved or watched them. Their ids contain the TMDB id, so old links and lists still work.

A live title has no embedding. Its story similarity is taken to be the average of the 25 titles that score most like it on everything else, and only its genres and traits count against it. Titles with an embedding are scored exactly as before. When the viewer reacts to a live title, its open data is fetched and embedded, so its story then teaches the profile.

---

## 3. Stage B — Hard Filtering

Deterministic elimination respecting explicit constraints (each dropped candidate count is logged for diagnostics):

- **Watched items:** Excluded by default (`excludeWatchedByDefault`), unless the user explicitly asks to include rewatches.
- **Rejected / Disliked items:** Always excluded from discovery/for-you/assistant recommendations.
- **Recently shown suppression:** Soft/hard cooldown for titles shown repeatedly in recent `recommendationHistory` without positive action (prevents repetitive lists).
- **Explicit exclusions:** `excludedGenres`, `excludedLanguages`, `excludedCountries`, `excludedTitleIds`, `isAdult` (false unless configured).
- **Request constraints:** Release year range, runtime bounds, media type (`movie` / `series` / `miniseries` / `documentary`), required language/country, pacing constraint ("nothing slow tonight").
- **Data integrity:** Valid poster or title + non-empty overview; deduplicated by `canonicalKey`.

---

## 4. Stage C — Personalized Scoring (Transparent Weighted Model)

All sub-scores are normalized to `[0, 1]` (or `[-1, 1]` for penalties/negative compatibility). Weights live in `modelConfigurations` (`configKey: 'scoring_weights'`), never hardcoded as magic numbers, and every item emits a `scoreBreakdown` object.

| Component | Weight | Description |
|---|---|---|
| `predictedEnjoyment` | `0.53` | How much this viewer would enjoy the title. Starts from the vote-smoothed average rating and adds how the viewer has differed from it on similar titles (see 4.1). |
| `sessionIntentMatch` | `0.14` (`0.32` in Assistant mode) | Match against the current request, anchor titles and subject. |
| `semanticSimilarity` | `0.10` | Cosine similarity to the `user_taste_positive` vector. |
| `genreMatch` | `0.06` | Confidence-weighted genre affinity. |
| `narrativeMatch` | `0.06` | Match against story traits and ending type. |
| `historicalFeedback` | `0.06` | Nearest rated titles, plus people, country, language and format affinity. |
| `pacingMatch` | `0.02` | Preferred pacing and runtime. |
| `noveltyBonus` | `0.02` | Less mainstream titles. Grows by up to `0.10` for a viewer who likes hidden gems. |
| `metadataConfidence` | `0.01` | Avoids promoting empty records. |
| `qualitySignal` | `0` | Reported only. It is already the starting point of `predictedEnjoyment`. |
| `negativeCompatibility` | `-0.12` | Resemblance to disliked titles and traits. |

Until a viewer has 20 ratings, up to 30% of the `predictedEnjoyment` weight moves to `genreMatch` and `narrativeMatch`, so genres chosen during onboarding shape the first recommendations.

### 4.1 Predicted enjoyment

`engine/enjoyment.ts` fits a kernel ridge regression (the mean of a Gaussian process) to the viewer's last 300 opinions on every request. The target is the rating minus the general opinion of the title and minus the viewer's own usual rating. Similarity combines story embeddings with the catalogue average removed (`0.50`), genres (`0.20`), release era (`0.15`) and people (`0.15`). Titles without an embedding still work through the other three.

The same model gives the reasons: `explanation.basedOn` lists the liked titles that raised a prediction most. Up to two are named per pick and each at most three times per list, closest matches first; after that the reason is a shared trait or genre. Exploration picks name none.

Each title stores its `quality` so the database can sort by it. The server recalculates any that no longer match the formula when it starts.

### 4.2 How the weights were chosen

The scoring code was run on the rating histories of 400 real people (MovieLens ml-latest-small, 2,500 films, plots from the CMU Movie Summary Corpus). Each person's earliest 70% of ratings was used for learning and the rest for testing. Weights were chosen on 200 people. The table shows the other 200.

Two things were measured. **Taste** is how often a film the person loved is ranked above one they disliked, among films they rated. **Top 10** is NDCG@10 when their films are mixed with 200 films they did not rate.

| Method | Taste (20 ratings / all) | Top 10 (20 ratings / all) |
|---|---|---|
| Guessing | 50% | |
| First version (v1 weights) | 57.2% / 58.8% | 0.157 / 0.148 |
| Average rating only | 67.1% / 67.1% | 0.132 / 0.132 |
| v2 as first built | 69.0% / 71.4% | 0.135 / 0.164 |
| **v2 with the wide-audience rating rule** | **68.7% / 71.4%** | **0.150 / 0.178** |

- The gain in taste over v1 is large and clear at every number of ratings tested (5, 20 and all).
- The gain in the top 10 over v1 is clear only with a full rating history (+0.030, 95% interval 0.004 to 0.057). At 20 ratings there is no measurable difference.
- The 200 unrated films are drawn in proportion to how many people rated them. An earlier version of this table drew them evenly and gave v2 a top 10 score of 0.221 against 0.141. Much of that gap came from favouring well-known films, so those figures were replaced.
- The variety step and wildcards lower the top 10 score by about 10% and 14%, measured on the earlier version of the test. That cost is deliberate.

Limits of this test: the people are not this app's user, most of the films are American, series are not covered, and it cannot measure the value of discovering something unfamiliar. Neither dataset is part of the app. MovieLens may not be used commercially without permission.

$$\text{rawScore}(u, m) = \sum_{i} w_i \cdot s_i(u, m)$$

**Bayesian Quality Smoothing** (prevents a 1-vote `10.0` from beating real gems while **not** privileging blockbusters over acclaimed indie films):

$$q(m) = \frac{v}{v + m_0} R(m) + \frac{m_0}{v + m_0} C$$

with a modest prior threshold (e.g., $m_0 = 50$ votes, $C = 6.3$ global mean, normalized to `[0, 1]`). Distinct from raw popularity, which is intentionally **excluded** from dominant ranking weights!

**Cold-Start Adaptation:** When `confidence` of the taste profile is low (e.g., 0–2 rated movies), weight shifts toward `sessionIntentMatch`, onboarding selections, `narrativeMatch`, and `predictedEnjoyment`, with lower confidence badges and broader exploration.

---

## 5. Stage D — Advanced Ranking & Exploration (Data-Gated)

To avoid overclaiming ML performance before data exists, advanced rankers unlock behind explicit data thresholds:

| Technique | Activation Gate | Status |
|---|---|---|
| Weighted Content + Semantic Hybrid | Day 1 (0+ events) | Phase 4 |
| Item-Item Similarity (personal positive/negative kNN) | ≥ 5 rated/liked/disliked items | Phase 4 |
| Controlled Contextual Exploration (ε-greedy / Thompson sampling across genre/country buckets) | Day 1 (configurable, e.g., 15–20% of slots) | Phase 4 |
| Learning-to-Rank (logistic / pairwise ranker trained on implicit+explicit outcomes) | ≥ 150 labeled interaction pairs with holdout validation | Phase 6 |
| Collaborative Filtering / Matrix Factorization | Only if multi-user community data exists (not meaningful on a single-user DB) | Deferred / Gated |

Exploration slots are explicitly tagged `explorationBucket: true` so evaluation and UI can distinguish safe high-confidence picks from deliberate discoveries (e.g., "Wildcard pick: keep storytelling quality high, try a new country/genre").

---

## 6. Stage E — Diversity Reranking (MMR)

We apply **Maximal Marginal Relevance (MMR)** greedily to select the top $K$ items from the top $M$ (e.g., $M=120$) scored candidates:

$$\text{MMR}(m) = \lambda \cdot \text{normScore}(m) - (1 - \lambda) \cdot \max_{s \in S} \text{Sim}(m, s)$$

Where $\text{Sim}(m, s)$ is a composite similarity combining:
- Embedding cosine similarity (`0.50`)
- Genre Jaccard overlap (`0.20`)
- Same origin country / language (`0.15`)
- Same franchise / director / story-trait cluster (`0.15`)

Default $\lambda = 0.80$ (`0.85` for "More like *Mirage*"). Soft caps prevent >2 titles from the same franchise or more than half of a general feed from a single country unless the user explicitly requested that country/franchise.

---

## 7. Stage F — Grounded Explanation (RAG + LLM)

For the final $K$ selected items only (minimizing token cost and latency):
1. Retrieve concise structured context: movie metadata, `storyTraits`, distinct provider ratings, top contributing `scoreBreakdown` factors, and top 2–3 relevant user history items (e.g., "Rated *Coherence* 9/10 for nonlinear twists").
2. Prompt the LLM (`OPENAI_MODEL` / `OPENAI_FAST_MODEL`) with strict JSON schema output requiring `{ mediaId, reason, matchedPreferences, caveat }`.
3. Validate with Zod + assert every returned `mediaId` exists in the ranked $K$ list and forbid hallucinated cast/ratings/plot endings (spoilers off by default).
4. Provide deterministic template-based fallback explanations derived directly from `scoreBreakdown` if the OpenAI key is missing, rate-limited, or times out.
