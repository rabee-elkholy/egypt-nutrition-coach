// MoveKit-Native Session Composer: Warm-Up (Mobility), Cooldown (Stretch),
// Opt-in Conditioning Finisher (Cardio/Plyometric), and Active Recovery Composer.
// Acyclic module — imports only clock, coaching-shared, workouts, workouts-insights, recovery, training-state.
import { clockNow, clockTimeZone } from './clock.mjs';
import {
  localDate,
  dateOffset,
  validDate,
  canonicalInjuries,
  isPregnantStatus,
  MUSCLE_REGIONS
} from '../coaching-shared.mjs';
import {
  catalog,
  primaryRegions,
  muscleRegions,
  regionForMuscle,
  isFriendlyForInjuries,
  equipmentAllowed,
  computeWeeklyVolumeBreakdown,
  scheduledSessions
} from './workouts.mjs';
import { enrichExercise } from './workouts-insights.mjs';
import { accountRecovery } from './recovery.mjs';
import { workingSetsOf } from './training-state.mjs';

const WORKOUT_COMPOUND_PATTERNS = new Set([
  'squat', 'hinge', 'horizontal_push', 'horizontal_pull', 'vertical_push', 'vertical_pull', 'lunge'
]);
const FINISHER_EXCLUDE_RE = /\b(swim|swimming|backstroke|freestyle|breaststroke|butterfly|pool)\b/i;
const FINISHER_INJURY_BLOCKLIST = new Set(['knee_pain', 'ankle_pain', 'hip_pain', 'lower_back_pain']);
const MOBILITY_EXERCISES = catalog.exercises.filter(e => e.modality === 'mobility');
const STRETCH_EXERCISES = catalog.exercises.filter(e => e.modality === 'stretch');
const CONDITIONING_EXERCISES = catalog.exercises.filter(e =>
  (e.modality === 'cardio' || e.modality === 'plyometric') &&
  !FINISHER_EXCLUDE_RE.test(e.name) &&
  !(Array.isArray(e.tags) && e.tags.some(t => String(t).toLowerCase() === 'pool'))
);
const EXERCISE_BY_ID = new Map(catalog.exercises.map(e => [e.id, e]));

/**
 * Checks equipment eligibility for mobility/stretch flows, allowing wall & floor mat at home
 * in addition to the user's selected home equipment while still excluding gym machines or 'other'.
 */
export function mobilityEquipmentAllowed(exercise, prefs = {}, location = 'home') {
  if (!exercise?.equipment?.length || exercise.equipment.some(q => q.equipment_id === 'other')) {
    return false;
  }
  if (location === 'gym') return true;
  if (equipmentAllowed(exercise, prefs, 'home')) return true;
  // Allow wall & mat setups for home mobility/stretching even if user didn't pick equipment
  const baseWithWall = {
    ...prefs,
    homeEquipment: [...new Set([...(prefs?.homeEquipment || []), 'yoga_mat'])]
  };
  const stripped = {
    ...exercise,
    equipment: exercise.equipment.filter(q => q.equipment_id !== 'wall')
  };
  if (!stripped.equipment.length) return true;
  return equipmentAllowed(stripped, baseWithWall, 'home');
}

function dayTargetRegions(day) {
  const prim = new Set();
  const all = new Set();
  for (const e of day?.exercises || []) {
    for (const r of primaryRegions(e)) {
      prim.add(r);
      all.add(r);
    }
    for (const r of muscleRegions(e)) all.add(r);
  }
  return { prim, all };
}

function scoreMobilityOrStretch(candidate, targetPrim, targetAll, preferWarmupTag) {
  let pts = 0;
  const candPrim = primaryRegions(candidate);
  const candAll = muscleRegions(candidate);
  for (const r of candPrim) {
    if (targetPrim.has(r)) pts += 40;
    else if (targetAll.has(r)) pts += 20;
  }
  for (const r of candAll) {
    if (!candPrim.includes(r) && targetPrim.has(r)) pts += 12;
  }
  if (preferWarmupTag) {
    const hasWarmupHint =
      (Array.isArray(candidate.tags) && candidate.tags.some(t => /warm.?up|mobility/i.test(t))) ||
      (Array.isArray(candidate.useCases) && candidate.useCases.some(u => /warm.?up|prep/i.test(u)));
    if (hasWarmupHint) pts += 10;
  } else {
    const hasCooldownHint =
      (Array.isArray(candidate.tags) && candidate.tags.some(t => /stretch|cooldown|recovery/i.test(t))) ||
      (Array.isArray(candidate.useCases) && candidate.useCases.some(u => /cooldown|recovery/i.test(u)));
    if (hasCooldownHint) pts += 10;
  }
  if (candidate.equipment.every(q => q.equipment_id === 'bodyweight')) pts += 6;
  return pts;
}

function selectDiverseItems(scoredPool, limit) {
  const picked = [];
  const coveredRegions = new Set();
  const usedIds = new Set();

  // First pass: prefer candidates that add a newly covered primary region
  for (const item of scoredPool) {
    if (picked.length >= limit) break;
    const regs = primaryRegions(item.exercise);
    const addsNew = regs.some(r => !coveredRegions.has(r));
    if (addsNew) {
      picked.push(item.exercise);
      usedIds.add(item.exercise.id);
      for (const r of regs) coveredRegions.add(r);
    }
  }
  // Second pass: fill remaining slots with highest scored candidates
  for (const item of scoredPool) {
    if (picked.length >= limit) break;
    if (usedIds.has(item.exercise.id)) continue;
    picked.push(item.exercise);
    usedIds.add(item.exercise.id);
  }
  return picked;
}

/**
 * Composes 2-3 MoveKit mobility exercises tailored to the day's trained regions,
 * strictly honoring user injuries, senior/pregnancy safety, and location equipment.
 */
export function composeWarmupExercises(day, prefs = {}, profile = {}) {
  const injuries = canonicalInjuries(prefs?.injuries || []);
  const location = day?.location === 'gym' ? 'gym' : 'home';
  const { prim, all } = dayTargetRegions(day);
  const count = (day?.duration ?? prefs?.sessionDuration ?? 45) <= 20 ? 2 : 3;

  const eligible = MOBILITY_EXERCISES
    .filter(e =>
      isFriendlyForInjuries(e, injuries, profile) &&
      mobilityEquipmentAllowed(e, prefs, location)
    )
    .map(e => ({ exercise: e, score: scoreMobilityOrStretch(e, prim, all, true) }))
    .sort((a, b) => b.score - a.score || a.exercise.id.localeCompare(b.exercise.id));

  return selectDiverseItems(eligible, count).map(e => ({
    ...enrichExercise(e),
    section: 'warmup',
    recommendedDurationSeconds: 45,
    recommendedReps: e.tracking === 'time' ? null : 10,
    countsTowardVolume: false
  }));
}

/**
 * Composes 2 MoveKit stretch exercises tailored to the day's trained regions
 * with 30-second gentle holds, strictly honoring injuries and clinical safety.
 */
export function composeCooldownExercises(day, prefs = {}, profile = {}) {
  const injuries = canonicalInjuries(prefs?.injuries || []);
  const location = day?.location === 'gym' ? 'gym' : 'home';
  const { prim, all } = dayTargetRegions(day);

  const eligible = STRETCH_EXERCISES
    .filter(e =>
      isFriendlyForInjuries(e, injuries, profile) &&
      mobilityEquipmentAllowed(e, prefs, location)
    )
    .map(e => ({ exercise: e, score: scoreMobilityOrStretch(e, prim, all, false) }))
    .sort((a, b) => b.score - a.score || a.exercise.id.localeCompare(b.exercise.id));

  return selectDiverseItems(eligible, 2).map(e => ({
    ...enrichExercise(e),
    section: 'cooldown',
    holdSeconds: 30,
    countsTowardVolume: false
  }));
}

/**
 * Composes an opt-in 5-minute MoveKit conditioning finisher for fat-loss sessions >= 45 min
 * when the user has zero contraindicated clinical/joint flags. Returns null when unsafe or not applicable.
 */
export function composeConditioningFinisher(day, prefs = {}, profile = {}, goal = 'maintain') {
  const duration = day?.duration ?? prefs?.sessionDuration ?? 45;
  if (goal !== 'lose' || duration < 45) return null;

  const injuries = canonicalInjuries(prefs?.injuries || []);
  const diseases = Array.isArray(profile?.diseases) ? profile.diseases : [];
  if (
    profile?.seniorMode === true ||
    isPregnantStatus(profile?.maternalStatus) ||
    diseases.includes('hypertension') ||
    diseases.includes('kidney') ||
    injuries.some(i => FINISHER_INJURY_BLOCKLIST.has(i))
  ) {
    return null;
  }

  const level = prefs?.fitnessLevel || 'beginner';
  const location = day?.location === 'gym' ? 'gym' : 'home';
  const eligible = CONDITIONING_EXERCISES
    .filter(e => {
      if (e.modality === 'plyometric' && level === 'beginner') return false;
      if (level !== 'advanced' && e.difficulty === 'advanced') return false;
      if (level === 'beginner' && e.difficulty !== 'beginner') return false;
      return isFriendlyForInjuries(e, injuries, profile) && equipmentAllowed(e, prefs, location);
    })
    .sort((a, b) => {
      const aCardio = a.modality === 'cardio' ? 0 : 1;
      const bCardio = b.modality === 'cardio' ? 0 : 1;
      const aBw = a.loadMode === 'bodyweight' ? 0 : 1;
      const bBw = b.loadMode === 'bodyweight' ? 0 : 1;
      return aCardio - bCardio || aBw - bBw || a.id.localeCompare(b.id);
    });

  if (!eligible.length) return null;
  const pickIdx = Number(day?.dayIndex || 0) % Math.min(eligible.length, 4);
  const chosen = eligible[pickIdx];
  return {
    optional: true,
    countsTowardVolume: false,
    durationMinutes: 5,
    protocol: level === 'beginner' ? '30s steady effort / 30s rest x 5 rounds' : '40s brisk effort / 20s rest x 5 rounds',
    exercises: [{
      ...enrichExercise(chosen),
      section: 'conditioning_finisher',
      workSeconds: level === 'beginner' ? 30 : 40,
      restSeconds: level === 'beginner' ? 30 : 20,
      rounds: 5,
      countsTowardVolume: false
    }]
  };
}

/**
 * Enriches a workout plan with MoveKit metadata, coachingCues, direct/indirect volume breakdown,
 * warm-up mobility, cooldown stretches, and opt-in conditioning finishers.
 */
export function enrichWorkoutPlan(wp, { prefs = {}, profile = {}, goal = 'maintain' } = {}) {
  if (!wp) return wp;
  const weeklyVolumeBreakdown = wp.weeklyVolumeBreakdown || computeWeeklyVolumeBreakdown(wp.days || []);
  return {
    ...wp,
    weeklyMuscleSets: wp.weeklySets,
    weeklyVolumeBreakdown,
    days: (wp.days || []).map(d => {
      let warmupAttached = false;
      const exercises = (d.exercises || []).map(e => {
        const en = enrichExercise(e);
        const attachWarmup = !warmupAttached && WORKOUT_COMPOUND_PATTERNS.has(e.pattern);
        if (attachWarmup) warmupAttached = true;
        return {
          ...en,
          targetRepsRange: `${e.repMin}-${e.repMax}`,
          targetRir: e.rir,
          ...(attachWarmup ? { warmupSets: [{ setType: 'warmup', loadPct: 50, reps: 8 }, { setType: 'warmup', loadPct: 75, reps: 4 }] } : {})
        };
      });
      return {
        ...d,
        exercises,
        warmupExercises: composeWarmupExercises(d, prefs, profile),
        cooldownExercises: composeCooldownExercises(d, prefs, profile),
        conditioningFinisher: composeConditioningFinisher(d, prefs, profile, goal)
      };
    })
  };
}

/**
 * Composes an 8-10 minute MoveKit Active Recovery session (2 mobility + 3 stretches)
 * targeting muscles trained within the last 48h or showing elevated soreness (>= 5),
 * while strictly respecting pain exclusions, clinical red flags, and home accessibility.
 */
export function composeActiveRecoverySession(s, now = clockNow()) {
  const tz = s?.profile?.timezone || clockTimeZone() || 'Africa/Cairo';
  const today = localDate(now, tz);
  const ready = accountRecovery(s || {}, now, tz);

  if (ready.status === 'stop' || ready.reasonCode === 'ILLNESS_HOLD') {
    return {
      date: today,
      recommendedToday: false,
      blocked: true,
      reasonCode: ready.reasonCode || 'RED_FLAGS_STOP',
      estimatedMinutes: 0,
      targetRegions: [],
      countsTowardVolume: false,
      exercises: []
    };
  }

  const prefs = s?.onboarding?.workoutPrefs || {};
  const injuries = canonicalInjuries(prefs.injuries || []);
  const profile = s?.profile || {};
  const since48h = dateOffset(today, -2);

  // Recent check-in within 48h for soreness & pain regions
  const recentCheckin = (s?.checkins || [])
    .filter(c => validDate(c.date) && c.date >= since48h && c.date <= today)
    .sort((a, b) => a.date.localeCompare(b.date) || (Date.parse(a.at || '') || 0) - (Date.parse(b.at || '') || 0))
    .at(-1) || null;
  const painRegions = new Set(recentCheckin?.painRegions || []);

  const targetPrim = new Set();
  const targetAll = new Set();

  // Add muscles worked in the last 48 hours
  for (const log of s?.workoutLogs || []) {
    if (!validDate(log.date) || log.date < since48h || log.date > today) continue;
    if (!workingSetsOf(log.sets).length) continue;
    const ex = EXERCISE_BY_ID.get(log.exerciseId);
    if (!ex) continue;
    for (const m of ex.muscles || []) {
      const reg = regionForMuscle(m.muscle_id);
      if (!Object.hasOwn(MUSCLE_REGIONS, reg) || painRegions.has(reg)) continue;
      if (m.role === 'primary') targetPrim.add(reg);
      targetAll.add(reg);
    }
  }

  // Add elevated soreness regions (>= 5) not flagged with acute pain
  let maxSoreness = Number(recentCheckin?.soreness || 0);
  for (const [reg, val] of Object.entries(recentCheckin?.sorenessByRegion || {})) {
    const score = Number(val);
    if (Number.isFinite(score)) maxSoreness = Math.max(maxSoreness, score);
    if (score >= 5 && Object.hasOwn(MUSCLE_REGIONS, reg) && !painRegions.has(reg)) {
      targetPrim.add(reg);
      targetAll.add(reg);
    }
  }

  // Default balanced posture & mobility focus when no recent workout logs exist
  if (!targetPrim.size) {
    for (const fallbackReg of ['hips', 'glutes', 'back', 'shoulders', 'hamstrings']) {
      if (!painRegions.has(fallbackReg)) {
        targetPrim.add(fallbackReg);
        targetAll.add(fallbackReg);
      }
    }
  }

  const filterCandidate = e => {
    if (!isFriendlyForInjuries(e, injuries, profile)) return false;
    if (!mobilityEquipmentAllowed(e, prefs, 'home')) return false;
    // Do not stretch or mobilize regions currently experiencing acute pain
    if (painRegions.size && primaryRegions(e).some(r => painRegions.has(r))) return false;
    return true;
  };

  const mobilityScored = MOBILITY_EXERCISES
    .filter(filterCandidate)
    .map(e => ({ exercise: e, score: scoreMobilityOrStretch(e, targetPrim, targetAll, true) }))
    .sort((a, b) => b.score - a.score || a.exercise.id.localeCompare(b.exercise.id));

  const stretchScored = STRETCH_EXERCISES
    .filter(filterCandidate)
    .map(e => ({ exercise: e, score: scoreMobilityOrStretch(e, targetPrim, targetAll, false) }))
    .sort((a, b) => b.score - a.score || a.exercise.id.localeCompare(b.exercise.id));

  const pickedMobility = selectDiverseItems(mobilityScored, 2).map(e => ({
    ...enrichExercise(e),
    section: 'active_recovery_mobility',
    recommendedDurationSeconds: 60,
    recommendedReps: e.tracking === 'time' ? null : 10,
    countsTowardVolume: false
  }));
  const pickedStretches = selectDiverseItems(stretchScored, 3).map(e => ({
    ...enrichExercise(e),
    section: 'active_recovery_stretch',
    holdSeconds: 40,
    countsTowardVolume: false
  }));

  const exercises = [...pickedMobility, ...pickedStretches];
  const todaySched = scheduledSessions(s || {}, today, 1).find(x => x.date === today) || null;
  const isRestDay = !todaySched;
  const highSoreness = maxSoreness >= 6;
  const deloadStatus = ['caution', 'high'].includes(ready.status);
  const recommendedToday = Boolean(exercises.length && (isRestDay || highSoreness || deloadStatus));
  const reasonCode = highSoreness
    ? 'ACTIVE_RECOVERY_HIGH_SORENESS'
    : deloadStatus
      ? 'ACTIVE_RECOVERY_FATIGUE_SUPPORT'
      : isRestDay
        ? 'ACTIVE_RECOVERY_REST_DAY'
        : 'ACTIVE_RECOVERY_OPTIONAL';

  return {
    date: today,
    recommendedToday,
    blocked: false,
    reasonCode,
    estimatedMinutes: Math.max(6, exercises.length * 2),
    targetRegions: [...targetPrim],
    countsTowardVolume: false,
    exercises
  };
}

export function summarizeActiveRecoveryForBootstrap(s, now = clockNow()) {
  const session = composeActiveRecoverySession(s, now);
  return {
    recommendedToday: session.recommendedToday,
    ...(session.blocked ? { blocked: true } : {}),
    reasonCode: session.reasonCode,
    estimatedMinutes: session.estimatedMinutes,
    exerciseCount: session.exercises.length
  };
}
