import test from 'node:test';
import assert from 'node:assert/strict';
import { Miniflare } from 'miniflare';
import { migrateLocal } from '../scripts/local-migrations.mjs';
import { estimateTotals } from '../calculator.mjs';
import { dietTemplates, fastingTimes } from '../diet-patterns.mjs';
import { estimateNeeds, makeWeek, assessDay, assessDayCodes, alternatives } from '../planner-core.mjs';
import { resolveLogicalEatingDate, buildSpecialistHighlights, dateOffset } from '../coaching-shared.mjs';
import { searchFoodCatalog, getFoodCatalogItem } from '../server/food-catalog.mjs';
import { buildCustomHybridMealPlan } from '../server/custom-meal-builder.mjs';
import { empty, generate, command, normalize, review } from '../server/coaching.mjs';
import { withClock } from '../server/clock.mjs';
import { library, plannedMeal } from '../server/food.mjs';
import { calorieReview } from '../server/recovery.mjs';
import { getFastingState } from '../server/nutrition-tools.mjs';
import { isFastingFoodHydrationSuppressed } from '../server/push.mjs';
import { loadAccount, saveAccount, deleteFullAccountData } from '../server/store.mjs';

const BASE_DRAFT = {
  serviceTrack: 'nutrition_and_workouts',
  name: 'Karim Mansour',
  age: 30,
  sex: 'male',
  height: 178,
  weight: 84,
  targetWeight: 78,
  goal: 'lose',
  goalPace: 'moderate',
  dailyActivity: 'light',
  dietType: 'balanced',
  region: 'egypt',
  timezone: 'Africa/Cairo',
  budget: 'medium',
  mealsCount: 4,
  selectedWorkoutDays: [0, 2, 4],
  workoutDaysCount: 3,
  weekdayConvention: 'js_sunday_0',
  fitnessLevel: 'intermediate',
  sessionDuration: 45,
  workoutLocation: 'gym_only',
  homeEquipment: ['none'],
  workoutSplitPreference: 'full_body',
  injuries: ['none'],
  diseases: [],
  healthConfirmed: true,
  parqRedFlag: false,
  excludedGroups: []
};

test('Catalog v4: regional household portions, 2026 Egypt bread weights, drained tuna, sodium in estimateTotals, and curated MENA dishes', () => {
  const egyptBread = searchFoodCatalog({ q: 'baladi bread', region: 'egypt', limit: 10 }).items.find(i => /baladi/i.test(`${i.id} ${i.name_en || ''}`));
  assert.ok(egyptBread, 'Egyptian baladi bread should be searchable');
  assert.ok(Array.isArray(egyptBread.portions) && egyptBread.portions.length >= 2, 'Baladi bread must expose structured portions');
  assert.ok(egyptBread.portions.some(p => Number(p.grams) === 90), 'Egypt 2026 regulatory 90g subsidized baladi loaf must be present');

  const gulfBread = getFoodCatalogItem(egyptBread.id, { region: 'gulf' });
  assert.ok(gulfBread?.portions?.length >= 1, 'Gulf region adaptation must return household portions');

  const tunaHits = searchFoodCatalog({ q: 'tuna', region: 'egypt', limit: 15 }).items;
  assert.ok(tunaHits.length > 0, 'Tuna items must be searchable');
  assert.ok(tunaHits.every(i => Array.isArray(i.portions) && i.portions.length > 0), 'Every catalog item must have non-empty portions');

  const menaHits = searchFoodCatalog({ q: 'kabsa', region: 'gulf', limit: 10 }).items;
  assert.ok(menaHits.some(i => /kabsa/i.test(`${i.id} ${i.name_en || ''}`)), 'Curated Gulf Kabsa from deep research must be searchable');

  const sodiumTest = estimateTotals({
    servings: '1',
    ingredients: [{
      key: 'dish',
      name_ar: 'طبق',
      state: 'cooked',
      grams: '100',
      values_per_100g: { 'fdc:1008': '150', 'fdc:1003': '10', 'fdc:1004': '5', 'fdc:1005': '15', 'fdc:1093': '420' }
    }]
  }, '1');
  assert.equal(sodiumTest.nutrients['fdc:1093'], '420');
});

test('Diet patterns, pure-English assessDay, clinical alternatives, Katch-McArdle BMR, and wellness conditions', () => {
  const medTemplates = dietTemplates([
    {
      id: 't-rice',
      name: 'فراخ مشوية وأرز أبيض وسلطة',
      meal_slots: ['lunch'],
      regions: ['egypt'],
      budget_tier: 'medium',
      items: [{ key: 'chicken', grams: '150' }, { key: 'rice', grams: '150' }, { key: 'cucumber', grams: '100' }],
      component_definitions: [{ id: 'c1', name: 'أرز أبيض', role: 'side' }]
    }
  ], library, 'mediterranean', 'egypt', { diseases: [] });
  assert.equal(medTemplates.length, 1);
  assert.ok(!medTemplates[0].name.includes('أبالبرغل'), `Corrupted Arabic substitution must never occur: ${medTemplates[0].name}`);
  assert.ok(!medTemplates[0].component_definitions[0].name.includes('أبالبرغل'));

  const mifflin = estimateNeeds({ weight: 80, height: 178, age: 30, sex: 'male', activity: 'moderate', goal: 'lose', trainingDays: 3 });
  assert.equal(mifflin.bmrFormula, 'mifflin_st_jeor');
  const katch = estimateNeeds({ weight: 80, height: 178, age: 30, sex: 'male', activity: 'moderate', goal: 'lose', trainingDays: 3, bodyFatPct: 14 });
  assert.equal(katch.bmrFormula, 'katch_mcardle');
  assert.ok(katch.noteCodes.includes('PLAN_KATCH_MCARDLE_BMR'));
  assert.ok(katch.ree > mifflin.ree, 'Lean athlete at 14% BF should have higher Katch-McArdle REE than Mifflin estimate');

  const staleKatch = estimateNeeds({
    weight: 80, height: 178, age: 30, sex: 'male', activity: 'moderate', goal: 'lose', trainingDays: 3,
    bodyFatPct: 14, bodyFatPctRecordedAt: '2026-01-01', referenceDate: '2026-06-01'
  });
  assert.equal(staleKatch.bmrFormula, 'mifflin_st_jeor', 'Stale >60d body fat reading must fall back to Mifflin-St Jeor');

  const wellnessNeeds = estimateNeeds({
    weight: 72, height: 168, age: 34, sex: 'female', activity: 'light', goal: 'lose', trainingDays: 2,
    diseases: ['anemia', 'fatty_liver', 'vitamin_d_deficiency']
  });
  assert.ok(wellnessNeeds.noteCodes.includes('PLAN_ANEMIA_IRON_BIOAVAILABILITY'));
  assert.ok(wellnessNeeds.noteCodes.includes('PLAN_FATTY_LIVER_SUPPORT'));
  assert.ok(wellnessNeeds.noteCodes.includes('PLAN_VITAMIN_D_SYNERGY'));
  const highlights = buildSpecialistHighlights({ diseases: ['anemia', 'fatty_liver', 'vitamin_d_deficiency'], serviceTrack: 'nutrition_and_workouts', workoutDaysCount: 3 });
  assert.ok(highlights.some(h => h.code === 'PLAN_ANEMIA_IRON_BIOAVAILABILITY'));
  assert.ok(highlights.some(h => h.code === 'PLAN_FATTY_LIVER_SUPPORT'));

  const ckdPlan = makeWeek(
    { weight: 78, height: 175, age: 42, sex: 'male', activity: 'light', goal: 'maintain', trainingDays: 2, diseases: ['kidney'] },
    { diet: 'balanced', region: 'egypt', budget: 'medium', meals: 4, proteins: ['chicken', 'eggs', 'fish', 'legumes'], fasting: 'none', eatingStart: '12:00', excludedKeys: [], excludedFoodIds: [], excludedGroups: [] },
    library,
    '2026-12-01',
    'ckd-micro-test'
  );
  for (const day of ckdPlan.days) {
    assert.ok(day.summary.clinical_micros?.potassium_mg != null, 'CKD summary must compute quantitative potassium_mg');
    assert.ok(day.summary.clinical_micros?.bioavailable_phosphorus_mg != null, 'CKD summary must compute KDIGO bioavailable_phosphorus_mg');
    const msgs = assessDay(day.summary, day.targets);
    for (const m of msgs) {
      assert.ok(!/[\u0600-\u06FF]/.test(m), `assessDay must be pure English: ${m}`);
    }
    const alts = alternatives(day.meals[1], ckdPlan.preferences, library, 4, ckdPlan.profile);
    assert.ok(Array.isArray(alts));
  }
  const ckdWarnCodes = assessDayCodes(
    { values: { energy: '2000', protein: '80', fiber: '25', sodium: '1800', saturated: '10', carbs: '220' }, clinical_micros: { potassium_mg: 3100, phosphorus_mg: 1250 }, fruit_veg_g: 420 },
    { energy: 2000, protein: 80, medical_conditions: ['kidney'] }
  );
  assert.ok(ckdWarnCodes.includes('CKD_POTASSIUM_ELEVATED'));
  assert.ok(ckdWarnCodes.includes('CKD_PHOSPHORUS_ELEVATED'));
  const lowIronCodes = assessDayCodes(
    { values: { energy: '1600', protein: '100', fiber: '28', sodium: '1500', saturated: '10', carbs: '160' }, clinical_micros: { iron_mg: 6.2 }, fruit_veg_g: 420 },
    { energy: 1600, protein: 100, medical_conditions: ['anemia'] }
  );
  assert.ok(lowIronCodes.includes('LOW_IRON_FOR_ANEMIA'));
});

test('EWMA spike-damped calorieReview prevents false calorie cuts on isolated sodium/water spikes', () => {
  const now = Date.parse('2026-12-15T10:00:00Z');
  const todayStr = '2026-12-15';
  const weights = [
    { date: dateOffset(todayStr, -13), kg: 80.0 },
    { date: dateOffset(todayStr, -11), kg: 79.8 },
    { date: dateOffset(todayStr, -9), kg: 79.6 },
    { date: dateOffset(todayStr, -5), kg: 79.4 },
    { date: dateOffset(todayStr, -3), kg: 79.2 },
    { date: dateOffset(todayStr, -1), kg: 81.6 } // Isolated salty meal water spike (+3%)
  ];
  const food = Array.from({ length: 14 }, (_, i) => ({
    date: dateOffset(todayStr, -i),
    complete: true,
    energy: 2000,
    adherence: 96
  }));
  const res = calorieReview(weights, food, 'lose', 2000, now, 0, 'Africa/Cairo');
  assert.equal(res.trendMethod, 'ewma_winsorized');
  assert.equal(res.coverage.spikeDampedCount, 1);
  assert.equal(res.action, 'hold', 'Isolated water spike must be damped by EWMA rather than triggering a false calorie cut');
});

test('Overnight IF 24-hour window (17:00 -> 01:00), fasting suppression across midnight, and logical wake-day attribution', () => {
  const times = fastingTimes({ diet: 'intermittent_fasting', fasting: '16_8', eatingStart: '17:00' }, 3);
  assert.deepEqual(times, ['17:00', '20:45', '00:30']);

  const lateNow = Date.parse('2026-12-02T22:30:00Z'); // 00:30 Africa/Cairo on 2026-12-03
  withClock({ timestamp: lateNow, timeZone: 'Africa/Cairo' }, () => {
    const s = generate(empty(), { ...BASE_DRAFT, dietType: 'intermittent_fasting', ifPreset: '16_8', ifStartHour: 17 }, 'if-overnight');
    assert.equal(s.fastingState.windowStart, '17:00');
    assert.equal(s.fastingState.windowEnd, '01:00');

    const fsAt0030 = getFastingState(s, lateNow);
    assert.equal(fsAt0030.phase, 'eating', '00:30 must be inside 17:00..01:00 overnight eating window');
    assert.equal(isFastingFoodHydrationSuppressed(s, '00:30', '2026-12-03', lateNow), false);

    const fsAt0200 = Date.parse('2026-12-03T00:00:00Z'); // 02:00 Africa/Cairo
    assert.equal(getFastingState(s, fsAt0200).phase, 'fasting');
    assert.equal(isFastingFoodHydrationSuppressed(s, '02:00', '2026-12-03', fsAt0200), true);

    assert.equal(resolveLogicalEatingDate(s, lateNow, 'Africa/Cairo'), '2026-12-02', '00:30 inside overnight eating window attributes to logical wake-day yesterday');

    command(s, 'food_entry', { source: 'manual', slot: 'dinner', name: 'Late Suhoor Dinner', energy: 450, protein: 35, carbs: 40, fat: 15 });
    assert.equal(s.foodEntries[0].date, '2026-12-02', 'Omitted date at 00:30 attributes meal to active wake-day yesterday');

    command(s, 'food_entry', { date: '2026-12-03', source: 'manual', slot: 'breakfast', name: 'Explicit Tomorrow', energy: 300 });
    assert.equal(s.foodEntries[1].date, '2026-12-03', 'Explicit date override must be honored verbatim');
  });
});

test('Custom meal builder oil bounds, zero false-positive allergens, workout acknowledged conflicts, grocery check migration, and plannedMeal ancestor fallback', () => {
  const s = generate(empty(), {
    ...BASE_DRAFT,
    diseases: ['favism', 'hypertension'],
    excludedGroups: ['dairy'],
    injuries: ['knee_pain']
  }, 'builders-parity');

  // 1. Oil bounds (5..25g) + peanuts must NOT trigger favism (fava) false positive
  const preview = buildCustomHybridMealPlan(s, {
    autoFillGaps: true,
    slots: {
      lunch: [{
        title: 'Grilled Chicken with Olive Oil & Peanuts',
        items: [
          { ingredientKey: 'chicken' },
          { ingredientKey: 'rice' },
          { ingredientKey: 'olive' },
          { ingredientKey: 'peanuts' }
        ]
      }]
    }
  }, { previewOnly: true });
  assert.equal(preview.hasBlockedClinical, false, `Peanuts & olive oil must not trigger false favism/sodium block: ${JSON.stringify(preview.clinicalWarnings)}`);
  const lunchItems = preview.days[0].meals.find(m => m.slot === 'lunch').snapshot.ingredients;
  const oliveItem = lunchItems.find(i => i.key === 'olive');
  assert.ok(oliveItem.grams >= 5 && oliveItem.grams <= 25, `Olive oil must stay in cooking_prep bounds (5..25g), got ${oliveItem.grams}g`);
  assert.ok(oliveItem.serving_label && !oliveItem.serving_label.includes('undefined'));

  // 2. Grocery check migration across plan fork & plannedMeal ancestor fallback
  const oldPlanId = s.active_plan_id;
  const oldMeal = s.plans.at(-1).days[1].meals[0];
  command(s, 'grocery_toggle', { planId: oldPlanId, ingredientKey: 'chicken', checked: true });
  // Fork plan with custom workout builder
  const kneeSafeEx = s.workoutPlan.days[0].exercises[0];
  command(s, 'save_custom_workout_plan', {
    name: 'My Split',
    acknowledgedConflictExerciseIds: ['ex_barbell_back_squat'],
    days: [{
      dayIndex: 1,
      focus: 'full_body',
      location: 'gym',
      exercises: [{ exerciseId: kneeSafeEx.id, sets: 3, repMin: 8, repMax: 12, rir: 2, restSeconds: 90 }]
    }]
  });
  const newPlanId = s.active_plan_id;
  assert.notEqual(newPlanId, oldPlanId);
  assert.equal(s.groceryChecks[`${newPlanId}:chicken`]?.checked, true, 'Grocery checks must migrate across custom workout plan fork');

  // Simulate meal ID fork (like retargetPlan) and verify plannedMeal ancestor resolution
  const active = s.plans.find(p => p.id === newPlanId);
  active.days[1].meals[0].id = 'forked-meal-id-001';
  const resolved = plannedMeal(s, oldMeal.id);
  assert.equal(resolved.meal.id, 'forked-meal-id-001');
  assert.equal(resolved.resolvedFromLegacyMealId, oldMeal.id);

  // 3. Acknowledged non-blocking injury conflict must not wipe suggestedKg in normalize()
  const kneeConflictEx = { id: 'squat-ack', name: 'Barbell Squat', pattern: 'squat', sets: 3, repMin: 8, repMax: 12, rir: 2, restSeconds: 90, suggestedKg: 82.5 };
  s.workoutPlan.days[0].exercises.push(kneeConflictEx);
  s.workoutPlan.acknowledgedConflictExerciseIds = ['squat-ack'];
  normalize(s);
  assert.equal(s.workoutSafetyIssues.length, 0);
  assert.equal(s.workoutPlan.days[0].exercises.find(e => e.id === 'squat-ack').suggestedKg, 82.5);
});

test('D1 Relational v2 cutover: slim coaching_accounts.body, lossless round-trip, windowDays hot read, GDPR delete, and dev-sandbox entitlement switcher', async () => {
  const b64url = input => Buffer.from(typeof input === 'string' ? new TextEncoder().encode(input) : new Uint8Array(input)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  const kp = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const pubJwk = await crypto.subtle.exportKey('jwk', kp.publicKey);
  pubJwk.kid = 'rel-v2-k1'; pubJwk.use = 'sig'; pubJwk.alg = 'RS256';
  const signJwt = async payload => {
    const h = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'rel-v2-k1' }));
    const b = b64url(JSON.stringify(payload));
    const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', kp.privateKey, new TextEncoder().encode(`${h}.${b}`));
    return `${h}.${b}.${b64url(sig)}`;
  };
  const mf = new Miniflare({
    modules: true,
    scriptPath: 'dist/server/index.js',
    compatibilityDate: '2025-10-11',
    compatibilityFlags: ['nodejs_als'],
    d1Databases: ['DB'],
    bindings: {
      AUTH_JWT_SECRET: 'catalog-portions-clinical-fasting-secret-256-bits',
      AUTH_ISSUER: 'https://auth.curafit.local',
      AUTH_AUDIENCE: 'curafit-kmm',
      OAUTH_GOOGLE_CLIENT_IDS: 'curafit-android-client-id',
      OAUTH_GOOGLE_JWKS_JSON: JSON.stringify({ keys: [pubJwk] }),
      ENFORCE_PRO_ENTITLEMENTS: 'true',
      ALLOW_DEV_ENTITLEMENT_SANDBOX: 'true'
    }
  });
  try {
    const db = await mf.getD1Database('DB');
    await migrateLocal(db);

    // 1. Verify store.mjs v2 zero-blob cutover directly on D1
    const user = 'rel-v2-user-01';
    const state = generate(empty(), BASE_DRAFT, 'rel-v2-seed');
    command(state, 'food_entry', { source: 'manual', slot: 'lunch', name: 'Koshary Bowl', energy: 620, protein: 22, carbs: 95, fat: 14 });
    command(state, 'water', { cups: 8 });
    command(state, 'weight', { kg: 83.2 });
    state.flexEvents.push({ date: '2026-12-01', reason: 'Eid Lunch', extraKcal: 350 });
    state.openWorkoutSessions.push({ id: 'open-1', date: '2026-12-01', durationMin: 35, name: 'Mobility Flow' });
    state.revision = 1;
    await saveAccount(db, user, state, 0, { key: 'k1', digest: 'd1', action: 'generate', payload: {} });

    const rawRow = await db.prepare('SELECT body FROM coaching_accounts WHERE user_id=?').bind(user).first();
    const rawParsed = JSON.parse(rawRow.body);
    assert.equal(rawParsed._normalizedStorageVersion, 2);
    assert.equal(rawParsed.foodEntries.length, 0, 'v2 body must strip foodEntries');
    assert.equal(rawParsed.foodLogs.length, 0, 'v2 body must strip foodLogs');
    assert.equal(rawParsed.flexEvents.length, 0, 'v2 body must strip flexEvents');
    assert.equal(rawParsed.openWorkoutSessions.length, 0, 'v2 body must strip openWorkoutSessions');
    assert.ok(rawRow.body.length < 25000, `Slim v2 account body should stay compact, got ${rawRow.body.length} bytes`);

    const reloaded = await loadAccount(db, user);
    assert.equal(reloaded.foodEntries.length, 1);
    assert.equal(reloaded.foodLogs.length, 1);
    assert.equal(reloaded.flexEvents.length, 1);
    assert.equal(reloaded.openWorkoutSessions.length, 1);
    assert.equal(reloaded.waterLogs.length, 1);
    assert.equal(reloaded.weights.length, 1);

    const windowed = await loadAccount(db, user, { windowDays: 30 });
    assert.equal(windowed.foodEntries.length, 1);

    await deleteFullAccountData(db, user);
    const foodDayCount = (await db.prepare('SELECT COUNT(*) AS c FROM coaching_food_days WHERE user_id=?').bind(user).first()).c;
    const flexCount = (await db.prepare('SELECT COUNT(*) AS c FROM coaching_flex_events WHERE user_id=?').bind(user).first()).c;
    const openCount = (await db.prepare('SELECT COUNT(*) AS c FROM coaching_open_workout_sessions WHERE user_id=?').bind(user).first()).c;
    assert.equal(foodDayCount, 0);
    assert.equal(flexCount, 0);
    assert.equal(openCount, 0);

    // 2. Verify HTTP dev-sandbox switcher & permanent FREE 7-day renewal
    const nowSec = Math.floor(Date.now() / 1000);
    const idToken = await signJwt({
      iss: 'https://accounts.google.com',
      aud: 'curafit-android-client-id',
      sub: 'sandbox-sub-01',
      email: 'sandbox@curafit.test',
      email_verified: true,
      name: 'Sandbox User',
      iat: nowSec,
      exp: nowSec + 3600
    });
    const authRes = await mf.dispatchFetch('http://local/v1/auth/oauth/google', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ idToken, deviceId: 'sandbox-device-1' })
    });
    assert.equal(authRes.status, 201);
    const token = (await authRes.json()).data.accessToken;
    const authHeaders = { Authorization: `Bearer ${token}`, 'content-type': 'application/json' };

    const caps = await (await mf.dispatchFetch('http://local/v1/capabilities', { headers: authHeaders })).json();
    assert.equal(caps.data.devEntitlementSandboxEnabled, true);

    const setPro = await mf.dispatchFetch('http://local/v1/subscriptions/dev-sandbox', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ tier: 'pro' })
    });
    assert.equal(setPro.status, 200);
    assert.equal((await setPro.json()).data.tier, 'pro');

    const setTrial = await mf.dispatchFetch('http://local/v1/subscriptions/dev-sandbox', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ tier: 'trial' })
    });
    assert.equal(setTrial.status, 200);
    const trialEnt = (await setTrial.json()).data;
    assert.equal(trialEnt.status, 'trialing');
    assert.equal(trialEnt.tier, 'pro');

    const setFree = await mf.dispatchFetch('http://local/v1/subscriptions/dev-sandbox', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ tier: 'free' })
    });
    assert.equal(setFree.status, 200);
    const freeEnt = (await setFree.json()).data;
    assert.equal(freeEnt.tier, 'free');
    assert.equal(freeEnt.quotas.specialistConsultationLifetime.limit, 5);
    assert.equal(freeEnt.quotas.mealCaptureLifetime.limit, 3);
    assert.equal(freeEnt.quotas.dailyMealSwapsLimit, 2);
    assert.equal(freeEnt.quotas.customRoutineMealsLimit, 1);
    assert.equal(freeEnt.quotas.freePlanRenewalsRemaining, null);
  } finally {
    await mf.dispose();
  }
});
