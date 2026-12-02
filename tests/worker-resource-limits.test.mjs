import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { aggregate, referenceTotals, estimateTotals } from '../calculator.mjs';
import { makeWeek, alternatives } from '../planner-core.mjs';
import { pantryAlternatives } from '../pantry.mjs';
import { REGIONAL_RECIPES } from '../regional-foods.mjs';
import { empty, generate } from '../server/coaching.mjs';
import { library, mealAlternatives, replaceMeal } from '../server/food.mjs';
import { getFoodCatalogItem, searchFoodCatalog, calculatePreparedBeverageOrRecipe } from '../server/food-catalog.mjs';
import { getPantryAlternatives, getPlanGroceryList } from '../server/nutrition-tools.mjs';
import { getSchemaFlags } from '../server/store.mjs';
import { withClock } from '../server/clock.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const NOW = Date.parse('2026-12-02T12:00:00Z');

test('calculator.mjs preserves exact decimal-scaled BigInt precision and half-even rounding', () => {
  // Half-even tie cases at 12 decimal places (grams / 100 introduces 2 extra places)
  const items = [
    { grams: '1', values: { x: '0.00000000005' }, factors: { x: '1' } },   // 0.0000000000005 -> rounds to even 0
    { grams: '1', values: { x: '0.00000000015' }, factors: { x: '1' } },   // 0.0000000000015 -> rounds to even ...2
    { grams: '1', values: { x: '0.00000000025' }, factors: { x: '1' } }    // 0.0000000000025 -> rounds to even ...2
  ];
  assert.equal(aggregate([items[0]], ['x']).nutrients.x.total, '0');
  assert.equal(aggregate([items[1]], ['x']).nutrients.x.total, '0.000000000002');
  assert.equal(aggregate([items[2]], ['x']).nutrients.x.total, '0.000000000002');

  // 15 decimal ingredients sum cleanly without rational denominator blowup
  const many = Array.from({ length: 15 }, (_, idx) => ({
    grams: `${10 + idx}.25`,
    values: { energy: `${100 + idx}.1234`, protein: idx === 14 ? null : `${5 + idx}.6789` },
    factors: { energy: '1', protein: '0.95' }
  }));
  const res = aggregate(many, ['energy', 'protein'], '300');
  assert.equal(res.input_weight_g, '258.75');
  assert.equal(res.final_weight_g, '300');
  assert.ok(Number(res.nutrients.energy.total) > 270);
  assert.equal(res.nutrients.protein.total, null);
  assert.equal(res.nutrients.protein.per_100g, null);
  assert.ok(Number(res.nutrients.protein.coverage_by_input_weight) > 0.9 && Number(res.nutrients.protein.coverage_by_input_weight) < 1);
  assert.throws(() => aggregate([{ grams: '100', values: { e: '10' }, factors: { e: '1.01' } }], ['e']));

  // referenceTotals fast path for unit scale and fractional scale
  const ref = referenceTotals([
    { scale: '1', values: { energy: '120.45', sodium: '15.5' } },
    { scale: '1.5', values: { energy: '200.1', sodium: null } }
  ], ['energy', 'sodium']);
  assert.equal(ref.nutrients.energy.total, '420.6');
  assert.equal(ref.nutrients.sodium.total, null);
  assert.equal(ref.nutrients.sodium.coverage_by_item_count, '0.5');

  // estimateTotals 8dp formatting and exact division
  const est = estimateTotals({
    servings: '3',
    ingredients: [
      { key: 'a', name_ar: 'أ', state: 'cooked', grams: '100', values_per_100g: { 'fdc:1008': '100', 'fdc:1003': '10' } }
    ]
  }, '1');
  assert.equal(est.nutrients['fdc:1008'], '33.33333333');
  assert.equal(est.quantity_basis.input_mass_g, '33.33333333');
});

test('two-stage mealAlternatives, pantryAlternatives, and replaceMeal stay fast and semantically exact', () => withClock(NOW, () => {
  const s = generate(empty(), {
    name: 'Perf',
    age: 30,
    sex: 'male',
    weight: 82,
    height: 178,
    goal: 'maintain',
    region: 'egypt',
    budget: 'high',
    dietType: 'balanced',
    mealsCount: 4,
    serviceTrack: 'nutrition_only'
  }, 'worker-perf-1');
  const plan = s.plans.find(p => p.id === s.active_plan_id);
  const lunch = plan.days[0].meals.find(m => m.slot === 'lunch');
  assert.ok(lunch);

  // Warm once, then benchmark 5 runs of mealAlternatives(limit=6)
  const firstAlts = mealAlternatives(s, lunch.id, 6);
  assert.ok(firstAlts.length > 0 && firstAlts.length <= 6);
  const t0 = performance.now();
  for (let i = 0; i < 5; i++) {
    const alts = mealAlternatives(s, lunch.id, 6);
    assert.equal(alts.length, firstAlts.length);
  }
  const avgMealAltMs = (performance.now() - t0) / 5;
  assert.ok(avgMealAltMs < 20, `mealAlternatives avg CPU ${avgMealAltMs.toFixed(2)}ms exceeded 20ms CI guardrail`);

  // replaceMeal uses targeted single-template filter and rejects current/unknown templates
  const chosenId = firstAlts[0].snapshot.template_id;
  const swapped = replaceMeal(structuredClone(s), { mealId: lunch.id, templateId: chosenId });
  const newPlan = swapped.plans.find(p => p.id === swapped.active_plan_id);
  assert.equal(newPlan.days[0].meals.find(m => m.id === lunch.id).snapshot.template_id, chosenId);
  assert.throws(() => replaceMeal(structuredClone(s), { mealId: lunch.id, templateId: lunch.snapshot.template_id }));
  assert.throws(() => replaceMeal(structuredClone(s), { mealId: lunch.id, templateId: 'non-existent-template' }));

  // pantryAlternatives pre-filters non-matching templates before fitting
  const tP0 = performance.now();
  for (let i = 0; i < 5; i++) {
    const emptyPantry = getPantryAlternatives(s, { mealId: lunch.id, selectedIngredients: ['apple'] });
    assert.ok(Array.isArray(emptyPantry.items));
  }
  const avgPantryMs = (performance.now() - tP0) / 5;
  assert.ok(avgPantryMs < 20, `getPantryAlternatives avg CPU ${avgPantryMs.toFixed(2)}ms exceeded 20ms CI guardrail`);

  const directPantry = pantryAlternatives(lunch, s.preferences, library, ['chicken', 'rice', 'cucumber', 'tomato', 'olive'], null, 6, s.profile);
  for (const row of directPantry) {
    assert.ok(row.snapshot.ingredients.every(i => ['chicken', 'chickenboiled', 'rice', 'cucumber', 'tomato', 'tomatocooked', 'olive'].includes(i.key)));
  }

  // Direct alternatives() templateFilter contract
  const onlyOne = alternatives(lunch, s.preferences, library, 6, s.profile, () => true, t => t.id === chosenId);
  assert.equal(onlyOne.length, 1);
  assert.equal(onlyOne[0].snapshot.template_id, chosenId);
}));

test('makeWeek optimization stays well under CPU budget', () => {
  const profile = { weight: 80, height: 176, age: 30, sex: 'male', activity: 'moderate', goal: 'lose', trainingDays: 3 };
  const prefs = { diet: 'balanced', region: 'egypt', budget: 'high', meals: 4, proteins: ['chicken', 'fish', 'meat', 'eggs', 'dairy', 'legumes'] };
  // Warm once
  const warm = makeWeek(profile, prefs, library, '2026-12-01', 'perf-week-warm');
  assert.equal(warm.days.length, 7);
  const t0 = performance.now();
  const runs = 3;
  for (let i = 0; i < runs; i++) {
    const plan = makeWeek(profile, prefs, library, '2026-12-01', `perf-week-${i}`);
    assert.equal(plan.days.length, 7);
  }
  const avgWeekMs = (performance.now() - t0) / runs;
  assert.ok(avgWeekMs < 80, `makeWeek avg CPU ${avgWeekMs.toFixed(2)}ms exceeded 80ms CI guardrail`);
});

test('lazy food-catalog O(1) lookup and compact search preserve all 4 catalog tiers and grocery list', () => withClock(NOW, () => {
  // 1. Planning ingredient by planningKey & foodId
  const chickenByKey = getFoodCatalogItem('chicken');
  assert.ok(chickenByKey && chickenByKey.planningKey === 'chicken' && chickenByKey.values.protein != null);
  const chickenById = getFoodCatalogItem(chickenByKey.id);
  assert.equal(chickenById?.id, chickenByKey.id);

  // 2. Regional dish_serving & meal_combination by ID (hydrated on demand)
  const mbakbaka = REGIONAL_RECIPES.find(r => r.id.endsWith('-mbakbaka'));
  const mbakbakaItem = getFoodCatalogItem(mbakbaka.id);
  assert.equal(mbakbakaItem.status, 'estimated');
  assert.equal(mbakbakaItem.values.sodium, null);
  assert.ok(Array.isArray(mbakbakaItem.ingredients) && mbakbakaItem.ingredients.length > 0);

  const mealCombo = REGIONAL_RECIPES.find(r => r.model_kind === 'meal_combination');
  const comboItem = getFoodCatalogItem(mealCombo.id);
  assert.equal(comboItem.modelKind, 'meal_combination');
  assert.equal(comboItem.region, 'MENA');

  // 3. Recipe calculation uses O(1) lookup without search index
  const calc = calculatePreparedBeverageOrRecipe({
    ingredients: [{ key: 'chicken', grams: 150 }, { key: 'rice', grams: 120 }],
    finalWeightGrams: 250
  });
  assert.equal(calc.inputWeightGrams, '270');
  assert.equal(calc.finalWeightGrams, '250');
  assert.ok(Number(calc.nutrients.energy.total) > 250);

  // 4. Search across consumer & planning scopes
  const favaRes = searchFoodCatalog({ q: 'فول', limit: 10 });
  assert.ok(favaRes.items.length > 0);
  assert.ok(favaRes.items.every(i => Array.isArray(i.portions) && i.portions.length > 0));
  const planRes = searchFoodCatalog({ q: 'مبكبكة', scope: 'planning', limit: 10 });
  assert.ok(planRes.items.some(i => i.id === mbakbaka.id));

  // 5. Grocery list works fast without building search index
  const s = generate(empty(), { name: 'Groc', age: 29, sex: 'female', weight: 65, height: 165, goal: 'maintain', region: 'egypt', budget: 'medium', dietType: 'balanced', mealsCount: 4, serviceTrack: 'nutrition_only' }, 'groc-perf-1');
  const plan = s.plans.find(p => p.id === s.active_plan_id);
  const g0 = performance.now();
  const grocery = getPlanGroceryList(s, plan, 'all', '2026-12-02');
  const groceryMs = performance.now() - g0;
  assert.ok(grocery.totalItemsCount > 0 && grocery.categories.length > 0);
  assert.ok(groceryMs < 20, `getPlanGroceryList took ${groceryMs.toFixed(2)}ms (expected < 20ms)`);
}));

test('store.mjs consolidates sqlite_master checks into 1 query and caches only full schemas', async () => {
  const allTables = [
    'coaching_sync_outbox',
    'coaching_cases', 'coaching_feedback',
    'coaching_users', 'coaching_refresh_tokens',
    'coaching_activity_logs', 'coaching_body_measurements', 'coaching_food_favorites', 'coaching_grocery_checks', 'coaching_usage_quotas', 'coaching_streak_freezes',
    'coaching_custom_recipes', 'coaching_cardio_logs', 'coaching_cycle_logs',
    'coaching_food_days', 'coaching_flex_events', 'coaching_open_workout_sessions'
  ];

  // Fully migrated DB: 1 query total across multiple calls
  let fullQueries = 0;
  const fullDb = {
    prepare(sql) {
      assert.match(sql, /sqlite_master/i);
      return {
        async first() {
          fullQueries++;
          return { names: allTables.join(',') };
        }
      };
    }
  };
  const f1 = await getSchemaFlags(fullDb);
  const f2 = await getSchemaFlags(fullDb);
  assert.equal(fullQueries, 1, 'Fully migrated DB must cache schema flags after 1 query');
  assert.equal(f1.normalizedReady, true);
  assert.equal(f1.v2Ready, true);
  assert.deepEqual(f2, f1);

  // Partially migrated DB: never caches false so migrations applied later are detected immediately
  let partialQueries = 0;
  let migrated = false;
  const partialDb = {
    prepare() {
      return {
        async first() {
          partialQueries++;
          return migrated ? { names: allTables.join(',') } : { names: '' };
        }
      };
    }
  };
  const p1 = await getSchemaFlags(partialDb);
  assert.equal(p1.normalizedReady, false);
  migrated = true;
  const p2 = await getSchemaFlags(partialDb);
  const p3 = await getSchemaFlags(partialDb);
  assert.equal(p2.normalizedReady, true);
  assert.equal(p2.v2Ready, true);
  assert.equal(p3.v2Ready, true);
  assert.equal(partialQueries, 2, 'Partial DB re-checks until migrated, then caches once complete');
});

test('Worker bundle size and cold-start isolate memory stay safely below Cloudflare 128 MB hard limit', () => {
  const bundlePath = resolve(ROOT, 'dist/server/cloudflare.js');
  assert.ok(existsSync(bundlePath), 'Built Worker bundle dist/server/cloudflare.js must exist');
  const bundleBytes = statSync(bundlePath).size;
  assert.ok(bundleBytes < 12 * 1024 * 1024, `dist/server/cloudflare.js is ${(bundleBytes / 1024 / 1024).toFixed(2)} MB (must stay < 12 MB)`);

  // Measure true cold-start heap for O(1) catalog lookup AND full catalog search in isolated child process
  const probeScript = `
    import { getFoodCatalogItem, searchFoodCatalog } from './server/food-catalog.mjs';
    const baseHeapMb = process.memoryUsage().heapUsed / 1024 / 1024;
    const t0 = performance.now();
    const chicken = getFoodCatalogItem('chicken');
    const mbakbaka = getFoodCatalogItem('regional-maghreb-mbakbaka');
    const lookupMs = performance.now() - t0;
    const afterLookupHeapMb = process.memoryUsage().heapUsed / 1024 / 1024;
    const t1 = performance.now();
    const res = searchFoodCatalog({ q: 'فول', limit: 20 });
    const coldSearchMs = performance.now() - t1;
    const afterSearchHeapMb = process.memoryUsage().heapUsed / 1024 / 1024;
    console.log(JSON.stringify({
      ok: Boolean(chicken && mbakbaka && res.items.length > 0),
      baseHeapMb,
      lookupMs,
      afterLookupHeapMb,
      coldSearchMs,
      afterSearchHeapMb
    }));
  `;
  const raw = execFileSync(process.execPath, ['--input-type=module', '-e', probeScript], {
    cwd: ROOT,
    encoding: 'utf8'
  });
  const metrics = JSON.parse(raw.trim());
  assert.equal(metrics.ok, true);
  assert.ok(metrics.afterLookupHeapMb < 95, `Cold getFoodCatalogItem heap ${metrics.afterLookupHeapMb.toFixed(1)} MB exceeded 95 MB guardrail`);
  assert.ok(metrics.afterSearchHeapMb < 110, `Cold searchFoodCatalog heap ${metrics.afterSearchHeapMb.toFixed(1)} MB exceeded 110 MB guardrail (Cloudflare hard limit is 128 MB)`);
  assert.ok(metrics.lookupMs < 50, `Cold getFoodCatalogItem took ${metrics.lookupMs.toFixed(1)} ms (expected < 50 ms)`);
  assert.ok(metrics.coldSearchMs < 250, `Cold searchFoodCatalog took ${metrics.coldSearchMs.toFixed(1)} ms (expected < 250 ms)`);
});
