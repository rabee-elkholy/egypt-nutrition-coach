import test from 'node:test';
import assert from 'node:assert/strict';
import { Miniflare } from 'miniflare';
import { migrateLocal } from '../scripts/local-migrations.mjs';
import cloudflareEntry from '../server/cloudflare-entry.mjs';
import {
  catalog,
  workoutPlan,
  equipmentAllowed,
  computeWeeklyVolumeBreakdown,
  exerciseAlternatives,
  isFriendlyForInjuries,
  primaryRegions,
  SUPPORTED_HOME_EQUIPMENT
} from '../server/workouts.mjs';
import { enrichExercise, matchesExerciseQuery } from '../server/workouts-insights.mjs';
import {
  composeWarmupExercises,
  composeCooldownExercises,
  composeConditioningFinisher,
  composeActiveRecoverySession,
  enrichWorkoutPlan
} from '../server/workout-sessions-composer.mjs';
import { generate, empty, command, previewPlan } from '../server/coaching.mjs';
import { onboardingState } from '../coaching-shared.mjs';
import { presentBootstrap } from '../server/presentation.mjs';
import { healthyCheckin } from './helpers.mjs';

const BASE_DRAFT = {
  name: 'MoveKit Tester',
  age: 30,
  weight: 80,
  height: 175,
  sex: 'male',
  goal: 'lose',
  serviceTrack: 'nutrition_and_workouts',
  dietType: 'balanced',
  selectedWorkoutDays: [1, 3, 5],
  sessionDuration: 45,
  fitnessLevel: 'intermediate',
  healthConfirmed: true
};

test('MoveKit v2 catalog exposes full metadata, coachingCues, and zero forbidden AI copy', () => {
  const FORBIDDEN_RE = /\b(AI|AI Coach|Smart Coach|automated|automatic|automatically|algorithm|algorithmic|engine|bot|LLM)\b|\u0622\u0644\u064A|\u0627\u0644\u0630\u0643\u064A|\u0645\u062D\u0631\u0643/i;
  assert.equal(catalog.exercises.length, 588);
  let singleImpl = 0;
  let pairImpl = 0;
  for (const ex of catalog.exercises) {
    const en = enrichExercise(ex);
    assert.ok(en.nameAr && en.nameAr.length > 0, `Missing nameAr for ${ex.id}`);
    assert.ok(Array.isArray(en.aliases));
    assert.ok(Array.isArray(en.tags) && en.tags.length > 0, `Missing tags for ${ex.id}`);
    assert.ok(en.coachingCues, `Missing coachingCues for ${ex.id}`);
    assert.ok(en.coachingCues.setupCueEn && en.coachingCues.setupCueAr, `Missing setup cues for ${ex.id}`);
    assert.ok(en.coachingCues.formGuardCueEn && en.coachingCues.formGuardCueAr, `Missing formGuard cues for ${ex.id}`);
    assert.equal(en.coachingCues.audioKeyPrefix, `v1/exercises/audio/{dialect}/${ex.slug}`);
    assert.ok(!FORBIDDEN_RE.test(en.coachingCues.setupCueAr), `Forbidden wording in setupCueAr: ${ex.id}`);
    assert.ok(!FORBIDDEN_RE.test(en.coachingCues.formGuardCueAr), `Forbidden wording in formGuardCueAr: ${ex.id}`);
    if (ex.implementsNeeded === 1) singleImpl++;
    if (ex.implementsNeeded === 2) pairImpl++;
  }
  assert.ok(singleImpl >= 50, `Expected >= 50 single-implement exercises, got ${singleImpl}`);
  assert.ok(pairImpl >= 80, `Expected >= 80 pair-implement exercises, got ${pairImpl}`);
});

test('single_dumbbell strictly enforces implementsNeeded <= 1 while dumbbells allows pairs', () => {
  const pairDumbbellEx = catalog.exercises.find(e =>
    e.equipment.some(q => q.equipment_id === 'dumbbell') &&
    e.equipment.every(q => ['dumbbell', 'bodyweight'].includes(q.equipment_id)) &&
    e.implementsNeeded === 2
  );
  const singleDumbbellEx = catalog.exercises.find(e =>
    e.equipment.some(q => q.equipment_id === 'dumbbell') &&
    e.equipment.every(q => ['dumbbell', 'bodyweight'].includes(q.equipment_id)) &&
    e.implementsNeeded === 1
  );
  assert.ok(pairDumbbellEx, 'Expected a 2-dumbbell exercise in catalog');
  assert.ok(singleDumbbellEx, 'Expected a 1-dumbbell exercise in catalog');

  assert.equal(equipmentAllowed(singleDumbbellEx, { homeEquipment: ['single_dumbbell'] }, 'home'), true);
  assert.equal(equipmentAllowed(pairDumbbellEx, { homeEquipment: ['single_dumbbell'] }, 'home'), false);
  assert.equal(equipmentAllowed(pairDumbbellEx, { homeEquipment: ['dumbbells'] }, 'home'), true);

  // Full home workout plan generated with single_dumbbell never picks a 2-dumbbell movement
  const plan = workoutPlan({
    ...BASE_DRAFT,
    workoutLocation: 'home_only',
    homeEquipment: ['single_dumbbell', 'resistance_bands', 'yoga_mat']
  });
  for (const day of plan.days) {
    for (const ex of day.exercises) {
      if (ex.equipment.some(q => q.equipment_id === 'dumbbell')) {
        assert.ok((ex.implementsNeeded ?? 1) <= 1, `single_dumbbell plan picked 2-dumbbell exercise ${ex.id}`);
      }
    }
  }
});

test('all expanded homeEquipment options are accepted and persisted cleanly', () => {
  const onboardingEquipment = [
    'single_dumbbell', 'dumbbells', 'resistance_bands', 'pullup_bar', 'bench',
    'kettlebell', 'barbell', 'dip_bars', 'suspension_trainer', 'stability_ball',
    'foam_roller', 'yoga_mat'
  ];
  for (const key of onboardingEquipment) {
    assert.ok(SUPPORTED_HOME_EQUIPMENT.includes(key), `Missing ${key} in SUPPORTED_HOME_EQUIPMENT`);
  }
  const s = generate(empty(), {
    ...BASE_DRAFT,
    workoutLocation: 'home_only',
    homeEquipment: onboardingEquipment
  });
  assert.deepEqual(s.onboarding.workoutPrefs.homeEquipment, onboardingEquipment);
  assert.ok(s.workoutPlan.days.length === 3);
});

test('weeklyVolumeBreakdown computes direct (1.0x) and indirect (0.5x) effective sets without double counting', () => {
  const plan = workoutPlan(BASE_DRAFT);
  const breakdown = plan.weeklyVolumeBreakdown;
  assert.ok(breakdown && Object.keys(breakdown).length > 0);
  for (const [region, entry] of Object.entries(breakdown)) {
    assert.equal(entry.effectiveSets, Math.round((entry.directSets + entry.indirectSets) * 10) / 10);
    if (plan.weeklySets[region] != null) {
      assert.equal(entry.directSets, plan.weeklySets[region]);
    }
  }
  const recomputed = computeWeeklyVolumeBreakdown(plan.days);
  assert.deepEqual(recomputed, breakdown);
});

test('exerciseAlternatives returns biomechanics-ranked matchScore and swapReasonCode and cleans fields on replace', () => {
  let s = generate(empty(), BASE_DRAFT);
  const day = s.workoutPlan.days[0];
  const target = day.exercises[0];
  const alts = exerciseAlternatives(s, day.dayIndex, target.id);
  assert.ok(alts.length > 0);
  for (let i = 0; i < alts.length; i++) {
    assert.ok(Number.isInteger(alts[i].matchScore) && alts[i].matchScore >= 0 && alts[i].matchScore <= 100);
    assert.ok(['EXACT_BIOMECHANIC_MATCH', 'SAME_MUSCLE_JOINT_SAFE', 'SAME_MUSCLE_BODYWEIGHT_FALLBACK', 'SAME_MUSCLE_EQUIPMENT_MATCH'].includes(alts[i].swapReasonCode));
    if (i > 0) assert.ok(alts[i - 1].matchScore >= alts[i].matchScore, 'Alternatives must be sorted descending by matchScore');
  }
  s = command(s, 'replace_exercise', { dayIndex: day.dayIndex, exerciseId: target.id, alternativeId: alts[0].id });
  const replaced = s.workoutPlan.days[0].exercises[0];
  assert.equal(replaced.id, alts[0].id);
  assert.equal(replaced.matchScore, undefined);
  assert.equal(replaced.swapReasonCode, undefined);
  assert.ok(s.workoutPlan.weeklyVolumeBreakdown);
});

test('session composer builds safe MoveKit warmup, cooldown, conditioning finisher, and active recovery', () => {
  const s = generate(empty(), { ...BASE_DRAFT, goal: 'lose', sessionDuration: 45, workoutLocation: 'gym_only' });
  const enriched = enrichWorkoutPlan(s.workoutPlan, {
    prefs: s.onboarding.workoutPrefs,
    profile: s.profile,
    goal: s.profile.goal
  });
  const day0 = enriched.days[0];
  assert.ok(day0.warmupExercises.length >= 2 && day0.warmupExercises.length <= 3);
  assert.ok(day0.warmupExercises.every(e => e.modality === 'mobility' && e.countsTowardVolume === false && e.coachingCues));
  assert.equal(day0.cooldownExercises.length, 2);
  assert.ok(day0.cooldownExercises.every(e => e.modality === 'stretch' && e.countsTowardVolume === false && e.holdSeconds === 30));
  assert.ok(day0.conditioningFinisher && day0.conditioningFinisher.optional === true && day0.conditioningFinisher.countsTowardVolume === false);

  // Clinical / injury restrictions suppress conditioning finisher and keep warmup/cooldown injury-safe
  const restrictedDay = { ...s.workoutPlan.days[0], duration: 45 };
  assert.equal(composeConditioningFinisher(restrictedDay, { injuries: ['knee_pain'] }, { diseases: [] }, 'lose'), null);
  assert.equal(composeConditioningFinisher(restrictedDay, {}, { diseases: ['hypertension'] }, 'lose'), null);
  assert.equal(composeConditioningFinisher(restrictedDay, {}, { seniorMode: true }, 'lose'), null);
  assert.equal(composeConditioningFinisher(restrictedDay, {}, { maternalStatus: 'pregnant_t2' }, 'lose'), null);
  assert.equal(composeConditioningFinisher(restrictedDay, {}, {}, 'muscle_gain'), null);

  const safeWarmups = composeWarmupExercises(restrictedDay, { injuries: ['lower_back_pain'] }, { maternalStatus: 'pregnant_t2' });
  const safeCooldowns = composeCooldownExercises(restrictedDay, { injuries: ['lower_back_pain'] }, { maternalStatus: 'pregnant_t2' });
  for (const ex of [...safeWarmups, ...safeCooldowns]) {
    assert.ok(isFriendlyForInjuries(ex, ['lower_back_pain'], { maternalStatus: 'pregnant_t2' }));
  }

  // Active recovery targets sore regions, excludes acute pain regions, and blocks on red flags
  const withSoreness = structuredClone(s);
  withSoreness.checkins = [healthyCheckin(0, { soreness: 7, sorenessByRegion: { glutes: 8, hamstrings: 7 }, pain: true, painRegions: ['shoulders'] })];
  const activeRec = composeActiveRecoverySession(withSoreness);
  assert.equal(activeRec.blocked, false);
  assert.equal(activeRec.recommendedToday, true);
  assert.equal(activeRec.countsTowardVolume, false);
  assert.ok(activeRec.exercises.length >= 4);
  for (const ex of activeRec.exercises) {
    assert.ok(!primaryRegions(ex).includes('shoulders'), 'Active recovery must exclude acute pain regions');
  }

  const withRedFlag = structuredClone(s);
  withRedFlag.checkins = [healthyCheckin(0, { redFlags: true })];
  const blockedRec = composeActiveRecoverySession(withRedFlag);
  assert.equal(blockedRec.blocked, true);
  assert.equal(blockedRec.exercises.length, 0);
});

test('voice_coaching_preferences command persists toggle and resolves region/locale dialect cleanly', () => {
  let s = generate(empty(), { ...BASE_DRAFT, region: 'gulf', locale: 'ar-SA' });
  const initialBoot = presentBootstrap(s);
  assert.equal(initialBoot.voiceCoaching.enabled, true);
  assert.equal(initialBoot.voiceCoaching.dialect, 'auto');
  assert.equal(initialBoot.voiceCoaching.resolvedDialect, 'ar_gulf');
  // Active recovery summary surfaces automatically in bootstrap when soreness is elevated
  const soreState = structuredClone(s);
  soreState.checkins = [healthyCheckin(0, { soreness: 7 })];
  assert.equal(presentBootstrap(soreState).todaySummary.activeRecovery?.recommendedToday, true);

  s = command(s, 'voice_coaching_preferences', { enabled: false, dialect: 'ar_eg' });
  const updatedBoot = presentBootstrap(s);
  assert.equal(updatedBoot.voiceCoaching.enabled, false);
  assert.equal(updatedBoot.voiceCoaching.dialect, 'ar_eg');
  assert.equal(updatedBoot.voiceCoaching.resolvedDialect, 'ar_eg');

  // Re-enable via notification_preferences alias
  s = command(s, 'notification_preferences', { voiceCoachingEnabled: true, voiceCoachingDialect: 'en' });
  assert.equal(presentBootstrap(s).voiceCoaching.enabled, true);
  assert.equal(presentBootstrap(s).voiceCoaching.resolvedDialect, 'en');

  assert.throws(() => command(s, 'voice_coaching_preferences', { dialect: 'invalid_dialect' }));
});

test('workouts_only honors clinical conditions without nutrition-only highlights and nutrition_only honors externalTrainingDays', () => {
  // workouts_only + hypertension + kidney: training & hydration safety active, nutrition-only highlights suppressed
  const woDraft = {
    ...BASE_DRAFT,
    serviceTrack: 'workouts_only',
    diseases: ['hypertension', 'kidney'],
    excludedGroups: ['dairy', 'eggs', 'fish', 'legumes', 'nuts', 'poultry', 'red_meat'] // ignored on workouts_only
  };
  const woPreview = previewPlan(woDraft);
  assert.equal(woPreview.feasibility.workoutFeasible, true);
  const woHighlightCodes = woPreview.specialistHighlights.map(h => h.code);
  assert.ok(woHighlightCodes.includes('WORKOUT_HYPERTENSION_GUIDANCE'), `Missing hypertension training highlight: ${woHighlightCodes}`);
  assert.ok(woHighlightCodes.includes('WORKOUT_RENAL_GOUT_GUIDANCE'), `Missing renal training highlight: ${woHighlightCodes}`);
  assert.ok(!woHighlightCodes.includes('PLAN_HYPERTENSION_SODIUM_CEILING'), 'workouts_only must not emit nutrition sodium highlight');
  assert.ok(!woHighlightCodes.includes('PLAN_KIDNEY_PROTEIN_CAP'), 'workouts_only must not emit nutrition protein highlight');
  const woState = generate(empty(), woDraft);
  assert.ok(woState.workoutPlan.warningCodes.includes('WORKOUT_HYPERTENSION_GUIDANCE'));
  assert.ok(woState.workoutPlan.warningCodes.includes('WORKOUT_RENAL_GOUT_GUIDANCE'));

  // nutrition_only + externalTrainingDays (saturday_0 -> js_sunday_0 conversion + hydration highlight)
  const noDraft = {
    ...BASE_DRAFT,
    serviceTrack: 'nutrition_only',
    weekdayConvention: 'saturday_0',
    externalTrainingDays: [0, 2, 4] // Sat(6), Mon(1), Wed(3) in js_sunday_0
  };
  const noPreview = previewPlan(noDraft);
  assert.ok(noPreview.workoutDayWaterTarget.targetMl > noPreview.restDayWaterTarget.targetMl);
  assert.ok(noPreview.specialistHighlights.some(h => h.code === 'HIGHLIGHT_TRAINING_HYDRATION_BOOST'));
  const noState = generate(empty(), noDraft);
  assert.deepEqual([...noState.profile.externalTrainingDays].sort(), [1, 3, 6]);
  assert.deepEqual([...onboardingState(noState).onboarding.workoutPrefs.externalTrainingDays].sort(), [0, 2, 4]);
});

test('alias and tag search matches MoveKit abbreviations and Worker endpoints serve MoveKit v2 contracts', async () => {
  const rdlHits = catalog.exercises.filter(e => matchesExerciseQuery(e, 'rdl'));
  assert.ok(rdlHits.length > 0, 'Expected alias search for RDL to match MoveKit exercises');

  const mf = new Miniflare({
    modules: true,
    scriptPath: 'dist/server/index.js',
    compatibilityDate: '2025-10-11',
    compatibilityFlags: ['nodejs_als'],
    d1Databases: ['DB'],
    bindings: {
      AUTH_JWT_SECRET: 'movekit-test-secret-key-256-bits-value',
      AUTH_ISSUER: 'https://auth.curafit.test',
      AUTH_AUDIENCE: 'curafit-kmm',
      RATE_LIMIT_PER_MINUTE: '100',
      OAUTH_GOOGLE_CLIENT_IDS: 'test-client'
    }
  });
  try {
    const db = await mf.getD1Database('DB');
    await migrateLocal(db);
    const kp = await crypto.subtle.generateKey(
      { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
      true,
      ['sign', 'verify']
    );
    const pubJwk = await crypto.subtle.exportKey('jwk', kp.publicKey);
    pubJwk.kid = 'mk-k1'; pubJwk.use = 'sig'; pubJwk.alg = 'RS256';
    const b64u = v => Buffer.from(typeof v === 'string' ? v : new Uint8Array(v)).toString('base64url');
    const nowSec = Math.floor(Date.now() / 1000);
    const header = b64u(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'mk-k1' }));
    const payload = b64u(JSON.stringify({ iss: 'https://accounts.google.com', aud: 'test-client', sub: 'mk-sub-1', email: 'mk@curafit.app', email_verified: true, iat: nowSec, exp: nowSec + 3600 }));
    const sig = b64u(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', kp.privateKey, new TextEncoder().encode(`${header}.${payload}`)));
    const env = {
      DB: db,
      AUTH_JWT_SECRET: 'movekit-test-secret-key-256-bits-value',
      AUTH_ISSUER: 'https://auth.curafit.test',
      AUTH_AUDIENCE: 'curafit-kmm',
      RATE_LIMIT_PER_MINUTE: '100',
      OAUTH_GOOGLE_CLIENT_IDS: 'test-client',
      OAUTH_GOOGLE_JWKS_JSON: JSON.stringify({ keys: [pubJwk] })
    };
    const call = (p, opts = {}) => cloudflareEntry.fetch(new Request(`https://curafit-api-dev.bright-ideas.workers.dev/v1/${p}`, opts), env, { waitUntil() {} });

    const authRes = await (await call('auth/oauth/google', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken: `${header}.${payload}.${sig}` })
    })).json();
    const hdr = { Authorization: `Bearer ${authRes.data.accessToken}`, 'Content-Type': 'application/json' };

    // Filter exercises by modality=mobility and implementsMax=1
    const mobRes = await (await call('exercises?modality=mobility', { headers: hdr })).json();
    assert.equal(mobRes.ok, true);
    assert.ok(mobRes.data.total >= 30);
    assert.ok(mobRes.data.items.every(x => x.modality === 'mobility' && x.coachingCues));

    const singleDbRes = await (await call('exercises?equipment=dumbbell&implementsMax=1', { headers: hdr })).json();
    assert.equal(singleDbRes.ok, true);
    assert.ok(singleDbRes.data.total >= 20);
    assert.ok(singleDbRes.data.items.every(x => (x.implementsNeeded ?? 0) <= 1));

    // Generate plan with single_dumbbell, fetch enriched workout plan, and call GET /v1/workouts/active-recovery
    const genRes = await (await call('commands', {
      method: 'POST',
      headers: { ...hdr, 'Idempotency-Key': 'mk-gen-1' },
      body: JSON.stringify({ revision: 0, action: 'generate', payload: { ...BASE_DRAFT, workoutLocation: 'home_only', homeEquipment: ['single_dumbbell', 'foam_roller'] } })
    })).json();
    assert.equal(genRes.ok, true);
    const planId = genRes.data.workoutPlan.id;

    const wpRes = await (await call(`workout-plans/${planId}`, { headers: hdr })).json();
    assert.equal(wpRes.ok, true);
    assert.ok(wpRes.data.weeklyVolumeBreakdown);
    assert.ok(wpRes.data.days[0].warmupExercises.length >= 2);
    assert.ok(wpRes.data.days[0].cooldownExercises.length === 2);

    const arRes = await (await call('workouts/active-recovery', { headers: hdr })).json();
    assert.equal(arRes.ok, true);
    assert.equal(arRes.data.countsTowardVolume, false);
    assert.ok(arRes.data.exercises.length >= 4);

    // Toggle voice coaching via /v1/commands
    const vcRes = await (await call('commands', {
      method: 'POST',
      headers: { ...hdr, 'Idempotency-Key': 'mk-vc-1' },
      body: JSON.stringify({ revision: genRes.data.revision, action: 'voice_coaching_preferences', payload: { enabled: false, dialect: 'ar_levant' } })
    })).json();
    assert.equal(vcRes.ok, true);

    const bootRes = await (await call('bootstrap', { headers: hdr })).json();
    assert.equal(bootRes.ok, true);
    assert.equal(bootRes.data.voiceCoaching.enabled, false);
    assert.equal(bootRes.data.voiceCoaching.resolvedDialect, 'ar_levant');
  } finally {
    await mf.dispose();
  }
});
