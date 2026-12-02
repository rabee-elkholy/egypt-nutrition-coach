// KAN-126 (US-WRK-14): Custom Weekly Workout Plan Builder + Real-Time Injury/Maternal & MEV/MAV Volume Validation
// Acyclic module — imports only clock, coaching-shared, coaching-error, workouts, workouts-insights, training-state, food.
import { clockNow, isoNow, clockTimeZone } from './clock.mjs';
import {
  localDate,
  integer,
  number,
  canonicalInjuries,
  hasActiveParqRedFlag,
  needsHealthConfirmation,
  MUSCLE_REGIONS
} from '../coaching-shared.mjs';
import { apiError } from '../coaching-error.mjs';
import {
  catalog,
  INJURY_POLICY_VERSION,
  regionForMuscle,
  primaryRegions,
  muscleRegions,
  exerciseSafetyConflictDetails,
  isFriendlyForInjuries,
  equipmentAllowed,
  estimatedSessionMinutes,
  weeklySetTotals,
  computeWeeklyVolumeBreakdown,
  compactWorkoutExercise
} from './workouts.mjs';
import { enrichExercise } from './workouts-insights.mjs';
import { forkWorkout } from './training-state.mjs';
import { activePlan, migratePlanGroceryChecks } from './food.mjs';

const EXERCISE_BY_ID = new Map(catalog.exercises.map(e => [e.id, e]));
const VALID_LOCATIONS = new Set(['gym', 'home']);
const MEV_MAV_BY_LEVEL = Object.freeze({
  beginner: { mev: 6, mav: 10 },
  intermediate: { mev: 10, mav: 14 },
  advanced: { mev: 12, mav: 18 }
});

function pickSafeAlternatives(sourceEx, injuries, profile, prefs, location, excludedIds, limit = 3) {
  const targetRegions = new Set(primaryRegions(sourceEx));
  const candidates = catalog.exercises
    .filter(cand =>
      cand.id !== sourceEx.id &&
      !excludedIds.has(cand.id) &&
      isFriendlyForInjuries(cand, injuries, profile) &&
      equipmentAllowed(cand, prefs, location) &&
      primaryRegions(cand).some(r => targetRegions.has(r))
    )
    .sort((a, b) => {
      const aPattern = a.pattern === sourceEx.pattern ? 0 : 1;
      const bPattern = b.pattern === sourceEx.pattern ? 0 : 1;
      return aPattern - bPattern || a.equipment.length - b.equipment.length || a.id.localeCompare(b.id);
    });
  return candidates.slice(0, limit).map(cand => {
    const en = enrichExercise(cand);
    return {
      exerciseId: cand.id,
      name: cand.name,
      nameAr: en?.nameAr || null,
      pattern: cand.pattern,
      primaryRegions: primaryRegions(cand),
      loadMode: cand.loadMode
    };
  });
}

function parseCustomWorkoutDays(body, s) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw apiError('INVALID_REQUEST_BODY', 'Custom workout plan payload must be a JSON object.', { status: 400 });
  }
  const rawDays = body.days;
  if (!Array.isArray(rawDays) || rawDays.length < 1 || rawDays.length > 7) {
    throw apiError('CUSTOM_WORKOUT_INVALID', 'Provide between 1 and 7 workout days in days.', { status: 400 });
  }
  const planName = String(body.name || 'My Custom Split').trim().slice(0, 80) || 'My Custom Split';
  const defaultLoc = s?.onboarding?.workoutPrefs?.workoutLocation === 'home_only' ? 'home' : 'gym';
  const seenDays = new Set();
  const parsedDays = [];

  for (const rawDay of rawDays) {
    if (!rawDay || typeof rawDay !== 'object' || Array.isArray(rawDay)) {
      throw apiError('CUSTOM_WORKOUT_INVALID', 'Each workout day entry must be a JSON object.', { status: 400 });
    }
    const dayIndex = integer(rawDay.dayIndex, 0, 6, 'dayIndex');
    if (seenDays.has(dayIndex)) {
      throw apiError('CUSTOM_WORKOUT_INVALID', 'Duplicate weekday dayIndex entries are not allowed in a custom workout plan.', {
        status: 400,
        params: { dayIndex }
      });
    }
    seenDays.add(dayIndex);

    const location = rawDay.location == null ? defaultLoc : String(rawDay.location).trim().toLowerCase();
    if (!VALID_LOCATIONS.has(location)) {
      throw apiError('CUSTOM_WORKOUT_INVALID', 'Each workout day location must be gym or home.', { status: 400 });
    }
    const focus = String(rawDay.focus || 'custom').trim().slice(0, 60) || 'custom';
    const rawEx = rawDay.exercises;
    if (!Array.isArray(rawEx) || rawEx.length < 1 || rawEx.length > 12) {
      throw apiError('CUSTOM_WORKOUT_INVALID', 'Each custom workout day must contain between 1 and 12 exercises.', {
        status: 400,
        params: { dayIndex }
      });
    }

    const seenExIds = new Set();
    const exercises = [];
    for (const item of rawEx) {
      const exerciseId = String(item?.exerciseId || '').trim();
      const ex = EXERCISE_BY_ID.get(exerciseId);
      if (!ex) {
        throw apiError('EXERCISE_NOT_FOUND', `Exercise ${exerciseId || '(empty)'} was not found in the catalog.`, {
          status: 400,
          params: { exerciseId }
        });
      }
      if (seenExIds.has(ex.id)) {
        throw apiError('CUSTOM_WORKOUT_INVALID', 'Duplicate exerciseId entries within the same workout day are not allowed.', {
          status: 400,
          params: { dayIndex, exerciseId: ex.id }
        });
      }
      seenExIds.add(ex.id);
      const sets = integer(item.sets ?? 3, 1, 10, 'sets');
      const repMin = integer(item.repMin ?? 8, 1, 50, 'repMin');
      const repMax = integer(item.repMax ?? Math.max(repMin, 12), repMin, 50, 'repMax');
      const rir = item.rir == null ? 2 : number(item.rir, 0, 5, 'rir');
      const restSeconds = integer(item.restSeconds ?? 90, 15, 300, 'restSeconds');
      exercises.push({
        ...compactWorkoutExercise(ex),
        regions: muscleRegions(ex),
        sets,
        repMin,
        repMax,
        rir,
        restSeconds
      });
    }

    const dayObj = { dayIndex, focus, location, exercises };
    dayObj.estimatedMinutes = estimatedSessionMinutes(dayObj);
    parsedDays.push(dayObj);
  }

  parsedDays.sort((a, b) => a.dayIndex - b.dayIndex);
  return { name: planName, days: parsedDays };
}

export function validateCustomWorkoutPlan(s, body = {}) {
  const { name, days } = parseCustomWorkoutDays(body, s);
  const prefs = s?.onboarding?.workoutPrefs || {};
  const injuries = canonicalInjuries(prefs.injuries || []);
  const profile = s?.profile || {};
  const level = prefs.fitnessLevel || 'beginner';
  const band = MEV_MAV_BY_LEVEL[level] || MEV_MAV_BY_LEVEL.beginner;

  const conflicts = [];
  const setsByRegion = Object.fromEntries(Object.keys(MUSCLE_REGIONS).map(r => [r, 0]));
  const estimatedMinutesPerDay = [];
  let totalWeeklySets = 0;

  for (const day of days) {
    const dayExIds = new Set(day.exercises.map(e => e.id));
    estimatedMinutesPerDay.push({
      dayIndex: day.dayIndex,
      focus: day.focus,
      estimatedMinutes: day.estimatedMinutes,
      exerciseCount: day.exercises.length
    });
    for (const ex of day.exercises) {
      totalWeeklySets += ex.sets;
      const safety = exerciseSafetyConflictDetails(ex, injuries, profile);
      if (!safety.safe) {
        const en = enrichExercise(ex);
        conflicts.push({
          dayIndex: day.dayIndex,
          exerciseId: ex.id,
          name: ex.name,
          nameAr: en?.nameAr || null,
          severity: safety.severity,
          blocked: safety.blocked,
          reasons: safety.reasons,
          message: safety.blocked
            ? `${ex.name} is contraindicated during pregnancy and must be replaced with a maternal-safe exercise.`
            : `${ex.name} conflicts with your declared safety profile (${safety.reasons.join(', ')}); swap with a safer alternative or acknowledge explicitly to keep it.`,
          safeAlternatives: pickSafeAlternatives(ex, injuries, profile, prefs, day.location, dayExIds, 3)
        });
      }

      const primarySet = new Set();
      const secondarySet = new Set();
      for (const m of ex.muscles || []) {
        const reg = regionForMuscle(m.muscle_id);
        if (!Object.hasOwn(MUSCLE_REGIONS, reg)) continue;
        if (m.role === 'primary') primarySet.add(reg);
        else secondarySet.add(reg);
      }
      for (const r of primarySet) setsByRegion[r] += ex.sets;
      for (const r of secondarySet) {
        if (!primarySet.has(r)) setsByRegion[r] += ex.sets * 0.5;
      }
    }
  }

  const weeklyMuscleVolume = Object.keys(MUSCLE_REGIONS).map(region => {
    const plannedSets = Math.round((setsByRegion[region] || 0) * 10) / 10;
    let status = 'optimal';
    if (plannedSets > band.mav) status = 'over_mav';
    else if (plannedSets < band.mev) status = 'under_mev';
    return { region, plannedSets, mev: band.mev, mav: band.mav, status };
  });

  const imbalanceWarnings = [];
  const pushSets = (setsByRegion.chest || 0) + (setsByRegion.shoulders || 0) * 0.5;
  const pullSets = (setsByRegion.back || 0);
  if (pushSets >= 8 && pushSets > pullSets * 2) {
    imbalanceWarnings.push({
      code: 'PUSH_PULL_IMBALANCE',
      message: 'Weekly pushing volume is more than double back pulling volume; consider adding horizontal or vertical pulling work.'
    });
  }
  const lowerSets = (setsByRegion.quadriceps || 0) + (setsByRegion.hamstrings || 0) + (setsByRegion.glutes || 0);
  if (days.length >= 3 && lowerSets === 0) {
    imbalanceWarnings.push({
      code: 'MISSING_LOWER_BODY_VOLUME',
      message: 'Your multi-day weekly split currently assigns zero working sets to lower-body muscle groups.'
    });
  }
  for (const d of estimatedMinutesPerDay) {
    if (d.estimatedMinutes > 120) {
      imbalanceWarnings.push({
        code: 'SESSION_DURATION_LONG',
        dayIndex: d.dayIndex,
        message: `Day ${d.dayIndex} exceeds 120 estimated minutes (${d.estimatedMinutes} min); consider trimming sets or splitting exercises.`
      });
    }
  }
  for (const vol of weeklyMuscleVolume) {
    if (vol.status === 'over_mav') {
      imbalanceWarnings.push({
        code: 'MUSCLE_VOLUME_OVER_MAV',
        region: vol.region,
        message: `Planned weekly sets for ${MUSCLE_REGIONS[vol.region]} (${vol.plannedSets}) exceed the recommended upper ceiling (${vol.mav}) for ${level} level.`
      });
    }
  }

  const hasBlockedConflicts = conflicts.some(c => c.blocked);
  return {
    valid: !hasBlockedConflicts && conflicts.length === 0,
    canSaveWithAcknowledgement: !hasBlockedConflicts,
    hasBlockedConflicts,
    name,
    dayCount: days.length,
    experienceLevel: level,
    totalWeeklySets,
    estimatedMinutesPerDay,
    conflicts,
    weeklyMuscleVolume,
    weeklyVolumeBreakdown: computeWeeklyVolumeBreakdown(days),
    imbalanceWarnings,
    days
  };
}

export function applySaveCustomWorkoutPlan(s, p = {}, now = clockNow()) {
  if (!s?.profile) {
    throw apiError('PROFILE_REQUIRED', 'Complete onboarding profile generation before saving a custom workout plan.', { status: 400 });
  }
  if (hasActiveParqRedFlag(s)) {
    throw apiError('PARQ_CLEARANCE_REQUIRED', 'Physician clearance is required before saving workout plans after a positive PAR-Q screening response.', { status: 422 });
  }
  if (needsHealthConfirmation(s)) {
    throw apiError('HEALTH_CONFIRMATION_REQUIRED', 'Confirm health readiness clearance before creating or modifying a workout plan.', { status: 400 });
  }

  const validation = validateCustomWorkoutPlan(s, p);
  if (validation.hasBlockedConflicts) {
    const blocked = validation.conflicts.filter(c => c.blocked);
    throw apiError(
      'WORKOUT_CUSTOM_MATERNAL_BLOCKED',
      'One or more selected exercises are contraindicated during pregnancy and must be replaced with maternal-safe alternatives.',
      {
        status: 422,
        params: { count: blocked.length, exerciseIds: blocked.map(c => c.exerciseId).join(',') },
        details: { conflicts: blocked }
      }
    );
  }

  const acknowledged = new Set(
    Array.isArray(p?.acknowledgedConflictExerciseIds)
      ? p.acknowledgedConflictExerciseIds.map(id => String(id).trim()).filter(Boolean)
      : []
  );
  const unacknowledged = validation.conflicts.filter(c => !acknowledged.has(c.exerciseId));
  if (unacknowledged.length > 0) {
    throw apiError(
      'WORKOUT_CUSTOM_INJURY_CONFLICT',
      'One or more exercises conflict with your declared safety profile; replace them with safe alternatives or confirm them in acknowledgedConflictExerciseIds.',
      {
        status: 409,
        params: { count: unacknowledged.length, exerciseIds: unacknowledged.map(c => c.exerciseId).join(',') },
        details: { conflicts: unacknowledged }
      }
    );
  }

  const previous = s.workoutPlan || null;
  const tz = s.profile.timezone || clockTimeZone() || 'Africa/Cairo';
  const currDate = localDate(now, tz);
  const next = {
    id: crypto.randomUUID(),
    parent_id: previous?.id || null,
    programId: previous?.programId || crypto.randomUUID(),
    version: (previous?.version || 0) + 1,
    source: 'user_custom',
    name: validation.name,
    split: 'custom',
    injuryPolicyVersion: INJURY_POLICY_VERSION,
    acknowledgedConflictExerciseIds: [...acknowledged],
    days: validation.days,
    weeklySets: weeklySetTotals(validation.days),
    weeklyVolumeBreakdown: computeWeeklyVolumeBreakdown(validation.days),
    warnings: validation.imbalanceWarnings.map(w => w.message),
    warningCodes: [...new Set(validation.imbalanceWarnings.map(w => w.code))],
    created_at: isoNow()
  };

  if (previous) {
    forkWorkout(s, next, { carryCalendar: false });
  } else {
    s.workoutPlan = next;
  }

  const newWeekdays = next.days.map(d => d.dayIndex);
  s.profile.weekdayConvention = 'js_sunday_0';
  s.profile.workoutDays = newWeekdays;
  s.onboarding ||= { serviceTrack: s.active_plan_id ? 'nutrition_and_workouts' : 'workouts_only', workoutPrefs: {} };
  s.onboarding.workoutPrefs ||= {};
  s.onboarding.workoutPrefs.weekdayConvention = 'js_sunday_0';
  s.onboarding.workoutPrefs.selectedWorkoutDays = newWeekdays;
  s.onboarding.workoutPrefs.workoutDaysCount = newWeekdays.length;
  s.onboarding.workoutPrefs.dayLocations = Object.fromEntries(next.days.map(d => [d.dayIndex, d.location]));

  // Keep future nutrition plan workout-day markers synchronized while leaving past days frozen
  const currentNutrition = activePlan(s);
  if (currentNutrition) {
    const updatedNutrition = structuredClone(currentNutrition);
    updatedNutrition.id = `plan-${crypto.randomUUID()}`;
    updatedNutrition.parent_id = currentNutrition.id;
    updatedNutrition.created_at = isoNow();
    updatedNutrition.changeReason = 'Custom workout schedule synchronized';
    updatedNutrition.profile = structuredClone(s.profile);
    for (const day of updatedNutrition.days || []) {
      if (day.date >= currDate) {
        day.is_workout_day = newWeekdays.includes(new Date(`${day.date}T12:00:00Z`).getUTCDay());
      }
    }
    s.plans ||= [];
    migratePlanGroceryChecks(s, currentNutrition.id, updatedNutrition.id, updatedNutrition.created_at);
    s.plans.push(updatedNutrition);
    s.active_plan_id = updatedNutrition.id;
  }

  s.history ||= [];
  s.history.push({
    at: isoNow(),
    kind: 'custom_workout_plan_saved',
    previousId: previous?.id || null,
    nextId: next.id,
    name: next.name,
    dayCount: next.days.length
  });
  for (const a of s.adaptations || []) {
    if (a.status === 'pending' && ['weekly_volume', 'schedule', 'recovery'].includes(a.kind)) {
      a.status = 'superseded';
      a.supersededAt = isoNow();
    }
  }
  return next;
}
