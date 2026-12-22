# CineMind — Continuous Personal Taste Learning System

**Location:** `backend/src/modules/taste-profile/learning/`  
**Principle:** Real, incremental, auditable online preference updates stored in MongoDB — **never** temporary LLM chat memory and **never** per-movie LLM fine-tuning.

---

## 1. Multidimensional Preference Model

CineMind tracks affinity $a \in [-1, +1]$ and confidence $c \in [0, 1]$ per dimension, alongside `evidenceCount`, `lastUpdatedAt`, and optional `userLocked` (when the user explicitly overrides a value in Settings/Taste Dashboard so passive learning does not overwrite it).

| Category | Tracked Dimensions |
|---|---|
| **Genres** | Mystery, Thriller, Psychological thriller, Sci-fi, Action, Adventure, Crime, Drama, Romance, Comedy, Horror, Fantasy, War, Survival, Animation, Documentary, Experimental, plus any additional genres discovered in TMDB metadata. |
| **Story Characteristics** | Plot twists, Nonlinear storytelling, Time travel, Parallel timelines, Unreliable narrators, Psychological complexity, Strong narrative payoff, Suspense, Mystery resolution, High-concept premises, Emotional storytelling, World-building, Realistic storytelling, Unpredictability, plus discovered traits. |
| **Viewing Preferences** | Fast-paced / Moderate / Slow-burn, Short vs Long runtime bounds, Standalone vs Franchise, Format (`movie`, `tv_series`, `miniseries`, `documentary`), Ending types (satisfying, open, twist, ambiguous, bleak, bittersweet), Complex narratives, Rewatchability. |
| **Origin & Language** | ISO 3166-1 countries & ISO 639-1 languages (open-ended, never whitelisted) with positive affinity, confidence, or hard exclusion. |
| **Quality & Discovery** | `minRatingBias`, `hiddenGemAffinity`, `popularityTolerance`. |
| **Negative Preferences** | Predictable plots, Weak endings, Excessive filler, Disliked genres, Disliked storytelling styles, Rejected movies, Explicit exclusions. |
| **Temporary Session Mood** | Ephemeral `activeMood` (with TTL expiration, e.g. 6 hours) affecting current ranking without permanently altering long-term taste. |

---

## 2. Signal Strength & Polarity Table

Not every interaction is positive, and weak interactions must never overwhelm explicit ratings:

| Event Type | Default Signal Weight ($w$) | Polarity Rule | Notes |
|---|---|---|---|
| `rating` (1–10) | `1.0` | Mapped symmetrically around neutral `5.5`: `10 -> +1.0`, `8 -> +0.56`, `6 -> +0.11`, `5 -> -0.11`, `3 -> -0.56`, `1 -> -1.0` | Strongest quantitative signal. |
| `like` / `dislike` | `0.80` | `+1.0` / `-1.0` | Explicit strong signal. |
| `written_feedback` | `0.85` (trait-specific) | Extracted sentiment per mentioned trait (`"loved the twist"` → `+`, `"ending felt weak"` → `-`, `"too slow"` → pacing `-`) | Validated JSON via LLM; linked to original event text. |
| `rejected` | `0.60` (with reason: `0.75`) | `-0.8` (stronger on named reasons like `too_slow`, `not_in_mood` is temporary only!) | Distinguishes permanent dislike vs temporary mood skip. |
| `onboarding_seed` | `0.65` | `+1.0` fav / `-1.0` disliked (unless also rated, which overrides) | Single favorite still yields modest initial confidence (`~0.25–0.35`). |
| `explicit_preference_edit` | `1.0` | Direct user set + optional `userLocked: true` | Always respected immediately. |
| `saved` (watchlist) | `0.25` | `+0.5` | Interest only, NOT proof of enjoyment. |
| `unsaved` | `0.05` | `0` or slight neutral decay | Never treated as strong dislike. |
| `completed` | `0.20` | `+0.2` (weak positive engagement only) | Watching to completion does not guarantee satisfaction. |
| `abandoned` | `0.35` | `-0.35` (ambiguous negative; stronger if `progressPercent` 15–60% and no positive note) | Could be interruption rather than dislike. |
| `rec_clicked` | `0.10` | `+0.3` | Curiosity signal only. |
| `rec_ignored` | `0.03` | `-0.15` (only after ≥3 distinct exposures with zero clicks) | Weak noise-dampened signal. |
| `search_query` | `0.05` | Temporary session context; minor trait interest | Never dominates long-term profile. |

---

## 3. Immutable 9-Step Event Pipeline

Every feedback action executes through `FeedbackLearningPipeline`:

1. **Validate** event payload via Zod (`rating` in `[1..10]`, valid target media, valid reason codes).
2. **Deduplicate** via unique `(userId, idempotencyKey)` constraint in `feedbackEvents`.
3. **Store** immutable event document with `occurredAt` and `processing.state = 'pending'`.
4. **Extract Signals** deterministically from movie/series genres, `storyTraits`, pacing, runtime, country, language, ending type, and (if `written_feedback` has free text) async trait/sentiment extraction via `OPENAI_FAST_MODEL` with Zod validation.
5. **Update Affected Taste Dimensions** using bounded Exponential Moving Average (EMA) with confidence saturation and time decay (see Section 4).
6. **Update Positive / Negative Vector Representations** incrementally (weighted centroid running average for `user_taste_positive` and `user_taste_negative` embeddings).
7. **Bump Profile Version & Snapshot** (`tasteProfiles.version += 1`; write `tasteProfileSnapshots` with structured `diffSummary`).
8. **Invalidate / Recalculate Cached Recommendation Features** for the user.
9. **Record Learning Result** (`processing.state = 'processed'`, `appliedProfileVersion`, timestamps).

---

## 4. Math: Bounded Incremental Update, Time Decay & Confidence

For a target dimension $d$ observed with signal polarity $p \in [-1, 1]$, event weight $w$, and recency decay factor $\tau = 2^{-\Delta t / T_{1/2}}$ (default half-life $T_{1/2} = 180$ days for taste evolution, shorter for mood):

- **Effective step size:**
  $$\alpha = \text{clamp}\left(\eta \cdot w \cdot \tau \cdot f_d, \; 0.01, \; 0.45\right)$$
  where $\eta$ is the base learning rate (e.g., `0.22`) and $f_d \in [0, 1]$ is the movie trait's confidence.
- **Affinity update (bounded, never overflows `[-1, 1]`):**
  $$a_d^{\text{new}} = \text{clamp}\left(a_d + \alpha \cdot (p - a_d), \; -1, \; +1\right)$$
- **Confidence saturation (1 movie cannot yield high confidence):**
  $$e_d^{\text{new}} = e_d + w \cdot \tau \cdot f_d$$
  $$c_d^{\text{new}} = 1 - \exp\left(-\frac{e_d^{\text{new}}}{\kappa}\right)$$
  With $\kappa = 2.8$: a single strong favorite (`w=0.65, f=1`) produces confidence $\approx 0.21$, three consistent ratings produce $\approx 0.50$, and ten produce $\approx 0.90$.

**Positive/Negative Vector Centroids:**  
Instead of retraining anything, maintain weighted sum metadata (`totalWeight`) and update the normalized centroid incrementally:

$$\vec{v}^{\text{new}} = \text{normalize}\left(\frac{W \cdot \vec{v}^{\text{old}} + (w \cdot |p| \cdot \tau) \cdot \vec{e}_m}{W + w \cdot |p| \cdot \tau}\right)$$

*(Positive events with $p > 0.1$ move `user_taste_positive`; negative events with $p < -0.1$ move `user_taste_negative`.)*

---

## 5. Handling Corrections Without Erasing History

When a user changes a rating (e.g., `9` → `4` on *Movie X*) or undoes a dislike:
1. Never mutate or delete the original `feedbackEvent`.
2. Append a new `feedbackEvent` with `eventType: 'correction'` and `supersedesEventId` pointing to the prior event.
3. Recompute affected dimensions cleanly by **replaying the effective (non-superseded) event sequence** for the affected dimensions/user centroid! For a personal library (hundreds to a few thousand events), deterministic replay runs in milliseconds, stays 100% mathematically exact, and prevents floating-point or reversal drift.
4. Write a new `tasteProfileSnapshot` recording the correction and before/after delta so the **Learning History** UI shows exactly what changed and why.

---

## 6. Guardrails & Explainability

- **One-movie guard:** Onboarding with a single movie caps inferred preference confidence below `0.35`.
- **User locks:** Manual edits in Taste Dashboard can toggle `userLocked: true` on any trait/genre/country/language.
- **Anti-echo-chamber:** Periodic background decay gently relaxes stale low-evidence affinities toward neutral over long periods without deleting explicit locks or exclusions.
- **Observability:** Every change produces a human-readable explanation in `tasteProfileSnapshots.diffSummary`, e.g., `"Raised 'psychological_complexity' from 0.42 → 0.54 (confidence 0.38 → 0.46) after rating 'Incendies' 9/10."`

---

## 7. What the AI costs

Ranking, search and browsing make no model call. Calls are made only for:

| When | Model | Measured or estimated cost |
|---|---|---|
| A title the viewer reacts to is embedded once | `text-embedding-3-large` | under $0.0001 |
| A written note is read | `OPENAI_FAST_MODEL` | about $0.002 |
| An assistant message is understood | `OPENAI_FAST_MODEL` | about $0.003 |
| Reasons for six assistant picks are worded | `OPENAI_MODEL` | $0.004 measured with `gpt-5.4-mini`, $0.024 with `gpt-5.5` |
| "Explain in more depth" for a list of 20 | `OPENAI_MODEL` | about $0.013 with `gpt-5.4-mini` |

Titles that were only looked at are never embedded. Every call is counted in `aiUsage` and shown by `GET /admin/ai-usage`. Once `AI_DAILY_BUDGET_USD` (default 1) is spent, written replies stop until the next day (UTC); ranking and search carry on.
