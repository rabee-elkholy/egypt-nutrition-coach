// Nutrition services: Pantry Finder, Smart Grocery List, MENA Barcode Lookup/Submission, and Fasting/Ramadan state
import { pantryCatalog, pantryAlternatives } from '../pantry.mjs';
import { groceryList, nutritionQualityIssues, sumSnapshots } from '../planner-core.mjs';
import { formatPracticalServingSummary } from '../planner-household.mjs';
import {
  canonicalGroceryKey,
  estimateRawPurchaseGrams,
  formatEgyptianMarketWeight,
  groceryAliasKeysFor,
  resolveGroceryWindow,
  resolveShoppingDisplayNames,
  resolveShoppingHouseholdMeasure,
  resolveShoppingPurchaseState
} from '../grocery-consolidation.mjs';
import { assertDietDay } from '../diet-patterns.mjs';
import { library, plannedMeal, activePlan } from './food.mjs';
import { getFoodCatalogItem } from './food-catalog.mjs';
import { clockNow, isoNow } from './clock.mjs';
import { localDate, localTimeParts, number, integer } from '../coaching-shared.mjs';
import { apiError } from '../coaching-error.mjs';

const BARCODE_RE = /^\d{8,14}$/;
const AISLE_META = {
  produce: { categoryId: 'produce', label: 'Produce & Vegetables' },
  proteins: { categoryId: 'proteins', label: 'Meat, Poultry, Fish & Eggs' },
  dairy: { categoryId: 'dairy', label: 'Dairy & Cheese' },
  grains_bakery: { categoryId: 'grains_bakery', label: 'Grains, Bread & Legumes' },
  fats_pantry: { categoryId: 'fats_pantry', label: 'Oils, Nuts & Pantry' }
};

function aisleForItem(ingredientKey) {
  const ing = library.ingredients[ingredientKey];
  const pg = ing?.protein_group;
  if (['chicken', 'fish', 'meat', 'eggs'].includes(pg)) return 'proteins';
  if (pg === 'dairy') return 'dairy';
  if (pg === 'legumes') return 'grains_bakery';
  if (pg === 'nuts') return 'fats_pantry';
  if (['bread', 'wholebread', 'toast', 'rice', 'brownrice', 'basmati', 'pasta', 'oats', 'bulgur', 'couscous', 'quinoa'].includes(ingredientKey)) return 'grains_bakery';
  if (['olive', 'sunfloweroil', 'tahini', 'honey'].includes(ingredientKey)) return 'fats_pantry';
  return 'produce';
}

export function getPantryCatalog() {
  return { items: pantryCatalog(library) };
}

export function getPantryAlternatives(s, body = {}) {
  const selected = body?.selectedIngredients ?? body?.keys;
  const limit = body?.limit == null ? 12 : integer(body.limit, 1, 50, 'limit');
  let meal = null;
  let day = null;
  let plan = activePlan(s);
  if (body?.mealId) {
    const found = plannedMeal(s, body.mealId);
    plan = found.plan;
    day = found.day;
    meal = found.meal;
  } else {
    const slot = ['breakfast', 'lunch', 'dinner', 'snack'].includes(body?.slot) ? body.slot : 'lunch';
    const share = slot === 'snack' ? 0.15 : (slot === 'lunch' ? 0.35 : 0.25);
    const targetEnergy = plan?.targets?.energy ? Math.round(Number(plan.targets.energy) * share) : 500;
    const targetProtein = plan?.targets?.protein ? Math.round(Number(plan.targets.protein) * share) : 30;
    meal = { id: null, slot, target_energy: targetEnergy, snapshot: { template_id: null, name: '', values: { energy: String(targetEnergy), protein: String(targetProtein) }, ingredients: [] } };
  }
  const accept = (day && plan)
    ? (alt => {
        try {
          const snaps = day.meals.map(m => m.id === meal.id ? alt.snapshot : m.snapshot);
          assertDietDay(snaps, s.preferences?.diet || 'balanced', day.targets || plan.targets, s.profile);
          return !nutritionQualityIssues(sumSnapshots(snaps), day.targets || plan.targets).length;
        } catch {
          return false;
        }
      })
    : null;
  const rows = pantryAlternatives(meal, s.preferences || { diet: 'balanced', region: 'egypt', budget: 'medium', meals: 4, proteins: ['chicken', 'eggs', 'dairy', 'legumes'] }, library, selected, null, limit, s.profile, accept);
  return {
    items: rows.map(r => ({
      id: r.snapshot.template_id,
      templateId: r.snapshot.template_id,
      name: r.snapshot.name,
      snapshot: r.snapshot,
      energy_delta: r.energy_delta,
      protein_delta: r.protein_delta,
      matchedIngredientKeys: (r.snapshot.ingredients || []).map(i => i.key)
    }))
  };
}

export function getPlanGroceryList(s, plan, daysScope = 'all', todayDate = null, { preview = false } = {}) {
  const windowMeta = resolveGroceryWindow(plan, daysScope, todayDate);
  const mode = windowMeta.daysScope === 'remaining' ? 'remaining' : (windowMeta.daysScope === '3' ? '3' : 'whole');
  const rawItems = groceryList(plan, mode, s.foodEntries || [], todayDate);
  const batchPrepMode = Boolean(plan?.batchPrepMode || s?.preferences?.batchPrepMode || s?.profile?.batchPrepMode);
  const checks = s.groceryChecks || {};

  // Consolidate cooking-method variants (e.g. egg + friedegg + eggwhite, chicken + chickenboiled + shawarma_chicken)
  // into single canonical supermarket staples with deduplicated mealRefs and summed weights.
  const consolidatedMap = new Map();
  for (const item of rawItems) {
    const rawKey = item.ingredientKey || item.food_id;
    const canonKey = canonicalGroceryKey(rawKey);
    const unitBucket = item.grams == null ? (item.unit || 'unit') : 'grams';
    const mergeKey = `${canonKey}|${unitBucket}`;
    const itemGrams = item.grams != null ? Number(item.grams) : null;
    const eggEquivalentCount = canonKey === 'egg' && itemGrams != null
      ? (rawKey === 'eggwhite' ? itemGrams / 33 : itemGrams / 50)
      : 0;
    const eggWhiteCount = rawKey === 'eggwhite' && itemGrams != null ? itemGrams / 33 : 0;
    const existing = consolidatedMap.get(mergeKey);
    if (!existing) {
      consolidatedMap.set(mergeKey, {
        ingredientKey: canonKey,
        food_id: library.ingredients[canonKey]?.food_id || item.food_id,
        name: library.ingredients[canonKey]?.label || item.name,
        state: item.state,
        grams: itemGrams,
        eggEquivalentCount,
        eggWhiteCount,
        quantity: item.quantity != null ? Number(item.quantity) : null,
        unit: item.unit,
        serving_label: item.serving_label,
        mealRefs: [...(item.mealRefs || [])],
        sourceKeys: [rawKey],
        notes: item.notes
      });
    } else {
      if (itemGrams != null) {
        existing.grams = (existing.grams || 0) + itemGrams;
        existing.eggEquivalentCount += eggEquivalentCount;
        existing.eggWhiteCount += eggWhiteCount;
      } else if (item.quantity != null) {
        existing.quantity = (existing.quantity || 0) + Number(item.quantity);
      }
      for (const ref of item.mealRefs || []) {
        if (!existing.mealRefs.includes(ref)) existing.mealRefs.push(ref);
      }
      if (!existing.sourceKeys.includes(rawKey)) existing.sourceKeys.push(rawKey);
    }
  }

  const consolidatedItems = [...consolidatedMap.values()].sort((a, b) =>
    String(a.name || a.ingredientKey).localeCompare(String(b.name || b.ingredientKey), 'en')
  );

  const buckets = new Map();
  let totalItemsCount = 0;
  let batchConsolidatedCount = 0;
  for (const item of consolidatedItems) {
    totalItemsCount++;
    const isBatchPrep = batchPrepMode && (item.mealRefs?.length || 0) >= 2;
    if (isBatchPrep) batchConsolidatedCount++;
    if (preview && totalItemsCount > 2) continue;
    const aisleKey = aisleForItem(item.ingredientKey);
    if (!buckets.has(aisleKey)) buckets.set(aisleKey, { ...AISLE_META[aisleKey], items: [] });
    const totalGrams = item.grams != null ? Math.round(Number(item.grams)) : null;
    const ing = library.ingredients[item.ingredientKey];
    const purchaseState = resolveShoppingPurchaseState(item.ingredientKey, item.state);
    const estimatedRawGrams = estimateRawPurchaseGrams(item.ingredientKey, totalGrams, purchaseState);
    let household = totalGrams != null
      ? resolveShoppingHouseholdMeasure(item.ingredientKey, totalGrams, estimatedRawGrams)
      : null;
    if (item.ingredientKey === 'egg' && item.eggEquivalentCount > 0) {
      household = {
        unitKey: 'egg',
        unitCount: Math.max(1, Math.round(item.eggEquivalentCount)),
        unitGrams: 50,
        step: 1
      };
    }
    const displayBasisGrams = estimatedRawGrams ?? totalGrams;
    const marketWeight = !household && displayBasisGrams != null
      ? formatEgyptianMarketWeight(displayBasisGrams)
      : null;
    const practicalQuantityLabel = displayBasisGrams != null
      ? formatPracticalServingSummary(item.ingredientKey, displayBasisGrams, {
          region: s?.preferences?.region || 'egypt',
          householdOverride: household
        })
      : `${item.quantity} ${item.serving_label || item.unit}`;

    // Honor canonical check state first; fall back to any legacy variant alias check for seamless upgrade.
    const aliasKeys = [...new Set([...groceryAliasKeysFor(item.ingredientKey), ...(item.sourceKeys || [])])];
    const canonicalCheck = checks[`${plan.id}:${item.ingredientKey}`];
    const isChecked = canonicalCheck !== undefined
      ? Boolean(canonicalCheck?.checked)
      : aliasKeys.some(k => Boolean(checks[`${plan.id}:${k}`]?.checked));

    const catItem = ing ? null : getFoodCatalogItem(item.food_id || item.ingredientKey, { includePortions: false });
    const { nameAr, nameEn } = resolveShoppingDisplayNames(
      item.ingredientKey,
      catItem?.name_ar || ing?.label || item.name,
      catItem?.name_en || ing?.source_name || item.name
    );

    buckets.get(aisleKey).items.push({
      ingredientKey: item.ingredientKey,
      foodId: item.food_id,
      name: nameEn,
      nameEn,
      nameAr,
      state: purchaseState,
      preparationState: purchaseState,
      totalGrams,
      ...(estimatedRawGrams != null ? { estimatedRawGrams } : {}),
      practicalQuantityLabel,
      ...(marketWeight ? {
        marketWeightGrams: marketWeight.marketWeightGrams,
        marketQuantityAr: marketWeight.marketQuantityAr,
        marketQuantityEn: marketWeight.marketQuantityEn
      } : {}),
      ...(household ? { householdUnitKey: household.unitKey, householdUnitCount: household.unitCount } : {}),
      ...(item.eggWhiteCount >= 1 ? { includesEggWhitesCount: Math.round(item.eggWhiteCount) } : {}),
      checked: isChecked,
      isBatchPrep,
      batchMealCount: item.mealRefs?.length || 0,
      mealRefs: item.mealRefs || [],
      ...(item.sourceKeys.length > 1 ? { sourceKeys: item.sourceKeys } : {}),
      notes: item.notes
    });
  }
  return {
    planId: plan.id,
    daysScope: windowMeta.daysScope,
    serverDate: windowMeta.serverDate,
    planStartDate: windowMeta.planStartDate,
    planEndDate: windowMeta.planEndDate,
    scopeStartDate: windowMeta.scopeStartDate,
    scopeEndDate: windowMeta.scopeEndDate,
    scopeDaysCount: windowMeta.scopeDaysCount,
    remainingPlanDaysCount: windowMeta.remainingPlanDaysCount,
    planWindowStatus: windowMeta.planWindowStatus,
    recommendedScope: windowMeta.recommendedScope,
    excludesLoggedMeals: windowMeta.excludesLoggedMeals,
    canPrepareNextWeek: windowMeta.canPrepareNextWeek,
    nextWeekStartDate: windowMeta.nextWeekStartDate,
    nextWeekEndDate: windowMeta.nextWeekEndDate,
    budgetTier: s?.preferences?.budget || null,
    batchPrepMode,
    batchConsolidatedCount,
    batchPrepBlocks: plan?.batchPrepBlocks || [],
    preview: Boolean(preview),
    previewMode: Boolean(preview),
    totalItemsCount,
    lockedCount: preview ? Math.max(0, totalItemsCount - 2) : 0,
    categories: [...buckets.values()]
  };
}

function decodeBarcodeText(value) {
  if (value == null) return null;
  const decoded = String(value)
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .trim();
  return decoded || null;
}

function sanitizeBarcodeNutrition(rawValues, provenance = 'openfoodfacts') {
  const v = rawValues && typeof rawValues === 'object' ? { ...rawValues } : {};
  const finiteOrNull = (val, max = 100) => {
    if (val == null || val === '') return null;
    const n = Number(val);
    if (!Number.isFinite(n) || n < 0) return null;
    return Math.min(max, Math.round(n * 10) / 10);
  };
  const energy = finiteOrNull(v.energy, 950) ?? 0;
  const protein = finiteOrNull(v.protein, 100);
  const carbs = finiteOrNull(v.carbs, 100);
  const fat = finiteOrNull(v.fat, 100);
  let fiber = finiteOrNull(v.fiber, 100);
  let saturated = finiteOrNull(v.saturated, 100);
  let sodium = v.sodium == null || v.sodium === '' || !Number.isFinite(Number(v.sodium)) || Number(v.sodium) < 0
    ? null
    : Math.min(50000, Math.round(Number(v.sodium)));
  let sugars = finiteOrNull(v.sugars, 100);

  if (provenance === 'openfoodfacts') {
    if (carbs != null && sugars != null && sugars > carbs) {
      sugars = carbs;
    }
    if (fat != null && saturated != null && saturated > fat) {
      saturated = fat;
    }
    if (carbs != null && fiber != null) {
      if (fiber > 25 && (fiber > carbs || fiber + (sugars || 0) > carbs + 2) && (fiber / 10) <= carbs) {
        fiber = Math.round((fiber / 10) * 10) / 10;
      } else if (fiber > carbs) {
        fiber = carbs;
      }
    }
    if (energy <= 2 && (protein ?? 0) === 0 && (carbs ?? 0) === 0 && (fat ?? 0) === 0 && sodium != null && sodium > 100) {
      sodium = null;
    }
  }

  return {
    energy,
    ...(protein !== undefined ? { protein } : {}),
    ...(carbs !== undefined ? { carbs } : {}),
    ...(fat !== undefined ? { fat } : {}),
    ...(fiber !== null ? { fiber } : (v.fiber === 0 ? { fiber: 0 } : {})),
    ...(saturated !== null ? { saturated } : (v.saturated === 0 ? { saturated: 0 } : {})),
    ...(sodium !== null ? { sodium } : (v.sodium === 0 ? { sodium: 0 } : {})),
    ...(sugars !== null ? { sugars } : (v.sugars === 0 ? { sugars: 0 } : {}))
  };
}

export async function lookupBarcode(db, env, rawEan) {
  const ean = String(rawEan || '').trim();
  if (!BARCODE_RE.test(ean)) {
    throw apiError('INVALID_BARCODE_FORMAT', 'Barcode must be a valid 8 to 14 digit EAN or UPC code.', { status: 400 });
  }
  const row = await db.prepare('SELECT * FROM food_barcodes WHERE barcode=?').bind(ean).first();
  if (row) {
    return {
      barcode: row.barcode,
      nameAr: decodeBarcodeText(row.name_ar),
      nameEn: decodeBarcodeText(row.name_en) || `Product ${row.barcode}`,
      brand: decodeBarcodeText(row.brand),
      servingSizeGrams: row.serving_size_grams,
      servingLabel: decodeBarcodeText(row.serving_label),
      valuesPer100g: sanitizeBarcodeNutrition(JSON.parse(row.values_per_100g_json), row.provenance),
      provenance: row.provenance,
      isApproximate: row.provenance === 'pending_review' || row.provenance === 'seeded_reference'
    };
  }
  if (env?.ENABLE_OPENFOODFACTS === 'true') {
    try {
      const signal = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(5000) : undefined;
      const res = await fetch(`https://world.openfoodfacts.org/api/v2/product/${ean}.json`, signal ? { signal } : undefined);
      if (res.ok) {
        const payload = await res.json();
        const p = payload?.product;
        const n = p?.nutriments;
        if (payload?.status === 1 && p && n && Number.isFinite(Number(n['energy-kcal_100g']))) {
          const valuesPer100g = sanitizeBarcodeNutrition({
            energy: Number(n['energy-kcal_100g']),
            protein: n.proteins_100g != null ? Number(n.proteins_100g) : null,
            carbs: n.carbohydrates_100g != null ? Number(n.carbohydrates_100g) : null,
            fat: n.fat_100g != null ? Number(n.fat_100g) : null,
            fiber: n.fiber_100g != null ? Number(n.fiber_100g) : null,
            saturated: n['saturated-fat_100g'] != null ? Number(n['saturated-fat_100g']) : null,
            sodium: n.sodium_100g != null ? Math.round(Number(n.sodium_100g) * 1000) : null,
            sugars: n.sugars_100g != null ? Number(n.sugars_100g) : null
          }, 'openfoodfacts');
          const record = {
            barcode: ean,
            nameAr: decodeBarcodeText(p.product_name_ar),
            nameEn: decodeBarcodeText(p.product_name_en || p.product_name) || `Product ${ean}`,
            brand: decodeBarcodeText(p.brands),
            servingSizeGrams: Number(p.serving_quantity) > 0 ? Number(p.serving_quantity) : 100,
            servingLabel: decodeBarcodeText(p.serving_size) || '100 g',
            valuesPer100g,
            provenance: 'openfoodfacts',
            isApproximate: false
          };
          await db.prepare(
            'INSERT OR IGNORE INTO food_barcodes(barcode,name_ar,name_en,brand,serving_size_grams,serving_label,values_per_100g_json,provenance,submitted_by_user_id,created_at) VALUES(?,?,?,?,?,?,?,?,NULL,?)'
          ).bind(record.barcode, record.nameAr, record.nameEn, record.brand, record.servingSizeGrams, record.servingLabel, JSON.stringify(valuesPer100g), 'openfoodfacts', isoNow()).run();
          return record;
        }
      }
    } catch {}
  }
  throw apiError('BARCODE_NOT_FOUND', 'No product nutrition record found for this barcode.', { status: 404, params: { barcode: ean } });
}

export async function submitBarcode(db, userId, body = {}) {
  const ean = String(body?.barcode ?? body?.ean ?? '').trim();
  if (!BARCODE_RE.test(ean)) {
    throw apiError('INVALID_BARCODE_FORMAT', 'Barcode must be a valid 8 to 14 digit EAN or UPC code.', { status: 400 });
  }
  const existing = await db.prepare('SELECT provenance FROM food_barcodes WHERE barcode=?').bind(ean).first();
  if (existing && !['pending_review', 'seeded_reference'].includes(existing.provenance)) {
    throw apiError('VALIDATION_ERROR', 'A verified record already exists for this barcode.', { status: 409 });
  }
  const nameEn = String(body?.nameEn ?? body?.name ?? '').trim();
  if (!nameEn || nameEn.length > 160) {
    throw apiError('INVALID_MEAL_NAME', 'Product English name must be 1 to 160 characters.', { status: 400 });
  }
  const nameAr = body?.nameAr ? String(body.nameAr).trim().slice(0, 160) : null;
  const brand = body?.brand ? String(body.brand).trim().slice(0, 120) : null;
  const servingSizeGrams = number(body?.servingSizeGrams ?? body?.servingG ?? 100, 1, 2000, 'servingSizeGrams');
  const servingLabel = body?.servingLabel ? String(body.servingLabel).trim().slice(0, 80) : `${servingSizeGrams} g`;
  const v = body?.valuesPer100g || (body?.kcalPer100g != null ? {
    energy: body.kcalPer100g,
    protein: body.proteinPer100g ?? null,
    carbs: body.carbsPer100g ?? null,
    fat: body.fatPer100g ?? null,
    fiber: body.fiberPer100g ?? null,
    saturated: body.saturatedPer100g ?? null,
    sodium: body.sodiumPer100g ?? null,
    sugars: body.sugarsPer100g ?? null
  } : null);
  if (!v || typeof v !== 'object') {
    throw apiError('VALIDATION_ERROR', 'valuesPer100g object is required.', { status: 400 });
  }
  const energy = number(v.energy, 0, 950, 'energy');
  const protein = v.protein == null ? null : number(v.protein, 0, 100, 'protein');
  const carbs = v.carbs == null ? null : number(v.carbs, 0, 100, 'carbs');
  const fat = v.fat == null ? null : number(v.fat, 0, 100, 'fat');
  if ((protein || 0) + (carbs || 0) + (fat || 0) > 110) {
    throw apiError('MACROS_INCONSISTENT_WITH_100G', 'Sum of protein, carbs, and fat per 100g exceeds physiological 100g tolerance.', { status: 400 });
  }
  const normalized = {
    energy,
    protein,
    carbs,
    fat,
    fiber: v.fiber == null ? null : number(v.fiber, 0, 100, 'fiber'),
    saturated: v.saturated == null ? null : number(v.saturated, 0, 100, 'saturated'),
    sodium: v.sodium == null ? null : number(v.sodium, 0, 50000, 'sodium'),
    sugars: v.sugars == null ? null : number(v.sugars, 0, 100, 'sugars')
  };
  const now = isoNow();
  await db.prepare(
    'INSERT OR REPLACE INTO food_barcodes(barcode,name_ar,name_en,brand,serving_size_grams,serving_label,values_per_100g_json,provenance,submitted_by_user_id,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)'
  ).bind(ean, nameAr, nameEn, brand, servingSizeGrams, servingLabel, JSON.stringify(normalized), 'pending_review', userId, now).run();
  return { barcode: ean, ean, nameEn, status: 'pending_review', createdAt: now };
}

export function getFastingState(s, now = clockNow()) {
  const tz = s.profile?.timezone || 'Africa/Cairo';
  const today = localDate(now, tz);
  const storedRamadan = s.ramadanMode || { enabled: false, iftarTime: '18:05', suhoorCutoffTime: '04:20', workoutTiming: 'post_iftar', medicalClearanceAcknowledged: false, endDate: null };
  const ramadanExpired = Boolean(storedRamadan.enabled && storedRamadan.endDate && today > storedRamadan.endDate);
  const ramadan = ramadanExpired ? { ...storedRamadan, enabled: false, autoRevertedOn: storedRamadan.endDate } : storedRamadan;
  const fs = s.fastingState || { mode: 'off', phase: 'eating', windowStart: '12:00', windowEnd: '20:00', startedAt: null, targetEndAt: null, streakDays: 0 };
  const activeIfMode = (fs.mode && fs.mode.startsWith('if_')) ? fs.mode : (s.preferences?.diet === 'intermittent_fasting' ? 'if_16_8' : 'off');
  const mode = ramadan.enabled ? 'ramadan' : activeIfMode;
  const windowHours = fs.windowHours || (mode === 'if_12_12' ? 12 : mode === 'if_14_10' ? 10 : mode === 'if_18_6' ? 6 : mode === 'if_16_8' ? 8 : null);
  const windowStart = ramadan.enabled ? ramadan.iftarTime : (fs.windowStart || s.preferences?.eatingStart || '12:00');
  const computedEnd = (() => {
    const [hh, mm] = String(windowStart).split(':').map(Number);
    if (!Number.isFinite(hh) || !Number.isFinite(mm)) return '20:00';
    return `${String((hh + (windowHours || 8)) % 24).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  })();
  const windowEnd = ramadan.enabled ? ramadan.suhoorCutoffTime : (fs.windowEnd || computedEnd);
  let phase = fs.phase || 'eating';
  if (mode !== 'off' && !fs.startedAt) {
    const parts = localTimeParts(now, tz);
    const cur = parts.time.slice(0, 5);
    if (windowStart <= windowEnd) {
      phase = (cur >= windowStart && cur < windowEnd) ? 'eating' : 'fasting';
    } else {
      // Overnight eating window (Ramadan Iftar -> Suhoor)
      phase = (cur >= windowStart || cur < windowEnd) ? 'eating' : 'fasting';
    }
  }
  const flex = s.seasonalFlex || null;
  const flexActive = Boolean(flex?.enabled && (!flex.endDate || today <= flex.endDate));
  const eidTransitionAvailable = Boolean(
    storedRamadan.endDate &&
    today > storedRamadan.endDate &&
    !flexActive &&
    !flex?.dismissedAfterEndDate
  );
  const activePlanObj = activePlan(s);
  const maintenanceTargetKcal = flexActive && activePlanObj?.targets?.tdee ? Math.round(Number(activePlanObj.targets.tdee)) : null;
  const seasonalContext = {
    mode: ramadan.enabled ? 'ramadan' : (flexActive ? 'eid_flex' : 'standard'),
    themeToken: ramadan.enabled ? 'ramadan_indigo_gold' : (flexActive ? 'eid_emerald_gold' : 'standard'),
    occasion: flexActive ? (flex.occasion || 'eid_fitr') : null,
    endDate: ramadan.enabled ? (ramadan.endDate || null) : (flexActive ? (flex.endDate || null) : null),
    maintenanceTargetKcal,
    eidTransitionAvailable,
    hydrationWindowActive: ramadan.enabled ? phase === 'eating' : false
  };
  return {
    mode,
    preset: fs.preset || (mode === 'ramadan' ? 'ramadan' : (mode.startsWith('if_') ? mode.slice(3) : null)),
    windowHours: fs.windowHours || (mode === 'if_12_12' ? 12 : mode === 'if_14_10' ? 10 : mode === 'if_18_6' ? 6 : mode === 'if_16_8' ? 8 : null),
    phase,
    windowStart,
    windowEnd,
    startedAt: fs.startedAt || null,
    targetEndAt: fs.targetEndAt || null,
    ramadanConfig: ramadan,
    ramadanMode: ramadan,
    seasonalContext,
    streakDays: fs.streakDays || 0
  };
}
