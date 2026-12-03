# CuraFit Backend & Nutrition Engine (`curafit-api`)

> **Current release:** `1.0.0` (`CuraFit API v1`) — Pure **Cloudflare Workers + Cloudflare D1 + Cloudflare R2** backend serving the Kotlin Multiplatform (`Android` & `iOS`, canonical bundle ID `com.brightideas.curafit`) CuraFit mobile application.

CuraFit delivers server-authoritative MENA & global nutrition planning, adaptive hydration, workout prescription, longitudinal metabolic coaching, and an offline-first FTS5 SQLite catalog (`catalog-v4.sqlite.gz`). All API responses return uniform `{ ok, data, meta }` / `{ ok, error: { code, message, params, fieldErrors, retryable, details? }, meta }` envelopes with **100% pure-English canonical contracts** ([`contracts/error-codes.json`](contracts/error-codes.json), [`contracts/coaching-codes.json`](contracts/coaching-codes.json), [`contracts/openapi.yaml`](contracts/openapi.yaml)), while APNs/FCM lock-screen notifications in [`server/push.mjs`](server/push.mjs) localize cleanly in Arabic (`ar`) or English (`en`) and suppress food/hydration alerts during active fasting or Ramadan daylight hours.

## Canonical Hosting & Environments

| Environment | Branch | Cloudflare Worker | Cloudflare D1 Database | Private R2 Media | Public Catalog CDN (`R2`) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Cloud Dev** | `dev` | `curafit-api-dev` (`https://curafit-api-dev.bright-ideas.workers.dev`) | `curafit-db-dev` (`db5e6b09-33eb-45b5-8d65-fb06ec157d94`) | `curafit-media-dev` | `curafit-catalog-public` (`https://pub-2c247a5ddc9243d291db0b2dfa9d79c9.r2.dev`) |
| **Production** | `main` | `curafit-api` (`https://curafit-api.bright-ideas.workers.dev`) | `curafit-db-prod` (`f26f9086-7346-43e4-8da4-e6ad41f21774`) | `curafit-media-prod` | `curafit-catalog-public` (`https://pub-2c247a5ddc9243d291db0b2dfa9d79c9.r2.dev`) |

- **Git Repository:** [`BrightIdeasMR/curafit-api`](https://github.com/BrightIdeasMR/curafit-api) — two canonical branches only (**`dev`** -> fast-forward merge -> **`main`**).
- **OpenAPI Source of Truth:** [`contracts/openapi.yaml`](contracts/openapi.yaml) (Postman is permanently retired).
- **Cloudflare Configuration:** [`wrangler.jsonc`](wrangler.jsonc), Worker entrypoint [`server/cloudflare-entry.mjs`](server/cloudflare-entry.mjs), build pipeline [`scripts/build.mjs`](scripts/build.mjs) (slimmed runtime JSON bundle `< 1.8 MB` gzipped).

## Core Capabilities

### 1. Value-Peak Freemium & Dev Entitlement Parity
- **Permanent Free Core Utility:** Standard 7-day nutrition and workout plan renewals (`renew_plan`, `weekly_plan_renewals`), clinical/safety guardrails, Ramadan/Eid/cycle/maternal/senior modes, unlimited modular single-component swaps, `2/day` whole-meal swaps, `1` free saved custom routine meal (`KAN-128`), and non-renewing lifetime starter credits (`3` meal photo captures + `5` specialist consultations).
- **Pro Tier:** Unlocks early plan renewal (`earlyRenew: true`), 14-day adaptive calorie calibration (`KAN-82`), `>2/day` whole-meal swaps, multi-day custom routine meals (`KAN-128`), custom workout splits (`KAN-126`), full dining-out concierge, Clinical Summary PDF, and unlimited captures/consultations.
- **Cloud Dev Parity:** `ENFORCE_PRO_ENTITLEMENTS=true` in both Cloud Dev and Production, paired with a dev-only QA switcher `POST /v1/subscriptions/dev-sandbox` (`free` / `trial` / `pro`; returns `404` in Production).

### 2. Catalog v4 & MENA Deep Research Human Portions
- **Offline SQLite FTS5 Bundle (`catalog-v4.sqlite.gz`):** Distributed via R2 (`v1/bundles/catalog-v4.sqlite.gz`) with `2,693` foods (`283` curated Egyptian, Gulf, and Levantine dishes), `588` 100%-video-backed MoveKit exercises, `14` 2D anatomy muscle regions, and bilingual Arabic/English FTS5 search (`scripts/build-catalog-sqlite.mjs`).
- **Region-Adaptive Household Portions:** Every food defaults to a culturally realistic household unit adapted by `region_id` (`egypt`, `gulf`, `levant`, `maghreb`, `global`), incorporating 2026 Egyptian bread directive weights (`90g/80g/60g/40g` Baladi, `50g/40g/30g` Fino), drained vs net canned tuna ratios, `Bognar`/`Bergstrom`/`USDA` cooked-vs-raw yield metadata, visual hand cues, verified clinical micronutrients (`Na`, `K`, `P`, `satFat`, `sugars`, `Fe`), and grams placed last ([`nutrition-portion-archetypes.mjs`](nutrition-portion-archetypes.mjs), [`planner-household.mjs`](planner-household.mjs), [`data/deep-research-regional-overrides.json`](data/deep-research-regional-overrides.json)).

### 3. Clinical, Metabolic & 24-Hour Fasting Engine
- **Metabolic Precision:** Automatically switches from Mifflin-St Jeor to **Katch-McArdle BMR** when verified recent `bodyFatPct` (`<= 60` days) is available, and uses winsorized **EWMA trend weight** with menstrual luteal water-retention protection during 14-day adaptive calorie reviews (`server/recovery.mjs`).
- **24-Hour Overnight Fasting & Logical Wake-Day:** Supports intermittent fasting start hours `0..23` with modulo-`1440` overnight eating windows and attributes un-dated post-midnight meals (`00:00..03:30`) logged during an active overnight window to the active logical wake-day (`coaching-shared.mjs`, `server/food.mjs`).
- **Clinical Guardrails:** Enforces CKD sodium limits plus KDIGO 2024 potassium/phosphorus bioavailability (`65%` animal vs `40%` plant) scoring and warnings, dietary adaptations for `anemia`, `fatty_liver`, and `vitamin_d_deficiency`, structured allergen filtering, adaptive scientific hydration (`dailyWaterTarget()`), and warm human **CuraFit Specialist Team** framing across all user-facing copy.

### 4. Relational D1 v2 Architecture
- Migration [`drizzle/0010_relational_slim_and_indexes.sql`](drizzle/0010_relational_slim_and_indexes.sql) stores daily logs, flex events, and open workout sessions in dedicated relational tables (`coaching_food_days`, `coaching_flex_events`, `coaching_open_workout_sessions`) with composite `(user_id, date DESC)` indexes, keeping `coaching_accounts.body` under `25 KB` and `/v1/bootstrap` payloads under `10 KB`.

## Local Development, Verification & Deployment

Requires **Node.js 24+**. Run from `E:\Egypt_Nutrition_Local\website\dist`:

```powershell
npm.cmd ci
npm.cmd run check             # typecheck, data manifest, runtime hygiene, build, module graph, reference oracle & 408 tests
npm.cmd run dev               # local Worker preview on http://127.0.0.1:8787
```

Rebuild the offline SQLite FTS5 bundle whenever catalog data or portion rules change:

```powershell
node scripts/build-catalog-sqlite.mjs
```

Deploy to Cloud Dev (`dev` branch) first, verify live health & green CI, then fast-forward merge `dev` -> `main` for Production:

```powershell
npm.cmd run deploy:d1:dev     # apply pending drizzle/*.sql migrations to curafit-db-dev
npm.cmd run deploy:dev        # build & deploy curafit-api-dev
# After Cloud Dev verification and fast-forward merge to main:
npm.cmd run deploy:d1:prod    # only after D1 backup when new migrations exist
npm.cmd run deploy:prod       # build & deploy curafit-api
```

## Key Documentation

- **Workflow & Agent Rules:** [`AGENTS.md`](AGENTS.md), [`docs/DEVELOPMENT_WORKFLOW.md`](docs/DEVELOPMENT_WORKFLOW.md)
- **API & Code Contracts:** [`contracts/openapi.yaml`](contracts/openapi.yaml), [`contracts/error-codes.json`](contracts/error-codes.json), [`docs/ERROR_CODES.md`](docs/ERROR_CODES.md), [`contracts/coaching-codes.json`](contracts/coaching-codes.json), [`docs/COACHING_CODES.md`](docs/COACHING_CODES.md)
- **Architecture & Product Blueprint:** [`docs/BACKEND_ARCHITECTURE.md`](docs/BACKEND_ARCHITECTURE.md), [`docs/MONETIZATION_AND_PRODUCT_BLUEPRINT.md`](docs/MONETIZATION_AND_PRODUCT_BLUEPRINT.md), [`docs/KMM_BACKEND_INTEGRATION.md`](docs/KMM_BACKEND_INTEGRATION.md)
