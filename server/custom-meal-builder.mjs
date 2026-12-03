// KAN-128 (US-NUT-14): "My Routine" Hybrid Weekly Meal Plan Builder
// Mathematical Auto-Portioning Solver + Smart Gap-Filler + Real-Time Clinical & Allergy Guard ($0 marginal AI cost)
// Acyclic module — imports only clock, coaching-shared, coaching-error, clinical-constants, diet-patterns, planner-core, planner-household, food, food-catalog.
import { clockNow, isoNow, clockTimeZone } from './clock.mjs';
import {
  localDate,
  validDate,
  number,
  isPregnantStatus,
  minSafeEnergyFloor
} from '../coaching-shared.mjs';
import { apiError } from '../coaching-error.mjs';
import { CLINICAL_CONSTANTS } from '../clinical-constants.mjs';
import { medicalContraindicatedKeys } from '../diet-patterns.mjs';
import {
  ENGINE_VERSION,
  estimateNeeds,
  applyDietMacroTargets,
  ingredientAllowed,
  planningTemplates,
  fitMeal,
  sumSnapshots,
  daySlots,
  addDays
} from '../planner-core.mjs';
import { formatPracticalServingSummary } from '../planner-household.mjs';
import { resolveStructuredAllergens } from '../nutrition-portion-archetypes.mjs';
import { resolveComponentRole } from '../egyptian-component-swaps.mjs';
import { library, activePlan, migratePlanGroceryChecks } from './food.mjs';
import { getFoodCatalogItem } from './food-catalog.mjs';

const STANDARD_SLOT_SHARES = Object.freeze({
  breakfast: 0.25,
  lunch: 0.35,
  dinner: 0.25,
  snack: 0.15,
  suhoor: 0.35,
  iftar: 0.50,
  ramadan_snack: 0.15
});

const VALID_SLOTS = new Set(Object.keys(STANDARD_SLOT_SHARES));

const ALLERGEN_REGEX = Object.freeze({
  fava: /\b(fava|foul|ful|falafel|taameya|broad\s*bean)\b|فول|طعمية|فلافل/i,
  gluten: /\b(wheat|gluten|pasta|macaroni|bechamel|bread|toast|pita|baladi|bulgur|couscous|oat|oats|lasagna|noodle|flour|biscuit|cake|koshari|koshary|hawawshi|feteer)\b|مكرونة|بشاميل|عيش|خبز|قمح|شوفان|توست|برغل|كسكسي|كشري|حواوشي|فطير/i,
  dairy: /\b(milk|yogurt|cheese|feta|cottage|mozzarella|butter|cream|bechamel|laban|labneh|ghee|whey|qishta|rayeb)\b|لبن|حليب|زبادي|جبن|جبنة|بشاميل|قشطة|زبدة|سمن|رايب/i,
  eggs: /\b(egg|eggs|omelette|shakshuka)\b|بيض|أومليت|شكشوكة/i,
  fish: /\b(fish|tuna|salmon|tilapia|seabass|sardine|mackerel|shrimp|prawn|seafood|calamari)\b|سمك|تونة|سلمون|بلطي|جمبري|سردين|ماكريل/i,
  nuts: /\b(almond|walnut|cashew|peanut|pistachio|hazelnut|nut|nuts|tahini|sesame)\b|لوز|عين\s*جمل|كاجو|سوداني|فستق|مكسرات|طحينة|سمسم/i,
  legumes: /\b(fava|lentil|chickpea|hummus|kidney\s*bean|white\s*bean|soy|falafel|lupin|koshari)\b|فول|عدس|حمص|فاصوليا|لوبيا|صويا|طعمية|فلافل|كشري/i,
  soy: /\b(soy|tofu|edamame|tempeh)\b|صويا|توفو/i,
  meat: /\b(beef|lamb|veal|kofta|steak|burger|shawarma\s*beef|liver|sausage|hawawshi|minced\s*meat|pastrami)\b|لحم|لحمة|كفتة|كبدة|برجر|سجق|بسطرمة|ضاني/i,
  chicken: /\b(chicken|poultry|turkey|duck|pane|shish\s*tawook)\b|فراخ|دجاج|ديك\s*رومي|بانيه|شيش\s*طاووق/i
});

const GOUT_PURINE_RE = /\b(liver|kidney|organ|shrimp|sardine|anchovy|mackerel|tuna|salmon|lamb|beef|kofta|shawarma\s*beef|fava)\b|كبدة|جمبري|سردين|تونة|سلمون|ضاني|لحم|لحمة|كفتة|فول/i;
const IBS_FODMAP_RE = /\b(fava|lentil|chickpea|kidney\s*bean|white\s*bean|falafel|cabbage|onion|garlic|mushroom|cauliflower|apple|pear|watermelon|mango|honey|milk|yogurt|bechamel|pasta|bread|bulgur|couscous|koshari)\b|فول|عدس|حمص|فاصوليا|طعمية|كرنب|بصل|ثوم|مشروم|قرنبيط|تفاح|مانجو|عسل|لبن|زبادي|بشاميل|مكرونة|عيش|كشري/i;
const MATERNAL_BLOCKED_RE = /\b(liver|swordfish|shark|king\s*mackerel|tilefish|raw\s*fish|sushi|unpasteurized)\b|كبدة|نيئ|سوشي/i;
const GLYCEMIC_SPIKE_RE = /\b(honey|dates|sugar|syrup|kunafa|konafa|basbousa|baklava|halawa|cake|candy|soda|juice)\b|عسل|تمر|بلح|سكر|كنافة|بسبوسة|بقلاوة|حلاوة|عصير/i;

function r1(v) {
  return v == null || !Number.isFinite(Number(v)) ? null : Math.round(Number(v) * 10) / 10;
}

function roundPortionGrams(g, minBound = 10) {
  const n = Number(g);
  if (minBound < 10 || n <= 15) return Math.max(Math.min(5, minBound), Math.round(n));
  return Math.max(10, Math.round(n / 5) * 5);
}

function isCookingPrepItem(catItem, ing) {
  if (ing) {
    if (resolveComponentRole(ing) === 'cooking_prep') return true;
    if (ing.role === 'fat' && Number(ing.max_g ?? ing.max_grams ?? 100) <= 35) return true;
  }
  const slug = String(catItem?.id || catItem?.key || catItem?.name_en || '').toLowerCase();
  if (/\b(oil|ghee|butter|samna|tahini|vinegar|lemon_juice|garlic|spice|salt)\b/.test(slug)) return true;
  return false;
}

function defaultGramsForCatalogItem(catItem, ing) {
  if (ing) {
    const lo = Number(ing.min_g ?? ing.min_grams ?? 60);
    const hi = Number(ing.max_g ?? ing.max_grams ?? 200);
    if (isCookingPrepItem(catItem, ing)) {
      return Math.max(5, Math.min(20, Math.round((lo + hi) / 2)));
    }
    const mid = Math.round(((lo + hi) / 2) / 5) * 5;
    return Math.max(Math.max(15, lo), Math.min(300, mid));
  }
  if (isCookingPrepItem(catItem, null)) return 10;
  const e = Number(catItem?.values?.energy || 150);
  if (e >= 450) return 45;
  if (e >= 250) return 120;
  if (e >= 120) return 180;
  return 200;
}

function resolveBuilderItem(rawItem, s) {
  if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) {
    throw apiError('CUSTOM_MEAL_INVALID', 'Each meal item must be an object specifying foodId, ingredientKey, or customRecipeId.', { status: 400 });
  }
  const preferredGrams = rawItem.preferredGrams == null ? null : number(rawItem.preferredGrams, 10, 1500, 'preferredGrams');

  if (rawItem.customRecipeId) {
    const rid = String(rawItem.customRecipeId).trim();
    const rec = (s?.customRecipes || []).find(r => r.id === rid);
    if (!rec) {
      throw apiError('CUSTOM_RECIPE_NOT_FOUND', `Custom recipe ${rid} was not found.`, { status: 404, params: { customRecipeId: rid } });
    }
    const perServingG = Math.max(50, Math.round(Number(rec.totalGrams || 250) / Math.max(1, Number(rec.servings || 1))));
    const scale100 = 100 / perServingG;
    const ps = rec.perServing || {};
    const ingKeys = (rec.ingredients || []).map(i => i.ingredientKey || i.foodId).filter(Boolean);
    const searchBlob = [rec.name, ...(rec.ingredients || []).map(i => i.name || i.ingredientKey || '')].join(' ');
    const baseGrams = preferredGrams || perServingG;
    return {
      sourceType: 'custom_recipe',
      id: rec.id,
      key: `recipe:${rec.id}`,
      foodId: rec.id,
      planningKey: null,
      subIngredientKeys: ingKeys,
      nameEn: rec.name,
      nameAr: rec.name,
      state: 'cooked',
      searchBlob,
      proteinGroup: null,
      values: {
        energy: r1(Number(ps.energy || 0) * scale100) ?? 0,
        protein: r1(Number(ps.protein || 0) * scale100) ?? 0,
        carbs: r1(Number(ps.carbs || 0) * scale100) ?? 0,
        fat: r1(Number(ps.fat || 0) * scale100) ?? 0,
        fiber: ps.fiber == null ? null : r1(Number(ps.fiber) * scale100),
        saturated: ps.saturated == null ? null : r1(Number(ps.saturated) * scale100),
        sodium: ps.sodium == null ? null : Math.round(Number(ps.sodium) * scale100),
        sugars: ps.sugars == null ? null : r1(Number(ps.sugars) * scale100)
      },
      baseGrams,
      minGrams: Math.max(25, Math.round(baseGrams * 0.5)),
      maxGrams: Math.min(600, Math.round(baseGrams * 2.2)),
      planningIng: null
    };
  }

  if (rawItem.ingredientKey) {
    const k = String(rawItem.ingredientKey).trim();
    const ing = library.ingredients[k];
    if (!ing) {
      throw apiError('FOOD_NOT_FOUND', `Ingredient ${k} was not found in the planning library.`, { status: 400, params: { ingredientKey: k } });
    }
    const baseGrams = preferredGrams || defaultGramsForCatalogItem(null, ing);
    const v = ing.values || {};
    const prep = isCookingPrepItem(null, ing);
    const ingMin = Number(ing.min_g ?? ing.min_grams ?? (prep ? 5 : Math.round(baseGrams * 0.5)));
    const ingMax = Number(ing.max_g ?? ing.max_grams ?? (prep ? 20 : Math.round(baseGrams * 2.2)));
    return {
      sourceType: 'ingredient',
      id: ing.food_id || ing.key,
      key: ing.key,
      foodId: ing.food_id || ing.key,
      planningKey: ing.key,
      subIngredientKeys: [ing.key],
      nameEn: ing.english || ing.label || ing.key,
      nameAr: ing.label || ing.english || ing.key,
      state: ing.state || 'cooked',
      searchBlob: [ing.key, ing.label, ing.english, ...(ing.aliases || [])].filter(Boolean).join(' '),
      proteinGroup: ing.protein_group || null,
      allergens: resolveStructuredAllergens({ id: ing.food_id || ing.key, slug: ing.key, planningKey: ing.key, name_en: ing.english || ing.source_name || ing.key }),
      values: {
        energy: r1(v.energy) ?? 0,
        protein: r1(v.protein) ?? 0,
        carbs: r1(v.carbs) ?? 0,
        fat: r1(v.fat) ?? 0,
        fiber: r1(v.fiber),
        saturated: r1(v.saturated),
        sodium: v.sodium == null ? null : Math.round(Number(v.sodium)),
        sugars: r1(v.sugars)
      },
      baseGrams,
      minGrams: prep ? Math.max(5, Math.min(15, ingMin)) : Math.max(15, ingMin),
      maxGrams: prep ? Math.min(25, Math.max(ingMax, baseGrams)) : Math.min(600, Math.max(ingMax, baseGrams)),
      planningIng: ing
    };
  }

  if (rawItem.foodId) {
    const fid = String(rawItem.foodId).trim();
    const cat = getFoodCatalogItem(fid);
    if (!cat) {
      throw apiError('FOOD_NOT_FOUND', `Food item ${fid} was not found in the catalog.`, { status: 400, params: { foodId: fid } });
    }
    const planIng = cat.planningKey ? library.ingredients[cat.planningKey] : null;
    const v = planIng?.values || cat.values || {};
    const est = cat.clinicalEstimatedValues || {};
    const resolvedSodium = v.sodium ?? est.sodium ?? null;
    const resolvedSat = v.saturated ?? est.saturated ?? null;
    const resolvedSugars = v.sugars ?? est.sugars ?? null;
    const subKeys = [
      ...(cat.planningKey ? [cat.planningKey] : []),
      ...((cat.recipeEstimateModel?.ingredients || []).map(i => i.key).filter(Boolean))
    ];
    const prep = isCookingPrepItem(cat, planIng);
    const baseGrams = preferredGrams || defaultGramsForCatalogItem(cat, planIng);
    const ingMin = Number(planIng?.min_g ?? planIng?.min_grams ?? (prep ? 5 : Math.round(baseGrams * 0.5)));
    const ingMax = Number(planIng?.max_g ?? planIng?.max_grams ?? (prep ? 20 : Math.round(baseGrams * 2.2)));
    const searchBlob = [
      cat.id,
      cat.key,
      cat.name,
      cat.name_ar,
      cat.name_en,
      ...(cat.aliases || []),
      ...((cat.recipeEstimateModel?.ingredients || []).map(i => `${i.key || ''} ${i.name_ar || ''}`))
    ].filter(Boolean).join(' ');
    return {
      sourceType: 'catalog_food',
      id: cat.id,
      key: cat.planningKey || cat.id,
      foodId: cat.id,
      planningKey: cat.planningKey || null,
      subIngredientKeys: subKeys,
      nameEn: cat.name_en || cat.name || cat.id,
      nameAr: cat.name_ar || cat.name || cat.id,
      state: cat.state || 'cooked',
      searchBlob,
      proteinGroup: planIng?.protein_group || null,
      allergens: Array.isArray(cat.allergens) && cat.allergens.length ? cat.allergens : resolveStructuredAllergens(cat),
      values: {
        energy: r1(v.energy) ?? 0,
        protein: r1(v.protein) ?? 0,
        carbs: r1(v.carbs) ?? 0,
        fat: r1(v.fat) ?? 0,
        fiber: r1(v.fiber),
        saturated: r1(resolvedSat),
        sodium: resolvedSodium == null ? null : Math.round(Number(resolvedSodium)),
        sugars: r1(resolvedSugars)
      },
      baseGrams,
      minGrams: prep ? Math.max(5, Math.min(15, ingMin)) : Math.max(20, ingMin),
      maxGrams: prep ? Math.min(25, Math.max(ingMax, baseGrams)) : Math.min(600, Math.max(ingMax, baseGrams)),
      planningIng: planIng
    };
  }

  throw apiError('CUSTOM_MEAL_INVALID', 'Each meal item must provide foodId, ingredientKey, or customRecipeId.', { status: 400 });
}

function pickSafeFoodAlternatives(resolvedItem, s, limit = 3) {
  const profile = s?.profile || {};
  const prefs = s?.preferences || { diet: 'balanced', region: 'egypt', budget: 'medium', meals: 4, excludedGroups: [] };
  const contraindicated = medicalContraindicatedKeys(profile);
  const wantProtein = Number(resolvedItem.values?.protein || 0) >= 12;
  const wantCarb = !wantProtein && Number(resolvedItem.values?.carbs || 0) >= 18;
  const candidates = Object.values(library.ingredients).filter(ing => {
    if (ing.key === resolvedItem.planningKey) return false;
    if (contraindicated.has(ing.key)) return false;
    if (!ingredientAllowed(ing, prefs, profile)) return false;
    if (wantProtein) return Number(ing.values?.protein || 0) >= 12;
    if (wantCarb) return Number(ing.values?.carbs || 0) >= 15;
    return true;
  });
  return candidates.slice(0, limit).map(ing => ({
    ingredientKey: ing.key,
    foodId: ing.food_id || ing.key,
    nameEn: ing.english || ing.label || ing.key,
    nameAr: ing.label || ing.english || ing.key
  }));
}

function evaluateItemClinicalSafety(item, s) {
  const profile = s?.profile || {};
  const diseases = new Set(Array.isArray(profile.diseases) ? profile.diseases : []);
  const excluded = new Set((s?.preferences?.excludedGroups || []).map(x => String(x).toLowerCase()));
  const contraindicated = medicalContraindicatedKeys(profile);
  const keys = new Set(item.subIngredientKeys || []);
  const blob = item.searchBlob || '';
  const warnings = [];
  const add = (code, severity, reasonCode, message) => {
    warnings.push({
      itemId: item.id,
      itemNameEn: item.nameEn,
      itemNameAr: item.nameAr,
      code,
      severity,
      reasonCode,
      message,
      suggestedAlternatives: pickSafeFoodAlternatives(item, s, 3)
    });
  };

  // 1. Hard medical & allergy blocks (structured allergen tags prevent false positives on peanuts, soy, almond milk, gluten-free, lactose-free)
  const structuredTags = new Set([
    ...(Array.isArray(item.allergens) ? item.allergens : resolveStructuredAllergens({ id: item.id, slug: item.key, planningKey: item.planningKey, name_en: item.nameEn })),
    ...[...keys].flatMap(k => {
      const sub = library.ingredients[k];
      return sub ? resolveStructuredAllergens({ id: sub.food_id || k, slug: k, planningKey: k, name_en: sub.english || sub.source_name || k }) : [];
    })
  ]);
  const isPlantMilkOrLactoseFree = /almond.?milk|oat.?milk|soy.?milk|coconut.?milk|lactose.?free|حليب\s*(?:لوز|شوفان|صويا|جوز)|خالي\s*من\s*اللاكتوز/i.test(blob);
  const isGlutenFreeText = /gluten.?free|خالي\s*من\s*الجلوتين/i.test(blob);
  const isPeanutOrSoyNotFava = /peanut|soy|سوداني|صويا/i.test(blob) && !/\b(fava|foul|taameya|falafel|broad\s*bean)\b/i.test(blob);

  if ((diseases.has('favism') || excluded.has('fava')) && (keys.has('fava') || keys.has('falafel') || structuredTags.has('fava') || (!isPeanutOrSoyNotFava && ALLERGEN_REGEX.fava.test(blob)))) {
    add('CUSTOM_MEAL_FAVISM_BLOCKED', 'blocked', 'FAVISM_CONTRAINDICATED', `${item.nameEn} contains fava or broad beans and is strictly blocked for favism safety.`);
  }
  if ((diseases.has('celiac') || excluded.has('gluten')) && !isGlutenFreeText && ([...keys].some(k => ['bread', 'wholebread', 'toast', 'pasta', 'bulgur', 'couscous', 'oats', 'tabbouleh', 'fattoush'].includes(k)) || structuredTags.has('gluten') || ALLERGEN_REGEX.gluten.test(blob))) {
    add('CUSTOM_MEAL_CELIAC_BLOCKED', 'blocked', 'CELIAC_GLUTEN_CONTRAINDICATED', `${item.nameEn} contains wheat, gluten, or unverified oats and is blocked for celiac safety.`);
  }
  for (const grp of ['dairy', 'eggs', 'fish', 'nuts', 'legumes', 'soy', 'meat', 'chicken']) {
    if (!excluded.has(grp)) continue;
    if (grp === 'dairy' && isPlantMilkOrLactoseFree) continue;
    const tagHit = structuredTags.has(grp) || (grp === 'fish' && structuredTags.has('shellfish')) || (grp === 'nuts' && (structuredTags.has('peanuts') || structuredTags.has('tree_nuts') || structuredTags.has('sesame')));
    const regexHit = (grp === 'meat' || grp === 'chicken')
      ? ALLERGEN_REGEX[grp].test(blob)
      : (grp === 'dairy' ? (!isPlantMilkOrLactoseFree && ALLERGEN_REGEX.dairy.test(blob)) : (!structuredTags.size && ALLERGEN_REGEX[grp].test(blob)));
    if (item.proteinGroup === grp || tagHit || regexHit) {
      add('CUSTOM_MEAL_ALLERGY_BLOCKED', 'blocked', `EXCLUDED_${grp.toUpperCase()}`, `${item.nameEn} conflicts with your declared ${grp} allergy or exclusion.`);
    }
  }
  if (isPregnantStatus(profile.maternalStatus) && (keys.has('liver') || MATERNAL_BLOCKED_RE.test(blob))) {
    add('CUSTOM_MEAL_MATERNAL_BLOCKED', 'blocked', 'PREGNANCY_CONTRAINDICATED', `${item.nameEn} is contraindicated during pregnancy (high retinol liver or high-mercury/raw seafood).`);
  }
  if ((diseases.has('hypertension') || diseases.has('kidney')) && item.values.sodium == null) {
    add('UNVERIFIED_SODIUM', 'blocked', 'SODIUM_UNVERIFIED_FOR_CONDITION', `${item.nameEn} lacks verified sodium data and cannot be used for a hypertension or kidney plan.`);
  }

  // 2. Dose-dependent / advisory warnings (with safe alternatives)
  if (diseases.has('gout') && ([...keys].some(k => contraindicated.has(k)) || GOUT_PURINE_RE.test(blob))) {
    add('CUSTOM_MEAL_GOUT_WARNING', 'warning', 'GOUT_HIGH_PURINE', `${item.nameEn} is high in purines; limit frequency or swap with a lower-purine protein for gout management.`);
  }
  if (diseases.has('cholesterol') && ([...keys].some(k => ['lamb', 'liver', 'wholemilk', 'shawarma_beef', 'mozzarella', 'feta'].includes(k)) || (item.values.saturated != null && item.values.saturated >= 5) || /bechamel|بشاميل/i.test(blob))) {
    add('CUSTOM_MEAL_CHOLESTEROL_WARNING', 'warning', 'CHOLESTEROL_SATURATED_FAT', `${item.nameEn} is high in saturated fat; keep portions small or swap with a leaner option for cholesterol control.`);
  }
  if (diseases.has('ibs') && ([...keys].some(k => contraindicated.has(k)) || IBS_FODMAP_RE.test(blob))) {
    add('CUSTOM_MEAL_IBS_WARNING', 'warning', 'IBS_HIGH_FODMAP', `${item.nameEn} may contain high-FODMAP ingredients that can trigger IBS symptoms.`);
  }
  if (diseases.has('lactose_intolerance') && !excluded.has('dairy') && !isPlantMilkOrLactoseFree && (item.proteinGroup === 'dairy' || structuredTags.has('dairy') || ALLERGEN_REGEX.dairy.test(blob))) {
    add('CUSTOM_MEAL_LACTOSE_WARNING', 'warning', 'LACTOSE_DAIRY_ALERT', `${item.nameEn} contains dairy; use a lactose-free preparation or choose a non-dairy alternative.`);
  }
  if ((diseases.has('hypertension') || diseases.has('kidney')) && item.values.sodium != null && (item.values.sodium >= 500 || [...keys].some(k => contraindicated.has(k)))) {
    add('CUSTOM_MEAL_SODIUM_WARNING', 'warning', 'HIGH_SODIUM_DISH', `${item.nameEn} has elevated sodium (${item.values.sodium} mg/100g); keep portions modest to stay under your daily sodium limit.`);
  }
  const hasGlycemic = ['diabetes', 'diabetes_t1', 'diabetes_t2', 'insulin_resistance', 'pcos'].some(d => diseases.has(d));
  if (hasGlycemic && (keys.has('honey') || keys.has('dates') || (item.values.sugars != null && item.values.sugars >= 18) || GLYCEMIC_SPIKE_RE.test(blob))) {
    add('CUSTOM_MEAL_GLYCEMIC_WARNING', 'warning', 'HIGH_GLYCEMIC_LOAD', `${item.nameEn} has a high glycemic load; pair with fiber and lean protein or swap with a lower-glycemic carbohydrate.`);
  }

  return warnings;
}

function solveComboMeal(combo, slot, targetEnergy, targetProtein, mealId, region = 'egypt') {
  const items = combo.resolvedItems;
  const grams = items.map(it => it.baseGrams);

  const calcTotals = arr => {
    let energy = 0, protein = 0, carbs = 0, fat = 0, fiber = 0, saturated = 0, sodium = 0;
    let hasFiber = true, hasSat = true, hasSodium = true;
    for (let i = 0; i < items.length; i++) {
      const f = arr[i] / 100;
      const v = items[i].values;
      energy += Number(v.energy || 0) * f;
      protein += Number(v.protein || 0) * f;
      carbs += Number(v.carbs || 0) * f;
      fat += Number(v.fat || 0) * f;
      if (v.fiber == null) hasFiber = false; else fiber += Number(v.fiber) * f;
      if (v.saturated == null) hasSat = false; else saturated += Number(v.saturated) * f;
      if (v.sodium == null) hasSodium = false; else sodium += Number(v.sodium) * f;
    }
    return {
      energy,
      protein,
      carbs,
      fat,
      fiber: hasFiber ? fiber : null,
      saturated: hasSat ? saturated : null,
      sodium: hasSodium ? sodium : null
    };
  };

  // Step 1: Uniform bounded energy scaling (clamped to realistic human portions)
  const baseTotals = calcTotals(grams);
  if (baseTotals.energy > 0 && targetEnergy > 0) {
    const ratio = targetEnergy / baseTotals.energy;
    for (let i = 0; i < items.length; i++) {
      grams[i] = Math.max(items[i].minGrams, Math.min(items[i].maxGrams, grams[i] * ratio));
    }
  }

  // Step 2: Protein-balancing pass when combo mixes protein-dense and carb/fat-dense items
  if (items.length >= 2) {
    const proteinIdxs = items.map((it, idx) => (Number(it.values.protein || 0) >= 12 ? idx : -1)).filter(i => i >= 0);
    const otherIdxs = items.map((_, idx) => (!proteinIdxs.includes(idx) ? idx : -1)).filter(i => i >= 0);
    if (proteinIdxs.length > 0 && otherIdxs.length > 0) {
      for (let iter = 0; iter < 6; iter++) {
        const cur = calcTotals(grams);
        if (cur.protein >= targetProtein * 0.95) break;
        for (const pi of proteinIdxs) {
          grams[pi] = Math.min(items[pi].maxGrams, grams[pi] * 1.12);
        }
        const afterBoost = calcTotals(grams);
        if (afterBoost.energy > targetEnergy * 1.05) {
          const excessKcal = afterBoost.energy - targetEnergy;
          const otherKcal = otherIdxs.reduce((sum, oi) => sum + Number(items[oi].values.energy || 0) * (grams[oi] / 100), 0);
          if (otherKcal > 0) {
            const trimFactor = Math.max(0.55, 1 - excessKcal / otherKcal);
            for (const oi of otherIdxs) {
              grams[oi] = Math.max(items[oi].minGrams, grams[oi] * trimFactor);
            }
          }
        }
      }
    }
  }

  const finalGrams = grams.map((val, idx) => roundPortionGrams(val, items[idx].minGrams));
  const totals = calcTotals(finalGrams);
  const ingredients = items.map((it, idx) => {
    const g = finalGrams[idx];
    const servingLabel = formatPracticalServingSummary(it.planningKey || it.key, g, { region }) || `${g} g`;
    return {
      key: it.planningKey || it.key,
      food_id: it.foodId,
      name: it.nameEn,
      name_ar: it.nameAr,
      state: it.state || 'cooked',
      grams: g,
      serving_label: servingLabel
    };
  });

  const displayName = combo.title || items.map(i => i.nameEn).join(' + ');
  const displayNameAr = combo.title || items.map(i => i.nameAr).join(' + ');

  return {
    id: mealId,
    slot,
    target_energy: Math.round(targetEnergy),
    source: 'user_custom_combo',
    autoFilled: false,
    fillReason: null,
    snapshot: {
      template_id: `custom_${slot}_${mealId.slice(0, 8)}`,
      name: displayName,
      name_ar: displayNameAr,
      slot,
      source: 'user_custom_combo',
      values: {
        energy: String(Math.round(totals.energy)),
        protein: String(r1(totals.protein) ?? 0),
        carbs: String(r1(totals.carbs) ?? 0),
        fat: String(r1(totals.fat) ?? 0),
        ...(totals.fiber != null ? { fiber: String(r1(totals.fiber)) } : {}),
        ...(totals.saturated != null ? { saturated: String(r1(totals.saturated)) } : {}),
        ...(totals.sodium != null ? { sodium: String(Math.round(totals.sodium)) } : {})
      },
      ingredients
    }
  };
}

function buildAutoFillMealForSlot(slot, targetEnergy, targetProtein, prefs, profile, templates, dayIdx, mealId) {
  const canonicalSlot = slot === 'suhoor' ? 'breakfast' : (slot === 'iftar' ? 'lunch' : (slot === 'ramadan_snack' ? 'snack' : slot));
  const pool = templates.filter(t => Array.isArray(t.meal_slots) ? t.meal_slots.includes(canonicalSlot) : t.slot === canonicalSlot);
  const fallbackPool = pool.length ? pool : templates;
  if (!fallbackPool.length) return null;
  const diseases = new Set(Array.isArray(profile?.diseases) ? profile.diseases : []);
  const fitOpts = {
    capProtein: diseases.has('kidney') || diseases.has('gout'),
    reduceCarbs: diseases.has('diabetes') || diseases.has('pcos') || prefs?.diet === 'low_carb'
  };
  for (let offset = 0; offset < Math.min(fallbackPool.length, 8); offset++) {
    const picked = fallbackPool[(dayIdx + offset) % fallbackPool.length];
    try {
      const snapshot = fitMeal(picked, targetEnergy, targetProtein, library, fitOpts);
      if (snapshot?.values) {
        return {
          id: mealId,
          slot,
          target_energy: Math.round(targetEnergy),
          source: 'curafit_autofill',
          autoFilled: true,
          fillReason: 'MISSING_SLOT_FILL',
          snapshot: { ...snapshot, slot, source: 'curafit_autofill' }
        };
      }
    } catch {}
  }
  return null;
}

function buildProteinComplementMeal(proteinGapG, maxKcalBudget, s, mealId) {
  const profile = s?.profile || {};
  const prefs = s?.preferences || { diet: 'balanced', region: 'egypt', budget: 'medium', excludedGroups: [] };
  const contraindicated = medicalContraindicatedKeys(profile);
  const priorityKeys = ['chicken', 'greekyogurt', 'cottage', 'egg', 'eggwhite', 'fish', 'tuna', 'lentils', 'chickpeas'];
  for (const k of priorityKeys) {
    const ing = library.ingredients[k];
    if (!ing) continue;
    if (contraindicated.has(k)) continue;
    if (!ingredientAllowed(ing, prefs, profile)) continue;
    const p100 = Number(ing.values?.protein || 0);
    const e100 = Number(ing.values?.energy || 0);
    if (p100 < 8 || e100 <= 0) continue;
    let g = roundPortionGrams((proteinGapG / p100) * 100, 30);
    const maxByKcal = maxKcalBudget > 50 ? roundPortionGrams((maxKcalBudget / e100) * 100, 30) : 200;
    g = Math.max(Number(ing.min_g ?? ing.min_grams ?? 60), Math.min(Number(ing.max_g ?? ing.max_grams ?? 220), maxByKcal, g));
    const f = g / 100;
    const servingLabel = formatPracticalServingSummary(k, g, { region: prefs.region || 'egypt' }) || `${g} g`;
    return {
      id: mealId,
      slot: 'snack',
      target_energy: Math.round(e100 * f),
      source: 'curafit_autofill',
      autoFilled: true,
      fillReason: 'PROTEIN_GAP_COMPLEMENT',
      snapshot: {
        template_id: `autofill_protein_${k}`,
        name: `Protein Boost: ${ing.english || ing.label || k}`,
        name_ar: `إضافة بروتين: ${ing.label || k}`,
        slot: 'snack',
        source: 'curafit_autofill',
        values: {
          energy: String(Math.round(e100 * f)),
          protein: String(r1(p100 * f) ?? 0),
          carbs: String(r1(Number(ing.values?.carbs || 0) * f) ?? 0),
          fat: String(r1(Number(ing.values?.fat || 0) * f) ?? 0),
          ...(ing.values?.fiber != null ? { fiber: String(r1(Number(ing.values.fiber) * f)) } : {}),
          ...(ing.values?.saturated != null ? { saturated: String(r1(Number(ing.values.saturated) * f)) } : {}),
          ...(ing.values?.sodium != null ? { sodium: String(Math.round(Number(ing.values.sodium) * f)) } : {})
        },
        ingredients: [{
          key: k,
          food_id: ing.food_id || k,
          name: ing.english || ing.label || k,
          name_ar: ing.label || k,
          state: ing.state || 'cooked',
          grams: g,
          serving_label: servingLabel
        }]
      }
    };
  }
  return null;
}

export function buildCustomHybridMealPlan(s, body = {}, { previewOnly = false, now = clockNow() } = {}) {
  if (!s?.profile) {
    throw apiError('PROFILE_REQUIRED', 'Complete onboarding profile generation before using the custom meal plan builder.', { status: 400 });
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw apiError('INVALID_REQUEST_BODY', 'Custom meal builder payload must be a JSON object.', { status: 400 });
  }
  const rawSlots = body.slots;
  if (!rawSlots || typeof rawSlots !== 'object' || Array.isArray(rawSlots)) {
    throw apiError('CUSTOM_MEAL_INVALID', 'Provide a slots object mapping meal slots to your preferred dishes.', { status: 400 });
  }

  const tz = s.profile.timezone || clockTimeZone() || 'Africa/Cairo';
  const today = localDate(now, tz);
  const startDate = body.startDate ? String(body.startDate).trim() : today;
  if (!validDate(startDate)) {
    throw apiError('INVALID_DATE', 'startDate must be a valid YYYY-MM-DD calendar date.', { status: 400 });
  }

  const autoFillGaps = body.autoFillGaps === true;
  const prefs = s.preferences || { diet: 'balanced', region: 'egypt', budget: 'medium', meals: 4, excludedGroups: [] };
  const isRamadan = Boolean(s.ramadanMode?.enabled);
  const activeSlotDefs = isRamadan
    ? [
        { id: 'suhoor', slot: 'suhoor', share: 0.35 },
        { id: 'iftar', slot: 'iftar', share: 0.50 },
        { id: 'ramadan_snack', slot: 'ramadan_snack', share: 0.15 }
      ]
    : (daySlots(prefs.meals || 4, prefs.diet || 'balanced') || [
        { id: 'breakfast', slot: 'breakfast', share: 0.25 },
        { id: 'lunch', slot: 'lunch', share: 0.35 },
        { id: 'dinner', slot: 'dinner', share: 0.25 },
        { id: 'snack', slot: 'snack', share: 0.15 }
      ]);

  // Parse and validate every user-supplied slot combo
  const userSlots = new Map();
  const clinicalWarnings = [];
  const seenWarningKey = new Set();
  let totalUserCombos = 0;

  for (const [slotName, combos] of Object.entries(rawSlots)) {
    if (!VALID_SLOTS.has(slotName)) {
      throw apiError('CUSTOM_MEAL_INVALID', `Unsupported meal slot ${slotName}.`, { status: 400, params: { slot: slotName } });
    }
    if (!Array.isArray(combos) || combos.length > 7) {
      throw apiError('CUSTOM_MEAL_INVALID', `Slot ${slotName} must be an array of 0 to 7 meal choices.`, { status: 400, params: { slot: slotName } });
    }
    const parsedCombos = [];
    for (const combo of combos) {
      if (!combo || typeof combo !== 'object' || !Array.isArray(combo.items) || combo.items.length < 1 || combo.items.length > 8) {
        throw apiError('CUSTOM_MEAL_INVALID', `Each meal choice in ${slotName} must contain between 1 and 8 items.`, { status: 400, params: { slot: slotName } });
      }
      const resolvedItems = combo.items.map(it => resolveBuilderItem(it, s));
      for (const item of resolvedItems) {
        for (const w of evaluateItemClinicalSafety(item, s)) {
          const wk = `${w.itemId}:${w.code}`;
          if (!seenWarningKey.has(wk)) {
            seenWarningKey.add(wk);
            clinicalWarnings.push({ ...w, slot: slotName });
          }
        }
      }
      parsedCombos.push({
        title: combo.title ? String(combo.title).trim().slice(0, 100) : null,
        resolvedItems
      });
      totalUserCombos++;
    }
    if (parsedCombos.length > 0) userSlots.set(slotName, parsedCombos);
  }

  if (totalUserCombos === 0) {
    throw apiError('CUSTOM_MEAL_INVALID', 'Select at least one household dish or meal combo in slots.', { status: 400 });
  }

  // Resolve daily calorie & macro targets
  const prevPlan = activePlan(s);
  const baseTargets = prevPlan?.targets
    ? structuredClone(prevPlan.targets)
    : applyDietMacroTargets(estimateNeeds(s.profile), prefs.diet || 'balanced', s.profile);
  if (s.nutritionAdjustment?.energy != null && Number.isFinite(Number(s.nutritionAdjustment.energy))) {
    baseTargets.energy = Number(s.nutritionAdjustment.energy);
  }
  const safeFloor = minSafeEnergyFloor(s.profile);
  const diseases = new Set(Array.isArray(s.profile.diseases) ? s.profile.diseases : []);
  const sodiumCeiling = diseases.has('kidney')
    ? CLINICAL_CONSTANTS.CKD_SODIUM_LIMIT_MG
    : (diseases.has('hypertension') || prefs.diet === 'dash' ? CLINICAL_CONSTANTS.HYPERTENSION_SODIUM_LIMIT_MG : null);
  const minSafeProteinG = Math.round(Math.max(45, Number(s.profile.weight || 70) * 0.8));

  const contraindicated = medicalContraindicatedKeys(s.profile);
  const templates = autoFillGaps
    ? planningTemplates(library, prefs, true, s.profile).filter(t =>
        Array.isArray(t.items) && t.items.length > 0 && t.items.every(it => {
          const ing = library.ingredients[it.key];
          return ing && !contraindicated.has(it.key) && ingredientAllowed(ing, prefs, s.profile);
        })
      )
    : [];
  const workoutDays = new Set(Array.isArray(s.profile.workoutDays) ? s.profile.workoutDays : []);
  const dayCount = previewOnly ? 1 : 7;
  const days = [];
  const gaps = [];
  const dayWarnings = [];

  for (let dIdx = 0; dIdx < dayCount; dIdx++) {
    const date = addDays(startDate, dIdx);
    const dow = new Date(`${date}T12:00:00Z`).getUTCDay();
    const isWorkoutDay = workoutDays.has(dow);
    const dayTargets = structuredClone(baseTargets);
    if (prefs.carbCycling === true && baseTargets.energy) {
      const mult = isWorkoutDay ? CLINICAL_CONSTANTS.CARB_CYCLING_WORKOUT_MULTIPLIER : CLINICAL_CONSTANTS.CARB_CYCLING_REST_MULTIPLIER;
      dayTargets.energy = Math.max(safeFloor, Math.round((Number(baseTargets.energy) * mult) / 10) * 10);
    }

    const totalShare = activeSlotDefs.reduce((sum, sd) => sum + Number(sd.share || STANDARD_SLOT_SHARES[sd.slot] || 0.25), 0) || 1;
    const meals = [];
    const slotRepeat = new Map();

    for (let sIdx = 0; sIdx < activeSlotDefs.length; sIdx++) {
      const slotDef = activeSlotDefs[sIdx];
      const slot = slotDef.slot;
      const repIdx = slotRepeat.get(slot) || 0;
      slotRepeat.set(slot, repIdx + 1);
      const share = Number(slotDef.share || STANDARD_SLOT_SHARES[slot] || 0.25) / totalShare;
      const slotKcal = Number(dayTargets.energy || 2000) * share;
      const slotProt = Number(dayTargets.protein || 120) * share;
      const choices = userSlots.get(slot);
      const mealId = `cm_${dIdx}_${slotDef.id || slot}_${crypto.randomUUID().slice(0, 8)}`;

      if (choices && choices.length > 0) {
        const chosen = choices[(dIdx + repIdx) % choices.length];
        meals.push(solveComboMeal(chosen, slot, slotKcal, slotProt, mealId, prefs.region || 'egypt'));
      } else if (autoFillGaps) {
        const autoMeal = buildAutoFillMealForSlot(slot, slotKcal, slotProt, prefs, s.profile, templates, dIdx + repIdx, mealId);
        if (autoMeal) {
          meals.push(autoMeal);
        } else {
          gaps.push({ date, slot, type: 'MISSING_SLOT', severity: 'hard', message: `No compatible template available to auto-fill ${slot} on ${date}.` });
        }
      } else {
        gaps.push({ date, slot, type: 'MISSING_SLOT', severity: 'advisory', message: `No dishes selected for ${slot} on ${date}; enable autoFillGaps or add a meal choice.` });
      }
    }

    let summary = sumSnapshots(meals.map(m => m.snapshot));
    const currentProt = Number(summary?.values?.protein || 0);
    const currentKcal = Number(summary?.values?.energy || 0);
    const targetProt = Number(dayTargets.protein || 110);
    const targetKcal = Number(dayTargets.energy || 2000);

    // Smart Protein Complement when user's home dishes leave a meaningful protein gap
    if (autoFillGaps && currentProt < targetProt * 0.85) {
      const protShortfall = Math.max(15, targetProt - currentProt);
      const kcalHeadroom = Math.max(180, (targetKcal * 1.12) - currentKcal);
      const comp = buildProteinComplementMeal(protShortfall, kcalHeadroom, s, `cm_${dIdx}_comp_${crypto.randomUUID().slice(0, 8)}`);
      if (comp) {
        meals.push(comp);
        summary = sumSnapshots(meals.map(m => m.snapshot));
      }
    }

    const finalKcal = Number(summary?.values?.energy || 0);
    const finalProt = Number(summary?.values?.protein || 0);
    const finalSat = summary?.values?.saturated != null ? Number(summary.values.saturated) : null;
    const finalSodium = summary?.values?.sodium != null ? Number(summary.values.sodium) : null;

    if (finalKcal < safeFloor) {
      gaps.push({
        date,
        type: 'ENERGY_BELOW_SAFE_FLOOR',
        severity: 'hard',
        deficitOrExcess: Math.round(safeFloor - finalKcal),
        message: `Day ${date} provides ${Math.round(finalKcal)} kcal, below the safe minimum (${safeFloor} kcal). Enable autoFillGaps or add more meals.`
      });
    } else if (finalKcal > CLINICAL_CONSTANTS.MAX_ENERGY_CEILING) {
      gaps.push({
        date,
        type: 'ENERGY_OUT_OF_BOUNDS',
        severity: 'hard',
        deficitOrExcess: Math.round(finalKcal - CLINICAL_CONSTANTS.MAX_ENERGY_CEILING),
        message: `Day ${date} exceeds the maximum daily energy ceiling (${CLINICAL_CONSTANTS.MAX_ENERGY_CEILING} kcal).`
      });
    }

    if (finalProt < minSafeProteinG) {
      gaps.push({
        date,
        type: 'PROTEIN_BELOW_TARGET',
        severity: 'hard',
        deficitOrExcess: Math.round(minSafeProteinG - finalProt),
        message: `Day ${date} provides ${Math.round(finalProt)} g protein, below the safe baseline (${minSafeProteinG} g). Enable autoFillGaps or add a protein dish.`
      });
    } else if (finalProt < targetProt * 0.85) {
      gaps.push({
        date,
        type: 'PROTEIN_BELOW_TARGET',
        severity: 'advisory',
        deficitOrExcess: Math.round(targetProt - finalProt),
        message: `Day ${date} is ${Math.round(targetProt - finalProt)} g below your ideal protein target (${Math.round(targetProt)} g).`
      });
    }

    if (sodiumCeiling != null) {
      if (finalSodium == null) {
        gaps.push({
          date,
          type: 'UNVERIFIED_SODIUM',
          severity: 'hard',
          message: `Day ${date} contains items without verified sodium values required for hypertension or kidney plans.`
        });
      } else if (finalSodium > sodiumCeiling) {
        gaps.push({
          date,
          type: 'SODIUM_LIMIT_EXCEEDED',
          severity: 'hard',
          deficitOrExcess: Math.round(finalSodium - sodiumCeiling),
          message: `Day ${date} sodium (${Math.round(finalSodium)} mg) exceeds your clinical ceiling (${sodiumCeiling} mg).`
        });
      }
    }

    if (diseases.has('cholesterol') && finalSat != null && finalKcal > 0 && (finalSat * 9) / finalKcal > CLINICAL_CONSTANTS.CHOLESTEROL_MAX_SAT_FAT_SHARE) {
      dayWarnings.push({ date, messages: ['Saturated fat exceeds 8% of daily calories; consider lighter dairy or lean protein swaps.'] });
    }

    days.push({
      date,
      is_workout_day: isWorkoutDay,
      userModified: true,
      targets: dayTargets,
      meals: meals.map(m => ({ ...m, userModified: true, snapshot: m.snapshot ? { ...m.snapshot, user_modified: true } : m.snapshot })),
      summary
    });
  }

  const hasBlockedClinical = clinicalWarnings.some(w => w.severity === 'blocked');
  const hasHardGaps = gaps.some(g => g.severity === 'hard');
  const avgEnergy = Math.round(days.reduce((s0, d) => s0 + Number(d.summary?.values?.energy || 0), 0) / Math.max(1, days.length));
  const avgProtein = Math.round((days.reduce((s0, d) => s0 + Number(d.summary?.values?.protein || 0), 0) / Math.max(1, days.length)) * 10) / 10;

  return {
    previewOnly: Boolean(previewOnly),
    autoFillGaps,
    canCommit: !hasBlockedClinical && !hasHardGaps,
    hasBlockedClinical,
    hasHardGaps,
    startDate,
    endDate: days.at(-1)?.date || startDate,
    targets: baseTargets,
    dailyTotalsSummary: {
      targetEnergy: Math.round(Number(baseTargets.energy || 2000)),
      targetProtein: Math.round(Number(baseTargets.protein || 120)),
      averagePlannedEnergy: avgEnergy,
      averagePlannedProtein: avgProtein
    },
    clinicalWarnings,
    gaps,
    warnings: dayWarnings,
    days
  };
}

export function applyCommitCustomMealPlan(s, p = {}, now = clockNow()) {
  const result = buildCustomHybridMealPlan(s, p, { previewOnly: false, now });
  if (result.hasBlockedClinical) {
    const blocked = result.clinicalWarnings.filter(w => w.severity === 'blocked');
    throw apiError(
      'CUSTOM_MEAL_CLINICAL_BLOCKED',
      'One or more chosen foods conflict with your declared medical conditions or allergies and must be replaced before saving.',
      {
        status: 422,
        params: { count: blocked.length },
        details: { clinicalWarnings: blocked }
      }
    );
  }
  if (result.hasHardGaps) {
    const hardGaps = result.gaps.filter(g => g.severity === 'hard');
    throw apiError(
      'CUSTOM_MEAL_PLAN_INFEASIBLE',
      'Your selected dishes do not meet minimum safe calorie, protein, or sodium limits. Enable autoFillGaps or add balanced dishes.',
      {
        status: 422,
        params: { count: hardGaps.length },
        details: { gaps: hardGaps }
      }
    );
  }

  const prev = activePlan(s);
  const tz = s.profile.timezone || clockTimeZone() || 'Africa/Cairo';
  const today = localDate(now, tz);
  const days = structuredClone(result.days);
  if (p?.preserveToday === true && prev) {
    const prevToday = (prev.days || []).find(d => d.date === today);
    if (prevToday && days[0]?.date === today) {
      days[0] = structuredClone(prevToday);
    }
  }

  const next = {
    id: `plan-${crypto.randomUUID()}`,
    parent_id: prev?.id || null,
    start_date: days[0]?.date || result.startDate,
    end_date: days.at(-1)?.date || result.endDate,
    source: 'user_hybrid_builder',
    autoFillGaps: result.autoFillGaps,
    profile: structuredClone(s.profile),
    preferences: structuredClone(s.preferences || {}),
    targets: structuredClone(result.targets),
    days,
    warnings: result.warnings,
    clinicalWarnings: result.clinicalWarnings,
    changeReason: 'Custom household hybrid meal plan created',
    engine_version: ENGINE_VERSION,
    data_version: library.data_version,
    created_at: isoNow()
  };

  s.plans ||= [];
  if (prev?.id) migratePlanGroceryChecks(s, prev.id, next.id, next.created_at);
  s.plans.push(next);
  s.active_plan_id = next.id;
  s.history ||= [];
  s.history.push({
    at: isoNow(),
    kind: 'custom_meal_plan_committed',
    previousId: prev?.id || null,
    nextId: next.id,
    autoFillGaps: result.autoFillGaps
  });
  for (const a of s.adaptations || []) {
    if (a.status === 'pending' && ['calories', 'maintenance'].includes(a.kind)) {
      a.status = 'superseded';
      a.supersededAt = isoNow();
    }
  }
  return next;
}
