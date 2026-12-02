# CuraFit Monetization, Free vs Pro Architecture & Competitive Product Blueprint

This document records the founder-reviewed product, monetization, unit-economics, and feature roadmap blueprint for CuraFit across Backend (`Cloudflare Workers + D1 + R2`) and Mobile (`Kotlin Multiplatform / Android + iOS`).

---

## 1. Core Investment Principle

- **Zero Recurring Cost Per Free User (`$0.00/mo`):** Free users must never incur recurring `Gemini` AI bills. Free AI quotas are strictly one-time lifetime starter credits, while all core tracking, safety, and reference tools run at zero marginal AI cost.
- **High-Value Free Tier That Builds Habit & Trust:** Keep onboarding, clinical eligibility, Week-1 full plan (`Aha Moment`), manual food/water/weight/workout logging, clinical/injury safety alerts, 2D Anatomy Explorer, and viral social/referral loops free so users build daily habits and invite friends.
- **Undeniable Pro Tier That Prevents Churn:** Anchor Pro on ongoing weekly adaptation (Week-2+ renewals, adaptive calorie/volume engine), zero-AI-cost high-retention personalization (Custom 2D Weekly Workout Plan Builder + My Routine Hybrid Meal Plan Builder), daily convenience (unlimited swaps/barcodes/grocery/batch-prep/dining-out/travel), and fair-use protected AI tools.
- **Protected 7-Day Store Trial (Not 30-Day Open Trial):** Use Google Play / App Store 7-day trials with transparent Day-5 notice (`trial_ending_day5`), anti-abuse trial tombstones (`coaching_trial_tombstones`), and a dedicated `TRIAL_FAIR_USE_LIMITS` cap so worst-case AI cost per trial user is `< $0.08`.

---

## 2. Complete Feature Audit & Free vs Pro Packaging

### A. Core Onboarding, Tracking, Safety & Viral Growth (`Free` Forever — `$0` Recurring AI Cost)

| Feature | Infra / AI Cost | Target Tier | Strategic Role |
| :--- | :--- | :--- | :--- |
| Clinical eligibility (`eligibility`), `PAR-Q`, stateless `plans/preview` | `$0` | `Free` | Pre-signup trust & conversion |
| Week-1 full nutrition + workout plan (`generate`) | `$0` | `Free` (Week 1) | `Aha Moment` |
| Manual food diary (`3,070` Arabic/MENA foods), recents, favorites, portion calculator | `$0` | `Free` | Daily habit loop |
| Water, weight, body measurements, cardio, steps/wearables, workout logs & basic `PRs` | `$0` | `Free` | Data lock-in |
| Clinical safety gates (`safety_recovery_deload`, medical/allergy/injury warnings, mandatory injury swaps, `PAR-Q` holds) | `$0` | `Free` (Never gated) | Ethical & trust moat |
| Offline-first sync (`offline_sync`, `command_batch`, `delta_receipts`), Google/Apple OAuth, `GDPR` | `$0` | `Free` | Core platform quality |
| Basic Ramadan/IF timers, basic menstrual cycle tracking, `comeback_protocol`, `zero_guilt_reset` | `$0` | `Free` (Basic) | Cultural acquisition moat |
| `868` bilingual exercise library + Interactive 2D Anatomy Explorer (muscle descriptions + injury badges) + 1 custom workout day / `open_workout_session` | `$0` | `Free` | Daily gym reference & visual wow |
| `7-30d` basic analytics, shareable `weekly-wrapped`, home widgets, `24` badges, public challenges, private circles, `1` hosted friend challenge, referrals (`7d Pro` each) | `$0` | `Free` | Organic viral growth (lowers `CAC`) |

### B. Tightened Free Starter Quotas vs Unlimited `Pro`

| Feature | Current Free Code | Target Free Limit | Target `Pro` |
| :--- | :--- | :--- | :--- |
| Weekly plan renewals (`weekly_plan_renewals` vs `earlyRenew`) | Standard 7d free forever | Standard 7-day renewals **Free forever** (`earlyRenew` Pro-only) | Unlimited early renewals + 14d adaptive calibration |
| Meal swaps (`replace_meal` + `replace_meal_component`) | `2/day` whole + unlimited modular | `2/day` whole-meal swaps + **unlimited** 1-tap modular component swaps | Unlimited whole-meal & modular swaps |
| Barcode scanner (`300+` MENA + OpenFoodFacts) | `3/week` | `3/week` | Unlimited |
| Optional exercise swaps (`replace_exercise`, non-injury) | `1/week` | `1/week` (injury swaps always unlimited) | Unlimited |
| Custom recipes (`custom_recipes`) | Up to `3` | Up to `3` saved recipes | Unlimited |
| Pantry finder (`pantry_finder`) | `2/week` | `2/week` | Unlimited |
| Smart grocery list (`grocery_list`) + `batch_prep_mode` | `2`-item preview | `2`-item preview | Full list + batch prep |
| Dining-out concierge & `gentle_spread` / `rebalanceRestOfDay` | `1`-item preview | `1`-item preview + manual logging + `zero_guilt_reset` | Full concierge + `gentle_spread` rebalancing |
| My Routine Hybrid Meal Plan Builder (`KAN-128`) | `1` saved routine | **`1` saved custom routine meal Free** (`2+` combos return 1-day preview) | Unlimited multi-slot 7-day routine plans |
| Custom Weekly Workout Plan Builder (`KAN-126`) | `1` custom day | `1` custom day template + injury warnings | Full 7-day split + `MEV/MAV` audit + `Progressive Overload` |
| Live 2D Muscle Recovery Heatmap (`muscle_heatmap`) | `Pro` | Locked overlay preview on 2D anatomy map | Live `fresh/recovering/fatigued` + `MEV/MAV` |
| Adaptive calorie/volume progression (`adaptive_calorie_volume`), `split-review`, `travel_session_override`, auto cycle/Eid plan adaptation | Preview / notice | Preview / notice only | Full adaptive engine (`Katch-McArdle` + `EWMA`) |
| `90d/all` analytics, `clinical_summary_pdf`, `pro_impact_ledger`, weekly streak freeze, `pause_14d` | `1` freeze/month | `1` streak freeze/month | Full retention & value suite |

### C. AI (`gemini-2.5-flash`) & R2 Cloud Media Cost-Protection Tiers

| Feature | Current Free | Target Free (Zero Bleed) | Target `Trial` (7 Days) | Target Paid `Pro` Fair-Use |
| :--- | :--- | :--- | :--- | :--- |
| Meal Capture (`meal_capture`) | `3` lifetime | `3` lifetime starter credits | `15` total during trial | `8/day`, `150/month` |
| 3-Specialist Care Room (`specialist_consultation`) | `5` lifetime | `5` lifetime starter credits | `20` total during trial | `20/day`, `250/month` |
| Visual Photo Diff (`photo_diff_analysis`) | `1` lifetime | `0` (unlocks in Trial/Pro) | `1` during trial | `4/month` |
| Cloud Progress Photos (`progress_photos_cloud` on R2) | `Pro` | Locked (downgrade-safe retention) | Enabled | Unlimited (size-capped) |

---

## 3. Unit Economics Target (2,000 Active Users/Month)

- **Cloudflare Infrastructure (`Workers Paid + D1 + R2`):** `~$5/month` fixed (`10M` Worker requests, `25B` D1 reads, `50M` D1 writes, `10GB` R2 free).
- **Gemini AI Operating Cost:** `$0/mo` recurring on Free users + `~$40-$90/mo` across trial and paid Pro users (capped at `< $0.08` worst-case per 7-day trial user and `< $0.35/mo` typical Pro user).
- **Store Fees:** Enroll in Google Play 15% tier and Apple Small Business Program (`15%` instead of `30%`).
- **Regional PPP Pricing:** Egypt (`~$3-$4/mo` or `~$20-$26/yr`), Gulf KSA/UAE/Kuwait (`~$10-$13/mo` or `~$66-$80/yr`), highlighting Annual (`42%` savings) for immediate `CAC` payback.
- **Break-Even:** Only `15-30` paying subscribers (`0.8%-1.5%` of 2,000 active users). At `5%` conversion (`100` subscribers, Egypt+Gulf mix), projected net monthly revenue is `$450-$750+/mo` against `< $95/mo` operating cost.

---

## 4. Two New High-Moat Competitive Features (`$0` Marginal AI Cost)

### Feature 1: Custom Weekly Workout Plan Builder + Interactive 2D Anatomy Explorer
- **Existing Foundation (~60%):** `868` bilingual exercises, `69` muscles mapped to `14` `MUSCLE_REGIONS`, `/v1/exercises?muscle=&equipment=`, `/v1/workouts/muscle-status`, `open_workout_session`, `isFriendlyForInjuries`.
- **New Backend Endpoints / Commands:**
  - `POST /v1/workout-plans/custom/validate`: Validates a user-built weekly split against declared injuries/senior/maternal rules (`warningCodes` + safe alternatives) and computes weekly working-set volume per muscle region against `MEV/MAV` balance bands.
  - Command `save_custom_workout_plan`: Persists user's custom split into `s.workoutPlan` (`source: 'user_custom'`) so `Progressive Overload`, `PRs`, rescheduling, and travel overrides work seamlessly on the user's own routine.
- **Mobile (`KMP` + `Compose Multiplatform`):** Interactive front/back 2D vector body map (`14` tappable regions) with educational muscle cards (`Free`), filtered exercise picker, custom weekly split builder, and `Pro` live fatigue heatmap overlay.

### Feature 2: "My Routine" Hybrid Weekly Meal Plan Builder + Auto-Portioning + Smart Gap-Filler
- **Existing Foundation (~40%):** `3,070` MENA foods, `227` meal templates, `fitMeal` mathematical portion solver, `custom_recipes`, `pantry_finder`, clinical safety engine (`assertDietDay`, `clinical-constants.mjs`, `crossCheckMealClinicalWarnings`).
- **New Backend Module (`server/custom-meal-builder.mjs`):**
  - Users select real household meals/combos per slot (e.g., rice + soup + chicken + vegetables, macaroni bechamel, tomato pasta + kofta, fava beans + eggs, or saved custom recipes).
  - **Real-Time Clinical & Allergy Guard (`Free` & `Pro`):** Flags contraindicated foods against hypertension/sodium, gout/purines, IBS/FODMAP, celiac/gluten, favism, lactose, high cholesterol/sat-fat, pregnancy, and diabetes, returning safe alternatives or portion/frequency caps.
  - **Mathematical Auto-Portioning (`$0` AI cost):** Solves exact gram & household portions (`cup/piece/spoon`) around user's chosen meals to match daily calorie and protein targets.
  - **Smart Gap-Filler (`autoFillGaps: true/false`):** When user-picked meals cannot cover all 7 days or leave protein/fiber deficits, optionally fills remaining slots or adds culturally matched protein complements from the clinically filtered CuraFit library.
  - `POST /v1/plans/custom-builder/preview` (`Free`: 1-day preview + clinical warnings) and command `commit_custom_meal_plan` (`Pro`: full 7-day plan saved into `s.plans` with `source: 'user_hybrid_builder'`, supporting swaps, grocery list, and weekly calorie adaptation).

---

## 5. Low-Friction Server & IP-Protected Architecture (`85%` Traffic & D1 Write Reduction)

To scale comfortably to `30,000-50,000` active users on the `$5/month` Cloudflare Workers Paid tier while guaranteeing zero exposure of proprietary clinical or adaptive logic inside the APK/IPA, CuraFit enforces a strict **Data-vs-Brain boundary**:

### A. Strict IP Separation (Zero "Brain" in APK/IPA)
- **Safe On-Device Read-Only Reference Data (`~1.5-2 MB` compressed SQLite FTS5):**
  - `3,070` bilingual food items & macros per `100g`, `868` bilingual exercises with instructions/mistakes, `69` muscles mapped to `14` body regions, and `300+` seeded MENA barcodes.
  - User's own local diary/logs in Room (`< 16ms` optimistic offline UI).
- **100% Server-Only Proprietary Engine (Cloudflare Workers — Never Shipped to Client):**
  - `fitMeal` mathematical portion solver & My Routine Hybrid Meal Builder solver.
  - All clinical/medical/allergy/injury rules (`clinical-constants.mjs`, `assertDietDay`, `isFriendlyForInjuries`).
  - Adaptive calorie/volume/deload algorithms, `Progressive Overload`, and `split-review`.
  - Store subscription verification, Free/Trial/Pro quota enforcement, and `Gemini` API keys/prompts.

### B. Tiered Sync & Coalescing (`SyncManager` — Cuts D1 Writes by `75%-85%`)
- Replace the flat `150ms` immediate flush (`FOREGROUND_DRAIN_DEBOUNCE_MS`) with two sync urgencies:
  - **Tier A — Authoritative / Immediate (`< 500ms`):** Plan generation/renewal, meal/exercise swaps, clinical checks, subscription verification, AI meal capture / Care Room, profile & consent updates.
  - **Tier B — Routine Logging (`20-30s` Coalescing Window + Immediate Flush on Screen Exit / `ON_STOP`):** Water taps, workout set logs, food entries, grocery checkboxes, weight/measurements, cardio, favorites. `OutboxCompactor` collapses rapid edits into ONE `POST /v1/commands/batch` request (up to `25` commands in `1` Worker call and `1` D1 transaction).

### C. Cross-Platform Catalog Distribution (`Versioned SQLite Pack on R2` vs `Play Asset Delivery`)
- **Do NOT use Google Play Asset Delivery (`PAD`) for food/exercise databases:** `PAD` is Android-only (breaks `KMP` iOS parity), requires full Play Store releases to add/fix a single food or barcode, and is unnecessary for `< 2 MB` data.
- **Canonical Strategy (`Versioned SQLite FTS5 Pack + Zero-Egress Cloudflare R2 CDN`):**
  - Bundle an initial `~1.5 MB` compressed SQLite FTS5 seed pack inside Android & iOS apps for instant `< 5ms` offline search on Day 1 (`0` server calls).
  - On startup, compare `/v1/capabilities` `catalogVersion` and `foodCatalogVersion`. When unchanged (`99.9%` of days), download nothing; when bumped, fetch `catalog-vX.sqlite.gz` once from `Cloudflare R2` (`$0.00` egress, bypassing Workers CPU and D1) and atomically swap the local read-only catalog DB.
- **Exercise Media (`MoveKit` Videos — `KAN-117`):** Stream on-demand from `Cloudflare R2` (`$0.00` egress) with persistent local disk caching (`ExoPlayer` / `AVPlayer`) so install size stays lean on both Android and iOS while watched clips never re-download.

### D. Read-Path Efficiency & Projected Traffic Drop
- Enforce minimum foreground staleness (`>= 5 min` TTL) on `/v1/bootstrap`, relying on local Room + `ETag 304` + `afterSeq` delta sync instead of re-fetching on tab switches; cache `/v1/pantry/catalog`, `/v1/catalog/muscles`, and `/v1/challenges/public` locally (`24h-7d`).
- **Expected Reduction:** From `~35-55` Worker requests & `~15-20` D1 write transactions per user/day down to **`~4-7` Worker requests & `~2-4` batched D1 transactions per user/day (`~85%` reduction)**.

---

## 6. Phased Implementation Roadmap

1. **Phase 1 — Server Monetization & Cost Guardrails:** Update `server/subscriptions.mjs`, `server/specialist-care.mjs`, `server/photo-analysis.mjs`, `server/worker.mjs`, `contracts/openapi.yaml`, and tests (`lifetime` Free AI credits, `TRIAL_FAIR_USE_LIMITS`, tightened Free swap/barcode/pantry/recipe quotas, Week-2+ renewal gating).
2. **Phase 2 — Custom Workout Plan Builder + 2D Anatomy Data Layer:** Add custom split validator + persistence in backend, wire `shared/` KMP models/repositories, then attach 2D vector anatomy UI in Compose Multiplatform.
3. **Phase 3 — My Routine Hybrid Meal Plan Builder:** Build `server/custom-meal-builder.mjs` + preview/commit endpoints + comprehensive clinical tests, then wire `shared/` KMP contracts and UI.
4. **Phase 4 — Low-Friction Sync & Local SQLite FTS5 Catalog Pack:** Implement Tiered Sync (`20-30s` + `ON_STOP` batching) and foreground `bootstrap` TTL in `shared/` `SyncManager`, build the automated `catalog-vX.sqlite.gz` pack exporter to `Cloudflare R2`, and switch mobile food/exercise/muscle search to local FTS5 with automatic versioned R2 updates.
5. **Phase 5 — Conversion & Local Payments Polish:** Value-moment Paywalls, `15%` store program enrollment, regional PPP pricing, and Egypt web checkout exploration (`Paymob`/`InstaPay`).
