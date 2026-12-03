// Modular Egyptian Culinary Pairing & 1-to-1 Component Swap Engine.
// Acyclic module: depends only on planner-household.mjs and data/egyptian-curated-catalog.json.
import curatedCatalog from './data/egyptian-curated-catalog.json' with { type: 'json' };
import { resolveEgyptianHouseholdMeasure } from './planner-household.mjs';

const TIER_RANK = Object.freeze({ low: 1, medium: 2, high: 3 });

// Cooking oils and minor aromatics/seasonings stay counted in macros & Meal Detail,
// but render as a muted cooking-prep note on the main meal card rather than swappable rows.
export const COOKING_PREP_KEYS = new Set(['olive', 'sunfloweroil', 'garlic', 'onion', 'lemon', 'parsley']);
const NON_SWAPPABLE_KEYS = COOKING_PREP_KEYS;
export const SWAPPABLE_HEALTHY_FATS = new Set(['peanuts', 'almonds', 'walnuts', 'cashews', 'peanutbutter', 'avocado']);

// Clean everyday Egyptian Arabic display names replacing academic/USDA reference suffixes.
export const CLEAN_INGREDIENT_AR_NAMES = Object.freeze({
  bread: 'عيش بلدي',
  wholebread: 'عيش أسمر',
  cottage: 'جبنة قريش',
  fish: 'سمك بلطي مشوي',
  seabass: 'سمك قاروص مشوي',
  beef: 'لحم بقري مشوي',
  chicken: 'صدور فراخ مشوية',
  chickenthigh: 'وراك فراخ مشوية',
  chickenboiled: 'فراخ مسلوقة',
  eggwhite: 'بياض بيض مطبوخ',
  tuna: 'تونة مصفاة',
  falafel: 'طعمية بيتي',
  mozzarella: 'جبنة موتزاريلا لايت',
  milk: 'لبن قليل الدسم',
  soybeans: 'فول صويا مسلوق',
  oats: 'شوفان',
  potato: 'بطاطس مسلوقة',
  dates: 'تمر',
  peanuts: 'فول سوداني محمص',
  tahini: 'طحينة',
  tomato: 'طماطم طازجة',
  cucumber: 'خيار طازج',
  pepper: 'فلفل أخضر رومي',
  lettuce: 'خس طازج',
  cabbage: 'كرنب سلطة',
  carrot: 'جزر طازج',
  spinach: 'سبانخ مطبوخة',
  broccoli: 'بروكلي مسلوق',
  lemon: 'ليمون',
  apple: 'تفاح',
  banana: 'موز',
  orange: 'برتقال',
  guava: 'جوافة',
  mango: 'مانجو',
  melon: 'كنتالوب',
  watermelon: 'بطيخ',
  grape: 'عنب'
});

// Clean everyday English display names for all 94 planning ingredients (eliminating raw USDA/Toukh strings).
export const CLEAN_INGREDIENT_EN_NAMES = Object.freeze({
  fava: 'Boiled Fava Beans',
  lentils: 'Boiled Lentils',
  chickpeas: 'Boiled Chickpeas',
  kidney: 'Boiled Red Kidney Beans',
  whitebeans: 'Boiled White Beans',
  egg: 'Boiled Egg',
  bread: 'Baladi Bread',
  wholebread: 'Whole-Wheat Pita',
  yogurt: 'Low-Fat Plain Yogurt',
  cottage: 'Cottage Cheese',
  chicken: 'Grilled Chicken Breast',
  fish: 'Grilled Tilapia',
  beef: 'Grilled Lean Beef',
  rice: 'Cooked White Rice',
  brownrice: 'Cooked Brown Rice',
  pasta: 'Boiled Pasta',
  potato: 'Boiled Potatoes',
  oats: 'Oats',
  tomato: 'Fresh Tomatoes',
  cucumber: 'Fresh Cucumber',
  spinach: 'Cooked Spinach',
  broccoli: 'Steamed Broccoli',
  apple: 'Fresh Apple',
  banana: 'Banana',
  orange: 'Fresh Orange',
  dates: 'Dates',
  peanuts: 'Roasted Peanuts',
  almonds: 'Almonds',
  olive: 'Olive Oil',
  feta: 'Feta Cheese',
  milk: 'Low-Fat Milk',
  eggwhite: 'Cooked Egg Whites',
  chickenthigh: 'Grilled Chicken Thigh',
  peas: 'Cooked Green Peas',
  greenbeans: 'Cooked Green Beans',
  okra: 'Cooked Okra',
  zucchini: 'Cooked Zucchini',
  eggplant: 'Cooked Eggplant',
  carrotcooked: 'Cooked Carrots',
  carrot: 'Fresh Carrots',
  pepper: 'Green Bell Pepper',
  lettuce: 'Fresh Lettuce',
  cabbage: 'Shredded Cabbage',
  onion: 'Cooked Onions',
  garlic: 'Garlic',
  parsley: 'Fresh Parsley',
  lemon: 'Fresh Lemon',
  tahini: 'Tahini',
  bulgur: 'Cooked Bulgur',
  couscous: 'Cooked Couscous',
  guava: 'Fresh Guava',
  mango: 'Fresh Mango',
  melon: 'Cantaloupe',
  watermelon: 'Watermelon',
  fig: 'Fresh Figs',
  grape: 'Fresh Grapes',
  strawberry: 'Fresh Strawberries',
  pear: 'Fresh Pear',
  tomatocooked: 'Stewed Tomatoes',
  friedegg: 'Fried Egg',
  chickenboiled: 'Boiled Chicken Breast',
  shrimp: 'Boiled Shrimp',
  seabass: 'Grilled Sea Bass',
  greekyogurt: 'Low-Fat Greek Yogurt',
  wholemilk: 'Whole Milk',
  mozzarella: 'Light Mozzarella',
  tuna: 'Drained Tuna',
  salmon: 'Baked Salmon',
  turkey: 'Roasted Turkey Breast',
  lamb: 'Roasted Lamb',
  liver: 'Pan-Seared Beef Liver',
  shawarma_chicken: 'Grilled Chicken Shawarma',
  shawarma_beef: 'Grilled Beef Shawarma',
  falafel: 'Egyptian Falafel',
  sweetpotato: 'Baked Sweet Potato',
  toast: 'Whole-Wheat Toast',
  basmati: 'Cooked Basmati Rice',
  quinoa: 'Cooked Quinoa',
  peanutbutter: 'Peanut Butter',
  honey: 'Honey',
  avocado: 'Fresh Avocado',
  walnuts: 'Walnuts',
  cashews: 'Roasted Cashews',
  tabbouleh: 'Tabbouleh',
  fattoush: 'Fattoush',
  babaghanouj: 'Baba Ghanoush',
  soybeans: 'Boiled Soybeans',
  sunfloweroil: 'Sunflower Oil',
  taro: 'Cooked Taro',
  corn: 'Sweet Corn',
  mushrooms: 'Cooked Mushrooms',
  cauliflower: 'Cooked Cauliflower',
  beetroot: 'Boiled Beets',
  pumpkin: 'Cooked Pumpkin'
});

/**
 * Resolves canonical clean Arabic display names by structured English ingredient key,
 * relying on normalized source datasets with zero Arabic runtime regex heuristics.
 */
export function sanitizeFoodDisplayName(rawName, key = null) {
  if (key && Object.hasOwn(CLEAN_INGREDIENT_AR_NAMES, key)) {
    return CLEAN_INGREDIENT_AR_NAMES[key];
  }
  return String(rawName || '').trim();
}

/**
 * Resolves canonical clean English display names by structured ingredient key,
 * eliminating raw USDA / Toukh academic descriptors from client-facing English surfaces.
 */
export function sanitizeFoodDisplayNameEn(rawName, key = null) {
  if (key && Object.hasOwn(CLEAN_INGREDIENT_EN_NAMES, key)) {
    return CLEAN_INGREDIENT_EN_NAMES[key];
  }
  return String(rawName || '').trim();
}

// Slot-aware Egyptian culinary allow-lists by role so swaps always feel authentic in Egypt.
const BREAKFAST_PROTEINS = new Set([
  'fava', 'egg', 'friedegg', 'eggwhite', 'cottage', 'feta', 'mozzarella',
  'falafel', 'tuna', 'turkey', 'greekyogurt', 'chickpeas'
]);
const LUNCH_DINNER_PROTEINS = new Set([
  'chicken', 'chickenthigh', 'chickenboiled', 'beef', 'lamb', 'turkey', 'liver',
  'fish', 'seabass', 'salmon', 'shrimp', 'tuna',
  'lentils', 'whitebeans', 'kidney', 'chickpeas', 'fava',
  'shawarma_chicken', 'shawarma_beef', 'egg', 'friedegg', 'eggwhite', 'cottage', 'feta', 'mozzarella', 'falafel'
]);
const BREAKFAST_CARBS = new Set(['bread', 'wholebread', 'toast', 'oats', 'sweetpotato']);
const LUNCH_DINNER_CARBS = new Set([
  'rice', 'basmati', 'brownrice', 'pasta', 'bread', 'wholebread', 'toast',
  'potato', 'sweetpotato', 'bulgur', 'couscous', 'quinoa'
]);
const BREAKFAST_VEGS = new Set(['tomato', 'cucumber', 'pepper', 'lettuce', 'spinach', 'mushrooms']);
const LUNCH_DINNER_VEGS = new Set([
  'tomato', 'cucumber', 'pepper', 'lettuce', 'carrot', 'carrotcooked',
  'okra', 'peas', 'greenbeans', 'zucchini', 'spinach', 'eggplant', 'broccoli',
  'mushrooms', 'cabbage', 'tabbouleh', 'fattoush', 'babaghanouj', 'beetroot', 'tomatocooked'
]);
const SEAFOOD_KEYS = new Set(['fish', 'seabass', 'salmon', 'shrimp', 'tuna']);
const RED_STEW_VEGS = new Set(['okra', 'peas', 'taro', 'greenbeans', 'spinach', 'whitebeans', 'kidney']);
const COLD_DAIRY_KEYS = new Set(['milk', 'wholemilk', 'yogurt', 'greekyogurt', 'cottage', 'feta', 'mozzarella']);
const GRILL_MEAT_KEYS = new Set(['chicken', 'chickenthigh', 'beef', 'lamb', 'turkey', 'shawarma_chicken', 'shawarma_beef', 'liver']);

export const HARD_ANTI_PATTERNS = Object.freeze(curatedCatalog.antiPatterns || []);

/**
 * Maps a planning ingredient role into a canonical English client component role.
 */
export function resolveComponentRole(ingredient, componentDefRole = null) {
  if (!ingredient) return 'dish';
  if (COOKING_PREP_KEYS.has(ingredient.key)) return 'cooking_prep';
  if (componentDefRole === 'main' && ingredient.role === 'protein') return 'protein';
  if (componentDefRole === 'starch' || ingredient.role === 'carb') return 'carb';
  if (componentDefRole === 'side' || ingredient.role === 'veg') return 'veg_side';
  if (ingredient.role === 'protein') return 'protein';
  if (ingredient.role === 'fat') return 'fat_addon';
  if (ingredient.role === 'fruit') return 'fruit';
  if (ingredient.role === 'dairy') return 'dairy';
  return 'dish';
}

/**
 * Determines whether an ingredient inside a meal snapshot should show an inline single-component swap action.
 */
export function isSwappableComponent(ingredient, grams) {
  if (!ingredient || !ingredient.key) return false;
  if (NON_SWAPPABLE_KEYS.has(ingredient.key)) return false;
  const numericGrams = Number(grams || 0);
  if (!Number.isFinite(numericGrams) || numericGrams < 15) return false;
  if (ingredient.role === 'fat') return SWAPPABLE_HEALTHY_FATS.has(ingredient.key);
  return ['protein', 'carb', 'veg', 'fruit', 'dairy'].includes(ingredient.role);
}

export const MAX_COMPONENT_REMOVALS_PER_MEAL = 2;
export const MIN_MEAL_ENERGY_AFTER_REMOVAL = 150;
export const MIN_MEAL_ENERGY_RATIO_AFTER_REMOVAL = 0.5;
const MAIN_MEAL_SLOTS = new Set(['breakfast', 'lunch', 'dinner']);

/**
 * Evaluates whether a single ingredient can be safely removed from a planned meal without
 * emptying the meal, stripping the sole protein anchor of a main meal, exceeding the per-meal
 * removal cap (2), or dropping meal/day energy below clinical safety floors.
 */
export function evaluateComponentRemoval({
  meal,
  componentKey,
  day = null,
  profile = null,
  minDayEnergyFloor = null,
  lib,
  snapshotBuilderFn = null
}) {
  const rawIngredients = Array.isArray(meal?.snapshot?.ingredients) ? meal.snapshot.ingredients : [];
  const targetIdx = rawIngredients.findIndex(i => i && (i.key === componentKey || i.food_id === componentKey));
  if (targetIdx < 0) {
    return { allowed: false, reasonCode: 'COMPONENT_NOT_FOUND', energyDelta: 0, proteinDelta: 0 };
  }
  const target = rawIngredients[targetIdx];
  const targetKey = target.key;
  if (!targetKey || NON_SWAPPABLE_KEYS.has(targetKey)) {
    return { allowed: false, reasonCode: 'COOKING_PREP_PROTECTED', energyDelta: 0, proteinDelta: 0 };
  }

  const prevRemoved = Array.isArray(meal?.snapshot?.removed_component_keys)
    ? meal.snapshot.removed_component_keys
    : [];
  if (prevRemoved.length >= MAX_COMPONENT_REMOVALS_PER_MEAL) {
    return { allowed: false, reasonCode: 'REMOVAL_CAP_REACHED', energyDelta: 0, proteinDelta: 0 };
  }

  const remaining = rawIngredients.filter((_, idx) => idx !== targetIdx);
  const remainingVisible = remaining.filter(i => i && i.key && !NON_SWAPPABLE_KEYS.has(i.key));
  if (remainingVisible.length < 1) {
    return { allowed: false, reasonCode: 'LAST_COMPONENT', energyDelta: 0, proteinDelta: 0 };
  }

  const targetLib = lib?.ingredients?.[targetKey];
  const targetRole = targetLib?.role || target.role || target.component_role;
  if (MAIN_MEAL_SLOTS.has(meal?.slot) && targetRole === 'protein') {
    const hasOtherProtein = remainingVisible.some(i => {
      const r = lib?.ingredients?.[i.key]?.role || i.role || i.component_role;
      return r === 'protein';
    });
    if (!hasOtherProtein) {
      return { allowed: false, reasonCode: 'SOLE_MAIN_PROTEIN', energyDelta: 0, proteinDelta: 0 };
    }
  }

  const mealEnergyBefore = Number(meal?.snapshot?.values?.energy || 0);
  const mealProteinBefore = Number(meal?.snapshot?.values?.protein || 0);
  const baselineEnergy = Number(meal?.snapshot?.baseline_energy || mealEnergyBefore || 0);
  const targetGrams = Number(target.grams || 0);
  const per100Energy = Number(targetLib?.values?.energy ?? target.values_per_100g?.energy ?? 0);
  const per100Protein = Number(targetLib?.values?.protein ?? target.values_per_100g?.protein ?? 0);
  const estItemEnergy = (per100Energy * targetGrams) / 100;
  const estItemProtein = (per100Protein * targetGrams) / 100;

  let nextSnapshot = null;
  let nextEnergy = Math.max(0, mealEnergyBefore - estItemEnergy);
  let nextProtein = Math.max(0, mealProteinBefore - estItemProtein);

  const nextParts = remaining.map(ing => ({
    key: ing.key,
    grams: String(ing.grams),
    ...(ing.component_id ? { component_id: ing.component_id } : {})
  }));
  const updatedMealName = buildNaturalMealTitleAr(nextParts, lib, meal?.snapshot?.name || 'وجبة');
  const updatedMealNameEn = buildNaturalMealTitleEn(nextParts, lib, meal?.snapshot?.name_en || 'Meal');

  if (snapshotBuilderFn && remaining.every(ing => Boolean(lib?.ingredients?.[ing.key]))) {
    const pseudoTemplate = {
      id: meal.snapshot.template_id || `custom-remove-${meal.id}`,
      name: updatedMealName,
      name_en: updatedMealNameEn,
      budget_tier: meal.snapshot.budget_tier || 'medium',
      regions: meal.snapshot.regions || ['egypt'],
      notes: meal.snapshot.notes || ''
    };
    const built = snapshotBuilderFn(pseudoTemplate, nextParts, lib);
    nextSnapshot = {
      ...built,
      name: updatedMealName,
      name_en: updatedMealNameEn,
      baseline_energy: baselineEnergy > 0 ? baselineEnergy : mealEnergyBefore,
      removed_component_keys: [...prevRemoved, targetKey]
    };
    nextEnergy = Number(nextSnapshot.values?.energy || 0);
    nextProtein = Number(nextSnapshot.values?.protein || 0);
  }

  const energyDelta = Math.round((nextEnergy - mealEnergyBefore) * 10) / 10;
  const proteinDelta = Math.round((nextProtein - mealProteinBefore) * 10) / 10;

  const minMealEnergy = Math.max(
    MIN_MEAL_ENERGY_AFTER_REMOVAL,
    Math.round(baselineEnergy * MIN_MEAL_ENERGY_RATIO_AFTER_REMOVAL)
  );
  if (baselineEnergy >= MIN_MEAL_ENERGY_AFTER_REMOVAL && nextEnergy < minMealEnergy) {
    return { allowed: false, reasonCode: 'MIN_MEAL_ENERGY_FLOOR', energyDelta, proteinDelta };
  }

  const resolvedDayFloor = Number.isFinite(Number(minDayEnergyFloor)) && Number(minDayEnergyFloor) > 0
    ? Number(minDayEnergyFloor)
    : (profile?.sex === 'female' ? 1200 : profile ? 1500 : 0);
  if (day && Array.isArray(day.meals) && resolvedDayFloor > 0) {
    const currentDayEnergy = day.meals.reduce((sum, m) => sum + Number(m?.snapshot?.values?.energy || 0), 0);
    const nextDayEnergy = currentDayEnergy + energyDelta;
    if (currentDayEnergy >= resolvedDayFloor && nextDayEnergy < resolvedDayFloor) {
      return { allowed: false, reasonCode: 'MIN_DAY_ENERGY_FLOOR', energyDelta, proteinDelta };
    }
  }

  return {
    allowed: true,
    reasonCode: null,
    energyDelta,
    proteinDelta,
    updatedMealName,
    updatedMealNameEn,
    nextSnapshot
  };
}

/**
 * Merges duplicate cooking-prep ingredient keys (e.g. olive oil used in both grill and salad)
 * and backfills modular role, swap/removal flags, clean bilingual names, and structured household unit keys on read.
 */
export function enrichMealIngredientsForRead(ingredients, lib, mealContext = null) {
  if (!Array.isArray(ingredients) || !ingredients.length) return [];
  const merged = [];
  const prepIndexByKey = new Map();
  for (const raw of ingredients) {
    if (!raw) continue;
    const key = raw.key;
    const grams = Number(raw.grams || 0);
    if (!Number.isFinite(grams) || grams <= 0) continue;
    if (key && COOKING_PREP_KEYS.has(key) && prepIndexByKey.has(key)) {
      const prevIdx = prepIndexByKey.get(key);
      const nextGrams = Number((Number(merged[prevIdx].grams || 0) + grams).toFixed(6));
      merged[prevIdx] = { ...merged[prevIdx], grams: String(nextGrams) };
      continue;
    }
    const libIng = key ? lib?.ingredients?.[key] : null;
    const item = { ...raw };
    if (item.name || libIng?.label) {
      item.name = sanitizeFoodDisplayName(item.name || libIng?.label, key);
    }
    if (libIng) {
      item.component_role = resolveComponentRole(libIng);
      item.swappable = isSwappableComponent(libIng, grams);
      item.name_en = sanitizeFoodDisplayNameEn(item.name_en || libIng.source_name || libIng.english || libIng.key, key);
      if (!item.values_per_100g && libIng.values) {
        item.values_per_100g = libIng.values;
      }
      const household = resolveEgyptianHouseholdMeasure(key, grams);
      if (household) {
        item.household_unit_key = household.unitKey;
        item.household_unit_count = household.unitCount;
      }
    } else if (key && COOKING_PREP_KEYS.has(key)) {
      item.component_role = 'cooking_prep';
      item.swappable = false;
      item.name_en = sanitizeFoodDisplayNameEn(item.name_en || item.name, key);
    }
    if (mealContext?.meal && key) {
      const removalCheck = evaluateComponentRemoval({
        meal: mealContext.meal,
        componentKey: key,
        day: mealContext.day || null,
        profile: mealContext.profile || null,
        minDayEnergyFloor: mealContext.minDayEnergyFloor ?? null,
        lib
      });
      item.removable = removalCheck.allowed;
      if (!removalCheck.allowed && removalCheck.reasonCode) {
        item.removal_blocked_reason = removalCheck.reasonCode;
      } else {
        delete item.removal_blocked_reason;
      }
      if (removalCheck.allowed) {
        item.removal_energy_delta = removalCheck.energyDelta;
      } else {
        delete item.removal_energy_delta;
      }
    }
    if (key && COOKING_PREP_KEYS.has(key)) {
      prepIndexByKey.set(key, merged.length);
    }
    merged.push(item);
  }
  for (const idx of prepIndexByKey.values()) {
    const item = merged[idx];
    const household = resolveEgyptianHouseholdMeasure(item.key, item.grams);
    if (household) {
      merged[idx] = { ...item, household_unit_key: household.unitKey, household_unit_count: household.unitCount };
    }
  }
  return merged;
}

/**
 * Builds a concise, cooking-prep-free portion summary for Home Next Meal previews
 * strictly from structured `component_role` and English ingredient keys.
 */
export function buildCleanMealPortionSummary(ingredients, lang = 'ar') {
  if (!Array.isArray(ingredients) || !ingredients.length) return '';
  const isAr = lang !== 'en';
  const gramUnit = isAr ? 'جم' : 'g';
  return ingredients
    .filter(item => item && item.component_role !== 'cooking_prep' && !COOKING_PREP_KEYS.has(item.key))
    .slice(0, 3)
    .map(item => {
      const name = String(isAr ? (item.name || item.name_en || '') : (item.name_en || item.name || '')).trim();
      if (!name) return '';
      const grams = Math.round(Number(item.grams || 0));
      return Number.isFinite(grams) && grams > 0 ? `${grams} ${gramUnit} ${name}` : name;
    })
    .filter(Boolean)
    .join(' · ');
}

/**
 * Returns true if the provided ingredient key set violates any of the 12 Egyptian Culinary Anti-Patterns.
 */
export function hasCulinaryAntiPattern(ingredientKeys) {
  const keySet = new Set(ingredientKeys || []);
  for (const rule of HARD_ANTI_PATTERNS) {
    const hasA = (rule.groupA || []).some(k => keySet.has(k));
    const hasB = (rule.groupB || []).some(k => keySet.has(k));
    if (hasA && hasB) return true;
  }
  // Additional Egyptian pairing guards observed in real user testing:
  if (keySet.has('cottage') && (keySet.has('potato') || keySet.has('pasta'))) return true;
  if (keySet.has('eggwhite') && (keySet.has('rice') || keySet.has('brownrice') || keySet.has('basmati'))) return true;
  if (keySet.has('chickpeas') && (keySet.has('egg') || keySet.has('friedegg'))) return true;
  return false;
}

/**
 * Returns true ONLY when the newly proposed candidateKey itself forms a culinary anti-pattern
 * with one of the untouched siblingKeys (so legacy meals with pre-existing sibling quirks never
 * block swapping an unrelated component such as baladi bread).
 */
export function hasNewCulinaryAntiPattern(candidateKey, siblingKeys) {
  const sibSet = new Set(siblingKeys || []);
  for (const rule of HARD_ANTI_PATTERNS) {
    const groupA = rule.groupA || [];
    const groupB = rule.groupB || [];
    if (groupA.includes(candidateKey) && groupB.some(k => sibSet.has(k))) return true;
    if (groupB.includes(candidateKey) && groupA.some(k => sibSet.has(k))) return true;
  }
  if (candidateKey === 'cottage' && (sibSet.has('potato') || sibSet.has('pasta'))) return true;
  if ((candidateKey === 'potato' || candidateKey === 'pasta') && sibSet.has('cottage')) return true;
  if (candidateKey === 'eggwhite' && (sibSet.has('rice') || sibSet.has('brownrice') || sibSet.has('basmati'))) return true;
  if (['rice', 'brownrice', 'basmati'].includes(candidateKey) && sibSet.has('eggwhite')) return true;
  if (candidateKey === 'chickpeas' && (sibSet.has('egg') || sibSet.has('friedegg'))) return true;
  if ((candidateKey === 'egg' || candidateKey === 'friedegg') && sibSet.has('chickpeas')) return true;
  return false;
}

/**
 * Checks whether a candidate replacement key fits the Egyptian culinary family of the meal slot and sibling keys.
 */
export function isCulturallyCompatibleSwap(slot, role, candidateKey, siblingKeys) {
  if (hasNewCulinaryAntiPattern(candidateKey, siblingKeys)) return false;

  const siblings = new Set(siblingKeys);
  const hasSeafood = [...siblings].some(k => SEAFOOD_KEYS.has(k));
  const hasColdDairy = [...siblings].some(k => COLD_DAIRY_KEYS.has(k));
  const hasRedStew = [...siblings].some(k => RED_STEW_VEGS.has(k));
  const hasGrill = [...siblings].some(k => GRILL_MEAT_KEYS.has(k));

  if (role === 'protein') {
    if (slot === 'breakfast' && !BREAKFAST_PROTEINS.has(candidateKey)) return false;
    if ((slot === 'lunch' || slot === 'dinner') && !LUNCH_DINNER_PROTEINS.has(candidateKey)) return false;
    if (SEAFOOD_KEYS.has(candidateKey) && (hasColdDairy || hasRedStew)) return false;
    if (candidateKey === 'fava' && (siblings.has('rice') || siblings.has('pasta') || siblings.has('basmati'))) return false;
    if (candidateKey === 'cottage' && (siblings.has('rice') || siblings.has('potato') || siblings.has('pasta'))) return false;
    if (candidateKey === 'chickpeas' && (siblings.has('egg') || siblings.has('friedegg'))) return false;
    return true;
  }

  if (role === 'carb') {
    if (slot === 'breakfast' && !BREAKFAST_CARBS.has(candidateKey)) return false;
    if ((slot === 'lunch' || slot === 'dinner') && !LUNCH_DINNER_CARBS.has(candidateKey)) return false;
    if (hasSeafood && ['pasta', 'oats', 'couscous', 'bulgur'].includes(candidateKey)) return false;
    if ((siblings.has('fava') || siblings.has('falafel') || siblings.has('cottage') || siblings.has('feta')) &&
      ['rice', 'basmati', 'brownrice', 'pasta', 'bulgur', 'couscous', 'quinoa', 'potato'].includes(candidateKey)) {
      return false;
    }
    return true;
  }

  if (role === 'veg') {
    if (NON_SWAPPABLE_KEYS.has(candidateKey) || candidateKey === 'taro' || candidateKey === 'cauliflower' || candidateKey === 'pumpkin') {
      return false;
    }
    if (slot === 'breakfast' && !BREAKFAST_VEGS.has(candidateKey)) return false;
    if ((slot === 'lunch' || slot === 'dinner') && !LUNCH_DINNER_VEGS.has(candidateKey)) return false;
    if (hasSeafood && RED_STEW_VEGS.has(candidateKey)) return false;
    if (hasGrill && candidateKey === 'taro') return false;
    return true;
  }

  if (role === 'fruit') return true;
  if (role === 'dairy') return !hasSeafood;
  if (role === 'fat') return SWAPPABLE_HEALTHY_FATS.has(candidateKey);
  return false;
}

function snapToPracticalGrams(candidate, rawGrams) {
  const minG = Math.max(15, Number(candidate.min_g || 20));
  const maxG = Math.min(500, Number(candidate.max_g || 300));
  const clamped = Math.max(minG, Math.min(maxG, rawGrams));
  const measure = resolveEgyptianHouseholdMeasure(candidate.key, clamped);
  if (measure && measure.unitGrams > 0 && measure.step > 0) {
    const snappedUnits = Math.max(measure.step, Math.round((clamped / measure.unitGrams) / measure.step) * measure.step);
    const snappedGrams = Math.round(snappedUnits * measure.unitGrams);
    if (snappedGrams >= minG * 0.85 && snappedGrams <= maxG * 1.15) {
      return Math.max(minG, Math.min(maxG, snappedGrams));
    }
  }
  return Math.max(minG, Math.min(maxG, Math.round(clamped / 5) * 5));
}

/**
 * Computes macro-matched, culinary-paired single-component swap alternatives for a planned meal.
 */
export function computeMealComponentAlternatives({
  meal,
  componentKey,
  preferences,
  lib,
  profile = null,
  ingredientAllowedFn,
  snapshotBuilderFn,
  validateDayFn = null,
  limit = 12
}) {
  if (!meal?.snapshot?.ingredients?.length) return [];
  const ingredients = meal.snapshot.ingredients;
  const targetIdx = ingredients.findIndex(i => i.key === componentKey || i.food_id === componentKey);
  if (targetIdx < 0) return [];

  const target = ingredients[targetIdx];
  const sourceIng = lib.ingredients[target.key];
  if (!sourceIng) return [];

  const targetRole = sourceIng.role;
  const targetGrams = Number(target.grams || 0);
  if (!Number.isFinite(targetGrams) || targetGrams <= 0) return [];

  const targetEnergy = (Number(sourceIng.values?.energy || 0) * targetGrams) / 100;
  const targetProtein = (Number(sourceIng.values?.protein || 0) * targetGrams) / 100;
  const siblingKeys = ingredients.filter((_, idx) => idx !== targetIdx).map(i => i.key);
  const userBudgetRank = TIER_RANK[preferences?.budget || 'medium'] || 2;
  const mealEnergyBefore = Number(meal.snapshot.values?.energy || 0);
  const mealProteinBefore = Number(meal.snapshot.values?.protein || 0);
  const siblingsSet = new Set(siblingKeys);
  const hasColdDairySibling = siblingKeys.some(k => COLD_DAIRY_KEYS.has(k));
  const hasSeafoodSibling = siblingKeys.some(k => SEAFOOD_KEYS.has(k));

  const evaluateCandidate = (cand, strictCulinary) => {
    if (!cand || cand.key === target.key) return null;
    if (siblingKeys.includes(cand.key)) return null;
    if (cand.role !== targetRole) return null;
    if (NON_SWAPPABLE_KEYS.has(cand.key)) return null;
    if (strictCulinary && (TIER_RANK[cand.budget_tier] || 2) > userBudgetRank) return null;
    if (!ingredientAllowedFn(cand, preferences, profile)) return null;
    if (strictCulinary) {
      if (!isCulturallyCompatibleSwap(meal.slot, targetRole, cand.key, siblingKeys)) return null;
    } else {
      // Even in fallback mode, never pair seafood with cold dairy or suggest retired odd veggies
      if (SEAFOOD_KEYS.has(cand.key) && hasColdDairySibling) return null;
      if (COLD_DAIRY_KEYS.has(cand.key) && hasSeafoodSibling) return null;
      if (targetRole === 'fat' && !SWAPPABLE_HEALTHY_FATS.has(cand.key)) return null;
      if (targetRole === 'veg' && ['taro', 'cauliflower', 'pumpkin'].includes(cand.key)) return null;
      if (targetRole === 'protein' && meal.slot === 'breakfast' && ['liver', 'lamb', 'beef', 'shrimp', 'seabass', 'salmon', 'fish'].includes(cand.key)) return null;
      if (siblingsSet.has(cand.key)) return null;
    }

    const candEnergy100 = Number(cand.values?.energy || 0);
    const candProtein100 = Number(cand.values?.protein || 0);
    let desiredGrams;
    if (targetRole === 'protein' && targetProtein >= 6 && candProtein100 >= 4) {
      desiredGrams = (targetProtein / candProtein100) * 100;
    } else if (candEnergy100 > 0 && targetEnergy > 0) {
      desiredGrams = (targetEnergy / candEnergy100) * 100;
    } else {
      desiredGrams = targetGrams;
    }
    const grams = snapToPracticalGrams(cand, desiredGrams);
    const nextParts = ingredients.map((ing, idx) =>
      idx === targetIdx
        ? { key: cand.key, grams: String(grams), ...(ing.component_id ? { component_id: ing.component_id } : {}) }
        : { key: ing.key, grams: String(ing.grams), ...(ing.component_id ? { component_id: ing.component_id } : {}) }
    );

    const cleanSourceName = sanitizeFoodDisplayName(sourceIng.label, sourceIng.key);
    const cleanCandName = sanitizeFoodDisplayName(cand.label, cand.key);
    const cleanCandNameEn = sanitizeFoodDisplayNameEn(cand.source_name || cand.english || cand.key, cand.key);
    const updatedName = buildUpdatedMealName(meal.snapshot.name, cleanSourceName, cleanCandName, nextParts, lib);
    const updatedNameEn = buildNaturalMealTitleEn(nextParts, lib, cleanCandNameEn);
    const pseudoTemplate = {
      id: meal.snapshot.template_id || `custom-swap-${meal.id}`,
      name: updatedName,
      name_en: updatedNameEn,
      budget_tier: meal.snapshot.budget_tier || preferences?.budget || 'medium',
      regions: meal.snapshot.regions || [preferences?.region || 'egypt'],
      notes: meal.snapshot.notes || ''
    };
    const builtSnapshot = snapshotBuilderFn(pseudoTemplate, nextParts, lib);
    const nextSnapshot = {
      ...builtSnapshot,
      name: updatedName,
      name_en: updatedNameEn,
      ...(meal.snapshot.baseline_energy != null ? { baseline_energy: meal.snapshot.baseline_energy } : {}),
      ...(Array.isArray(meal.snapshot.removed_component_keys) && meal.snapshot.removed_component_keys.length
        ? { removed_component_keys: meal.snapshot.removed_component_keys }
        : {})
    };
    if (validateDayFn && !validateDayFn(nextSnapshot)) return null;

    const nextEnergy = Number(nextSnapshot.values?.energy || 0);
    const nextProtein = Number(nextSnapshot.values?.protein || 0);
    const itemEnergy = Math.round(((candEnergy100 * grams) / 100) * 10) / 10;
    const itemProtein = Math.round(((candProtein100 * grams) / 100) * 10) / 10;
    const itemCarbs = Math.round(((Number(cand.values?.carbs || 0) * grams) / 100) * 10) / 10;
    const itemFat = Math.round(((Number(cand.values?.fat || 0) * grams) / 100) * 10) / 10;
    const measure = resolveEgyptianHouseholdMeasure(cand.key, grams);
    const mealEnergyDelta = Math.round((nextEnergy - mealEnergyBefore) * 10) / 10;
    const mealProteinDelta = Math.round((nextProtein - mealProteinBefore) * 10) / 10;
    const score = (strictCulinary ? 0 : 10) +
      (Math.abs(mealEnergyDelta) / Math.max(mealEnergyBefore, 100)) * 2 +
      (Math.abs(mealProteinDelta) / Math.max(mealProteinBefore, 15)) * 2.5;

    return {
      fromKey: target.key,
      toKey: cand.key,
      componentRole: resolveComponentRole(cand),
      nameAr: cleanCandName,
      nameEn: cleanCandNameEn,
      grams,
      householdUnitKey: measure?.unitKey || null,
      householdUnitCount: measure?.unitCount ?? null,
      energyKcal: itemEnergy,
      proteinG: itemProtein,
      carbsG: itemCarbs,
      fatG: itemFat,
      mealEnergyDelta,
      mealProteinDelta,
      updatedMealName: updatedName,
      updatedMealNameEn: updatedNameEn,
      snapshot: nextSnapshot,
      _score: score
    };
  };

  const results = [];
  const seenKeys = new Set();
  for (const cand of Object.values(lib.ingredients)) {
    const item = evaluateCandidate(cand, true);
    if (item) {
      seenKeys.add(item.toKey);
      results.push(item);
    }
  }
  // Pass 2: If strict culinary pairings yield < 4 alternatives (e.g. legacy meals with retired
  // sibling combinations like taro + cauliflower + tahini), fall back safely to clinically valid
  // same-role swaps so a swappable ingredient never dead-ends with zero choices.
  if (results.length < 4) {
    for (const cand of Object.values(lib.ingredients)) {
      if (!cand || seenKeys.has(cand.key)) continue;
      const item = evaluateCandidate(cand, false);
      if (item) {
        seenKeys.add(item.toKey);
        results.push(item);
      }
    }
  }

  return results
    .sort((a, b) => a._score - b._score || a.toKey.localeCompare(b.toKey))
    .slice(0, Math.max(1, Math.min(50, limit)))
    .map(({ _score, ...clean }) => clean);
}

const SALAD_VEG_KEYS = new Set(['tomato', 'cucumber', 'pepper', 'lettuce', 'carrot', 'cabbage']);

function formatNaturalArabicMealTitle(labels) {
  const unique = [...new Set(labels.filter(Boolean))];
  if (!unique.length) return '';
  if (unique.length === 1) return unique[0];
  if (unique.length === 2) return `${unique[0]} مع ${unique[1]}`;
  return `${unique[0]} مع ${unique.slice(1).join(' و')}`;
}

function formatNaturalEnglishMealTitle(labels) {
  const unique = [...new Set(labels.filter(Boolean))];
  if (!unique.length) return '';
  if (unique.length === 1) return unique[0];
  if (unique.length === 2) return `${unique[0]} with ${unique[1]}`;
  const tail = unique.slice(1);
  if (tail.length === 2) return `${unique[0]} with ${tail[0]} & ${tail[1]}`;
  return `${unique[0]} with ${tail.slice(0, -1).join(', ')} & ${tail[tail.length - 1]}`;
}

function collectVisibleMealLabels(parts, lib, lang = 'ar') {
  const isEn = lang === 'en';
  const ingredients = (parts || [])
    .map(p => (p?.key ? lib?.ingredients?.[p.key] : null))
    .filter(i => i && !NON_SWAPPABLE_KEYS.has(i.key));

  const primary = [];
  const rawSalad = [];
  const cookedVeg = [];
  const swappableFats = [];

  for (const ing of ingredients) {
    const cleanLabel = isEn
      ? sanitizeFoodDisplayNameEn(ing.source_name || ing.english || ing.key, ing.key)
      : sanitizeFoodDisplayName(ing.label, ing.key);
    if (ing.role === 'fat') {
      if (SWAPPABLE_HEALTHY_FATS.has(ing.key)) swappableFats.push(cleanLabel);
      continue;
    }
    if (ing.role === 'veg') {
      if (SALAD_VEG_KEYS.has(ing.key)) rawSalad.push(cleanLabel);
      else cookedVeg.push(cleanLabel);
      continue;
    }
    primary.push(cleanLabel);
  }

  const vegLabels = [
    ...cookedVeg,
    ...(rawSalad.length >= 2 ? [isEn ? 'Fresh Vegetables' : 'خضار طازج'] : rawSalad)
  ];
  return primary.length > 0 || vegLabels.length > 0 ? [...primary, ...vegLabels] : swappableFats;
}

export function buildNaturalMealTitleAr(parts, lib, fallbackName = 'وجبة') {
  const joined = formatNaturalArabicMealTitle(collectVisibleMealLabels(parts, lib, 'ar'));
  return (joined || fallbackName || 'وجبة').slice(0, 120);
}

export function buildNaturalMealTitleEn(parts, lib, fallbackNameEn = '') {
  const joined = formatNaturalEnglishMealTitle(collectVisibleMealLabels(parts, lib, 'en'));
  return (joined || fallbackNameEn || '').slice(0, 120);
}

export function buildUpdatedMealName(originalName, oldLabel, newLabel, parts, lib) {
  if (originalName && oldLabel && originalName.includes(oldLabel)) {
    return originalName.replace(oldLabel, newLabel).slice(0, 120);
  }
  return buildNaturalMealTitleAr(parts, lib, newLabel || originalName || 'وجبة');
}
