import { regionalFoodTemplates } from './regional-foods.mjs';
import { apiError } from './coaching-error.mjs';
import { minSafeEnergyFloor, isPregnantStatus } from './coaching-shared.mjs';
import { CLINICAL_CONSTANTS } from './clinical-constants.mjs';
import {DIETS,FIXED_DIET_MEALS,dietIngredientAllowed,medicalContraindicatedKeys,isDietUnsafeForProfile,dietTemplates,assertDietDay,fastingTimes,normalizeFastingPreset} from './diet-patterns.mjs';
import {sportsEnergy} from './sports.mjs';
import {practicalParts,roundedHouseholdGrams,resolveEgyptianHouseholdMeasure} from './planner-household.mjs';
import {resolveComponentRole,isSwappableComponent,hasCulinaryAntiPattern} from './egyptian-component-swaps.mjs';
import { aggregate, referenceTotals, estimateTotals } from "./calculator.mjs";
import { volumeGrams } from "./portions.mjs";
import { EXCLUSIONS, EXCLUSION_CROSS_CONTACT_WARNINGS, expandedKeys } from "./planner-exclusions.mjs";
import { egyptianMenus, regionalMenus } from './egyptian-menu.mjs';
import { EGYPTIAN_POLICY_VERSION, egyptianBreadChoice, egyptianSlotPool,
  egyptianMealFamily, egyptianMealName } from "./egyptian-meals.mjs";
export const ENGINE_VERSION = "weekly-planner-0.11.0";
export const REGIONS = {
  egypt: "مصر",
  levant: "بلاد الشام",
  gulf: "الخليج",
  maghreb: "المغرب العربي",
  any: "كل المناطق",
};
export const GOALS = {
  lose: "تقليل الوزن تدريجيًا",
  maintain: "الحفاظ على الوزن",
  gain: "زيادة الوزن تدريجيًا",
  muscle_gain: "زيادة الكتلة العضلية",
};
export function regionAllows(entity, region = "egypt") {
  return region === "any" || (entity.regions || []).includes(region);
}
export const ACTIVITY = {
  sedentary: 1.2,
  light: 1.375,
  moderate: 1.55,
  active: 1.725,
};
export const METRICS = [
  "energy",
  "protein",
  "fat",
  "carbs",
  "fiber",
  "saturated",
  "sodium",
  "sugars",
];

// Fallback micronutrient estimates per 100g ONLY for estimated_values display & DASH/fiber checks
// when a regional reference (like Egyptian Baladi bread or AUB Lebanon dishes) lacks a measured value.
const FALLBACK_MICROS = {
  bread: { fiber: "4.2", saturated: "0.3", sodium: "380", sugars: "1.5" },
  shawarma_chicken: { fiber: "0.5", saturated: "2.1", sodium: "420", sugars: "0.5" },
  shawarma_beef: { fiber: "0.5", saturated: "4.2", sodium: "440", sugars: "0.5" },
  tabbouleh: { fiber: "2.4", saturated: "0.3", sodium: "180", sugars: "1.2" },
  fattoush: { fiber: "2.1", saturated: "0.3", sodium: "210", sugars: "1.4" },
  babaghanouj: { fiber: "2.5", saturated: "0.4", sodium: "190", sugars: "1.5" },
};
const UNIT_FACTORS = Object.freeze(Object.fromEntries(METRICS.map((k) => [k, "1"])));
const FALLBACK_METRIC_KEYS = ["fiber", "saturated", "sodium", "sugars"];
const ANIMAL_GROUPS = new Set(["chicken", "fish", "meat", "eggs", "dairy"]);

const finite = (x, min, max, field) => {
  if (
    (typeof x !== "number" && typeof x !== "string") ||
    String(x).trim() === "" ||
    !Number.isFinite(Number(x)) ||
    Number(x) < min ||
    Number(x) > max
  ) {
    const message = `${field} must be between ${min} and ${max}.`;
    throw apiError('NUMBER_OUT_OF_RANGE', message, {
      status: 400,
      params: { field, min, max },
      fieldErrors: [{ field, code: 'NUMBER_OUT_OF_RANGE', message }],
    });
  }
  return Number(x);
};
const round = (x, p = 1) => Math.round(x * 10 ** p) / 10 ** p;
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
const copy = (x) => JSON.parse(JSON.stringify(x));
// Same rational calculator as the reference engine; zeros are valid nutrients.
const product = (v, q) =>
  referenceTotals([{ scale: String(q), values: { v: String(v) } }], ["v"])
    .nutrients.v.total;

export function estimateNeeds(input) {
  const maxAge = input.allowSenior === false ? 70 : 95;
  const weight = finite(input.weight, 35, 250, "weight"),
    height = finite(input.height, 120, 230, "height"),
    age = finite(input.age, 18, maxAge, "age");
  if (!Number.isInteger(age))
    throw apiError('INVALID_AGE', 'age must be a whole number of years between 18 and 95.', {
      status: 400,
      fieldErrors: [{ field: 'age', code: 'INVALID_AGE', message: 'age must be a whole integer.' }],
    });
  if (
    !["male", "female"].includes(input.sex) ||
    !Object.hasOwn(ACTIVITY, input.activity) ||
    !Object.hasOwn(GOALS, input.goal)
  )
    throw apiError('INVALID_PROFILE_METRICS', 'Invalid sex, activity level, or goal selection.', { status: 400 });
  if (input.healthNeeds && !input.maternalStatus && (!Array.isArray(input.diseases) || !input.diseases.length))
    throw apiError(
      'CLINICAL_REVIEW_REQUIRED',
      'Declared clinical conditions or age require direct specialist review before plan generation.',
      { status: 400 },
    );
  const bmi = weight / (height / 100) ** 2;
  if (bmi < 12.5 || bmi > 65)
    throw apiError(
      'BMI_OUT_OF_RANGE',
      'Calculated BMI is outside the standard CuraFit Specialist Team planning range (12.5..65).',
      { status: 400 },
    );
  const trainingDays = finite(
    input.trainingDays ?? input.resistance ?? 0,
    0,
    7,
    "trainingDays",
  );
  if (!Number.isInteger(trainingDays))
    throw apiError('INVALID_TRAINING_DAYS', 'trainingDays must be an integer between 0 and 7.', {
      status: 400,
      fieldErrors: [{ field: 'trainingDays', code: 'INVALID_TRAINING_DAYS', message: 'trainingDays must be a whole integer.' }],
    });
  if (input.goal === "muscle_gain" && trainingDays === 0 && input.allowZeroExternalTraining !== true)
    throw apiError(
      'MUSCLE_GAIN_REQUIRES_RESISTANCE_DAYS',
      'Muscle gain goal requires at least one weekly resistance training day.',
      { status: 400 },
    );

  const diseases = new Set(Array.isArray(input.diseases) ? input.diseases : []);
  const maternalStatus = input.maternalStatus || "none";
  const seniorMode = age >= 70 || input.seniorMode === true;
  const notes = [];
  const noteCodes = [];
  const addNote = (code, text) => {
    notes.push(text);
    if (code && !noteCodes.includes(code)) noteCodes.push(code);
  };

  let ree =
    10 * weight + 6.25 * height - 5 * age + (input.sex === "male" ? 5 : -161);
  let bmrFormula = "mifflin_st_jeor";
  let leanBodyMassKg = null;
  if (input.bodyFatPct != null && String(input.bodyFatPct).trim() !== "") {
    const bf = finite(input.bodyFatPct, 5, 55, "bodyFatPct");
    let bfFresh = true;
    if (input.bodyFatPctRecordedAt && input.referenceDate) {
      const recMs = Date.parse(String(input.bodyFatPctRecordedAt).slice(0, 10) + "T12:00:00Z");
      const refMs = Date.parse(String(input.referenceDate).slice(0, 10) + "T12:00:00Z");
      if (Number.isFinite(recMs) && Number.isFinite(refMs) && (refMs - recMs) > 60 * 86400000) {
        bfFresh = false;
      }
    }
    if (bfFresh) {
      leanBodyMassKg = weight * (1 - bf / 100);
      ree = 370 + 21.6 * leanBodyMassKg;
      bmrFormula = "katch_mcardle";
      addNote(
        "PLAN_KATCH_MCARDLE_BMR",
        `Applied Katch-McArdle lean-mass BMR (${round(leanBodyMassKg, 1)} kg LBM from ${round(bf, 1)}% body fat).`,
      );
    }
  }
  if (diseases.has("hypothyroid")) {
    ree *= 0.95;
    addNote("PLAN_HYPOTHYROID_REE_CALIBRATION", "Applied conservative 5% REE calibration for hypothyroidism; monitor actual weight trend.");
  }

  const baseline = ree * ACTIVITY[input.activity],
    exercise = sportsEnergy(input, weight, baseline),
    tdee = baseline + exercise.daily_extra;

  const rawPace = input.goalPace || 'moderate';
  if(!['slow','moderate','fast'].includes(rawPace))throw apiError('INVALID_GOAL_PACE','goalPace must be one of slow, moderate, or fast.',{status:400});
  const pace = (maternalStatus === 'breastfeeding' && input.goal === 'lose') ? 'slow' : rawPace;
  let change = 0;
  if(input.goal === 'lose'){
    const maxDeficit = seniorMode ? CLINICAL_CONSTANTS.SENIOR_MAX_DEFICIT_KCAL : CLINICAL_CONSTANTS.STANDARD_MAX_DEFICIT_KCAL;
    change = -Math.min(tdee * {slow:.1, moderate:.15, fast:.2}[pace], maxDeficit);
    if (seniorMode) addNote("PLAN_SENIOR_DEFICIT_CAP", `Senior safety mode (70+): daily calorie deficit capped at -${CLINICAL_CONSTANTS.SENIOR_MAX_DEFICIT_KCAL} kcal.`);
  }
  else if(input.goal === 'muscle_gain'&&(input.recomposition||(input.targetWeight!=null&&Math.abs(Number(input.targetWeight)-weight)<0.5))){change=0;addNote("PLAN_RECOMPOSITION_MAINTENANCE", 'Body recomposition starts at maintenance calories with progressive resistance training.');}
  else if(input.goal === 'muscle_gain')change=Math.min(tdee*{slow:.05,moderate:.08,fast:.1}[pace],250);
  else if(input.goal === 'gain')change=Math.min(tdee*{slow:.08,moderate:.12,fast:.15}[pace],400);
  addNote("PLAN_ADAPTIVE_GOAL_PACE", 'Goal pace sets a bounded initial offset; actual energy needs are calibrated from recorded weight trends.');

  // Maternal adjustments (never stack weight-gain surplus on top of trimester energy add-ons)
  if (maternalStatus === "pregnant_t1") {
    change = CLINICAL_CONSTANTS.PREGNANCY_T1_EXTRA_KCAL;
    addNote("PLAN_PREGNANCY_T1_CALIBRATION", "First-trimester pregnancy calibration applied (maintenance baseline, calorie deficits disabled).");
  } else if (maternalStatus === "pregnant_t2" || maternalStatus === "pregnant") {
    change = CLINICAL_CONSTANTS.PREGNANCY_T2_EXTRA_KCAL;
    addNote("PLAN_PREGNANCY_T2_CALIBRATION", `Second-trimester pregnancy calibration applied (+${CLINICAL_CONSTANTS.PREGNANCY_T2_EXTRA_KCAL} kcal/day, deficits and extra gain surplus disabled).`);
  } else if (maternalStatus === "pregnant_t3") {
    change = CLINICAL_CONSTANTS.PREGNANCY_T3_EXTRA_KCAL;
    addNote("PLAN_PREGNANCY_T3_CALIBRATION", `Third-trimester pregnancy calibration applied (+${CLINICAL_CONSTANTS.PREGNANCY_T3_EXTRA_KCAL} kcal/day, deficits and extra gain surplus disabled).`);
  } else if (maternalStatus === "breastfeeding") {
    const boundedOffset = input.goal === "lose" ? Math.max(-CLINICAL_CONSTANTS.BREASTFEEDING_MAX_DEFICIT_KCAL, change) : change;
    change = boundedOffset + CLINICAL_CONSTANTS.BREASTFEEDING_EXTRA_KCAL;
    addNote("PLAN_BREASTFEEDING_CALIBRATION", `Breastfeeding calibration applied (+${CLINICAL_CONSTANTS.BREASTFEEDING_EXTRA_KCAL} kcal baseline, max deficit -${CLINICAL_CONSTANTS.BREASTFEEDING_MAX_DEFICIT_KCAL} kcal/day).`);
  }

  let energy = Math.round((tdee + change) / 10) * 10;
  const minEnergyFloor = minSafeEnergyFloor({ sex: input.sex, maternalStatus });
  if (energy < minEnergyFloor) {
    energy = minEnergyFloor;
    addNote(
      "PLAN_MIN_ENERGY_FLOOR_APPLIED",
      `Daily energy raised to the safe planning floor (${minEnergyFloor} kcal).`,
    );
  }
  if (energy > CLINICAL_CONSTANTS.MAX_ENERGY_CEILING) {
    energy = CLINICAL_CONSTANTS.MAX_ENERGY_CEILING;
    addNote(
      "PLAN_MAX_ENERGY_CEILING_APPLIED",
      `Daily energy capped at the safe planning ceiling (${CLINICAL_CONSTANTS.MAX_ENERGY_CEILING} kcal).`,
    );
  }

  if (bmi < 18.5) {
    addNote("PLAN_UNDERWEIGHT_NUTRIENT_CARE", "BMI is below 18.5 (underweight): focus on nutrient-dense meals and gradual intake progression.");
  } else if (bmi > 30) {
    addNote("PLAN_ABW_PROTEIN_SCALING", "Protein targets use Adjusted Body Weight (ABW) for BMI > 30 to avoid excessive portions.");
  }

  const effectiveWeight =
    bmi > 30
      ? 24 * (height / 100) ** 2 + 0.35 * (weight - 24 * (height / 100) ** 2)
      : weight;

  let factor =
    trainingDays > 0
      ? input.goal === "lose"
        ? CLINICAL_CONSTANTS.PROTEIN_FACTOR_TRAINED_LOSE
        : input.goal === "maintain"
          ? 1.4
          : 1.6
      : input.goal === "lose"
        ? 1.4
        : input.goal === "muscle_gain"
          ? 1.5
          : input.goal === "gain"
            ? 1.3
            : 1;

  if (seniorMode) factor = Math.max(factor, 1.2);
  if (maternalStatus !== "none") factor = Math.max(factor, 1.4);
  if (isPregnantStatus(maternalStatus)) {
    addNote("PLAN_PREGNANCY_FOOD_SAFETY", `Pregnancy nutrition safety active: organ meats (liver) and unsafe calorie cuts are excluded, tuna is capped at <= ${CLINICAL_CONSTANTS.PREGNANCY_TUNA_MAX_WEEKLY_SERVINGS} servings/week, and pasteurized dairy with thorough cooking is advised.`);
    addNote("PLAN_PREGNANCY_MERCURY_PASTEURIZATION_NOTE", "Limit tuna to at most 2 servings per week for mercury safety, use pasteurized dairy only, and cook meats and eggs thoroughly.");
  }
  if (diseases.has("gout")) {
    factor = Math.min(factor, CLINICAL_CONSTANTS.PROTEIN_CAP_GOUT);
    addNote("PLAN_GOUT_PROTEIN_CAP", `Protein capped at ${CLINICAL_CONSTANTS.PROTEIN_CAP_GOUT} g/kg and high-purine red meats, offal, tuna, and salmon excluded for gout.`);
  }
  if (diseases.has("kidney")) {
    factor = Math.min(factor, CLINICAL_CONSTANTS.PROTEIN_CAP_KIDNEY);
    addNote("PLAN_KIDNEY_PROTEIN_CAP", `Clinician-guided kidney support: protein capped at <= ${CLINICAL_CONSTANTS.PROTEIN_CAP_KIDNEY} g/kg, sodium <= ${CLINICAL_CONSTANTS.CKD_SODIUM_LIMIT_MG} mg/day, and high-potassium/phosphorus foods filtered.`);
  }
  if (diseases.has("ibs")) {
    addNote("PLAN_IBS_EXCLUSIONS_ACTIVE", "Low-FODMAP exclusions active (high-FODMAP legumes, dairy, wheat, high-fructose fruits, cabbage, and alliums excluded for IBS comfort).");
  }
  if (diseases.has("hypertension")) {
    addNote("PLAN_HYPERTENSION_SODIUM_CEILING", `Low-sodium ceiling (<= ${CLINICAL_CONSTANTS.HYPERTENSION_SODIUM_LIMIT_MG} mg/day) and high-sodium cheese exclusions enabled for blood pressure support.`);
  }
  if (diseases.has("cholesterol")) {
    addNote("PLAN_CHOLESTEROL_SAT_FAT_CAP", `Cholesterol safety active: saturated fat capped at <= ${Math.round(CLINICAL_CONSTANTS.CHOLESTEROL_MAX_SAT_FAT_SHARE * 100)}% of daily energy and high-saturated-fat cuts excluded.`);
  }
  if (diseases.has("celiac")) {
    addNote("PLAN_CELIAC_GLUTEN_EXCLUSION", "Gluten-containing grains and breads are excluded for celiac safety.");
    addNote(EXCLUSION_CROSS_CONTACT_WARNINGS.gluten.code, EXCLUSION_CROSS_CONTACT_WARNINGS.gluten.message);
  }
  if (diseases.has("favism")) {
    addNote("PLAN_FAVISM_EXCLUSION", "Fava beans and falafel are excluded for favism (G6PD) safety.");
  }
  if (diseases.has("lactose_intolerance")) {
    addNote("PLAN_LACTOSE_EXCLUSION", "Dairy products are excluded for lactose intolerance comfort.");
  }
  if (diseases.has("anemia")) {
    addNote("PLAN_ANEMIA_IRON_BIOAVAILABILITY", "Anemia support active: prioritize iron-rich meals paired with vitamin C sources and separate black/mint tea or coffee by at least 2 hours from iron-rich meals.");
  }
  if (diseases.has("fatty_liver")) {
    addNote("PLAN_FATTY_LIVER_SUPPORT", "Fatty liver (MASLD) support active: free sugars and high-fructose sweets are restricted, saturated fat is moderated (<= 10% energy), and gradual fat loss is prioritized.");
  }
  if (diseases.has("vitamin_d_deficiency")) {
    addNote("PLAN_VITAMIN_D_SYNERGY", "Vitamin D support active: pair vitamin-D-rich foods (eggs, fatty fish when permitted, fortified dairy) with healthy fats alongside clinician-guided supplementation.");
  }

  let fatShare = diseases.has("cholesterol")
    ? CLINICAL_CONSTANTS.CHOLESTEROL_FAT_SHARE
    : diseases.has("fatty_liver")
      ? 0.28
      : CLINICAL_CONSTANTS.STANDARD_FAT_SHARE;
  const maternalProteinAddon = maternalStatus === "pregnant_t2" || maternalStatus === "pregnant"
    ? CLINICAL_CONSTANTS.PREGNANCY_T2_EXTRA_PROTEIN_G
    : maternalStatus === "pregnant_t3"
      ? CLINICAL_CONSTANTS.PREGNANCY_T3_EXTRA_PROTEIN_G
      : maternalStatus === "breastfeeding"
        ? CLINICAL_CONSTANTS.BREASTFEEDING_EXTRA_PROTEIN_G
        : 0;
  let proteinGrams = round(effectiveWeight * factor + (diseases.has("kidney") ? 0 : maternalProteinAddon));
  let fatGrams = round((energy * fatShare) / 9);
  let carbGrams = round(Math.max(0, energy - proteinGrams * 4 - fatGrams * 9) / 4);

  if (diseases.has("diabetes") || diseases.has("diabetes_t1") || diseases.has("diabetes_t2") || diseases.has("insulin_resistance") || diseases.has("pcos")) {
    const maxCarbShare = diseases.has("cholesterol") ? CLINICAL_CONSTANTS.DIABETES_CHOLESTEROL_MAX_CARB_SHARE : CLINICAL_CONSTANTS.DIABETES_MAX_CARB_SHARE;
    const minCarbGrams = isPregnantStatus(maternalStatus) ? CLINICAL_CONSTANTS.PREGNANCY_MIN_CARBS_G : 0;
    const targetCarbCap = Math.max(minCarbGrams, (energy * maxCarbShare) / 4);
    if (carbGrams > targetCarbCap) {
      carbGrams = round(targetCarbCap);
      const remaining = Math.max(0, energy - carbGrams * 4);
      const maxProtFactor = diseases.has("kidney") ? CLINICAL_CONSTANTS.PROTEIN_CAP_KIDNEY : diseases.has("gout") ? CLINICAL_CONSTANTS.PROTEIN_CAP_GOUT : 1.8;
      const minSafeProt = proteinGrams;
      const targetProtCap = effectiveWeight * maxProtFactor + (diseases.has("kidney") ? 0 : maternalProteinAddon);
      const idealProt = Math.max(minSafeProt, Math.min(targetProtCap, (remaining * 0.45) / 4));
      const maxFatShare = diseases.has("cholesterol") ? 0.30 : 0.38;
      const maxFatGrams = (energy * maxFatShare) / 9;
      proteinGrams = round(Math.min(idealProt, Math.max(minSafeProt, remaining / 4)));
      const rawFatGrams = Math.max(0, energy - carbGrams * 4 - proteinGrams * 4) / 9;
      if (rawFatGrams > maxFatGrams) {
        fatGrams = round(maxFatGrams);
        carbGrams = round(Math.max(carbGrams, (energy - proteinGrams * 4 - fatGrams * 9) / 4));
      } else {
        fatGrams = round(rawFatGrams);
      }
      addNote("PLAN_GLYCEMIC_CARB_CALIBRATION", `Carbohydrate share calibrated to ~${Math.round(maxCarbShare * 100)}% of daily energy for glycemic support.`);
    }
  }

  if (input.goal === "gain" && trainingDays === 0)
    addNote("PLAN_GAIN_WITHOUT_RESISTANCE", "Calorie surplus without resistance training does not guarantee lean mass gain.");
  if (input.goal === "muscle_gain") {
    addNote("PLAN_MUSCLE_GAIN_SURPLUS", "Muscle gain targets use a moderate surplus (<= 250 kcal) and progressive resistance training.");
    if (trainingDays === 0) {
      addNote("PLAN_MUSCLE_GAIN_EXTERNAL_TRAINING_NOTE", "Pair this high-protein nutrition plan with regular external resistance training for lean muscle growth.");
    }
  }
  if (input.activity === "sedentary" && trainingDays >= 3) {
    addNote("PLAN_SEDENTARY_WORKOUT_ENERGY_NOTE", "Sedentary daily multiplier reflects non-workout routine; 2-week weigh-ins calibrate workout expenditure from recorded trends.");
  }
  const targetWeightNum =
    input.goal !== "maintain" && input.targetWeight != null && String(input.targetWeight).trim() !== ""
      ? finite(input.targetWeight, 35, 250, "targetWeight")
      : null;
  const actualChange = round(energy - tdee);
  const maintenanceBaseline = maternalStatus === "breastfeeding" ? tdee + 400 : tdee;
  const forecastDelta = round(energy - maintenanceBaseline);
  const targetDeltaKg =
    targetWeightNum != null ? round(targetWeightNum - weight, 1) : null;
  let forecast = null;
  if (targetDeltaKg != null && input.goal !== "maintain" && !isPregnantStatus(maternalStatus)) {
    if (input.goal === "lose" && forecastDelta >= 0) {
      addNote("PLAN_FLOOR_NEEDS_ACTIVITY_FOR_DEFICIT", "Calories are held at the safe minimum floor; add gentle daily movement such as walking to create a gradual fat-loss deficit.");
      forecast = {
        target_weight_kg: targetWeightNum,
        target_delta_kg: targetDeltaKg,
        daily_energy_delta: forecastDelta,
        weekly_rate_kg: 0,
        estimated_weeks_min: 0,
        estimated_weeks_max: 0,
        basis: "Daily energy is held at the safe minimum planning floor; add gentle daily movement to establish a gradual deficit.",
      };
    } else if (Math.abs(targetDeltaKg) < 0.2 || forecastDelta === 0) {
      forecast = {
        target_weight_kg: targetWeightNum,
        target_delta_kg: targetDeltaKg,
        daily_energy_delta: forecastDelta,
        weekly_rate_kg: 0,
        estimated_weeks_min: 0,
        estimated_weeks_max: 0,
        basis: "Weight maintenance or body recomposition around current weight.",
      };
    } else {
      const weeklyKg = round((Math.abs(forecastDelta) * 7) / 7700, 2);
      const centerWeeks = Math.max(1, Math.ceil(Math.abs(targetDeltaKg) / Math.max(0.1, weeklyKg)));
      forecast = {
        target_weight_kg: targetWeightNum,
        target_delta_kg: targetDeltaKg,
        daily_energy_delta: forecastDelta,
        weekly_rate_kg: forecastDelta < 0 ? -weeklyKg : weeklyKg,
        estimated_weeks_min: Math.max(1, Math.floor(centerWeeks * 0.85)),
        estimated_weeks_max: Math.ceil(centerWeeks * 1.25),
        basis: "Initial estimate based on post-floor daily energy delta (7700 kcal/kg); refined from actual weigh-in trends.",
      };
    }
  }

  const maxProteinFactor = diseases.has("kidney")
    ? CLINICAL_CONSTANTS.PROTEIN_CAP_KIDNEY
    : diseases.has("gout")
      ? CLINICAL_CONSTANTS.PROTEIN_CAP_GOUT
      : CLINICAL_CONSTANTS.PROTEIN_MAX_STANDARD;
  const clinicianGuided = diseases.has("kidney");

  return {
    training_days: trainingDays,
    ...(input.exerciseMode || input.sports?.length ? {exercise, baseline_tdee:round(baseline)} : {}),
    training_calorie_scope:
      exercise.mode === "separate" ? "Baseline daily activity excludes workouts; estimated sports expenditure is added separately." : "Selected activity multiplier includes weekly training; workout calories are not double-counted.",
    energy,
    min_energy_floor: minEnergyFloor,
    protein: proteinGrams,
    protein_factor: factor,
    effective_weight: round(effectiveWeight, 2),
    max_protein_factor: maxProteinFactor,
    ...(clinicianGuided ? { clinician_guided: true, clinicianGuided: true } : {}),
    fat: fatGrams,
    carbs: carbGrams,
    carb_target_scope:
      "Guideline macro distribution; reference food nutrients are summed directly from verified tables.",
    bmi: round(bmi),
    ree: round(ree),
    bmrFormula,
    ...(leanBodyMassKg != null ? { leanBodyMassKg: round(leanBodyMassKg, 1) } : {}),
    tdee: round(tdee),
    activity_factor: ACTIVITY[input.activity],
    energy_change: actualChange,
    goal_pace: pace,
    senior_mode: seniorMode,
    ...(forecast ? { forecast } : {}),
    ...(maternalStatus !== "none" ? { maternal_status: maternalStatus } : {}),
    ...(diseases.size ? { medical_conditions: [...diseases] } : {}),
    notes,
    noteCodes,
    method: bmrFormula === "katch_mcardle"
      ? "Katch-McArdle 1996 lean-mass REE; activity multipliers and bounded goal offsets are deterministic product heuristics, not measured expenditure"
      : "Mifflin-St Jeor 1990; activity multipliers and bounded goal offsets are deterministic product heuristics, not measured expenditure",
    sources: [
      "https://pubmed.ncbi.nlm.nih.gov/2305711/",
      "https://pubmed.ncbi.nlm.nih.gov/28642676/",
    ],
  };
}
export function validatePreferences(p, library) {
  const diet = p.diet ?? "balanced";
  if (!Object.hasOwn(DIETS, diet))
    throw apiError("INVALID_DIET_TYPE", "Selected dietType is not supported.", { status: 400 });
  const mealsCount = Number(p.meals ?? (FIXED_DIET_MEALS[diet]?.meals || 4));
  if (
    !["low", "medium", "high"].includes(p.budget) ||
    ![2, 3, 4, 5].includes(mealsCount)
  )
    throw apiError("INVALID_BUDGET_OR_MEALS", "Invalid budget tier or daily meal count (2..5).", { status: 400 });
  const allowed = [
    "legumes",
    "eggs",
    "dairy",
    "chicken",
    "fish",
    "meat",
    "nuts",
  ];
  if (
    !Array.isArray(p.proteins) ||
    !p.proteins.length ||
    p.proteins.some((g) => !allowed.includes(g))
  )
    throw apiError("PROTEIN_SOURCE_REQUIRED", "Select at least one primary protein source.", { status: 400 });
  const excludedKeys = p.excludedKeys || [],
    excludedFoodIds = p.excludedFoodIds || [],
    excludedGroups = p.excludedGroups || [];
  if (
    !Array.isArray(excludedKeys) ||
    excludedKeys.some(
      (k) => typeof k !== "string" || !Object.hasOwn(library.ingredients, k),
    ) ||
    !Array.isArray(excludedFoodIds) ||
    excludedFoodIds.some(
      (id) => typeof id !== "string" || !id || id.length > 120,
    ) ||
    !Array.isArray(excludedGroups) ||
    excludedGroups.some((id) => !EXCLUSIONS.some((g) => g.id === String(id).toLowerCase()))
  )
    throw apiError("INVALID_EXCLUDED_INGREDIENTS", "excludedKeys or excludedGroups contains an unknown entry.", { status: 400 });
  const region = p.region ?? "egypt";
  if (!Object.hasOwn(REGIONS, region))
    throw apiError("INVALID_REGION", "region must be a supported regional catalog selection.", { status: 400 });
  const normalizedIf = diet === "intermittent_fasting"
    ? normalizeFastingPreset(p.ifPreset ?? p.fastingPreset ?? p.fasting, "16_8")
    : (p.fasting && p.fasting !== "none" ? normalizeFastingPreset(p.fasting, null) : null);
  if (diet === "intermittent_fasting" && !normalizedIf) {
    throw apiError("FASTING_WINDOW_INVALID", "Invalid fasting mode or eating window start time (eating window must fit within the same day).", { status: 400 });
  }
  const result = {
    ...p,
    diet,
    region,
    meals: mealsCount,
    ...(diet === "intermittent_fasting"
      ? {
          fasting: normalizedIf.fasting,
          ifPreset: normalizedIf.preset,
          eatingStart: p.eatingStart || "12:00",
        }
      : normalizedIf
        ? { fasting: normalizedIf.fasting, ifPreset: normalizedIf.preset }
        : {}),
    excludedKeys: [...new Set(excludedKeys)],
    excludedFoodIds: [...new Set(excludedFoodIds)],
    excludedGroups: [...new Set(excludedGroups)],
  };
  fastingTimes(result,result.meals);
  return result;
}
function buildAllowedContext(p, profile = null) {
  return {
    medBlocked: profile ? medicalContraindicatedKeys(profile) : null,
    excludedKeys: new Set(expandedKeys(p)),
    excludedFoodIds: new Set(p.excludedFoodIds || []),
    proteins: new Set(p.proteins || []),
    region: p.region ?? "egypt",
    diet: p.diet,
  };
}
function cloneTemplate(t) {
  const out = { ...t };
  if (t.regions) out.regions = [...t.regions];
  if (t.meal_slots) out.meal_slots = [...t.meal_slots];
  if (t.items) out.items = t.items.map((part) => ({ ...part }));
  if (t.component_definitions) out.component_definitions = t.component_definitions.map((c) => ({ ...c }));
  return out;
}
export function ingredientAllowed(i, p, profile = null, ctx = null) {
  if (!i) return false;
  if (ctx) {
    if (ctx.medBlocked && ctx.medBlocked.has(i.key)) return false;
    return (
      dietIngredientAllowed(i, ctx.diet) &&
      regionAllows(i, ctx.region) &&
      !ctx.excludedKeys.has(i.key) &&
      !ctx.excludedFoodIds.has(i.food_id) &&
      (!i.protein_group || ctx.proteins.has(i.protein_group))
    );
  }
  if (profile) {
    const medBlocked = medicalContraindicatedKeys(profile);
    if (medBlocked.has(i.key)) return false;
  }
  return (
    dietIngredientAllowed(i,p.diet) &&
    regionAllows(i, p.region ?? "egypt") &&
    !expandedKeys(p).includes(i.key) &&
    !p.excludedFoodIds.includes(i.food_id) &&
    (!i.protein_group || p.proteins.includes(i.protein_group))
  );
}
const tiers = { low: 1, medium: 2, high: 3 };
export function prepareTemplate(t, lib, p, profile = null, ctx = null) {
  const allowCtx = ctx || buildAllowedContext(p, profile);
  if (
    !regionAllows(t, allowCtx.region) ||
    tiers[t.budget_tier] > tiers[p.budget]
  )
    return null;
  if (t.component_definitions) {
    let candidate = t;
    if (profile?.diseases?.includes("hypertension") && t.items.some(part => part.key === "bread") && lib.ingredients.wholebread && ingredientAllowed(lib.ingredients.wholebread, p, profile, allowCtx)) {
      const replaceName = s => String(s || "").replace(/عيش بلدي/g, "خبز قمح كامل");
      candidate = {
        ...cloneTemplate(t),
        name: replaceName(t.name),
        items: t.items.map(part => part.key === "bread" ? { ...part, key: "wholebread" } : { ...part }),
        component_definitions: t.component_definitions.map(c => ({ ...c, name: replaceName(c.name) }))
      };
    }
    if (candidate.items.some(part=>!ingredientAllowed(lib.ingredients[part.key],p,profile,allowCtx))) return null;
    return candidate === t ? cloneTemplate(t) : candidate;
  }
  const items = [];
  let substituted = false;
  for (const part of t.items) {
    let i = lib.ingredients[part.key];
    if (!ingredientAllowed(i, p, profile, allowCtx)) {
      if (i.role !== "veg") return null;
      const chosen = lib.vegetable_substitutes
        .map((k) => lib.ingredients[k])
        .filter(
          (x) =>
            ingredientAllowed(x, p, profile, allowCtx) && tiers[x.budget_tier] <= tiers[p.budget],
        );
      i = chosen.find((x) => !items.some((q) => q.key === x.key)) || chosen[0];
      if (!i) return null;
      substituted = true;
    }
    const existing = items.find((q) => q.key === i.key);
    if (existing)
      existing.grams = String(
        Math.min(i.max_g, Number(existing.grams) + Number(part.grams)),
      );
    else items.push({ key: i.key, grams: part.grams });
  }
  const labels = items.map((p) => lib.ingredients[p.key].label);
  const fullName = "وجبة " + labels.join(" + ");
  const prepared = {
    ...cloneTemplate(t),
    items,
    ...(substituted
      ? {
          name: fullName.length <= 120
            ? fullName
            : "وجبة " + labels.slice(0, 2).join(" + ") + " مع باقي المكونات الموضحة",
          notes:
            t.notes +
            " استُبدل الخضار حسب اختياراتك؛ الاسم والمكونات المعروضة للبديل الفعلي.",
        }
      : {}),
  };
  if (allowCtx.region !== "egypt") return prepared;
  const local = egyptianBreadChoice(prepared, lib, { ...p, region: "egypt" }, (ing, pr) => ingredientAllowed(ing, pr, profile, pr.region === allowCtx.region ? allowCtx : null));
  return { ...local, name: egyptianMealName(local, lib), editorial_policy_version: EGYPTIAN_POLICY_VERSION };
}
// Substitution can make distinct templates identical. Preserve all supported
// meal slots when deduplicating so a valid lunch/dinner does not disappear.
function preparePool(lib, prefs, profile = null, includeRegional = true, selectionSeed = null) {
  const pool = new Map();
  const allowCtx = buildAllowedContext(prefs, profile);
  for (const template of planningTemplates(lib, prefs, includeRegional, profile)) {
    const t = prepareTemplate(template, lib, prefs, profile, allowCtx);
    if (!t) continue;
    const key = JSON.stringify(t.items.map((i) => [i.key, Number(i.grams)]).sort());
    const previous = pool.get(key);
    if (previous) previous.meal_slots = [...new Set([...previous.meal_slots, ...t.meal_slots])];
    else pool.set(key, t);
  }
  const prepared=[...pool.values()];
  if(selectionSeed==null)return prepared;
  // Filter all constraints before taking a rotating shortlist per combination
  // family. All named dishes remain eligible; alternatives expose the full pool.
  const named=prepared.filter(t=>t.model_kind!=='meal_combination'),groups=new Map();
  for(const t of prepared.filter(t=>t.model_kind==='meal_combination')){
    const key=t.selection_family+'|'+t.meal_slots.join(',');
    if(!groups.has(key))groups.set(key,[]);groups.get(key).push(t);
  }
  const rank=id=>{let n=2166136261;for(const c of String(selectionSeed)+'|'+id)n=Math.imul(n^c.charCodeAt(0),16777619);return n>>>0;};
  for(const group of groups.values())named.push(...group.sort((a,b)=>rank(a.id)-rank(b.id)||a.id.localeCompare(b.id)).slice(0,4));
  return named;
}
export function planningTemplates(lib, prefs, includeRegional = true, profile = null) {
  const region = prefs.region ?? 'egypt';
  let base;
  if (region === 'egypt') {
    base = egyptianMenus(lib);
  } else if (['gulf', 'levant', 'maghreb'].includes(region)) {
    const regMenus = regionalMenus(lib, region);
    base = [...regMenus, ...lib.templates.filter(t => regionAllows(t, region))];
  } else {
    base = lib.templates;
  }
  const strictSodium = prefs.diet === 'dash' || Boolean(profile?.diseases?.includes('hypertension') || profile?.diseases?.includes('kidney'));
  const regionalExtras = !includeRegional || strictSodium
    ? []
    : regionalFoodTemplates(lib, region).filter(t => {
        // Retire blind Cartesian combinations for Egypt; keep curated authentic Egyptian dishes only.
        if (region === 'egypt' && t.model_kind === 'meal_combination') return false;
        if (region === 'egypt' && hasCulinaryAntiPattern((t.items || []).map(i => i.key))) return false;
        return true;
      });
  if (region === 'egypt') {
    const cleanBase = base.filter(t => !hasCulinaryAntiPattern((t.items || []).map(i => i.key)));
    // Keep restrictive fallback only if clean base would starve an edge diet (e.g. strict celiac/vegan).
    base = cleanBase.length >= 25 ? cleanBase : base;
  }
  base = [...base, ...regionalExtras];
  return dietTemplates(base, lib, prefs.diet ?? 'balanced', region, profile);
}
export function applyDietMacroTargets(baseTargets, dietType = 'balanced', profile = {}) {
  const targets = { ...baseTargets };
  if (dietType === 'high_protein') {
    const weightBasis = targets.effective_weight ?? Number(profile?.weight || 75);
    const maxFactor = targets.max_protein_factor ?? CLINICAL_CONSTANTS.PROTEIN_MAX_STANDARD;
    const isActiveOrCutting = (targets.training_days || 0) > 0 || ['lose', 'muscle_gain'].includes(profile?.goal);
    const desiredHighFactor = isActiveOrCutting
      ? CLINICAL_CONSTANTS.PROTEIN_FACTOR_HIGH_PROTEIN_MAX
      : CLINICAL_CONSTANTS.PROTEIN_FACTOR_HIGH_PROTEIN_MIN;
    const energyCappedFactor = targets.energy > 0
      ? Math.max(1.4, Math.floor(((targets.energy * 0.42) / 4 / Math.max(1, weightBasis)) * 10) / 10)
      : desiredHighFactor;
    const resolvedFactor = Math.min(maxFactor, Math.max(targets.protein_factor || CLINICAL_CONSTANTS.PROTEIN_FACTOR_HIGH_PROTEIN_MIN, Math.min(desiredHighFactor, energyCappedFactor)));
    targets.protein = round(weightBasis * resolvedFactor);
    targets.protein_factor = resolvedFactor;
    targets.carbs = round(Math.max(0, targets.energy - targets.protein * 4 - targets.fat * 9) / 4);
  } else if (dietType === 'low_carb') {
    targets.carbs = 100;
    targets.fat = round(Math.max(0, targets.energy - targets.protein * 4 - 400) / 9);
    targets.carb_target_scope = 'Total carbohydrates capped at <= 130 g/day (not a ketogenic plan).';
  } else if (dietType === 'keto') {
    targets.carbs = 30;
    targets.fat = round(Math.max(0, targets.energy - targets.protein * 4 - 120) / 9);
    targets.carb_target_scope = 'Target 30 g total carbohydrates (strict ceiling <= 50 g/day; total carbs, not net carbs).';
  }
  return targets;
}
function ingredientIdentity(snapshot) {
  if (!snapshot.ingredients?.length) return null;
  return JSON.stringify([...new Set(snapshot.ingredients.map((i) => i.food_id))].sort());
}
function partsIngredientIdentity(parts, lib) {
  const ids = [];
  for (let idx = 0; idx < parts.length; idx++) {
    const g = Number(parts[idx].grams);
    if (!Number.isFinite(g) || g <= 0) continue;
    const fid = lib.ingredients[parts[idx].key]?.food_id;
    if (!ids.includes(fid)) ids.push(fid);
  }
  if (!ids.length) return null;
  return JSON.stringify(ids.sort());
}
function fastEvalParts(template, parts, lib) {
  let energy = 0, protein = 0, fat = 0, carbs = 0, fiber = 0, saturated = 0, sodium = 0, sugars = 0;
  let estSaturated = 0;
  let missE = false, missP = false, missFat = false, missC = false, missFib = false, missSat = false, missEstSat = false, missSod = false, missSug = false;
  let potMg = 0, phosMg = 0, bioPhosMg = 0, hasPot = false, hasPhos = false, tunaGrams = 0;
  let firstCarbId = null, multiCarb = false;
  for (let idx = 0; idx < parts.length; idx++) {
    const p = parts[idx];
    const g = Number(p.grams);
    if (!Number.isFinite(g) || g <= 0) continue;
    const i = lib.ingredients[p.key];
    const v = i.values;
    const f = g / 100;
    if (v.energy == null) missE = true; else energy += Number(v.energy) * f;
    if (v.protein == null) missP = true; else protein += Number(v.protein) * f;
    if (v.fat == null) missFat = true; else fat += Number(v.fat) * f;
    if (v.carbs == null) missC = true; else carbs += Number(v.carbs) * f;
    if (v.fiber == null) missFib = true; else fiber += Number(v.fiber) * f;
    if (v.saturated == null) missSat = true; else saturated += Number(v.saturated) * f;
    const estSatVal = v.saturated ?? FALLBACK_MICROS[p.key]?.saturated;
    if (estSatVal == null) missEstSat = true; else estSaturated += Number(estSatVal) * f;
    if (v.sodium == null) missSod = true; else sodium += Number(v.sodium) * f;
    if (v.sugars == null) missSug = true; else sugars += Number(v.sugars) * f;
    if (firstCarbId === null) firstCarbId = i.carb_id;
    else if (i.carb_id !== firstCarbId) multiCarb = true;
    if (p.key === "tuna") tunaGrams += g;
    const ev = i.nutrient_evidence;
    if (ev) {
      const kVal = ev["fdc:1092"]?.value != null ? Number(ev["fdc:1092"].value) : null;
      const pVal = ev["fdc:1091"]?.value != null ? Number(ev["fdc:1091"].value) : null;
      if (kVal != null && Number.isFinite(kVal)) { hasPot = true; potMg += kVal * f; }
      if (pVal != null && Number.isFinite(pVal)) {
        hasPhos = true;
        const itemPhos = pVal * f;
        phosMg += itemPhos;
        bioPhosMg += itemPhos * (ANIMAL_GROUPS.has(i.protein_group) ? 0.65 : 0.40);
      }
    }
  }
  return {
    values: {
      energy: missE ? null : energy,
      protein: missP ? null : protein,
      fat: missFat ? null : fat,
      carbs: (missC || multiCarb) ? null : carbs,
      fiber: missFib ? null : fiber,
      saturated: missSat ? null : saturated,
      sodium: (template.nutrition_confidence || missSod) ? null : sodium,
      sugars: missSug ? null : sugars,
    },
    estimated_values: { saturated: missEstSat ? null : estSaturated },
    clinical_micros: {
      potassium_mg: hasPot ? Math.round(potMg) : null,
      phosphorus_mg: hasPhos ? Math.round(phosMg) : null,
      bioavailable_phosphorus_mg: hasPhos ? Math.round(bioPhosMg) : null,
    },
    carb_ids: multiCarb ? ["__multi__"] : (firstCarbId ? [firstCarbId] : []),
    tunaGrams,
  };
}
export const MIN_MEAL_CHOICES = 3;
export function mealAvailability(prefs, lib, profile = null) {
  const p = validatePreferences(prefs, lib);
  const pool = preparePool(lib, p, profile);
  const choices = {};
  for (const slot of new Set(daySlots(p.meals, p.diet).map((s) => s.slot))) {
    choices[slot] = new Set(pool.filter((t) => t.meal_slots.includes(slot))
      .map((t) => JSON.stringify([...new Set(t.items.map((i) => lib.ingredients[i.key].food_id))].sort()))).size;
  }
  return {minimum:MIN_MEAL_CHOICES, choices, sufficient:Object.values(choices).every((n) => n >= MIN_MEAL_CHOICES)};
}
export function checkPlanFeasibility(profile, prefs, lib, seed = 'preview') {
  const p = validatePreferences(prefs, lib);
  const targets = applyDietMacroTargets(estimateNeeds(profile), p.diet, profile);
  const slots = daySlots(p.meals, p.diet);
  const hasKidney = Boolean(profile?.diseases?.includes('kidney'));
  const hasHypertension = Boolean(profile?.diseases?.includes('hypertension'));
  const hasCholesterol = Boolean(profile?.diseases?.includes('cholesterol'));
  const sodiumLimitMg = hasKidney ? CLINICAL_CONSTANTS.CKD_SODIUM_LIMIT_MG : (p.diet === 'dash' || hasHypertension) ? CLINICAL_CONSTANTS.DASH_SODIUM_LIMIT_MG : null;
  const satLimitFor = (energy) => energy * CLINICAL_CONSTANTS.CHOLESTEROL_MAX_SAT_FAT_SHARE;
  const snapSatKcal = (snap) => {
    const raw = snap?.values?.saturated ?? snap?.estimated_values?.saturated;
    return raw != null && Number.isFinite(Number(raw)) ? Number(raw) * 9 : 0;
  };
  const tryFeasible = (includeRegional) => {
    const pool = preparePool(lib, p, profile, includeRegional, seed);
    for (const slot of slots) {
      if (!pool.some((t) => t.meal_slots.includes(slot.slot))) {
        return {
          feasible: false,
          code: 'PLAN_CONSTRAINTS_UNMET',
          field: 'excludedGroups',
          message: `No eligible meals match your dietary exclusions for meal slot ${slot.slot}. Update protein sources, budget, or exclusions.`,
          stage: 'NO_ELIGIBLE_MEAL_FOR_SLOT'
        };
      }
    }
    const fitted = new Map();
    const getOrFit = (template, desiredE, desiredP, key) => {
      let entry = fitted.get(key);
      if (!entry) {
        const parts = fitMealParts(template, desiredE, desiredP, lib, fitOpts);
        entry = { parts, evalFast: fastEvalParts(template, parts, lib), snapshot: null };
        fitted.set(key, entry);
      }
      return entry;
    };
    const meals = [];
    const hasGlycemic = Array.isArray(profile?.diseases) && profile.diseases.some(d => ['diabetes', 'diabetes_t1', 'diabetes_t2', 'insulin_resistance', 'pcos'].includes(d));
    const fitOpts = {
      capProtein: Boolean(profile?.diseases?.includes('kidney') || profile?.diseases?.includes('gout')),
      reduceCarbs: Boolean(hasGlycemic && !['keto', 'low_carb'].includes(p.diet))
    };
    for (const slot of slots) {
      const desired = targets.energy * slot.share;
      const protein = targets.protein * slot.share;
      const slotPool = egyptianSlotPool(pool, p.region, slot.slot);
      const usedSod = sodiumLimitMg != null ? meals.reduce((s, m) => s + Number(m.snapshot.values.sodium || 0), 0) : 0;
      const usedSat = hasCholesterol ? meals.reduce((s, m) => s + snapSatKcal(m.snapshot), 0) : 0;
      const usedCarbs = (p.diet === 'keto' || p.diet === 'low_carb') ? meals.reduce((s, m) => s + Number(m.snapshot.values.carbs || 0), 0) : 0;
      const remainingSlots = Math.max(0, slots.length - meals.length - 1);
      const reserveCarbs = remainingSlots * (p.diet === 'keto' ? 6 : 15);
      const maxDietCarbs = p.diet === 'keto' ? 50 : 130;
      const candidates = slotPool.map((t) => {
        const key = t.id + '|' + Math.round(desired) + '|' + Math.round(protein) + (fitOpts.capProtein ? '|cap' : '') + (fitOpts.reduceCarbs ? '|rc' : '');
        const entry = getOrFit(t, desired, protein, key);
        const fast = entry.evalFast;
        const v = fast.values;
        const carbCap = targets.carbs * slot.share;
        const glycemicPenalty = fitOpts.reduceCarbs && v.carbs != null
          ? Math.max(0, Number(v.carbs) - carbCap * 1.1) / Math.max(10, carbCap) * 2.5
          : 0;
        const renalPenalty = fitOpts.capProtein && v.protein != null
          ? Math.max(0, Number(v.protein) - protein * 1.12) / Math.max(10, protein) * 2.5
          : 0;
        const satPenalty = hasCholesterol
          ? Math.max(0, snapSatKcal(fast) - satLimitFor(desired)) / Math.max(10, satLimitFor(desired)) * 3.0
          : 0;
        const score = (Math.abs(Number(v.energy) - desired) / desired) * 5 + (Math.abs(protein - Number(v.protein)) / Math.max(1, protein)) * 1.5 + glycemicPenalty + renalPenalty + satPenalty;
        return { t, entry, fast, score };
      }).filter((a) => {
        if (sodiumLimitMg != null) {
          const sod = a.fast.values.sodium;
          return sod != null && (usedSod + Number(sod) <= sodiumLimitMg) && Number(sod) <= sodiumLimitMg * slot.share * 1.35;
        }
        if (hasCholesterol) {
          if (usedSat + snapSatKcal(a.fast) > satLimitFor(targets.energy) + 0.5) return false;
        }
        if (p.diet === 'keto' || p.diet === 'low_carb') {
          return usedCarbs + Number(a.fast.values.carbs || 0) <= maxDietCarbs - reserveCarbs;
        }
        return true;
      }).sort((a, b) => a.score - b.score || a.t.id.localeCompare(b.t.id));
      if (!candidates.length) {
        return {
          feasible: false,
          code: 'PLAN_CONSTRAINTS_UNMET',
          field: 'excludedGroups',
          message: `No eligible meal satisfies diet rules for meal slot ${slot.slot} under current preferences.`,
          stage: 'NO_CANDIDATE_WITHIN_DIET_LIMITS'
        };
      }
      const bestCand = candidates[0];
      const bestSnapshot = bestCand.entry.snapshot || (bestCand.entry.snapshot = snapshotTemplate(bestCand.t, bestCand.entry.parts, lib));
      meals.push({ slot: slot.slot, target_energy: round(desired), target_protein: round(protein), snapshot: copy(bestSnapshot) });
    }
    const mains = meals.filter(m => m.slot !== 'snack');
    if (mains.length) {
      for (let pass = 0; pass < 3; pass++) {
        const curSummary = sumSnapshots(meals.map(m => m.snapshot));
        const curSum = curSummary.values;
        const gap = targets.energy - Number(curSum.energy);
        const pGap = Math.max(0, targets.protein - Number(curSum.protein));
        if (Math.abs(gap) < targets.energy * 0.02 && pGap < 4) break;
        for (const m of mains) {
          const template = pool.find(t => t.id === m.snapshot.template_id);
          if (!template) continue;
          const nextE = Math.max(1, Number(m.snapshot.values.energy) + gap / mains.length);
          const nextP = Math.max(m.target_protein, Number(m.snapshot.values.protein) + pGap / mains.length);
          const nextParts = fitMealParts(template, nextE, nextP, lib, fitOpts);
          const next = snapshotTemplate(template, nextParts, lib);
          const nextSnaps = meals.map(x => x === m ? next : x.snapshot);
          const nextSummary = sumSnapshots(nextSnaps);
          const dashOk = sodiumLimitMg == null || (nextSummary.values.sodium != null && Number(nextSummary.values.sodium) <= sodiumLimitMg);
          const cholOk = !hasCholesterol || nextSnaps.reduce((s, sn) => s + snapSatKcal(sn), 0) <= satLimitFor(Number(nextSummary.values.energy || targets.energy)) + 0.5;
          const carbOk = !['keto', 'low_carb'].includes(p.diet) || Number(nextSummary.values.carbs ?? 0) <= (p.diet === 'keto' ? 50 : 130);
          if (nutritionObjective(nextSummary, targets) < nutritionObjective(sumSnapshots(meals.map(x => x.snapshot)), targets) && dashOk && cholOk && carbOk) {
            m.snapshot = next;
          }
        }
      }
    }
    for (let repair = 0; repair < meals.length * 2 && nutritionQualityIssues(sumSnapshots(meals.map(m => m.snapshot)), targets).length > 0; repair++) {
      const currentSummary = sumSnapshots(meals.map(m => m.snapshot));
      let best = null, current = repairObjective(currentSummary, targets);
      const gap = Math.max(0, targets.protein - Number(currentSummary.values.protein));
      for (const meal of meals) {
        let baseE = 0, baseP = 0, baseC = 0, baseCNull = false, baseCarbId = null, baseMultiCarb = false;
        let baseSod = 0, baseSodNull = false;
        for (const m of meals) {
          if (m === meal) continue;
          const sv = m.snapshot.values;
          baseE += Number(sv.energy || 0);
          baseP += Number(sv.protein || 0);
          if (sv.carbs == null) baseCNull = true; else baseC += Number(sv.carbs);
          for (const cid of m.snapshot.carb_ids || []) {
            if (baseCarbId === null) baseCarbId = cid;
            else if (cid !== baseCarbId) baseMultiCarb = true;
          }
          if (sv.sodium == null) baseSodNull = true; else baseSod += Number(sv.sodium);
        }
        const desiredEnergy = Math.max(1, targets.energy - Number(currentSummary.values.energy) + Number(meal.snapshot.values.energy));
        const desiredProtein = meal.target_protein + gap / Math.max(1, meals.length - 1);
        for (const template of pool) {
          if (!template.meal_slots.includes(meal.slot)) continue;
          const key = template.id + '|p|' + Math.round(desiredEnergy) + '|' + Math.round(desiredProtein) + (fitOpts.capProtein ? '|cap' : '');
          const entry = getOrFit(template, desiredEnergy, desiredProtein, key);
          const fv = entry.evalFast.values;
          if (sodiumLimitMg != null && (baseSodNull || fv.sodium == null || baseSod + fv.sodium > sodiumLimitMg + 0.5)) continue;
          const candMultiCarb = baseMultiCarb || entry.evalFast.carb_ids.length > 1 || (baseCarbId != null && entry.evalFast.carb_ids.length === 1 && entry.evalFast.carb_ids[0] !== baseCarbId);
          const candCarbs = (baseCNull || fv.carbs == null || candMultiCarb) ? null : baseC + fv.carbs;
          if ((p.diet === 'keto' || p.diet === 'low_carb') && (candCarbs == null || candCarbs > (p.diet === 'keto' ? 50.5 : 130.5))) continue;
          const fastScore = repairObjective({ values: { energy: baseE + (fv.energy || 0), protein: baseP + (fv.protein || 0), carbs: candCarbs } }, targets);
          if (fastScore >= current + 1e-4) continue;
          const snapshot = entry.snapshot || (entry.snapshot = snapshotTemplate(template, entry.parts, lib));
          const snapshots = meals.map(m => m === meal ? snapshot : m.snapshot);
          try { assertDietDay(snapshots, p.diet, targets, profile); } catch { continue; }
          const score = repairObjective(sumSnapshots(snapshots), targets);
          if (score < current) { best = { meal, snapshot }; current = score; }
        }
      }
      if (!best) break;
      best.meal.snapshot = copy(best.snapshot);
    }
    try {
      assertDietDay(meals.map(m => m.snapshot), p.diet, targets, profile);
    } catch (err) {
      return {
        feasible: false,
        code: err?.code || 'PLAN_CONSTRAINTS_UNMET',
        field: 'excludedGroups',
        message: err?.message || 'Dietary constraints cannot be satisfied with current exclusions.',
        stage: 'ASSERT_DIET_DAY_FAILED'
      };
    }
    const summary = sumSnapshots(meals.map(m => m.snapshot));
    if (nutritionQualityIssues(summary, targets).length > 0) {
      return {
        feasible: false,
        code: 'PLAN_CONSTRAINTS_UNMET',
        field: 'excludedGroups',
        message: 'Meal search could not meet daily calorie and protein tolerances under your current dietary exclusions.',
        stage: 'NUTRIENT_TARGETS_UNMET'
      };
    }
    return { feasible: true };
  };
  const primary = tryFeasible(true);
  if (primary.feasible) return primary;
  const fallback = tryFeasible(false);
  return fallback.feasible ? fallback : primary;
}
export function blockedExclusionSlots(before, after, lib) {
  const previous = mealAvailability(before, lib), next = mealAvailability(after, lib);
  return Object.keys(next.choices).filter((slot) => next.choices[slot] < MIN_MEAL_CHOICES && next.choices[slot] < previous.choices[slot]);
}
function totalsForParts(parts, lib) {
  const activeParts = parts.filter((p) => Number(p.grams) > 0);
  const items = activeParts.map((p) => {
    const i = lib.ingredients[p.key];
    return {
      grams: p.grams,
      values: i.values,
      factors: UNIT_FACTORS,
    };
  });
  const result = aggregate(items, METRICS);
  const fallbackMetricsNeeded = [];
  for (let mi = 0; mi < FALLBACK_METRIC_KEYS.length; mi++) {
    const k = FALLBACK_METRIC_KEYS[mi];
    for (let pi = 0; pi < activeParts.length; pi++) {
      const key = activeParts[pi].key;
      if (lib.ingredients[key].values[k] == null && FALLBACK_MICROS[key]?.[k] != null) {
        fallbackMetricsNeeded.push(k);
        break;
      }
    }
  }
  const values = {};
  const estimated_values = {};
  for (let mi = 0; mi < METRICS.length; mi++) {
    const k = METRICS[mi];
    const totalVal = result.nutrients[k].total;
    values[k] = totalVal;
    estimated_values[k] = totalVal;
  }
  if (fallbackMetricsNeeded.length > 0) {
    const estItems = activeParts.map((p) => {
      const i = lib.ingredients[p.key];
      const fb = FALLBACK_MICROS[p.key];
      if (!fb) return { grams: p.grams, values: i.values, factors: UNIT_FACTORS };
      return {
        grams: p.grams,
        values: {
          ...i.values,
          fiber: i.values.fiber ?? fb.fiber ?? null,
          saturated: i.values.saturated ?? fb.saturated ?? null,
          sodium: i.values.sodium ?? fb.sodium ?? null,
          sugars: i.values.sugars ?? fb.sugars ?? null,
        },
        factors: UNIT_FACTORS,
      };
    });
    const estResult = aggregate(estItems, fallbackMetricsNeeded);
    for (let mi = 0; mi < fallbackMetricsNeeded.length; mi++) {
      const k = fallbackMetricsNeeded[mi];
      estimated_values[k] = estResult.nutrients[k].total;
    }
  }
  const carbIds = [
    ...new Set(activeParts.map((p) => lib.ingredients[p.key].carb_id)),
  ];
  if (carbIds.length > 1) values.carbs = null;
  let potMg = 0, phosMg = 0, bioPhosMg = 0, ironMg = 0;
  let hasPot = false, hasPhos = false, hasIron = false;
  for (const p of activeParts) {
    const ing = lib.ingredients[p.key];
    const g = Number(p.grams) || 0;
    const ev = ing?.nutrient_evidence || {};
    const kVal = ev["fdc:1092"]?.value != null ? Number(ev["fdc:1092"].value) : null;
    const pVal = ev["fdc:1091"]?.value != null ? Number(ev["fdc:1091"].value) : null;
    const feVal = ev["fdc:1089"]?.value != null ? Number(ev["fdc:1089"].value) : null;
    if (kVal != null && Number.isFinite(kVal)) { hasPot = true; potMg += (kVal * g) / 100; }
    if (pVal != null && Number.isFinite(pVal)) {
      hasPhos = true;
      const itemPhos = (pVal * g) / 100;
      phosMg += itemPhos;
      // KDIGO 2024 phosphorus bioavailability: animal ~65% vs plant ~40%
      const absorb = ANIMAL_GROUPS.has(ing?.protein_group) ? 0.65 : 0.40;
      bioPhosMg += itemPhos * absorb;
    }
    if (feVal != null && Number.isFinite(feVal)) { hasIron = true; ironMg += (feVal * g) / 100; }
  }
  const clinical_micros = {
    potassium_mg: hasPot ? Math.round(potMg) : null,
    phosphorus_mg: hasPhos ? Math.round(phosMg) : null,
    bioavailable_phosphorus_mg: hasPhos ? Math.round(bioPhosMg) : null,
    iron_mg: hasIron ? round(ironMg, 1) : null,
  };
  return {
    values,
    estimated_values,
    clinical_micros,
    carb_ids: carbIds,
    fruit_veg_g: activeParts
      .filter((p) => ["veg", "fruit"].includes(lib.ingredients[p.key].role))
      .reduce((s, p) => s + Number(p.grams), 0),
  };
}
export function snapshotTemplate(template, parts, lib) {
  const mergedParts = [];
  const prepIdx = new Map();
  for (const p of parts) {
    const g = Number(p.grams);
    if (!Number.isFinite(g) || g <= 0) continue;
    const i = lib.ingredients[p.key];
    const isPrep = resolveComponentRole(i) === 'cooking_prep';
    if (isPrep && prepIdx.has(p.key)) {
      const idx = prepIdx.get(p.key);
      const nextG = Number((Number(mergedParts[idx].grams) + g).toFixed(6));
      mergedParts[idx] = { ...mergedParts[idx], grams: String(nextG) };
    } else {
      if (isPrep) prepIdx.set(p.key, mergedParts.length);
      mergedParts.push(p);
    }
  }
  const totals = totalsForParts(mergedParts, lib);
  const result = {
    template_id: template.id,
    name: template.name,
    budget_tier: template.budget_tier,
    regions: copy(template.regions || []),
    quality: template.quality || "planned_assembly_from_reference_ingredients",
    ...(template.nutrition_confidence ? {is_approximate:true,nutrition_confidence:template.nutrition_confidence,model_kind:template.model_kind,review_status:template.review_status,source_url:template.source_url,country:template.country} : {}),
    data_version: lib.data_version,
    engine_version: ENGINE_VERSION,
    ...(template.editorial_policy_version ? { editorial_policy_version: template.editorial_policy_version } : {}),
    notes: template.notes,
    carb_ids: totals.carb_ids,
    values: template.nutrition_confidence ? {...totals.values,sodium:null} : totals.values,
    estimated_values: totals.estimated_values,
    clinical_micros: totals.clinical_micros,
    fruit_veg_g: totals.fruit_veg_g,
    ingredients: mergedParts.map((p) => {
      const i = lib.ingredients[p.key];
      const compDef = p.component_id && Array.isArray(template.component_definitions)
        ? template.component_definitions.find(c => c.id === p.component_id)
        : null;
      const household = resolveEgyptianHouseholdMeasure(p.key, p.grams);
      return {
        key: p.key,
        ...(p.component_id ? {component_id:p.component_id} : {}),
        component_role: resolveComponentRole(i, compDef?.role || null),
        swappable: isSwappableComponent(i, p.grams),
        ...(household ? { household_unit_key: household.unitKey, household_unit_count: household.unitCount } : {}),
        food_id: i.food_id,
        name: i.label,
        name_en: i.source_name || i.english || i.key,
        grams: p.grams,
        state: i.state,
        role: i.role,
        values_per_100g: i.values,
        carb_id: i.carb_id,
        energy_id: i.energy_id,
        source: i.source,
        source_name: i.source_name,
        source_external_id: i.source_external_id,
        reference: i.reference,
        portions: i.portions,
        notes: i.notes,
      };
    }),
  };
  if (template.component_definitions) {
    result.components = template.component_definitions.map(c=>{
      const selected=parts.filter(p=>p.component_id===c.id&&Number(p.grams)>0);
      if(!selected.length)return null;
      const child=snapshotTemplate({id:null,name:c.name,regions:template.regions,budget_tier:template.budget_tier,notes:template.notes,...(template.nutrition_confidence?{quality:template.quality,nutrition_confidence:template.nutrition_confidence,model_kind:template.model_kind,review_status:template.review_status,source_url:template.source_url,country:template.country}:{})},selected,lib);
      return {...child,component_role:c.role};
    }).filter(Boolean);
  }
  return result;
}
export function fitMealParts(t, desiredEnergy, desiredProtein, lib, options = {}) {
  const capProtein = Boolean(options?.capProtein);
  const reduceCarbs = Boolean(options?.reduceCarbs);
  const isKeto = Boolean(t.id && String(t.id).startsWith("keto-"));
  const isPart = Boolean(t.id && String(t.id).startsWith("part-"));
  const isMainMeal = !isPart && (!t.meal_slots || t.meal_slots.some(s => s === "breakfast" || s === "lunch" || s === "dinner"));
  const items = t.items;
  const len = items.length;
  let baseEnergy = 0;
  for (let idx = 0; idx < len; idx++) {
    const p = items[idx];
    baseEnergy += Number(lib.ingredients[p.key].values.energy) * (Number(p.grams) / 100);
  }
  const scale = clamp(desiredEnergy / Math.max(1, baseEnergy), 0.65, 2.2);
  const nArr = new Array(len);
  const parts = new Array(len);
  const protIndices = [];
  const protIndicesOrig = [];
  const energyIndices = [];
  for (let idx = 0; idx < len; idx++) {
    const p = items[idx];
    const i = lib.ingredients[p.key];
    const baseMin = Math.max(i.min_g, p.min_g || 0);
    const lo = (!capProtein && isMainMeal && i.role === "protein" && (i.protein_group === "chicken" || i.protein_group === "meat" || i.protein_group === "fish") && desiredProtein >= 22)
      ? Math.max(baseMin, Math.min(Number(p.grams) || 120, desiredEnergy >= 750 ? 140 : 110))
      : baseMin;
    const hi = (p.key === "olive" && !isKeto && p.max_g == null)
      ? (desiredEnergy > 850 ? 22 : 12)
      : (p.max_g ?? i.max_g);
    const g = Math.round(clamp(Number(p.grams) * scale, lo, hi));
    const ePer100 = Number(i.values.energy);
    const pPer100 = Number(i.values.protein);
    nArr[idx] = { g, lo, hi, ePer100, pPer100, eRate: ePer100 / 100, pRate: pPer100 / 100, role: i.role };
    parts[idx] = { ...p, grams: String(g) };
    if (i.role === "protein") {
      protIndices.push(idx);
      protIndicesOrig.push(idx);
    }
    if (isKeto
      ? (i.role === "fat" || i.role === "protein" || i.role === "veg")
      : (i.role === "carb" || i.role === "fat" || i.role === "fruit" || i.role === "protein")) {
      energyIndices.push(idx);
    }
  }
  if (protIndices.length > 1) {
    protIndices.sort((a, b) =>
      nArr[b].pPer100 / Math.max(1, nArr[b].ePer100) -
      nArr[a].pPer100 / Math.max(1, nArr[a].ePer100)
    );
  }
  const roleOrderPos = isKeto
    ? { fat: 0, protein: 1, veg: 2 }
    : reduceCarbs
      ? { fat: 0, protein: 1, carb: 2, fruit: 3 }
      : { carb: 0, fruit: 1, fat: 2, protein: 3 };
  const roleOrderNeg = isKeto
    ? { fat: 0, protein: 1, veg: 2 }
    : { carb: 0, fruit: 1, fat: 2, protein: 3 };
  const energyPos = energyIndices.length > 1 ? [...energyIndices].sort((a, b) => roleOrderPos[nArr[a].role] - roleOrderPos[nArr[b].role]) : energyIndices;
  const energyNeg = (reduceCarbs && !isKeto && energyIndices.length > 1) ? [...energyIndices].sort((a, b) => roleOrderNeg[nArr[a].role] - roleOrderNeg[nArr[b].role]) : energyPos;

  const calcProt = () => {
    let total = 0;
    for (let idx = 0; idx < len; idx++) total += (nArr[idx].pPer100 * nArr[idx].g) / 100;
    return total;
  };
  const calcEnergyAndProt = () => {
    let energy = 0, protein = 0;
    for (let idx = 0; idx < len; idx++) {
      const m = nArr[idx];
      const f = m.g / 100;
      energy += m.ePer100 * f;
      protein += m.pPer100 * f;
    }
    return { energy, protein };
  };
  const trimThreshold = capProtein ? 1.04 : 1.15;

  for (let iteration = 0; iteration < 6; iteration++) {
    const effP = calcProt();
    if (desiredProtein - effP > 2) {
      for (let pi = 0; pi < protIndices.length; pi++) {
        const m = nArr[protIndices[pi]];
        if (m.pRate <= 0) continue;
        const need = Math.max(0, desiredProtein - calcProt());
        m.g = Math.round(clamp(m.g + need / m.pRate, m.lo, m.hi));
        if (need < 2) break;
      }
    }
    let v = calcEnergyAndProt();
    if (v.protein > desiredProtein * trimThreshold) {
      for (let pi = 0; pi < protIndicesOrig.length; pi++) {
        const m = nArr[protIndicesOrig[pi]];
        if (m.pRate > 0) {
          m.g = Math.round(clamp(m.g - (calcEnergyAndProt().protein - desiredProtein) / m.pRate, m.lo, m.hi));
        }
      }
    }
    v = calcEnergyAndProt();
    let difference = desiredEnergy - v.energy;
    const skipCapProt = capProtein && difference > 0 && calcProt() >= desiredProtein;
    const eCands = difference > 0 ? energyPos : energyNeg;
    for (let ci = 0; ci < eCands.length; ci++) {
      if (Math.abs(difference) < 8) break;
      const m = nArr[eCands[ci]];
      if (skipCapProt && m.role === "protein") continue;
      if (!m.eRate) continue;
      if (m.role === "protein" && difference < 0) continue;
      const old = m.g;
      const next = Math.round(clamp(old + difference / m.eRate, m.lo, m.hi));
      m.g = next;
      difference -= m.eRate * (next - old);
    }
  }
  for (let idx = 0; idx < len; idx++) parts[idx].grams = String(nArr[idx].g);
  return (t.component_definitions || t.practical_portions) ? practicalParts(parts, lib) : parts;
}
export function fitMeal(t, desiredEnergy, desiredProtein, lib, options = {}) {
  return snapshotTemplate(t, fitMealParts(t, desiredEnergy, desiredProtein, lib, options), lib);
}
export function sumSnapshots(meals) {
  const snaps = meals.filter(Boolean),
    values = {};
  if (!snaps.length)
    return {
      values: Object.fromEntries(METRICS.map((k) => [k, "0"])),
      carb_ids: [],
      fruit_veg_g: 0,
      count: 0,
    };
  const refs = snaps.map((m) => ({ scale: "1", values: m.values }));
  const result = referenceTotals(refs, METRICS);
  for (const k of METRICS) values[k] = result.nutrients[k].total;
  const carbIds = [...new Set(snaps.flatMap((m) => m.carb_ids || []))];
  if (carbIds.length > 1) values.carbs = null;
  const metricDefinitions = {};
  for (const k of ["fiber", "sugars"]) {
    const definitions = [
      ...new Set(
        snaps
          .filter((m) => m.values[k] != null)
          .map((m) => m.metric_definitions?.[k] || "fdc:" + k),
      ),
    ];
    metricDefinitions[k] = definitions.length === 1 ? definitions[0] : null;
    if (definitions.length > 1) values[k] = null;
  }
  const hasMicro = (k) => snaps.some((m) => m.clinical_micros?.[k] != null);
  const sumMicro = (k, digits = 0) => {
    if (!hasMicro(k)) return null;
    const tot = snaps.reduce((s, m) => s + Number(m.clinical_micros?.[k] || 0), 0);
    return digits > 0 ? round(tot, digits) : Math.round(tot);
  };
  return {
    values,
    clinical_micros: {
      potassium_mg: sumMicro("potassium_mg"),
      phosphorus_mg: sumMicro("phosphorus_mg"),
      bioavailable_phosphorus_mg: sumMicro("bioavailable_phosphorus_mg"),
      iron_mg: sumMicro("iron_mg", 1),
    },
    carb_ids: carbIds,
    metric_definitions: metricDefinitions,
    fruit_veg_g: round(
      snaps.reduce((s, m) => s + Number(m.fruit_veg_g || 0), 0),
    ),
    count: snaps.length,
  };
}
export function daySlots(meals, diet = "balanced") {
  if (diet === "intermittent_fasting" && meals === 3)
    return [
      { id: "breakfast", slot: "breakfast", share: 0.4 },
      { id: "snack", slot: "snack", share: 0.15 },
      { id: "lunch", slot: "lunch", share: 0.45 },
    ];
  if (meals === 2)
    return [
      { id: "breakfast", slot: "breakfast", share: 0.45 },
      { id: "lunch", slot: "lunch", share: 0.55 },
    ];
  if (meals === 3)
    return [
      { id: "breakfast", slot: "breakfast", share: 0.3 },
      { id: "lunch", slot: "lunch", share: 0.4 },
      { id: "dinner", slot: "dinner", share: 0.3 },
    ];
  if (meals === 5)
    return [
      { id: "breakfast", slot: "breakfast", share: 0.25 },
      { id: "snack1", slot: "snack", share: 0.1 },
      { id: "lunch", slot: "lunch", share: 0.3 },
      { id: "dinner", slot: "dinner", share: 0.25 },
      { id: "snack2", slot: "snack", share: 0.1 },
    ];
  return [
    { id: "breakfast", slot: "breakfast", share: 0.25 },
    { id: "lunch", slot: "lunch", share: 0.35 },
    { id: "dinner", slot: "dinner", share: 0.25 },
    { id: "snack", slot: "snack", share: 0.15 },
  ];
}
function noise(seed, text) {
  let h = 2166136261;
  for (const c of String(seed) + text) {
    h ^= c.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967295;
}
export function validDate(date) {
  const d = new Date(date + "T12:00:00Z");
  if (
    typeof date !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    !Number.isFinite(d.getTime()) ||
    d.toISOString().slice(0, 10) !== date
  )
    throw apiError("INVALID_DATE", "Invalid calendar date format; expected YYYY-MM-DD.", {
      status: 400,
      params: { field: "date" },
    });
  return date;
}
export function addDays(date, offset) {
  validDate(date);
  const d = new Date(date + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}
function planCoverageError(stage,message){
 return apiError('PLAN_CONSTRAINTS_UNMET',message,{status:400,params:{stage},retryable:false,fieldErrors:[{field:'preferences',code:stage,message}]});
}
export function makeWeek(profile, prefs, lib, startDate, seed = "1", acceptedEnergy = null) {
  let lastError, bestPlan = null, bestScore = Infinity;
  for(let attempt=0;attempt<4;attempt++){
    try{
      const plan=buildWeek(profile,prefs,lib,startDate,attempt?String(seed)+':restart:'+attempt:seed,acceptedEnergy);
      plan.id='plan-'+String(seed);
      // A larger catalog can change greedy choices. Spend the existing bounded
      // restart budget on quality too; retain the best valid week if no tighter fit exists.
      const score=plan.days.reduce((sum,day)=>sum+repairObjective(day.summary,day.targets),0);
      if(score<bestScore){bestPlan=plan;bestScore=score;}
      if(plan.days.every(day=>!needsNutritionImprovement(day.summary,day.targets)))return plan;
    }catch(error){
      const stage=error.fieldErrors?.[0]?.code;
      if(error.code!=='PLAN_CONSTRAINTS_UNMET'||!['NUTRIENT_TARGETS_UNMET','NO_CANDIDATE_WITHIN_DIET_LIMITS'].includes(stage))throw error;
      lastError=error;
    }
  }
  // Keep the established regional library as a fallback when new serving models
  // make a constrained vegan/low-budget search settle at a weaker local optimum.
  // This never relaxes exclusions or accepts a failed week.
  for(let attempt=0;attempt<2;attempt++){
    try{
      const plan=buildWeek(profile,prefs,lib,startDate,attempt?String(seed)+':restart:'+attempt:seed,acceptedEnergy,false);
      plan.id='plan-'+String(seed);
      if(plan.days.every(day=>!needsNutritionImprovement(day.summary,day.targets)))return plan;
      const score=plan.days.reduce((sum,day)=>sum+repairObjective(day.summary,day.targets),0);
      if(score<bestScore){bestPlan=plan;bestScore=score;}
    }catch(error){
      if(error.code!=='PLAN_CONSTRAINTS_UNMET')throw error;
      lastError=error;
    }
  }
  if(bestPlan)return bestPlan;
  throw lastError;
}
function buildWeek(profile, prefs, lib, startDate, seed, acceptedEnergy, includeRegional = true) {
  let targets = estimateNeeds(profile);
  const p = validatePreferences(prefs, lib),
    slots = daySlots(p.meals, p.diet);
  // Internal renewal target: fit source portions to the accepted energy while
  // preserving protein, instead of scaling a newly generated higher-energy week.
  if(acceptedEnergy!=null){
    const before=targets.energy;
    targets.energy=finite(acceptedEnergy,minSafeEnergyFloor(profile),CLINICAL_CONSTANTS.MAX_ENERGY_CEILING,'adjustedEnergy');
    targets.fat=round(targets.fat*targets.energy/before);
    targets.carbs=round(Math.max(0,targets.energy-targets.protein*4-targets.fat*9)/4);
    targets.energy_change=round(targets.energy-targets.tdee);
    if(targets.forecast){
      const f=targets.forecast,weekly=round(Math.abs(targets.energy_change)*7/7700,2);
      const center=weekly&&Math.abs(f.target_delta_kg)>=.2?Math.max(1,Math.ceil(Math.abs(f.target_delta_kg)/Math.max(.1,weekly))):0;
      targets.forecast={...f,daily_energy_delta:targets.energy_change,weekly_rate_kg:targets.energy_change<0?-weekly:weekly,estimated_weeks_min:center?Math.max(1,Math.floor(center*.85)):0,estimated_weeks_max:Math.ceil(center*1.25)};
    }
  }
  if(p.diet==='keto'){
    if(profile.ketoAcknowledged!==true || isDietUnsafeForProfile('keto', profile))throw apiError('KETO_REQUIRES_CONFIRMATION','Keto diet requires explicit acknowledgment and is blocked with contraindicated medical conditions.',{status:400});
  }
  targets = applyDietMacroTargets(targets, p.diet, profile);
  if((p.excludedGroups||[]).includes('gluten') && !(targets.noteCodes||[]).includes(EXCLUSION_CROSS_CONTACT_WARNINGS.gluten.code)){
    targets.notes=[...(targets.notes||[]),EXCLUSION_CROSS_CONTACT_WARNINGS.gluten.message];
    targets.noteCodes=[...(targets.noteCodes||[]),EXCLUSION_CROSS_CONTACT_WARNINGS.gluten.code];
  }
  if((p.fasting&&p.fasting!=='none')||p.diet==='intermittent_fasting'){
    if(isDietUnsafeForProfile('intermittent_fasting', profile)||(p.diet!=='intermittent_fasting'&&profile.fastingAcknowledged!==true))throw apiError('FASTING_REQUIRES_CONFIRMATION','Intermittent fasting requires explicit acknowledgment and is blocked with contraindicated conditions.',{status:400});
  }
  const schedule=fastingTimes(p,slots.length);
  validDate(startDate);
  validDate(addDays(startDate, 6));
  const pool = preparePool(lib, p, profile, includeRegional, seed),
    counts = new Map(),
    templateCounts = new Map(),
    previousSlotFamily = new Map(),
    proteinCounts = new Map(),
    days = [],
    warnings = [],
    fitted = new Map();
  for (const slot of slots)
    if (!pool.some((t) => t.meal_slots.includes(slot.slot)))
      throw planCoverageError('NO_ELIGIBLE_MEAL_FOR_SLOT',
        `No eligible meals match your dietary exclusions for meal slot ${slot.slot}. Update protein sources, budget, or exclusions; your current choices were not modified.`,
      );

  const workoutDayIndices = new Set(
    Array.isArray(profile.workoutDays)
      ? profile.workoutDays
      : Array.from({ length: Math.min(7, targets.training_days || 0) }, (_, i) => Math.min(6, i * 2)),
  );

  const hasGlycemic = Array.isArray(profile?.diseases) && profile.diseases.some(d => ['diabetes', 'diabetes_t1', 'diabetes_t2', 'insulin_resistance', 'pcos'].includes(d));
  const hasKidney = Boolean(profile?.diseases?.includes('kidney'));
  const hasHypertension = Boolean(profile?.diseases?.includes('hypertension'));
  const hasCholesterol = Boolean(profile?.diseases?.includes('cholesterol'));
  const hasFattyLiver = Boolean(profile?.diseases?.includes('fatty_liver'));
  const isPregnant = isPregnantStatus(profile?.maternalStatus);
  const sodiumLimitMg = hasKidney ? CLINICAL_CONSTANTS.CKD_SODIUM_LIMIT_MG : (p.diet === 'dash' || hasHypertension) ? CLINICAL_CONSTANTS.DASH_SODIUM_LIMIT_MG : null;
  const satLimitFor = (energy) => energy * CLINICAL_CONSTANTS.CHOLESTEROL_MAX_SAT_FAT_SHARE;
  const snapSatKcal = (snap) => {
    const raw = snap?.values?.saturated ?? snap?.estimated_values?.saturated;
    return raw != null && Number.isFinite(Number(raw)) ? Number(raw) * 9 : 0;
  };
  const carbCyclingEnabled = Boolean(
    (profile?.carbCycling === true || p?.carbCycling === true) &&
    (targets.training_days || 0) > 0 &&
    (targets.training_days || 0) < 7 &&
    !['keto', 'low_carb'].includes(p.diet) &&
    !isPregnant
  );
  let ccWorkoutMult = CLINICAL_CONSTANTS.CARB_CYCLING_WORKOUT_MULTIPLIER;
  let ccRestMult = CLINICAL_CONSTANTS.CARB_CYCLING_REST_MULTIPLIER;
  if (carbCyclingEnabled) {
    // Balance weekly workout vs rest multipliers so 7-day average calories remain steady around targets.energy.
    let actualWorkoutDays = 0;
    for (let dIdx = 0; dIdx < 7; dIdx++) {
      if (workoutDayIndices.has(new Date(addDays(startDate, dIdx) + "T12:00:00Z").getUTCDay())) actualWorkoutDays++;
    }
    const nTrain = Math.max(1, Math.min(6, actualWorkoutDays || targets.training_days || 3));
    const nRest = 7 - nTrain;
    const desiredRestDrop = Math.min(0.15, (0.10 * nTrain) / nRest);
    ccRestMult = Math.round((1 - desiredRestDrop) * 1000) / 1000;
    ccWorkoutMult = Math.round((1 + (desiredRestDrop * nRest) / nTrain) * 1000) / 1000;
    const upPct = Math.round((ccWorkoutMult - 1) * 100);
    const downPct = Math.round((1 - ccRestMult) * 100);
    targets.carb_cycling = true;
    targets.carb_cycling_workout_multiplier = ccWorkoutMult;
    targets.carb_cycling_rest_multiplier = ccRestMult;
    if (!(targets.noteCodes || []).includes('PLAN_CARB_CYCLING_ACTIVE')) {
      targets.notes = [...(targets.notes || []), `Carb cycling active: +${upPct}% calories/carbs on training days and -${downPct}% on rest days to keep weekly average calories steady while preserving protein.`];
      targets.noteCodes = [...(targets.noteCodes || []), 'PLAN_CARB_CYCLING_ACTIVE'];
    }
  }
  const fitOpts = {
    capProtein: Boolean(profile?.diseases?.includes('kidney') || profile?.diseases?.includes('gout')),
    reduceCarbs: Boolean(hasGlycemic && !['keto', 'low_carb'].includes(p.diet))
  };
  const batchPrepMode = Boolean(p.batchPrepMode === true || profile?.batchPrepMode === true);
  const batchSlotTemplates = new Map();
  const batchPrepBlocks = [];
  if (batchPrepMode) {
    targets.batch_prep_mode = true;
    if (!(targets.noteCodes || []).includes('BATCH_PREP_MODE_ACTIVE')) {
      targets.notes = [...(targets.notes || []), 'Batch Meal Prep mode active: lunch and dinner dishes repeat across 2-3 consecutive days to reduce kitchen prep time.'];
      targets.noteCodes = [...(targets.noteCodes || []), 'BATCH_PREP_MODE_ACTIVE'];
    }
  }
  let tunaMealsUsed = 0;
  let weeklyEggUnits = 0;
  let chosenRiceKey = null;
  const RICE_KEYS = new Set(['rice', 'basmati', 'brownrice']);

  for (let day = 0; day < 7; day++) {
    const batchBlockIndex = day < 3 ? 0 : day < 5 ? 1 : 2;
    const isBatchBlockStart = day === 0 || day === 3 || day === 5;
    if (batchPrepMode && isBatchBlockStart) batchSlotTemplates.clear();
    const isWorkoutDay = workoutDayIndices.has(new Date(addDays(startDate, day) + "T12:00:00Z").getUTCDay()) && (targets.training_days || 0) > 0;
    const dayTargets = copy(targets);
    if (carbCyclingEnabled) {
      const mult = isWorkoutDay ? ccWorkoutMult : ccRestMult;
      const cycledEnergy = Math.max(
        minSafeEnergyFloor(profile),
        Math.min(CLINICAL_CONSTANTS.MAX_ENERGY_CEILING, Math.round((targets.energy * mult) / 10) * 10)
      );
      dayTargets.energy = cycledEnergy;
      dayTargets.protein = targets.protein;
      dayTargets.fat = targets.fat;
      dayTargets.carbs = round(Math.max(0, cycledEnergy - dayTargets.protein * 4 - dayTargets.fat * 9) / 4);
      dayTargets.carb_cycling_day_type = isWorkoutDay ? 'high_carb_training' : 'lower_carb_rest';
    }
    const meals = [];
    const chosen = new Set(),
      chosenProteins = new Set(),
      chosenMains = new Set();
    for (const slot of slots) {
      let slotShare = slot.share;
      const desired = dayTargets.energy * slotShare,
        protein = dayTargets.protein * slotShare;
      const mainIdentity = t => t.dish_family || (t.component_definitions
        ? t.items.filter(i => t.component_definitions.some(c => c.id === i.component_id && c.role === 'main'))
          .filter(i => lib.ingredients[i.key].role === 'protein').map(i => i.key).sort().join('|')
        : '');
      const rawEligibleSlotPool = egyptianSlotPool(pool, p.region, slot.slot);
      const eligibleSlotPool = isPregnant && tunaMealsUsed >= CLINICAL_CONSTANTS.PREGNANCY_TUNA_MAX_WEEKLY_SERVINGS
        ? rawEligibleSlotPool.filter(t => !t.items.some(i => i.key === 'tuna'))
        : rawEligibleSlotPool;
      let slotPool = eligibleSlotPool;
      if (slot.slot !== 'snack') {
        const different = slotPool.filter(t => !chosenMains.has(mainIdentity(t)));
        if (different.length) slotPool = different;
      }
      const lessRepeated = slotPool.filter(t => (templateCounts.get(t.id) || 0) < 2);
      if (lessRepeated.length) slotPool = lessRepeated;
      const differentDay = slotPool.filter(t => egyptianMealFamily(t, lib, p.region) !== previousSlotFamily.get(slot.id));
      if (differentDay.length) slotPool = differentDay;

      const getOrFit = (template, desiredE, desiredP, key) => {
        let entry = fitted.get(key);
        if (!entry) {
          const parts = fitMealParts(template, desiredE, desiredP, lib, fitOpts);
          entry = { parts, evalFast: fastEvalParts(template, parts, lib), snapshot: null };
          fitted.set(key, entry);
        }
        return entry;
      };
      const usedCarbsSoFar = (fitOpts.reduceCarbs || p.diet === 'keto' || p.diet === 'low_carb') ? meals.reduce((s, m) => s + Number(m.snapshot.values.carbs || 0), 0) : 0;
      const usedPotSoFar = hasKidney ? meals.reduce((s, m) => s + Number(m.snapshot.clinical_micros?.potassium_mg || 0), 0) : 0;
      const usedPhosSoFar = hasKidney ? meals.reduce((s, m) => s + Number(m.snapshot.clinical_micros?.bioavailable_phosphorus_mg || 0), 0) : 0;
      const usedSodSoFar = sodiumLimitMg != null ? meals.reduce((s, m) => s + Number(m.snapshot.values.sodium || 0), 0) : 0;
      const usedSatSoFar = hasCholesterol ? meals.reduce((s, m) => s + snapSatKcal(m.snapshot), 0) : 0;
      const usedTunaGSoFar = isPregnant ? meals.flatMap(m => m.snapshot.ingredients || []).filter(i => i.key === 'tuna').reduce((s, i) => s + Number(i.grams || 0), 0) : 0;
      const remainingSlots = Math.max(0, slots.length - meals.length - 1);
      const reserveDietCarbs = remainingSlots * (p.diet === 'keto' ? 6 : 15);
      const maxDietCarbs = p.diet === 'keto' ? 50 : 130;

      const rankCandidates = rankedPool => rankedPool.map((t) => {
          const key = t.id + "|" + Math.round(desired) + "|" + Math.round(protein) + (fitOpts.capProtein ? "|cap" : "") + (fitOpts.reduceCarbs ? "|rc" : "");
          const entry = getOrFit(t, desired, protein, key);
          const fast = entry.evalFast;
          const v = fast.values;
          const family = t.items
            .map((i) => lib.ingredients[i.key])
            .find((i) => i.role === "protein")?.protein_group;
          const isAnimalMain = ["chicken", "meat", "fish"].includes(family);
          const isRegionalMenu = Boolean(t.component_definitions && t.dish_family);
          const slotCarbCap = dayTargets.carbs * slot.share;
          const glycemicMaxDayCarbs = (dayTargets.energy * 0.475) / 4;
          const projectedDayCarbs = usedCarbsSoFar + Number(v.carbs || 0);
          const glycemicPenalty = fitOpts.reduceCarbs && v.carbs != null
            ? (Math.max(0, Number(v.carbs) - slotCarbCap * 1.05) / Math.max(10, slotCarbCap) * 4.0) +
              (projectedDayCarbs > glycemicMaxDayCarbs ? ((projectedDayCarbs - glycemicMaxDayCarbs) / Math.max(10, glycemicMaxDayCarbs) * 18) : 0)
            : 0;
          const renalPenalty = fitOpts.capProtein && v.protein != null
            ? Math.max(0, Number(v.protein) - protein * 1.12) / Math.max(10, protein) * 2.5
            : 0;
          const ckdMicroPenalty = hasKidney
            ? (Math.max(0, usedPotSoFar + Number(fast.clinical_micros?.potassium_mg || 0) - CLINICAL_CONSTANTS.CKD_POTASSIUM_LIMIT_MG) / 300) * 3.0 +
              (Math.max(0, usedPhosSoFar + Number(fast.clinical_micros?.bioavailable_phosphorus_mg || 0) - CLINICAL_CONSTANTS.CKD_PHOSPHORUS_LIMIT_MG * 0.65) / 150) * 3.0
            : 0;
          const satPenalty = hasCholesterol
            ? Math.max(0, snapSatKcal(fast) - satLimitFor(desired)) / Math.max(10, satLimitFor(desired)) * 3.0
            : hasFattyLiver
              ? Math.max(0, snapSatKcal(fast) - desired * 0.10) / Math.max(10, desired * 0.10) * 2.0 +
                Math.max(0, Number(v.sugars || 0) - 10) * 0.15
              : 0;
          const hasEggWhite = t.items.some((i) => i.key === 'eggwhite');
          const hasEggItem = hasEggWhite || t.items.some((i) => i.key === 'egg' || i.key === 'friedegg');
          const tplRiceKey = t.items.find((i) => RICE_KEYS.has(i.key))?.key || null;
          const strictClinicalProfile = hasCholesterol || hasGlycemic || hasKidney || p.diet === 'keto';
          const eggWhitePenalty = hasEggWhite && !strictClinicalProfile ? 1.4 : 0;
          const weeklyEggCapPenalty = hasEggItem && !strictClinicalProfile && weeklyEggUnits >= 16
            ? 2.2 + Math.max(0, weeklyEggUnits - 16) * 0.35
            : 0;
          const riceConsistencyAdj = tplRiceKey && chosenRiceKey && !strictClinicalProfile
            ? (tplRiceKey === chosenRiceKey ? -0.35 : 0.85)
            : 0;
          const score =
            (Math.abs(Number(v.energy) - desired) / desired) * 5 +
            (Math.abs(protein - Number(v.protein)) / Math.max(1, protein)) *
              1.5 +
            glycemicPenalty +
            renalPenalty +
            ckdMicroPenalty +
            satPenalty +
            eggWhitePenalty +
            weeklyEggCapPenalty +
            riceConsistencyAdj +
            (counts.get(egyptianMealFamily(t, lib, p.region)) || 0) * 0.35 +
            (chosen.has(t.id) ? 2 : 0) +
            (templateCounts.get(t.id) || 0) * 0.2 +
            (family
              ? (proteinCounts.get(family) || 0) * 0.03 +
                (chosenProteins.has(family) ? 0.6 : 0)
              : 0) -
            (slot.slot === "lunch" && isAnimalMain && (profile.goal === "muscle_gain" || desired >= 750) ? 0.25 : 0) -
            (isRegionalMenu ? 0.15 : 0) +
            noise(seed, day + slot.id + t.id) * 0.3;
          return { t, entry, fast, score, family };
        })
        .filter(a=>{
          if (sodiumLimitMg != null) {
            const sod = a.fast.values.sodium;
            if (sod == null || usedSodSoFar + Number(sod) > sodiumLimitMg || Number(sod) > sodiumLimitMg * slot.share * 1.35) return false;
          }
          if (hasCholesterol) {
            if (usedSatSoFar + snapSatKcal(a.fast) > satLimitFor(dayTargets.energy) + 0.5) return false;
          }
          if (isPregnant) {
            const mealTunaG = a.fast.tunaGrams;
            if (mealTunaG > 0 && (tunaMealsUsed >= CLINICAL_CONSTANTS.PREGNANCY_TUNA_MAX_WEEKLY_SERVINGS || usedTunaGSoFar + mealTunaG > CLINICAL_CONSTANTS.PREGNANCY_TUNA_MAX_DAILY_G)) return false;
          }
          if (p.diet === 'keto' || p.diet === 'low_carb') {
            return usedCarbsSoFar + Number(a.fast.values.carbs || 0) <= maxDietCarbs - reserveDietCarbs;
          }
          return true;
        })
        .sort((a, b) => a.score - b.score || a.t.id.localeCompare(b.t.id));
      let candidates = [];
      const batchReuseTpl = batchPrepMode && !isBatchBlockStart && ['lunch', 'dinner'].includes(slot.slot)
        ? batchSlotTemplates.get(slot.id) || null
        : null;
      if (batchReuseTpl && (!isPregnant || tunaMealsUsed < CLINICAL_CONSTANTS.PREGNANCY_TUNA_MAX_WEEKLY_SERVINGS || !batchReuseTpl.items.some(i => i.key === 'tuna'))) {
        candidates = rankCandidates([batchReuseTpl]);
      }
      if (!candidates.length) {
        candidates = rankCandidates(slotPool);
        // Variety is a preference within the strict pool. If it removes every
        // eligible option, reconsider that pool with the same nutrient checks.
        if (!candidates.length && slotPool.length < eligibleSlotPool.length) candidates = rankCandidates(eligibleSlotPool);
      }
      if(!candidates.length)throw planCoverageError('NO_CANDIDATE_WITHIN_DIET_LIMITS','No candidate satisfies diet rules for this meal slot with your current preferences.');
      const best = candidates[0];
      const bestSnapshot = best.entry.snapshot || (best.entry.snapshot = snapshotTemplate(best.t, best.entry.parts, lib));
      if (batchPrepMode && isBatchBlockStart && ['lunch', 'dinner'].includes(slot.slot)) {
        batchSlotTemplates.set(slot.id, best.t);
        const blockLen = batchBlockIndex === 0 ? 3 : 2;
        batchPrepBlocks.push({
          blockIndex: batchBlockIndex,
          slot: slot.slot,
          templateId: best.t.id,
          dishName: bestSnapshot.name,
          daysCount: blockLen,
          startDate: addDays(startDate, day),
          endDate: addDays(startDate, day + blockLen - 1)
        });
      }
      if (isPregnant && (bestSnapshot.ingredients || []).some(i => i.key === 'tuna')) tunaMealsUsed += 1;
      for (const ing of bestSnapshot.ingredients || []) {
        const g = Number(ing.grams || 0);
        if (!Number.isFinite(g) || g <= 0) continue;
        if (ing.key === 'egg' || ing.key === 'friedegg') weeklyEggUnits += g / 50;
        else if (ing.key === 'eggwhite') weeklyEggUnits += g / 33;
        if (!chosenRiceKey && RICE_KEYS.has(ing.key)) chosenRiceKey = ing.key;
      }
      const mealFamily = egyptianMealFamily(best.t, lib, p.region);
      counts.set(mealFamily, (counts.get(mealFamily) || 0) + 1);
      chosen.add(best.t.id);
      templateCounts.set(best.t.id, (templateCounts.get(best.t.id) || 0) + 1);
      previousSlotFamily.set(slot.id, mealFamily);
      if (slot.slot !== "snack") chosenMains.add(mainIdentity(best.t));
      if (best.family) {
        chosenProteins.add(best.family);
        proteinCounts.set(
          best.family,
          (proteinCounts.get(best.family) || 0) + 1,
        );
      }
      meals.push({
        id: `${seed}-${day}-${slot.id}`,
        slot: slot.slot,
        ...(schedule.length?{time:schedule[meals.length]}:{}),
        slot_id: slot.id,
        target_energy: round(desired),
        target_protein: round(protein),
        snapshot: copy(bestSnapshot),
      });
    }
    // Redistribute remaining energy/protein across main dishes within source bounds
    const mains = meals.filter(m => m.slot !== 'snack');
    if (mains.length) {
      for(let pass=0;pass<3;pass++) {
        let currentSummary = sumSnapshots(meals.map(m=>m.snapshot));
        const curSum = currentSummary.values;
        const gap = dayTargets.energy - Number(curSum.energy);
        const pGap = Math.max(0, dayTargets.protein - Number(curSum.protein));
        if(Math.abs(gap)<dayTargets.energy*.02 && pGap < 4)break;
        for(const m of mains) {
          const template=pool.find(t=>t.id===m.snapshot.template_id);
          if(!template)continue;
          const nextE = Math.max(1, Number(m.snapshot.values.energy) + gap / mains.length);
          const nextP = Math.max(m.target_protein, Number(m.snapshot.values.protein) + pGap / mains.length);
          const nextParts = fitMealParts(template, nextE, nextP, lib, fitOpts);
          const next=snapshotTemplate(template, nextParts, lib);
          const nextSnaps=meals.map(x=>x===m?next:x.snapshot);
          const nextSummary=sumSnapshots(nextSnaps);
          const dashOk = sodiumLimitMg == null || (nextSummary.values.sodium != null && Number(nextSummary.values.sodium)<=sodiumLimitMg);
          const cholOk = !hasCholesterol || nextSnaps.reduce((s,sn)=>s+snapSatKcal(sn),0)<=satLimitFor(Number(nextSummary.values.energy||dayTargets.energy))+0.5;
          const tunaOk = !isPregnant || nextSnaps.flatMap(sn=>sn.ingredients||[]).filter(i=>i.key==='tuna').reduce((s,i)=>s+Number(i.grams||0),0)<=CLINICAL_CONSTANTS.PREGNANCY_TUNA_MAX_DAILY_G;
          const carbOk = !['keto','low_carb'].includes(p.diet) || Number(nextSummary.values.carbs ?? 0)<=(p.diet==='keto'?50:130);
          if(nutritionObjective(nextSummary,dayTargets)<nutritionObjective(currentSummary,dayTargets) && dashOk && cholOk && tunaOk && carbOk) {
            m.snapshot=next;
            currentSummary=nextSummary;
          }
        }
      }
    }
    // Improve toward the audit's tighter quality targets using the same strict pool.
    // These are search goals, not new acceptance rules for constrained libraries.
    // Allow bounded improvements across the whole day. Two swaps could reject
    // a feasible four-meal day before the remaining meals were repaired.
    const repairBudget=meals.length*2;
    const getOrFitRepair = (template, desiredE, desiredP, key) => {
      let entry = fitted.get(key);
      if (!entry) {
        const parts = fitMealParts(template, desiredE, desiredP, lib, fitOpts);
        entry = { parts, evalFast: fastEvalParts(template, parts, lib), snapshot: null };
        fitted.set(key, entry);
      }
      return entry;
    };
    for(let repair=0;repair<repairBudget&&needsNutritionImprovement(sumSnapshots(meals.map(m=>m.snapshot)),dayTargets);repair++){
      const currentSummary=sumSnapshots(meals.map(m=>m.snapshot));
      const curHasIssues=nutritionQualityIssues(currentSummary,dayTargets).length>0;
      let best=null,current=repairObjective(currentSummary,dayTargets);
      const gap=Math.max(0,dayTargets.protein-Number(currentSummary.values.protein));
      for(const meal of meals){
        let baseE=0,baseP=0,baseC=0,baseCNull=false,baseCarbId=null,baseMultiCarb=false;
        let baseSod=0,baseSodNull=false,baseSatKcal=0,baseTunaG=0;
        for(const m of meals){
          if(m===meal)continue;
          const sv=m.snapshot.values;
          baseE+=Number(sv.energy||0);
          baseP+=Number(sv.protein||0);
          if(sv.carbs==null)baseCNull=true; else baseC+=Number(sv.carbs);
          for(const cid of m.snapshot.carb_ids||[]){
            if(baseCarbId===null)baseCarbId=cid;
            else if(cid!==baseCarbId)baseMultiCarb=true;
          }
          if(sv.sodium==null)baseSodNull=true; else baseSod+=Number(sv.sodium);
          if(hasCholesterol)baseSatKcal+=snapSatKcal(m.snapshot);
          if(isPregnant)baseTunaG+=(m.snapshot.ingredients||[]).filter(i=>i.key==='tuna').reduce((s,i)=>s+Number(i.grams||0),0);
        }
        const desiredEnergies=[...new Set([meal.target_energy,Math.max(1,dayTargets.energy-Number(currentSummary.values.energy)+Number(meal.snapshot.values.energy))])];
        const desiredProtein=meal.target_protein+gap/Math.max(1,meals.length-1);
        for(const template of pool){
          if(!template.meal_slots.includes(meal.slot))continue;
          if(isPregnant&&tunaMealsUsed>=CLINICAL_CONSTANTS.PREGNANCY_TUNA_MAX_WEEKLY_SERVINGS&&template.items.some(i=>i.key==='tuna'))continue;
          for(const desiredEnergy of desiredEnergies){
            const key=template.id+'|repair|'+desiredEnergy+'|'+desiredProtein+(fitOpts.capProtein?'|cap':'')+(fitOpts.reduceCarbs?'|rc':'');
            const entry=getOrFitRepair(template,desiredEnergy,desiredProtein,key);
            const fv=entry.evalFast.values;
            if(sodiumLimitMg!=null&&(baseSodNull||fv.sodium==null||baseSod+fv.sodium>sodiumLimitMg+0.5))continue;
            if(hasCholesterol&&baseSatKcal+snapSatKcal(entry.evalFast)>satLimitFor(baseE+(fv.energy||0))+1.0)continue;
            if(isPregnant&&baseTunaG+entry.evalFast.tunaGrams>CLINICAL_CONSTANTS.PREGNANCY_TUNA_MAX_DAILY_G+0.1)continue;
            const candMultiCarb=baseMultiCarb||entry.evalFast.carb_ids.length>1||(baseCarbId!=null&&entry.evalFast.carb_ids.length===1&&entry.evalFast.carb_ids[0]!==baseCarbId);
            const candCarbs=(baseCNull||fv.carbs==null||candMultiCarb)?null:baseC+fv.carbs;
            if((p.diet==='keto'||p.diet==='low_carb')&&(candCarbs==null||candCarbs>(p.diet==='keto'?50.5:130.5)))continue;
            const candFastSummary={values:{energy:baseE+(fv.energy||0),protein:baseP+(fv.protein||0),carbs:candCarbs}};
            if(!curHasIssues&&nutritionQualityIssues(candFastSummary,dayTargets).length)continue;
            const fastScore=repairObjective(candFastSummary,dayTargets);
            if(fastScore>=current+1e-4)continue;
            const snapshot=entry.snapshot||(entry.snapshot=snapshotTemplate(template,entry.parts,lib));
            const snapshots=meals.map(m=>m===meal?snapshot:m.snapshot);
            try{assertDietDay(snapshots,p.diet,dayTargets,profile);}catch{continue;}
            const candSummary=sumSnapshots(snapshots);
            // Never trade an already valid day for a lower-scoring invalid one.
            if(!curHasIssues&&nutritionQualityIssues(candSummary,dayTargets).length)continue;
            const score=repairObjective(candSummary,dayTargets);
            if(score<current){best={meal,snapshot};current=score;}
          }
        }
      }
      if(!best)break;best.meal.snapshot=copy(best.snapshot);
    }
    assertDietDay(meals.map(m=>m.snapshot),p.diet,dayTargets,profile);
    const summary = sumSnapshots(meals.map((m) => m.snapshot));
    const quality=nutritionQualityIssues(summary,dayTargets);
    if(quality.length)throw planCoverageError('NUTRIENT_TARGETS_UNMET','Meal search could not meet daily calorie and protein tolerances under your constraints.');
    const checks = assessDay(summary, dayTargets, {
      userModified: false,
      diet: p.diet,
      conditions: dayTargets.medical_conditions
    });
    if (checks.length)
      warnings.push({ date: addDays(startDate, day), messages: checks });
    days.push({
      date: addDays(startDate, day),
      is_workout_day: isWorkoutDay,
      userModified: false,
      targets: copy(dayTargets),
      meals,
      summary,
    });
  }
  return {
    id: "plan-" + String(seed),
    start_date: startDate,
    profile: copy(profile),
    preferences: copy(p),
    targets,
    days,
    warnings,
    ...(batchPrepMode ? { batchPrepMode: true, batchPrepBlocks } : {}),
    engine_version: ENGINE_VERSION,
    data_version: lib.data_version,
    created_at: new Date().toISOString(),
  };
}
function nutritionObjective(summary,targets){
 const energy=Number(summary.values.energy),protein=Number(summary.values.protein);
 const conds=Array.isArray(targets.medical_conditions)?targets.medical_conditions:[];
 let penalty=Math.abs(energy-targets.energy)/targets.energy*5+Math.max(0,targets.protein-protein)/Math.max(1,targets.protein)*3;
 if(conds.includes('kidney')||conds.includes('gout')){
  const overProt=Math.max(0,protein-targets.protein*1.08)/Math.max(1,targets.protein);
  penalty+=overProt*(conds.includes('kidney')?8:4);
 }
 if(conds.some(d=>['diabetes','diabetes_t1','diabetes_t2','insulin_resistance','pcos'].includes(d))&&summary.values.carbs!=null){
  const carbs=Number(summary.values.carbs);
  const carbCeiling=Math.max(targets.carbs*1.12,(targets.energy*0.45)/4);
  if(Number.isFinite(carbs)&&carbs>carbCeiling){
   penalty+=((carbs-carbCeiling)/Math.max(1,targets.carbs))*4.5;
  }
 }
 return penalty;
}
function repairObjective(summary,targets){
 const e=Math.abs(Number(summary.values.energy)-targets.energy)/targets.energy,p=Number(summary.values.protein)/Math.max(1,targets.protein);
 const conds=Array.isArray(targets.medical_conditions)?targets.medical_conditions:[];
 const kidneyHard=conds.includes('kidney')?Math.max(0,p-1.15)*200:0;
 const glycemicHard=(conds.some(d=>['diabetes','diabetes_t1','diabetes_t2','insulin_resistance','pcos'].includes(d))&&summary.values.carbs!=null&&targets.carbs<=targets.energy*0.45/4)
  ?Math.max(0,(Number(summary.values.carbs)*4)/targets.energy-0.46)*120:0;
 return 10000*(Math.max(0,e-.15)+Math.max(0,.8-p))+100*(Math.max(0,e-.12)+Math.max(0,.85-p))+kidneyHard+glycemicHard+nutritionObjective(summary,targets);
}
function needsNutritionImprovement(summary,targets){
 const conds=Array.isArray(targets.medical_conditions)?targets.medical_conditions:[];
 const kidneyOver=conds.includes('kidney')&&Number(summary.values.protein)>targets.protein*1.15;
 const glycemicOver=conds.some(d=>['diabetes','diabetes_t1','diabetes_t2','insulin_resistance','pcos'].includes(d))&&summary.values.carbs!=null&&targets.carbs<=targets.energy*0.45/4&&Number(summary.values.carbs)>Math.max(targets.carbs*1.15,(targets.energy*0.47)/4);
 return nutritionQualityIssues(summary,targets).length>0||Number(summary.values.protein)<targets.protein*.85||Math.abs(Number(summary.values.energy)-targets.energy)>targets.energy*.12||kidneyOver||glycemicOver;
}
export function nutritionQualityIssues(summary,targets){
 const messages=[],energy=Number(summary.values.energy),protein=Number(summary.values.protein);
 if(summary.values.energy==null||!Number.isFinite(energy)||Math.abs(energy-targets.energy)>targets.energy*.15)messages.push('السعرات أبعد من 15% عن الهدف.');
 if(summary.values.protein==null||!Number.isFinite(protein)||protein<targets.protein*.8)messages.push('البروتين أقل من 80% من الهدف.');
 return messages;
}
function resolveDayAssessmentPolicy(targets, opts = {}) {
  const userModified = Boolean(opts?.userModified);
  const diet = String(opts?.diet || targets?.diet || '').trim().toLowerCase();
  const conds = Array.isArray(opts?.conditions) && opts.conditions.length
    ? opts.conditions
    : (Array.isArray(targets?.medical_conditions) ? targets.medical_conditions : []);
  const calTol = userModified ? 0.08 : 0.12;
  const protFloor = userModified ? 0.9 : 0.85;
  const fiberFloor = targets?.energy
    ? Math.min(25, Math.max(15, Math.round((Number(targets.energy) / 1000) * 14)))
    : 25;
  const skipFiber = diet === 'keto' || conds.includes('ibs');
  const skipFruitVeg = diet === 'keto';
  const sodiumLimit = (diet === 'dash' || conds.includes('hypertension') || conds.includes('kidney'))
    ? 2000
    : 2600;
  const hasLipidRisk = conds.includes('cholesterol') || conds.includes('heart') || conds.includes('fatty_liver');
  const skipSatFat = diet === 'keto' && !hasLipidRisk;
  const satFatShareLimit = hasLipidRisk ? 0.1 : 0.13;
  return {
    userModified,
    diet,
    conds,
    calTol,
    protFloor,
    fiberFloor,
    skipFiber,
    skipFruitVeg,
    sodiumLimit,
    skipSatFat,
    satFatShareLimit
  };
}
export function assessDayCodes(summary, targets, opts = {}) {
  const codes = [];
  const v = summary?.values || {};
  const micros = summary?.clinical_micros || {};
  const policy = resolveDayAssessmentPolicy(targets, opts);
  const { conds } = policy;
  if (v.energy != null && targets?.energy && Math.abs(Number(v.energy) - targets.energy) > targets.energy * policy.calTol)
    codes.push("CALORIE_DRIFT_OVER_8PCT");
  if (v.protein != null && targets?.protein && Number(v.protein) < targets.protein * policy.protFloor)
    codes.push("LOW_PROTEIN_UNDER_90PCT");
  if (!policy.skipFruitVeg && (summary?.fruit_veg_g ?? 0) < 400)
    codes.push("LOW_FRUIT_VEG_UNDER_400G");
  if (!policy.skipFiber && v.fiber != null && Number(v.fiber) < policy.fiberFloor)
    codes.push("LOW_FIBER_UNDER_25G");
  if (v.sodium != null && Number(v.sodium) > policy.sodiumLimit)
    codes.push("HIGH_SODIUM_OVER_2000MG");
  if (
    !policy.skipSatFat &&
    v.saturated != null &&
    v.energy != null &&
    Number(v.saturated) * 9 > Number(v.energy) * policy.satFatShareLimit
  )
    codes.push("HIGH_SATURATED_FAT");
  if (conds.includes("kidney") && micros.potassium_mg != null && micros.potassium_mg > CLINICAL_CONSTANTS.CKD_POTASSIUM_LIMIT_MG)
    codes.push("CKD_POTASSIUM_ELEVATED");
  if (conds.includes("kidney") && micros.phosphorus_mg != null && micros.phosphorus_mg > CLINICAL_CONSTANTS.CKD_PHOSPHORUS_LIMIT_MG)
    codes.push("CKD_PHOSPHORUS_ELEVATED");
  if (conds.includes("anemia") && micros.iron_mg != null && micros.iron_mg < 10)
    codes.push("LOW_IRON_FOR_ANEMIA");
  return codes;
}
export function assessDay(summary, targets, opts = {}) {
  const out = [],
    v = summary?.values || {},
    micros = summary?.clinical_micros || {},
    policy = resolveDayAssessmentPolicy(targets, opts),
    { conds, userModified } = policy;
  if (v.energy != null && targets?.energy && Math.abs(Number(v.energy) - targets.energy) > targets.energy * policy.calTol) {
    const delta = Math.round(Number(v.energy) - targets.energy);
    out.push(
      userModified
        ? `After your plan adjustments, daily calories differ from target by ${delta > 0 ? `+${delta}` : delta} kcal.`
        : `Daily calories differ from the target by ${delta > 0 ? `+${delta}` : delta} kcal.`
    );
  }
  if (v.protein != null && targets?.protein && Number(v.protein) < targets.protein * policy.protFloor) {
    out.push(
      userModified
        ? "After your plan adjustments, protein is below your daily target; consider adding a lean protein item."
        : "Daily protein is below your target; consider adding a protein source or swapping a meal."
    );
  }
  if (!policy.skipFruitVeg && (summary?.fruit_veg_g ?? 0) < 400)
    out.push("Daily fruits and vegetables are below 400 g.");
  if (!policy.skipFiber && v.fiber != null && Number(v.fiber) < policy.fiberFloor)
    out.push(`Daily dietary fiber is below ${policy.fiberFloor} g; consider adding legumes, vegetables, or whole grains.`);
  if (v.sodium != null && Number(v.sodium) > policy.sodiumLimit)
    out.push(`Reference sodium exceeds ${policy.sodiumLimit} mg before added table salt.`);
  if (
    !policy.skipSatFat &&
    v.saturated != null &&
    v.energy != null &&
    Number(v.saturated) * 9 > Number(v.energy) * policy.satFatShareLimit
  )
    out.push(`Saturated fat exceeds ${Math.round(policy.satFatShareLimit * 100)}% of daily calories.`);
  if (conds.includes("kidney") && micros.potassium_mg != null && micros.potassium_mg > CLINICAL_CONSTANTS.CKD_POTASSIUM_LIMIT_MG)
    out.push(`Estimated daily potassium (${micros.potassium_mg} mg) exceeds the ${CLINICAL_CONSTANTS.CKD_POTASSIUM_LIMIT_MG} mg renal reference guideline.`);
  if (conds.includes("kidney") && micros.phosphorus_mg != null && micros.phosphorus_mg > CLINICAL_CONSTANTS.CKD_PHOSPHORUS_LIMIT_MG)
    out.push(`Estimated daily phosphorus (${micros.phosphorus_mg} mg) exceeds the ${CLINICAL_CONSTANTS.CKD_PHOSPHORUS_LIMIT_MG} mg renal reference guideline.`);
  if (conds.includes("anemia") && micros.iron_mg != null && micros.iron_mg < 10)
    out.push(`Estimated daily iron (${micros.iron_mg} mg) is modest for anemia support; pair meals with vitamin C and separate tea/coffee by 2 hours.`);
  return out;
}
export function alternatives(meal, prefs, lib, limit = 8, profile = null, accept = () => true, templateFilter = null) {
  if (!Number.isInteger(limit) || limit < 0 || limit > 100)
    throw apiError("INVALID_ALTERNATIVE_LIMIT", "Alternative limit must be an integer between 0 and 100.", { status: 400 });
  if (limit === 0) return [];
  if (
    meal.snapshot.values.energy == null ||
    meal.snapshot.values.protein == null
  )
    return [];
  const p = validatePreferences(prefs, lib),
    e = Number(meal.snapshot.values.energy),
    protein = Number(meal.snapshot.values.protein);
  const hasGlycemic = Array.isArray(profile?.diseases) && profile.diseases.some(d => ['diabetes', 'diabetes_t1', 'diabetes_t2', 'insulin_resistance', 'pcos'].includes(d));
  const fitOpts = {
    capProtein: Boolean(profile?.diseases?.includes('kidney') || profile?.diseases?.includes('gout')),
    reduceCarbs: Boolean(hasGlycemic && !['keto', 'low_carb'].includes(p.diet))
  };
  const seen = new Set([ingredientIdentity(meal.snapshot)]);
  const invE = 1 / Math.max(e, 1);
  const invP = 1 / Math.max(protein, 10);
  const ranked = preparePool(lib, p, profile)
    .filter(
      (t) =>
        t.meal_slots.includes(meal.slot) &&
        t.id !== meal.snapshot.template_id &&
        (!templateFilter || templateFilter(t)),
    )
    .map((t) => {
      const parts = fitMealParts(t, e, protein, lib, fitOpts);
      let energy = 0, prot = 0;
      for (let idx = 0; idx < parts.length; idx++) {
        const g = Number(parts[idx].grams);
        if (!Number.isFinite(g) || g <= 0) continue;
        const vals = lib.ingredients[parts[idx].key].values;
        energy += (Number(vals.energy) * g) / 100;
        prot += (Number(vals.protein) * g) / 100;
      }
      const energy_delta = round(energy - e);
      const protein_delta = round(prot - protein);
      return {
        t,
        parts,
        rankScore: Math.abs(energy_delta) * invE + Math.abs(protein_delta) * invP,
      };
    })
    .sort((a, b) => a.rankScore - b.rankScore);
  // Apply day-level rules before limiting results, stopping after enough valid choices.
  const result = [];
  for (const candidate of ranked) {
    const key = partsIngredientIdentity(candidate.parts, lib);
    if (seen.has(key)) continue;
    const snapshot = snapshotTemplate(candidate.t, candidate.parts, lib);
    const alternative = {
      snapshot,
      energy_delta: round(Number(snapshot.values.energy) - e),
      protein_delta: round(Number(snapshot.values.protein) - protein),
    };
    if (!accept(alternative)) continue;
    seen.add(key);
    result.push(alternative);
    if (result.length === limit) break;
  }
  return result;
}
// Recalculate from frozen reference observations; never rewrite actual-intake history.
export function simplifyPlannedSnapshot(snapshot){
 if(snapshot.components?.length){
  const components=snapshot.components.map(simplifyPlannedSnapshot),totals=sumSnapshots(components);
  return {...copy(snapshot),components,ingredients:components.flatMap(s=>copy(s.ingredients)),values:totals.values,fruit_veg_g:totals.fruit_veg_g};
 }
 if(!snapshot.ingredients?.length||snapshot.source_quantity||snapshot.quantity_basis||snapshot.ingredients.some(i=>i.grams==null||!i.values_per_100g))return copy(snapshot);
 const ingredients=snapshot.ingredients.map(i=>({...copy(i),grams:roundedHouseholdGrams(i)}));
 const result=aggregate(ingredients.map(i=>({grams:i.grams,values:i.values_per_100g,factors:Object.fromEntries(METRICS.map(k=>[k,'1']))})),METRICS);
 const values=Object.fromEntries(METRICS.map(k=>[k,result.nutrients[k].total]));
 if(new Set(ingredients.map(i=>i.carb_id)).size>1)values.carbs=null;
 return {...copy(snapshot),ingredients,values,fruit_veg_g:ingredients.filter(i=>['veg','fruit'].includes(i.role)).reduce((n,i)=>n+Number(i.grams),0)};
}
export function scaleSnapshot(snapshot, multiplier) {
  const q = finite(multiplier, 0.1, 4, "quantity");
  const values = Object.fromEntries(
    METRICS.map((k) => [
      k,
      snapshot.values[k] == null
        ? null
        : product(snapshot.values[k], String(q)),
    ]),
  );
  const result = {
    ...copy(snapshot),
    values,
    fruit_veg_g: round((snapshot.fruit_veg_g || 0) * q),
    ingredients: (snapshot.ingredients || []).map((i) => ({
      ...copy(i),
      grams: i.grams == null ? null : product(i.grams, String(q)),
      ...(i.quantity == null
        ? {}
        : { quantity: product(i.quantity, String(q)) }),
    })),
    portion_multiplier: Number(
      product(snapshot.portion_multiplier ?? "1", String(q)),
    ),
  };
  if (snapshot.components)
    result.components = snapshot.components.map((s) => scaleSnapshot(s, q));
  if (snapshot.source_quantity)
    result.source_quantity = {
      ...copy(snapshot.source_quantity),
      quantity: product(snapshot.source_quantity.quantity, String(q)),
      scale: product(snapshot.source_quantity.scale, String(q)),
    };
  if (result.quantity_basis?.quantity != null)
    result.quantity_basis.quantity = product(
      result.quantity_basis.quantity,
      String(q),
    );
  if (result.quantity_basis?.type === "ingredient_formulation") {
    result.quantity_basis.multiplier = product(
      result.quantity_basis.multiplier,
      String(q),
    );
    result.quantity_basis.input_mass_g = product(
      result.quantity_basis.input_mass_g,
      String(q),
    );
    result.quantity_basis.ingredients = result.quantity_basis.ingredients.map(
      (i) => ({ ...i, allocated_grams: product(i.allocated_grams, String(q)) }),
    );
  }
  return result;
}
export function snapshotFood(
  food,
  detail,
  quantity,
  unit = "grams",
  portionId = null,
  acknowledged = false,
) {
  if (
    (detail?.food_id && detail.food_id !== food.id) ||
    (detail?.id && detail.id !== food.id)
  )
    throw apiError("FOOD_DETAIL_MISMATCH", "Food detail metadata does not match the requested food ID.", { status: 400 });
  const q = finite(quantity, 0.001, 100000, "quantity");
  let grams = null,
    scale,
    raw,
    quality =
      food.status === "estimated" ? "calculated_estimate" : "reference_food";
  if (food.status === "estimated") {
    if (!acknowledged)
      throw apiError("FOOD_APPROXIMATE_CONFIRMATION_REQUIRED", "Approximate recipe/proxy food requires explicit acknowledgment.", { status: 400 });
    if (unit !== "reference")
      throw apiError("RECIPE_WEIGHT_MISSING", "Approximate recipe lacks verified cooked final weight; use reference servings.", { status: 400 });
    scale = String(q);
  } else if (food.basis === "reference_serving") {
    if (unit !== "reference")
      throw apiError("PORTION_WEIGHT_UNKNOWN", "Serving gram weight is unknown; use source reference serving count.", { status: 400 });
    scale = String(q);
  } else {
    if (unit === "grams") grams = q;
    else if (unit === "portion") {
      const p = detail.portions.find((p) => p.id === portionId);
      if (!p || p.grams == null)
        throw apiError("PORTION_GRAMS_MISSING", "Selected portion has no verified gram weight.", { status: 400 });
      grams = product(p.grams, String(q));
    } else if (unit === "ml") {
      if (!food.volume_evidence)
        throw apiError("VOLUME_CONVERSION_UNAVAILABLE", "No verified volume-to-gram conversion exists for this food.", { status: 400 });
      grams = volumeGrams(String(q), food.volume_evidence);
    } else throw apiError("INVALID_QUANTITY_UNIT", "Quantity unit must be grams, portion, ml, or reference.", { status: 400 });
    if (grams > 100000 || grams <= 0)
      throw apiError("QUANTITY_OUT_OF_RANGE", "Calculated food weight must be between 0 and 100000 grams.", { status: 400 });
    scale = product(String(grams), "0.01");
  }
  if (food.status === "estimated") {
    const r = estimateTotals(detail, String(q));
    const ids = {
      energy: "fdc:1008",
      protein: "fdc:1003",
      fat: "fdc:1004",
      carbs: "fdc:1005",
      fiber: "fdc:1079",
      saturated: "fdc:1258",
      sodium: "fdc:1093",
      sugars: "fdc:2000",
    };
    return {
      name: food.name,
      template_id: null,
      quality,
      is_approximate: true,
      values: Object.fromEntries(
        METRICS.map((k) => [k, r.nutrients[ids[k]] ?? null]),
      ),
      carb_ids: [food.carb_id],
      fruit_veg_g: 0,
      notes: "نموذج تقريبي للمقادير؛ وزن الناتج النهائي غير موثق.",
      quantity_basis: r.quantity_basis,
      ingredients: [
        {
          food_id: food.id,
          name: food.name,
          grams: null,
          quantity: String(q),
          unit: "reference",
          source: food.source,
        },
      ],
      data_version: detail.data_version || null,
    };
  }
  const obs = Object.fromEntries(
    (detail.nutrients || []).map((n) => [n.id, n]),
  );
  const micronutrientIds =
    food.source === "cofid-2021"
      ? {
          fiber: "cofid:AOACFIB",
          saturated: "cofid:SATFOD",
          sodium: "cofid:NA",
          sugars: "cofid:TOTSUG",
        }
      : {
          fiber: "fdc:1079",
          saturated: "fdc:1258",
          sodium: "fdc:1093",
          sugars: "fdc:2000",
        };
  const values = {
    ...Object.fromEntries(
      ["energy", "protein", "fat", "carbs"].map((k, i) => [
        k,
        food.macros[i] == null ? null : product(food.macros[i], scale),
      ]),
    ),
    ...Object.fromEntries(
      Object.entries(micronutrientIds).map(([k, n]) => [
        k,
        obs[n]?.value == null ? null : product(obs[n].value, scale),
      ]),
    ),
  };
  return {
    name: food.name.slice(0, 120),
    template_id: null,
    quality,
    data_version: detail.data_version || null,
    values,
    nutrient_ids: micronutrientIds,
    metric_definitions: {
      fiber: food.source === "cofid-2021" ? "cofid:AOACFIB" : "fdc:fiber",
      sugars: food.source === "cofid-2021" ? "cofid:TOTSUG" : "fdc:sugars",
    },
    carb_ids: [food.carb_id],
    fruit_veg_g: ["fruit", "veg"].includes(food.planning?.role)
      ? Number(grams || 0)
      : 0,
    budget_tier: food.planning?.budget_tier || "medium",
    notes: food.basis_label,
    ingredients: [
      {
        food_id: food.id,
        name: food.name,
        grams: grams == null ? null : String(grams),
        quantity: String(q),
        unit,
        portion_id: portionId,
        source: food.source,
        state: food.state,
        role: food.planning?.role,
        reference: {
          profile_id: detail.profile_id,
          sha256: detail.sha256,
          source_external_id: food.external_id,
        },
        quantity_basis: food.quantity_basis,
      },
    ],
    source_quantity: {
      quantity: String(q),
      unit,
      portion_id: portionId,
      scale,
    },
    is_approximate: food.status === "estimated",
  };
}
export function customFood(input, id) {
  const name = String(input.name || "").trim();
  if (!name || name.length > 120)
    throw apiError("INVALID_CUSTOM_FOOD_NAME", "Custom food name must be non-empty and at most 120 characters.", { status: 400 });
  if (!["per100g", "serving"].includes(input.basis))
    throw apiError("INVALID_NUTRITION_BASIS", "Invalid nutrition declaration basis.", { status: 400 });
  const cap = input.basis === "per100g" ? 900 : 5000;
  const values = {
    energy: String(finite(input.energy, 0, cap, "energy")),
    protein: String(
      finite(
        input.protein,
        0,
        input.basis === "per100g" ? 100 : 500,
        "protein",
      ),
    ),
    fat: String(
      finite(input.fat, 0, input.basis === "per100g" ? 100 : 500, "fat"),
    ),
    carbs: String(
      finite(
        input.carbs,
        0,
        input.basis === "per100g" ? 100 : 500,
        "carbs",
      ),
    ),
    fiber: null,
    saturated: null,
    sodium: null,
    sugars: null,
  };
  if (
    input.basis === "per100g" &&
    Number(values.protein) + Number(values.fat) + Number(values.carbs) > 110
  )
    throw apiError("MACROS_INCONSISTENT_WITH_100G", "Sum of macronutrients per 100g exceeds 100g.", { status: 400 });
  if (!["fdc:1005", "cofid:CHO", "user:unknown"].includes(input.carb_id))
    throw apiError("INVALID_CARB_DEFINITION", "Specify a valid carbohydrate definition.", { status: 400 });
  return {
    id,
    name,
    basis: input.basis,
    basis_label:
      input.basis === "per100g"
        ? "100 جرام"
        : String(input.serving_label || "حصة أدخلتها")
            .trim()
            .slice(0, 60),
    carb_id: input.carb_id,
    values,
    source: "user_input",
    quality: "user_entered_unverified",
    created_at: new Date().toISOString(),
  };
}
export function customSnapshot(food, quantity) {
  const q = finite(quantity, 0.001, 100000, "quantity"),
    scale = food.basis === "per100g" ? product(String(q), "0.01") : String(q);
  if (scale > 1000)
    throw apiError("QUANTITY_OUT_OF_RANGE", "Calculated food weight must be between 0 and 100000 grams.", { status: 400 });
  return {
    name: food.name,
    template_id: null,
    quality: "user_entered_unverified",
    is_approximate: true,
    values: Object.fromEntries(
      METRICS.map((k) => [
        k,
        food.values[k] == null ? null : product(food.values[k], String(scale)),
      ]),
    ),
    carb_ids: [food.carb_id],
    fruit_veg_g: 0,
    notes: "بيانات أدخلها المستخدم؛ لا تُنشر في قاعدة الأغذية المرجعية.",
    ingredients: [
      {
        food_id: food.id,
        name: food.name,
        grams: food.basis === "per100g" ? String(q) : null,
        quantity: String(q),
        unit: food.basis,
        serving_label: food.basis_label,
        source: "user_input",
      },
    ],
  };
}
export function combineSnapshots(name, snapshots) {
  if (!name?.trim() || !snapshots.length)
    throw apiError("MEAL_COMPONENTS_REQUIRED", "Provide a custom meal name and at least one ingredient.", { status: 400 });
  if (snapshots.reduce((n, s) => n + (s.ingredients?.length || 0), 0) > 100)
    throw apiError("MAX_INGREDIENTS_EXCEEDED", "A custom meal cannot exceed 100 ingredients.", { status: 400 });
  const s = sumSnapshots(snapshots);
  return {
    name: name.trim().slice(0, 120),
    template_id: null,
    quality: snapshots.some((x) => x.is_approximate)
      ? "mixed_with_estimates"
      : "user_assembly_from_references",
    values: s.values,
    carb_ids: s.carb_ids,
    metric_definitions: s.metric_definitions,
    fruit_veg_g: s.fruit_veg_g,
    ingredients: snapshots.flatMap((x) => copy(x.ingredients || [])),
    is_approximate: snapshots.some((x) => x.is_approximate),
    components: copy(snapshots),
    notes:
      "المجموع للمكونات والكميات التي اخترتها، وليس ملفًا غذائيًا جديدًا معتمدًا.",
  };
}
export function groceryList(plan, mode = "whole", diary = [], todayDate = null) {
  const done = new Set(diary.map((e) => e.mealId || e.plan_meal_id).filter(Boolean)),
    map = new Map();
  let days = plan.days || [];
  if (mode === "3") {
    if (todayDate) {
      const startIdx = days.findIndex((d) => d.date >= todayDate);
      days = startIdx >= 0 ? days.slice(startIdx, startIdx + 3) : [];
    } else {
      days = days.slice(0, 3);
    }
  }
  for (const day of days)
    for (const m of day.meals) {
      if (mode === "remaining" && (done.has(m.id) || (todayDate && day.date < todayDate))) continue;
      if (mode === "3" && done.has(m.id)) continue;
      for (const i of m.snapshot.ingredients || []) {
        const key =
          (i.key || i.food_id) +
          "|" +
          i.state +
          "|" +
          (i.grams == null ? i.unit : "grams");
        const row = map.get(key) || {
          ingredientKey: i.key || i.food_id,
          food_id: i.food_id,
          name: i.name,
          state: i.state,
          grams: i.grams == null ? null : 0,
          quantity: i.grams == null ? 0 : null,
          unit: i.grams == null ? i.unit : "grams",
          serving_label: i.serving_label,
          mealRefs: [],
          notes:
            "Cooked weights represent ready-to-eat portions, not raw purchase weight, and are not converted without a documented yield factor.",
        };
        if (!row.mealRefs.includes(m.id)) row.mealRefs.push(m.id);
        const field = i.grams != null ? "grams" : "quantity";
        row[field] = referenceTotals(
          [
            { scale: "1", values: { amount: String(row[field]) } },
            { scale: "1", values: { amount: String(i[field]) } },
          ],
          ["amount"],
        ).nutrients.amount.total;
        map.set(key, row);
      }
    }
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name, "en"));
}
