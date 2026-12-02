import test from 'node:test';
import assert from 'node:assert/strict';
import { Miniflare } from 'miniflare';
import { migrateLocal } from '../scripts/local-migrations.mjs';
import { localDate } from '../coaching-shared.mjs';

const BASE_ENV = {
  AUTH_JWT_SECRET: 'sustainable-freemium-and-builders-secret-256-bits',
  AUTH_ISSUER: 'https://auth.curafit.local',
  AUTH_AUDIENCE: 'curafit-kmm',
  RATE_LIMIT_PER_MINUTE: '500',
  ENFORCE_PRO_ENTITLEMENTS: 'true',
  STRICT_STORE_VERIFICATION: 'false',
  ENABLE_OPENFOODFACTS: 'false',
};

function b64url(input) {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : new Uint8Array(input);
  return Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function createTestOidcSigner(kid = 'sf-kid-1') {
  const kp = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify']
  );
  const pubJwk = await crypto.subtle.exportKey('jwk', kp.publicKey);
  pubJwk.kid = kid;
  pubJwk.use = 'sig';
  pubJwk.alg = 'RS256';
  const signJwt = async payload => {
    const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid }));
    const body = b64url(JSON.stringify(payload));
    const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', kp.privateKey, new TextEncoder().encode(`${header}.${body}`));
    return `${header}.${body}.${b64url(sig)}`;
  };
  return { jwksJson: JSON.stringify({ keys: [pubJwk] }), signJwt };
}

async function okJson(res, expectedStatus = 200) {
  const txt = await res.text();
  assert.equal(res.status, expectedStatus, `Expected HTTP ${expectedStatus}, got ${res.status}: ${txt}`);
  const parsed = JSON.parse(txt);
  assert.equal(parsed.ok, true, `Expected ok:true, got: ${txt}`);
  return parsed.data;
}

async function errJson(res, expectedStatus, expectedCode) {
  const txt = await res.text();
  assert.equal(res.status, expectedStatus, `Expected HTTP ${expectedStatus}, got ${res.status}: ${txt}`);
  const parsed = JSON.parse(txt);
  assert.equal(parsed.ok, false, `Expected ok:false, got: ${txt}`);
  if (expectedCode) assert.equal(parsed.error.code, expectedCode, `Expected ${expectedCode}, got ${parsed.error.code}: ${txt}`);
  return parsed.error;
}

test('Sustainable Freemium v2 (KAN-105), 2D Custom Workout Builder (KAN-126), My Routine Meal Builder (KAN-128) & Low-Friction Caching (KAN-127)', async t => {
  const googleSigner = await createTestOidcSigner('sf-google-1');
  const mf = new Miniflare({
    modules: true,
    scriptPath: 'dist/server/index.js',
    compatibilityDate: '2025-10-11',
    compatibilityFlags: ['nodejs_als'],
    d1Databases: ['DB'],
    bindings: {
      ...BASE_ENV,
      OAUTH_GOOGLE_CLIENT_IDS: 'curafit-android-client-id',
      OAUTH_GOOGLE_JWKS_JSON: googleSigner.jwksJson,
    },
  });

  try {
    const db = await mf.getD1Database('DB');
    await migrateLocal(db);

    const call = (path, init = {}) => mf.dispatchFetch(`http://127.0.0.1${path}`, init);

    const signInNewUser = async (sub, email, name) => {
      const nowSec = Math.floor(Date.now() / 1000);
      const jwt = await googleSigner.signJwt({
        iss: 'https://accounts.google.com',
        aud: 'curafit-android-client-id',
        sub,
        email,
        email_verified: true,
        name,
        iat: nowSec,
        exp: nowSec + 3600,
      });
      const auth = await okJson(await call('/v1/auth/oauth/google', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: jwt, deviceId: `dev-${sub}` }),
      }), 201);
      return { token: auth.accessToken, userId: auth.user.userId, hdr: { Authorization: `Bearer ${auth.accessToken}` } };
    };

    const postCmd = (token, rev, action, payload, { minimal = false } = {}) =>
      call(`/v1/commands${minimal ? '?view=receipt' : ''}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': `k-${action}-${crypto.randomUUID()}`,
        },
        body: JSON.stringify({ revision: rev, action, payload }),
      });

    const generateAccount = async (user, overrides = {}) => {
      const dow = new Date(`${localDate(Date.now(), 'Africa/Cairo')}T12:00:00Z`).getUTCDay();
      return okJson(await postCmd(user.token, 0, 'generate', {
        name: 'Karim Test',
        age: 29,
        sex: 'male',
        weight: 80,
        height: 178,
        goal: 'lose',
        targetWeight: 74,
        activity: 'moderate',
        dietType: 'balanced',
        region: 'egypt',
        serviceTrack: 'nutrition_and_workouts',
        workoutLocation: 'gym_only',
        selectedWorkoutDays: [dow, (dow + 2) % 7, (dow + 4) % 7],
        healthConfirmed: true,
        ...overrides,
      }));
    };

    await t.test('1. KAN-127 Low-Friction Capabilities, 14-Region 2D Anatomy Metadata & ETag 304 Caching', async () => {
      const caps = await okJson(await call('/v1/capabilities'));
      assert.ok(caps.features.includes('anatomy_2d_explorer'));
      assert.ok(caps.features.includes('custom_workout_plan_builder'));
      assert.ok(caps.features.includes('custom_meal_plan_builder'));
      assert.ok(caps.features.includes('catalog_bundle_metadata'));
      assert.ok(caps.catalogBundle && typeof caps.catalogBundle.catalogVersion === 'string');
      assert.equal(caps.catalogBundle.sqliteBundleUrl, null);

      const u = await signInNewUser('sub-cache-1', 'cache1@curafit.app', 'Cache Tester');
      const mRes1 = await call('/v1/catalog/muscles', { headers: u.hdr });
      const mEtag = mRes1.headers.get('ETag');
      assert.ok(mEtag && mRes1.headers.get('Cache-Control')?.includes('max-age=300'));
      const muscles = await okJson(mRes1);
      assert.equal(muscles.regions.length, 14);
      const chest = muscles.regions.find(r => r.regionId === 'chest');
      assert.ok(chest && chest.nameAr && chest.descriptionAr && chest.bodySide === 'front' && chest.primaryExerciseCount > 0);
      const mRes304 = await call('/v1/catalog/muscles', { headers: { ...u.hdr, 'If-None-Match': mEtag } });
      assert.equal(mRes304.status, 304);

      const pRes1 = await call('/v1/pantry/catalog', { headers: u.hdr });
      const pRes304 = await call('/v1/pantry/catalog', { headers: { ...u.hdr, 'If-None-Match': pRes1.headers.get('ETag') } });
      assert.equal(pRes304.status, 304);

      const exRes1 = await call('/v1/exercises?muscle=chest', { headers: u.hdr });
      const exRes304 = await call('/v1/exercises?muscle=chest', { headers: { ...u.hdr, 'If-None-Match': exRes1.headers.get('ETag') } });
      assert.equal(exRes304.status, 304);
    });

    await t.test('2. KAN-105 Sustainable Freemium v2: Weekly Quotas, Lifetime AI Credits, Urgent Safety Free, Trial Caps & Paid Unlock', async () => {
      const u = await signInNewUser('sub-sf-1', 'sf1@curafit.app', 'Salma Free');
      const gen = await generateAccount(u, { sex: 'female', weight: 65, height: 165, targetWeight: 60 });
      let rev = gen.revision;

      // Clean public entitlements DTO (no internal _trialWindowKey leaked)
      const entFree = await okJson(await call('/v1/entitlements', { headers: u.hdr }));
      assert.equal(entFree.tier, 'free');
      assert.equal(entFree.fairUseTier, 'free');
      assert.equal(Object.hasOwn(entFree, '_trialWindowKey'), false);
      assert.equal(entFree.quotas.dailyMealSwapsLimit, 2);
      assert.equal(entFree.quotas.weeklyMealSwapsLimit, 2);
      assert.equal(entFree.quotas.weeklyExerciseSwapsLimit, 1);
      assert.equal(entFree.quotas.weeklyBarcodeScansLimit, 3);
      assert.equal(entFree.quotas.weeklyPantryQueriesLimit, 2);
      assert.equal(entFree.quotas.customRecipesLimit, 3);
      assert.equal(entFree.quotas.customRoutineMealsLimit, 1);
      assert.equal(entFree.quotas.mealCaptureLifetime.limit, 3);
      assert.equal(entFree.quotas.specialistConsultationLifetime.limit, 5);
      assert.equal(entFree.quotas.photoDiffStarterLimit, 0);
      // Production mode (ALLOW_DEV_ENTITLEMENT_SANDBOX unset) blocks /v1/subscriptions/dev-sandbox with 404
      await errJson(await call('/v1/subscriptions/dev-sandbox', {
        method: 'POST',
        headers: { ...u.hdr, 'Content-Type': 'application/json' },
        body: JSON.stringify({ tier: 'pro' }),
      }), 404, 'ROUTE_NOT_FOUND');

      // Week-2+ plan renewal & seasonal_flex & cycle_gentle_session gated on Pro for Free users
      await errJson(await postCmd(u.token, rev, 'renew_plan', { earlyRenew: true }), 402, 'PRO_ENTITLEMENT_REQUIRED');
      await errJson(await postCmd(u.token, rev, 'seasonal_flex', { enabled: true, occasion: 'eid_fitr' }), 402, 'PRO_ENTITLEMENT_REQUIRED');
      await errJson(await postCmd(u.token, rev, 'cycle_gentle_session', { enabled: true }), 402, 'PRO_ENTITLEMENT_REQUIRED');
      // Disabling remains allowed Free
      rev = (await okJson(await postCmd(u.token, rev, 'seasonal_flex', { enabled: false }, { minimal: true }))).revision;

      // Custom recipes: 3 Free, 4th returns 402; updating existing succeeds
      const mkRecipe = (name, id) => ({
        ...(id ? { id } : {}),
        name,
        servings: 2,
        items: [{ foodId: 'chicken', grams: 200 }, { foodId: 'rice', grams: 150 }],
      });
      for (let i = 1; i <= 3; i++) {
        rev = (await okJson(await postCmd(u.token, rev, 'recipe_save', mkRecipe(`Home Dish ${i}`, `rec-free-${i}`), { minimal: true }))).revision;
      }
      // Updating existing recipe #1 does NOT trigger 402
      rev = (await okJson(await postCmd(u.token, rev, 'recipe_save', mkRecipe('Home Dish 1 Updated', 'rec-free-1'), { minimal: true }))).revision;
      // 4th new recipe triggers 402
      await errJson(await postCmd(u.token, rev, 'recipe_save', mkRecipe('Home Dish 4', 'rec-free-4')), 402, 'PRO_ENTITLEMENT_REQUIRED');

      // Pantry Finder: empty match does NOT burn quota; 2/week non-empty Free, 3rd returns 402
      const pantryCat = await okJson(await call('/v1/pantry/catalog', { headers: u.hdr }));
      const allPantryIds = pantryCat.items.map(x => x.id);
      const emptyPantry = await okJson(await call('/v1/pantry/alternatives', {
        method: 'POST',
        headers: { ...u.hdr, 'Content-Type': 'application/json' },
        body: JSON.stringify({ selectedIngredients: [allPantryIds[0]], slot: 'lunch' }),
      }));
      assert.equal(emptyPantry.items.length, 0);
      const entAfterEmptyPantry = await okJson(await call('/v1/entitlements', { headers: u.hdr }));
      assert.equal(entAfterEmptyPantry.quotas.weeklyPantryQueriesRemaining, 2, 'Empty pantry search must not consume Free weekly quota');

      for (let i = 0; i < 2; i++) {
        const pr = await okJson(await call('/v1/pantry/alternatives', {
          method: 'POST',
          headers: { ...u.hdr, 'Content-Type': 'application/json' },
          body: JSON.stringify({ selectedIngredients: allPantryIds, slot: 'lunch' }),
        }));
        assert.ok(pr.items.length > 0);
      }
      await errJson(await call('/v1/pantry/alternatives', {
        method: 'POST',
        headers: { ...u.hdr, 'Content-Type': 'application/json' },
        body: JSON.stringify({ selectedIngredients: allPantryIds, slot: 'lunch' }),
      }), 402, 'PRO_ENTITLEMENT_REQUIRED');

      // Urgent Care Room medical safety intercepts MUST run BEFORE quota and NEVER burn Free lifetime credits
      const urgent = await okJson(await call('/v1/coaching/consultation', {
        method: 'POST',
        headers: { ...u.hdr, 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'I have severe chest pain and shortness of breath right now' }),
      }));
      assert.equal(urgent.safetyNoticeTriggered, true);
      assert.equal(urgent.quota.remainingFree, 5, 'Urgent medical intercept must never burn Free starter credits');

      // Normal Care Room consultations: 5 lifetime Free, 6th returns 402
      for (let i = 0; i < 5; i++) {
        const res = await okJson(await call('/v1/coaching/consultation', {
          method: 'POST',
          headers: { ...u.hdr, 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: `How much protein should I eat after my workout ${i}?` }),
        }));
        assert.equal(res.quota.remainingFree, 4 - i);
      }
      await errJson(await call('/v1/coaching/consultation', {
        method: 'POST',
        headers: { ...u.hdr, 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'Another protein question' }),
      }), 402, 'PRO_ENTITLEMENT_REQUIRED');

      // Urgent safety STILL works even after 0 Free credits remain!
      const urgentAfterZero = await okJson(await call('/v1/coaching/consultation', {
        method: 'POST',
        headers: { ...u.hdr, 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'Should I adjust my insulin dose tonight?' }),
      }));
      assert.equal(urgentAfterZero.safetyNoticeTriggered, true);

      // Meal Capture: 3 lifetime Free, 4th returns 402
      for (let i = 0; i < 3; i++) {
        const mc = await okJson(await call('/v1/nutrition/meal-parse', {
          method: 'POST',
          headers: { ...u.hdr, 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: '150g grilled chicken and 150g rice' }),
        }));
        assert.equal(mc.quota.remainingFree, 2 - i);
      }
      await errJson(await call('/v1/nutrition/meal-parse', {
        method: 'POST',
        headers: { ...u.hdr, 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: '2 boiled eggs and baladi bread' }),
      }), 402, 'PRO_ENTITLEMENT_REQUIRED');

      // Activate 7-day Trial -> enforces TRIAL_FAIR_USE_LIMITS (15 meal captures total), 16th returns 429
      const trialSub = await okJson(await call('/v1/subscriptions/verify', {
        method: 'POST',
        headers: { ...u.hdr, 'Content-Type': 'application/json' },
        body: JSON.stringify({ platform: 'android', productId: 'curafit_pro.annual', purchaseToken: 'trial-tok-001', isTrial: true }),
      }));
      assert.equal(trialSub.entitlements.tier, 'pro');
      assert.equal(trialSub.entitlements.fairUseTier, 'trial');
      assert.equal(trialSub.entitlements.quotas.trialLimits.active, true);

      for (let i = 0; i < 15; i++) {
        const mc = await okJson(await call('/v1/nutrition/meal-parse', {
          method: 'POST',
          headers: { ...u.hdr, 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: '150g grilled chicken and 150g rice' }),
        }));
        assert.equal(mc.quota.fairUseTier, 'trial');
        assert.equal(mc.quota.fairUseTrialRemaining, 14 - i);
      }
      const trialCapErr = await errJson(await call('/v1/nutrition/meal-parse', {
        method: 'POST',
        headers: { ...u.hdr, 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: '150g grilled chicken' }),
      }), 429, 'FAIR_USE_LIMIT_REACHED');
      assert.equal(trialCapErr.params.window, 'trial');

      // Convert Trial -> Paid Active Pro: immediately unlocks Paid Pro caps (8/day, 150/month) without being blocked by prior trial usage!
      const paidSub = await okJson(await call('/v1/subscriptions/verify', {
        method: 'POST',
        headers: { ...u.hdr, 'Content-Type': 'application/json' },
        body: JSON.stringify({ platform: 'android', productId: 'curafit_pro.annual', purchaseToken: 'paid-tok-002', isTrial: false }),
      }));
      assert.equal(paidSub.entitlements.fairUseTier, 'pro');
      const paidMc = await okJson(await call('/v1/nutrition/meal-parse', {
        method: 'POST',
        headers: { ...u.hdr, 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: '200g grilled chicken breast' }),
      }));
      assert.equal(paidMc.quota.fairUseTier, 'pro');
      assert.equal(paidMc.quota.fairUseDailyRemaining, 7);

      // Save 4th custom recipe while Pro, then simulate subscription expiry -> ZERO DATA LOSS:
      // all 4 recipes remain readable & updatable, only adding a 5th new recipe returns 402!
      rev = (await okJson(await postCmd(u.token, rev, 'recipe_save', mkRecipe('Home Dish 4 Pro', 'rec-pro-4'), { minimal: true }))).revision;
      const db = await mf.getD1Database('DB');
      await db.prepare("UPDATE coaching_subscriptions SET status='expired', expires_at='2020-01-01T00:00:00.000Z' WHERE user_id=?").bind(u.userId).run();
      const entAfterExp = await okJson(await call('/v1/entitlements', { headers: u.hdr }));
      assert.equal(entAfterExp.tier, 'free');
      assert.equal(entAfterExp.quotas.customRecipesSaved, 4);
      assert.equal(entAfterExp.quotas.customRecipesRemaining, 0);
      const recipesAfterExp = await okJson(await call('/v1/recipes', { headers: u.hdr }));
      assert.equal(recipesAfterExp.items.length, 4, 'Downgrade to Free must never delete previously saved Pro custom recipes');
      // Updating existing recipe #4 still succeeds after downgrade
      rev = (await okJson(await postCmd(u.token, rev, 'recipe_save', mkRecipe('Home Dish 4 Edited Free', 'rec-pro-4'), { minimal: true }))).revision;
      // Creating a 5th new recipe is blocked with 402
      await errJson(await postCmd(u.token, rev, 'recipe_save', mkRecipe('Home Dish 5 Blocked', 'rec-free-5')), 402, 'PRO_ENTITLEMENT_REQUIRED');
    });

    await t.test('3. KAN-126 Custom Weekly Workout Plan Builder: Injury/Maternal Safety, MEV/MAV, Free 1-Day vs Pro Multi-Day & Nutrition Sync', async () => {
      const u = await signInNewUser('sub-cwb-1', 'cwb1@curafit.app', 'Tarek Lifter');
      const gen = await generateAccount(u, { injuries: ['knee_pain'] });
      let rev = gen.revision;

      const exChest = (await okJson(await call('/v1/exercises?muscle=chest', { headers: u.hdr }))).items[0];
      const exBack = (await okJson(await call('/v1/exercises?muscle=back', { headers: u.hdr }))).items[0];
      const squatCandidates = (await okJson(await call('/v1/exercises?q=squat', { headers: u.hdr }))).items;
      const unsafeSquat = squatCandidates.find(e => /back squat|lunge|jump|split squat/i.test(e.name)) || squatCandidates[0];
      assert.ok(exChest && exBack && unsafeSquat);

      // Validate flags knee-injury conflict + provides safe alternatives + 14-region MEV/MAV
      const val = await okJson(await call('/v1/workout-plans/custom/validate', {
        method: 'POST',
        headers: { ...u.hdr, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Upper Push Focus',
          days: [{
            dayIndex: 1,
            focus: 'chest',
            location: 'gym',
            exercises: [
              { exerciseId: exChest.id, sets: 10, repMin: 8, repMax: 12, rir: 2, restSeconds: 90 },
              { exerciseId: unsafeSquat.id, sets: 4, repMin: 8, repMax: 10, rir: 2, restSeconds: 120 },
            ],
          }],
        }),
      }));
      assert.equal(val.valid, false);
      assert.equal(val.weeklyMuscleVolume.length, 14);
      assert.ok(val.conflicts.some(c => c.exerciseId === unsafeSquat.id && c.severity === 'warning' && c.safeAlternatives.length > 0));
      assert.ok(val.imbalanceWarnings.some(w => w.code === 'PUSH_PULL_IMBALANCE'));

      // Unacknowledged injury conflict -> 409 WORKOUT_CUSTOM_INJURY_CONFLICT
      await errJson(await postCmd(u.token, rev, 'save_custom_workout_plan', {
        name: 'Single Day Conflict',
        days: [{ dayIndex: 1, focus: 'upper', location: 'gym', exercises: [{ exerciseId: unsafeSquat.id, sets: 3, repMin: 8, repMax: 10 }] }],
      }), 409, 'WORKOUT_CUSTOM_INJURY_CONFLICT');

      // Explicit per-exercise acknowledgement allows 1-day Free custom workout save
      const saved1 = await okJson(await postCmd(u.token, rev, 'save_custom_workout_plan', {
        name: 'My 1-Day Custom',
        acknowledgedConflictExerciseIds: [unsafeSquat.id],
        days: [{ dayIndex: 2, focus: 'upper', location: 'gym', exercises: [{ exerciseId: exChest.id, sets: 3, repMin: 8, repMax: 12 }] }],
      }));
      rev = saved1.revision;
      assert.equal(saved1.workoutPlan.source, 'user_custom');
      assert.equal(saved1.workoutPlan.days.length, 1);

      // Free user attempting 2-day custom split -> 402 PRO_ENTITLEMENT_REQUIRED
      await errJson(await postCmd(u.token, rev, 'save_custom_workout_plan', {
        name: 'My 2-Day Split',
        days: [
          { dayIndex: 0, focus: 'push', location: 'gym', exercises: [{ exerciseId: exChest.id, sets: 4, repMin: 8, repMax: 12 }] },
          { dayIndex: 3, focus: 'pull', location: 'gym', exercises: [{ exerciseId: exBack.id, sets: 4, repMin: 8, repMax: 12 }] },
        ],
      }), 402, 'PRO_ENTITLEMENT_REQUIRED');

      // Upgrade to Pro -> saves 2-day split and synchronizes profile.workoutDays + future nutrition is_workout_day!
      await okJson(await call('/v1/subscriptions/verify', {
        method: 'POST',
        headers: { ...u.hdr, 'Content-Type': 'application/json' },
        body: JSON.stringify({ platform: 'android', productId: 'curafit_pro.annual', purchaseToken: 'cwb-pro-token-001' }),
      }));
      const saved2 = await okJson(await postCmd(u.token, rev, 'save_custom_workout_plan', {
        name: 'My Pro Push/Pull',
        days: [
          { dayIndex: 0, focus: 'push', location: 'gym', exercises: [{ exerciseId: exChest.id, sets: 4, repMin: 8, repMax: 12 }] },
          { dayIndex: 3, focus: 'pull', location: 'gym', exercises: [{ exerciseId: exBack.id, sets: 4, repMin: 8, repMax: 12 }] },
        ],
      }));
      assert.deepEqual(saved2.profile.workoutDays, [0, 3]);
      const activeNut = saved2.plans.find(p => p.id === saved2.active_plan_id);
      for (const d of activeNut.days.filter(x => x.date >= saved2.serverDate)) {
        const dow = new Date(`${d.date}T12:00:00Z`).getUTCDay();
        assert.equal(d.is_workout_day, [0, 3].includes(dow));
      }

      // Maternal pregnancy hard-block (cannot be overridden even with acknowledgedConflictExerciseIds!)
      const pregUser = await signInNewUser('sub-cwb-preg', 'preg@curafit.app', 'Mona Maternal');
      const pregGen = await generateAccount(pregUser, { sex: 'female', weight: 68, height: 164, goal: 'maintain', maternalStatus: 'pregnant_t2' });
      const crunchList = (await okJson(await call('/v1/exercises?q=crunch', { headers: pregUser.hdr }))).items;
      const unsafePregEx = crunchList[0];
      assert.ok(unsafePregEx);
      await errJson(await postCmd(pregUser.token, pregGen.revision, 'save_custom_workout_plan', {
        name: 'Unsafe Maternal',
        acknowledgedConflictExerciseIds: [unsafePregEx.id],
        days: [{ dayIndex: 1, focus: 'core', location: 'home', exercises: [{ exerciseId: unsafePregEx.id, sets: 3, repMin: 10, repMax: 15 }] }],
      }), 422, 'WORKOUT_CUSTOM_MATERNAL_BLOCKED');
    });

    await t.test('4. KAN-128 My Routine Hybrid Meal Plan Builder: Home Combos, Clinical Blocks/Warnings, AutoFillGaps, Free 1-Day vs Pro 7-Day & Grocery Parity', async () => {
      // A. Healthy user testing Free 1-day preview vs Pro 7-day commit with Egyptian home combos + custom recipe
      const u = await signInNewUser('sub-cmb-1', 'cmb1@curafit.app', 'Omar Kitchen');
      const gen = await generateAccount(u);
      let rev = gen.revision;

      // Save a custom household recipe (e.g., Macaroni Bechamel Lite)
      rev = (await okJson(await postCmd(u.token, rev, 'recipe_save', {
        id: 'rec-bechamel-1',
        name: 'Homemade Macaroni Bechamel',
        servings: 4,
        items: [
          { foodId: 'pasta', grams: 320 },
          { foodId: 'beef', grams: 300 },
          { foodId: 'milk', grams: 400 },
          { foodId: 'mozzarella', grams: 80 },
        ],
      }, { minimal: true }))).revision;

      // Look up an authentic Egyptian catalog vegetable (molokhia or okra) via /v1/foods?q= to test foodId + ingredientKey + customRecipeId together
      const vegSearch = await okJson(await call(`/v1/foods?q=${encodeURIComponent('ملوخية')}&limit=5`, { headers: u.hdr }));
      const molokhiaFood = vegSearch.items[0] || (await okJson(await call('/v1/foods?q=spinach&limit=5', { headers: u.hdr }))).items[0];
      assert.ok(molokhiaFood?.id, 'Expected catalog vegetable item for foodId combo test');

      const lunchOnlyPayload = {
        autoFillGaps: true,
        slots: {
          lunch: [
            {
              title: 'Rice, Chicken & Molokhia',
              items: [
                { ingredientKey: 'rice' },
                { ingredientKey: 'chicken' },
                { foodId: molokhiaFood.id },
              ],
            },
            {
              title: 'Homemade Macaroni Bechamel',
              items: [{ customRecipeId: 'rec-bechamel-1' }],
            },
          ],
        },
      };

      // Free user CAN save 1 single routine meal (e.g., fixed daily breakfast), while 2+ routine combos return 402!
      const singleBreakfastPayload = {
        autoFillGaps: true,
        slots: {
          breakfast: [
            {
              title: 'Fixed Daily Eggs & Baladi Bread',
              items: [{ ingredientKey: 'egg' }, { ingredientKey: 'bread' }],
            },
          ],
        },
      };
      const singleFreePrev = await okJson(await call('/v1/plans/custom-builder/preview', {
        method: 'POST',
        headers: { ...u.hdr, 'Content-Type': 'application/json' },
        body: JSON.stringify(singleBreakfastPayload),
      }));
      assert.equal(singleFreePrev.previewOnly, false);
      assert.equal(singleFreePrev.days.length, 7);
      const singleFreeCommit = await okJson(await postCmd(u.token, rev, 'commit_custom_meal_plan', singleBreakfastPayload));
      rev = singleFreeCommit.revision;
      assert.equal(singleFreeCommit.plans.find(p => p.id === singleFreeCommit.active_plan_id)?.source, 'user_hybrid_builder');

      // 2+ routine meal combos: Free user gets 1-day solved preview, commit returns 402
      const freePrev = await okJson(await call('/v1/plans/custom-builder/preview', {
        method: 'POST',
        headers: { ...u.hdr, 'Content-Type': 'application/json' },
        body: JSON.stringify(lunchOnlyPayload),
      }));
      assert.equal(freePrev.previewOnly, true);
      assert.equal(freePrev.days.length, 1);
      assert.equal(freePrev.canCommit, true);
      assert.ok(freePrev.days[0].meals.some(m => m.source === 'user_custom_combo' && m.slot === 'lunch'));
      assert.ok(freePrev.days[0].meals.some(m => m.autoFilled === true && m.fillReason === 'MISSING_SLOT_FILL'));
      await errJson(await postCmd(u.token, rev, 'commit_custom_meal_plan', lunchOnlyPayload), 402, 'PRO_ENTITLEMENT_REQUIRED');

      // Upgrade to Pro -> 7-day preview, autoFillGaps=false fails closed on insufficient food, autoFillGaps=true commits cleanly!
      await okJson(await call('/v1/subscriptions/verify', {
        method: 'POST',
        headers: { ...u.hdr, 'Content-Type': 'application/json' },
        body: JSON.stringify({ platform: 'android', productId: 'curafit_pro.annual', purchaseToken: 'cmb-pro-token-001' }),
      }));
      await errJson(await postCmd(u.token, rev, 'commit_custom_meal_plan', { ...lunchOnlyPayload, autoFillGaps: false }), 422, 'CUSTOM_MEAL_PLAN_INFEASIBLE');

      const committed = await okJson(await postCmd(u.token, rev, 'commit_custom_meal_plan', lunchOnlyPayload));
      rev = committed.revision;
      const newPlan = committed.plans.find(p => p.id === committed.active_plan_id);
      assert.equal(newPlan.source, 'user_hybrid_builder');
      assert.equal(newPlan.days.length, 7);
      assert.ok(newPlan.days[0].meals.some(m => m.snapshot.name === 'Rice, Chicken & Molokhia'));
      assert.ok(newPlan.days[1].meals.some(m => m.snapshot.name === 'Homemade Macaroni Bechamel'));

      // Downstream parity: Grocery List works on the committed hybrid plan!
      const groc = await okJson(await call(`/v1/plans/${encodeURIComponent(newPlan.id)}/grocery-list`, { headers: u.hdr }));
      assert.ok(groc.totalItemsCount > 0 && groc.categories.length > 0);

      // B. Clinical Hard-Block Checks: Celiac + Pasta/Bechamel, Favism + Fava
      const celiacUser = await signInNewUser('sub-cmb-celiac', 'celiac@curafit.app', 'Nour Celiac');
      const celiacGen = await generateAccount(celiacUser, { diseases: ['celiac'], serviceTrack: 'nutrition_only' });
      await okJson(await call('/v1/subscriptions/verify', {
        method: 'POST',
        headers: { ...celiacUser.hdr, 'Content-Type': 'application/json' },
        body: JSON.stringify({ platform: 'android', productId: 'curafit_pro.annual', purchaseToken: 'celiac-pro-token-001' }),
      }));
      const celiacPayload = {
        autoFillGaps: true,
        slots: { lunch: [{ title: 'Pasta & Chicken', items: [{ ingredientKey: 'pasta' }, { ingredientKey: 'chicken' }] }] },
      };
      const celiacPrev = await okJson(await call('/v1/plans/custom-builder/preview', {
        method: 'POST',
        headers: { ...celiacUser.hdr, 'Content-Type': 'application/json' },
        body: JSON.stringify(celiacPayload),
      }));
      assert.equal(celiacPrev.hasBlockedClinical, true);
      assert.ok(celiacPrev.clinicalWarnings.some(w => w.code === 'CUSTOM_MEAL_CELIAC_BLOCKED' && w.severity === 'blocked' && w.suggestedAlternatives.length > 0));
      await errJson(await postCmd(celiacUser.token, celiacGen.revision, 'commit_custom_meal_plan', celiacPayload), 422, 'CUSTOM_MEAL_CLINICAL_BLOCKED');

      // Favism hard block on fava beans
      const favUser = await signInNewUser('sub-cmb-fav', 'fav@curafit.app', 'Hany Favism');
      const favGen = await generateAccount(favUser, { diseases: ['favism'], serviceTrack: 'nutrition_only' });
      await okJson(await call('/v1/subscriptions/verify', {
        method: 'POST',
        headers: { ...favUser.hdr, 'Content-Type': 'application/json' },
        body: JSON.stringify({ platform: 'android', productId: 'curafit_pro.annual', purchaseToken: 'fav-pro-token-001' }),
      }));
      await errJson(await postCmd(favUser.token, favGen.revision, 'commit_custom_meal_plan', {
        autoFillGaps: true,
        slots: { breakfast: [{ title: 'Fava Breakfast', items: [{ ingredientKey: 'fava' }, { ingredientKey: 'bread' }] }] },
      }), 422, 'CUSTOM_MEAL_CLINICAL_BLOCKED');
    });
  } finally {
    await mf.dispose();
  }
});
