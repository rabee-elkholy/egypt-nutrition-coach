// Modular Egyptian Culinary Pairing & 1-to-1 Component Swap Engine.
// Acyclic module: depends only on planner-household.mjs and data/egyptian-curated-catalog.json.
import curatedCatalog from './data/egyptian-curated-catalog.json' with { type: 'json' };
import { resolveEgyptianHouseholdMeasure } from './planner-household.mjs';

const TIER_RANK = Object.freeze({ low: 1, medium: 2, high: 3 });

// Cooking oils and minor aromatics/seasonings stay counted in macros & Meal Detail,
// but render as a muted cooking-prep note on the main meal card rather than swappable rows.
export const COOKING_PREP_KEYS = new Set(['olive', 'sunfloweroil', 'garlic', 'onion', 'lemon', 'parsley']);
const NON_SWAPPABLE_KEYS = COOKING_PREP_KEYS;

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
  if (ingredient.role === 'fat') return false;
  return ['protein', 'carb', 'veg', 'fruit', 'dairy'].includes(ingredient.role);
}

/**
 * Merges duplicate cooking-prep ingredient keys (e.g. olive oil used in both grill and salad)
 * and backfills modular role, swap flag, English name, and structured household unit keys on read.
 */
export function enrichMealIngredientsForRead(ingredients, lib) {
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
    if (libIng) {
      item.component_role = resolveComponentRole(libIng);
      item.swappable = isSwappableComponent(libIng, grams);
      if (!item.name_en) item.name_en = libIng.source_name || libIng.english || libIng.key;
      const household = resolveEgyptianHouseholdMeasure(key, grams);
      if (household) {
        item.household_unit_key = household.unitKey;
        item.household_unit_count = household.unitCount;
      }
    } else if (key && COOKING_PREP_KEYS.has(key)) {
      item.component_role = 'cooking_prep';
      item.swappable = false;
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
 * Checks whether a candidate replacement key fits the Egyptian culinary family of the meal slot and sibling keys.
 */
export function isCulturallyCompatibleSwap(slot, role, candidateKey, siblingKeys) {
  const nextKeys = [...siblingKeys, candidateKey];
  if (hasCulinaryAntiPattern(nextKeys)) return false;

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

  const results = [];
  for (const cand of Object.values(lib.ingredients)) {
    if (!cand || cand.key === target.key) continue;
    if (siblingKeys.includes(cand.key)) continue;
    if (cand.role !== targetRole) continue;
    if ((TIER_RANK[cand.budget_tier] || 2) > userBudgetRank) continue;
    if (!ingredientAllowedFn(cand, preferences, profile)) continue;
    if (!isCulturallyCompatibleSwap(meal.slot, targetRole, cand.key, siblingKeys)) continue;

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

    const updatedName = buildUpdatedMealName(meal.snapshot.name, sourceIng.label, cand.label, nextParts, lib);
    const pseudoTemplate = {
      id: meal.snapshot.template_id || `custom-swap-${meal.id}`,
      name: updatedName,
      budget_tier: meal.snapshot.budget_tier || preferences?.budget || 'medium',
      regions: meal.snapshot.regions || [preferences?.region || 'egypt'],
      notes: meal.snapshot.notes || ''
    };
    const nextSnapshot = snapshotBuilderFn(pseudoTemplate, nextParts, lib);
    if (validateDayFn && !validateDayFn(nextSnapshot)) continue;

    const nextEnergy = Number(nextSnapshot.values?.energy || 0);
    const nextProtein = Number(nextSnapshot.values?.protein || 0);
    const itemEnergy = Math.round(((candEnergy100 * grams) / 100) * 10) / 10;
    const itemProtein = Math.round(((candProtein100 * grams) / 100) * 10) / 10;
    const itemCarbs = Math.round(((Number(cand.values?.carbs || 0) * grams) / 100) * 10) / 10;
    const itemFat = Math.round(((Number(cand.values?.fat || 0) * grams) / 100) * 10) / 10;
    const measure = resolveEgyptianHouseholdMeasure(cand.key, grams);
    const mealEnergyDelta = Math.round((nextEnergy - mealEnergyBefore) * 10) / 10;
    const mealProteinDelta = Math.round((nextProtein - mealProteinBefore) * 10) / 10;
    const score = (Math.abs(mealEnergyDelta) / Math.max(mealEnergyBefore, 100)) * 2 +
      (Math.abs(mealProteinDelta) / Math.max(mealProteinBefore, 15)) * 2.5;

    results.push({
      fromKey: target.key,
      toKey: cand.key,
      componentRole: resolveComponentRole(cand),
      nameAr: cand.label,
      nameEn: cand.source_name || cand.english || cand.key,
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
      snapshot: nextSnapshot,
      _score: score
    });
  }

  return results
    .sort((a, b) => a._score - b._score || a.toKey.localeCompare(b.toKey))
    .slice(0, Math.max(1, Math.min(50, limit)))
    .map(({ _score, ...clean }) => clean);
}

function buildUpdatedMealName(originalName, oldLabel, newLabel, parts, lib) {
  if (originalName && oldLabel && originalName.includes(oldLabel)) {
    return originalName.replace(oldLabel, newLabel).slice(0, 120);
  }
  const visible = parts
    .map(p => lib.ingredients[p.key])
    .filter(i => i && i.role !== 'fat' && !NON_SWAPPABLE_KEYS.has(i.key))
    .map(i => i.label);
  const joined = [...new Set(visible)].join(' + ');
  return (joined || newLabel || originalName || 'وجبة').slice(0, 120);
}
