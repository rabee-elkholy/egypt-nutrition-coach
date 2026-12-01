import test from 'node:test';
import assert from 'node:assert/strict';
import { Miniflare } from 'miniflare';
import { migrateLocal } from '../scripts/local-migrations.mjs';
import { resolveEgyptianHouseholdMeasure } from '../planner-household.mjs';
import { assessDayCodes, snapshotTemplate } from '../planner-core.mjs';
import { canonicalGroceryKey, resolveGroceryWindow } from '../grocery-consolidation.mjs';
import { command, empty } from '../server/coaching.mjs';
import { activePlan, enrichNutritionPlan, library } from '../server/food.mjs';
import { getPlanGroceryList } from '../server/nutrition-tools.mjs';
import { loadAccount, saveAccount, canonicalCommandDigest } from '../server/store.mjs';

test('Household measures accurately resolve 0.25 quarter baladi loaf and promote large cooked rice/pasta to cups', () => {
  // 29g baladi bread -> 0.25 (quarter loaf), NOT 0.5 (half loaf)
  const bread29 = resolveEgyptianHouseholdMeasure('bread', 29);
  assert.equal(bread29?.unitKey, 'baladi_loaf');
  assert.equal(bread29?.unitCount, 0.25);

  const wholebread30 = resolveEgyptianHouseholdMeasure('wholebread', 30);
  assert.equal(wholebread30?.unitKey, 'baladi_loaf');
  assert.equal(wholebread30?.unitCount, 0.25);

  // Larger bread portions preserve clean 0.5 half-steps
  assert.equal(resolveEgyptianHouseholdMeasure('bread', 45)?.unitCount, 0.5);
  assert.equal(resolveEgyptianHouseholdMeasure('bread', 65)?.unitCount, 0.5);
  assert.equal(resolveEgyptianHouseholdMeasure('bread', 105)?.unitCount, 1);
  assert.equal(resolveEgyptianHouseholdMeasure('bread', 115)?.unitCount, 1.5);

  // 316g cooked rice -> 2 cups (instead of 16 tbsp), while 100g stays 5 tbsp
  const rice316 = resolveEgyptianHouseholdMeasure('rice', 316);
  assert.equal(rice316?.unitKey, 'cup');
  assert.equal(rice316?.unitCount, 2);

  const rice240 = resolveEgyptianHouseholdMeasure('basmati', 240);
  assert.equal(rice240?.unitKey, 'cup');
  assert.equal(rice240?.unitCount, 1.5);

  const rice100 = resolveEgyptianHouseholdMeasure('rice', 100);
  assert.equal(rice100?.unitKey, 'tbsp');
  assert.equal(rice100?.unitCount, 5);
});

test('Grocery consolidation merges cooking variants, classifies canned/raw/cooked states, and omits impractical ladles', () => {
  const plan = {
    id: 'plan-consolidate-1',
    start_date: '2026-11-28',
    targets: { energy: 2100, protein: 140, carbs: 220, fat: 70 },
    days: [
      {
        date: '2026-11-28',
        meals: [
          {
            id: 'm-egg-1',
            slot: 'breakfast',
            snapshot: snapshotTemplate(
              { id: 't-fried-egg', name: 'بيض عيون', budget_tier: 'low', regions: ['egypt'] },
              [{ key: 'friedegg', grams: '500' }],
              library
            )
          },
          {
            id: 'm-chicken-1',
            slot: 'lunch',
            snapshot: snapshotTemplate(
              { id: 't-chicken-grill', name: 'صدور فراخ مع كوسة', budget_tier: 'medium', regions: ['egypt'] },
              [
                { key: 'chicken', grams: '300' },
                { key: 'zucchini', grams: '210' },
                { key: 'rice', grams: '320' }
              ],
              library
            )
          }
        ]
      },
      {
        date: '2026-11-29',
        meals: [
          {
            id: 'm-egg-2',
            slot: 'breakfast',
            snapshot: snapshotTemplate(
              { id: 't-boiled-egg', name: 'بيض مسلوق', budget_tier: 'low', regions: ['egypt'] },
              [{ key: 'egg', grams: '450' }],
              library
            )
          },
          {
            id: 'm-chicken-2',
            slot: 'lunch',
            snapshot: snapshotTemplate(
              { id: 't-chicken-shawarma', name: 'شاورما فراخ مع تونة', budget_tier: 'medium', regions: ['egypt'] },
              [
                { key: 'chickenboiled', grams: '150' },
                { key: 'shawarma_chicken', grams: '150' },
                { key: 'tuna', grams: '135' }
              ],
              library
            )
          }
        ]
      }
    ]
  };

  const state = {
    preferences: { budget: 'medium' },
    foodEntries: [],
    groceryChecks: {
      // Legacy variant check must hydrate the consolidated canonical egg row
      'plan-consolidate-1:friedegg': { planId: 'plan-consolidate-1', ingredientKey: 'friedegg', checked: true, updatedAt: '2026-11-28T10:00:00Z' }
    }
  };

  const result = getPlanGroceryList(state, plan, 'all', '2026-11-28', { preview: false });
  const items = result.categories.flatMap(c => c.items);

  // Eggs merged from friedegg (500g) + egg (450g) -> 1 single 'egg' row (950g = 19 eggs, raw)
  const eggRows = items.filter(i => i.ingredientKey === 'egg' || i.ingredientKey === 'friedegg');
  assert.equal(eggRows.length, 1);
  assert.equal(eggRows[0].ingredientKey, 'egg');
  assert.equal(eggRows[0].totalGrams, 950);
  assert.equal(eggRows[0].householdUnitKey, 'egg');
  assert.equal(eggRows[0].householdUnitCount, 19);
  assert.equal(eggRows[0].preparationState, 'raw');
  assert.equal(eggRows[0].nameAr, 'بيض');
  assert.equal(eggRows[0].nameEn, 'Eggs');
  assert.equal(eggRows[0].checked, true, 'legacy friedegg check should hydrate canonical egg row');
  assert.deepEqual(eggRows[0].mealRefs.sort(), ['m-egg-1', 'm-egg-2']);

  // Chicken merged from chicken + chickenboiled + shawarma_chicken -> 600g cooked, ~800g raw estimate
  const chickenRows = items.filter(i => ['chicken', 'chickenboiled', 'shawarma_chicken'].includes(i.ingredientKey));
  assert.equal(chickenRows.length, 1);
  assert.equal(chickenRows[0].ingredientKey, 'chicken');
  assert.equal(chickenRows[0].totalGrams, 600);
  assert.equal(chickenRows[0].preparationState, 'cooked');
  assert.equal(chickenRows[0].estimatedRawGrams, 800);
  assert.equal(chickenRows[0].nameAr, 'صدور فراخ');
  assert.equal(chickenRows[0].householdUnitKey, undefined, 'bulk chicken should display clean weight instead of pieces');

  // Canned tuna must be classified ready_to_eat (never cooked)
  const tuna = items.find(i => i.ingredientKey === 'tuna');
  assert.ok(tuna);
  assert.equal(tuna.preparationState, 'ready_to_eat');
  assert.equal(tuna.householdUnitKey, 'tuna_can');

  // Zucchini must use medium_item on fresh weight, never ladles, with clean shopping name
  const zucchini = items.find(i => i.ingredientKey === 'zucchini');
  assert.ok(zucchini);
  assert.equal(zucchini.nameAr, 'كوسة');
  assert.equal(zucchini.nameEn, 'Zucchini');
  assert.equal(zucchini.householdUnitKey, 'medium_item');
  assert.equal(zucchini.householdUnitCount, 2);

  // Rice is bulk weight-sold on grocery list (with dry estimatedRawGrams)
  const rice = items.find(i => i.ingredientKey === 'rice');
  assert.ok(rice);
  assert.equal(rice.householdUnitKey, undefined);
  assert.ok(rice.estimatedRawGrams > 0 && rice.estimatedRawGrams < rice.totalGrams);
});

test('Temporal grocery window resolver covers Day 1, Mid-Week, Ending Soon, Expired, and logged-meal exclusion', () => {
  const mkDay = (date, mealId) => ({
    date,
    meals: [{
      id: mealId,
      slot: 'breakfast',
      snapshot: snapshotTemplate(
        { id: `t-${mealId}`, name: 'بيض مسلوق', budget_tier: 'low', regions: ['egypt'] },
        [{ key: 'egg', grams: '100' }],
        library
      )
    }]
  });
  const plan = {
    id: 'plan-window-1',
    start_date: '2026-11-28',
    days: [
      mkDay('2026-11-28', 'm1'),
      mkDay('2026-11-29', 'm2'),
      mkDay('2026-11-30', 'm3'),
      mkDay('2026-12-01', 'm4'),
      mkDay('2026-12-02', 'm5'),
      mkDay('2026-12-03', 'm6'),
      mkDay('2026-12-04', 'm7')
    ]
  };

  // Day 1 -> active, recommends 'all'
  const day1 = resolveGroceryWindow(plan, 'all', '2026-11-28');
  assert.equal(day1.planWindowStatus, 'active');
  assert.equal(day1.recommendedScope, 'all');
  assert.equal(day1.remainingPlanDaysCount, 7);
  assert.equal(day1.canPrepareNextWeek, false);

  // Mid-week (Tuesday Dec 1) -> active, recommends 'remaining' (4 days: Dec 1..4)
  const mid = resolveGroceryWindow(plan, 'remaining', '2026-12-01');
  assert.equal(mid.planWindowStatus, 'active');
  assert.equal(mid.recommendedScope, 'remaining');
  assert.equal(mid.scopeStartDate, '2026-12-01');
  assert.equal(mid.scopeEndDate, '2026-12-04');
  assert.equal(mid.scopeDaysCount, 4);
  assert.equal(mid.excludesLoggedMeals, true);

  // Ending soon (Thursday Dec 3) -> days=3 honestly reports 2 remaining days + canPrepareNextWeek
  const ending = resolveGroceryWindow(plan, '3', '2026-12-03');
  assert.equal(ending.planWindowStatus, 'ending_soon');
  assert.equal(ending.scopeDaysCount, 2);
  assert.equal(ending.scopeStartDate, '2026-12-03');
  assert.equal(ending.scopeEndDate, '2026-12-04');
  assert.equal(ending.canPrepareNextWeek, true);
  assert.equal(ending.nextWeekStartDate, '2026-12-04');

  // Expired (Dec 5) -> days=3 NEVER falls back to past days; returns 0 days & 0 items
  const expiredState = { preferences: { budget: 'medium' }, foodEntries: [], groceryChecks: {} };
  const expired3 = getPlanGroceryList(expiredState, plan, '3', '2026-12-05');
  assert.equal(expired3.planWindowStatus, 'expired');
  assert.equal(expired3.scopeDaysCount, 0);
  assert.equal(expired3.totalItemsCount, 0);
  assert.equal(expired3.canPrepareNextWeek, true);
  assert.equal(expired3.nextWeekStartDate, '2026-12-05');

  // Logged meal on today is excluded from both 'remaining' and '3'
  const loggedTodayState = {
    preferences: { budget: 'medium' },
    foodEntries: [{ id: 'fe-1', date: '2026-12-01', mealId: 'm4' }],
    groceryChecks: {}
  };
  const next3WithLogged = getPlanGroceryList(loggedTodayState, plan, '3', '2026-12-01');
  const eggNext3 = next3WithLogged.categories.flatMap(c => c.items).find(i => i.ingredientKey === 'egg');
  assert.equal(eggNext3?.totalGrams, 200, 'm4 logged today should be excluded from next 3 days (leaving m5+m6 = 200g)');
});

test('enrichNutritionPlan attaches machine-readable day.warningCodes including LOW_FRUIT_VEG_UNDER_400G', () => {
  const codes = assessDayCodes(
    { fruit_veg_g: 220, values: { energy: '2000', protein: '140', fiber: '30', sodium: '1500', saturated: '10', carbs: '220' } },
    { energy: 2000, protein: 140 }
  );
  assert.ok(codes.includes('LOW_FRUIT_VEG_UNDER_400G'));

  const enriched = enrichNutritionPlan({
    id: 'plan-warn-1',
    targets: { energy: 2000, protein: 140 },
    days: [{
      date: '2026-12-01',
      summary: { fruit_veg_g: 180, values: { energy: '2000', protein: '140', fiber: '28', sodium: '1200', saturated: '10', carbs: '200' } },
      meals: []
    }]
  });
  assert.ok(enriched.days[0].warningCodes.includes('LOW_FRUIT_VEG_UNDER_400G'));
});

test('Atomic grocery_batch_toggle and normalized D1 coaching_grocery_checks persist, hydrate, and clear legacy aliases', async () => {
  const mf = new Miniflare({
    modules: true,
    script: 'export default { fetch() { return new Response("ok"); } }',
    compatibilityDate: '2025-10-11',
    d1Databases: { DB: 'test-grocery-d1' }
  });
  try {
    const db = await mf.getD1Database('DB');
    await migrateLocal(db);

    let state = empty();
    state = command(state, 'generate', {
      name: 'Rabee',
      age: 30,
      sex: 'male',
      weight: 82,
      height: 178,
      activity: 'moderate',
      goal: 'lose',
      budget: 'medium',
      dietType: 'balanced',
      region: 'egypt',
      serviceTrack: 'nutrition_only',
      timezone: 'Africa/Cairo'
    });
    const planId = activePlan(state).id;
    state.revision = 1;
    await saveAccount(db, 'user-grocery-1', state, 0, {
      key: 'init-1',
      digest: await canonicalCommandDigest({ action: 'generate' }),
      action: 'generate',
      previousState: empty()
    });

    // Legacy alias toggle normalizes to canonical key 'egg' and persists to coaching_grocery_checks
    const prev1 = structuredClone(state);
    state = command(state, 'grocery_toggle', { planId, ingredientKey: 'friedegg', checked: true });
    state.revision = 2;
    await saveAccount(db, 'user-grocery-1', state, 1, {
      key: 'tog-1',
      digest: await canonicalCommandDigest({ action: 'grocery_toggle', planId, key: 'friedegg' }),
      action: 'grocery_toggle',
      previousState: prev1
    });
    assert.equal(canonicalGroceryKey('friedegg'), 'egg');
    assert.equal(state.groceryChecks[`${planId}:egg`]?.checked, true);
    assert.equal(state.groceryChecks[`${planId}:friedegg`], undefined);

    const rowsAfterSingle = (await db.prepare('SELECT plan_id,ingredient_key,checked FROM coaching_grocery_checks WHERE user_id=?').bind('user-grocery-1').all()).results;
    assert.equal(rowsAfterSingle.length, 1);
    assert.equal(rowsAfterSingle[0].ingredient_key, 'egg');
    assert.equal(rowsAfterSingle[0].checked, 1);

    // Atomic batch aisle check
    const prev2 = structuredClone(state);
    state = command(state, 'grocery_batch_toggle', {
      planId,
      ingredientKeys: ['chickenboiled', 'tuna', 'tomato'],
      checked: true
    });
    state.revision = 3;
    await saveAccount(db, 'user-grocery-1', state, 2, {
      key: 'batch-1',
      digest: await canonicalCommandDigest({ action: 'grocery_batch_toggle', checked: true }),
      action: 'grocery_batch_toggle',
      previousState: prev2
    });
    assert.equal(state.groceryChecks[`${planId}:chicken`]?.checked, true);
    assert.equal(state.groceryChecks[`${planId}:tuna`]?.checked, true);
    assert.equal(state.groceryChecks[`${planId}:tomato`]?.checked, true);

    // Hydrate from D1 even if aggregate blob has stale empty groceryChecks
    const reloaded = await loadAccount(db, 'user-grocery-1');
    assert.equal(reloaded.groceryChecks[`${planId}:chicken`]?.checked, true);
    assert.equal(reloaded.groceryChecks[`${planId}:egg`]?.checked, true);

    // Atomic uncheckAll clears all checked keys for planId in one revision
    const prev3 = structuredClone(reloaded);
    const unchecked = command(reloaded, 'grocery_batch_toggle', { planId, uncheckAll: true });
    unchecked.revision = 4;
    await saveAccount(db, 'user-grocery-1', unchecked, 3, {
      key: 'batch-uncheck-all',
      digest: await canonicalCommandDigest({ action: 'grocery_batch_toggle', uncheckAll: true }),
      action: 'grocery_batch_toggle',
      previousState: prev3
    });
    const d1AfterUncheck = (await db.prepare('SELECT ingredient_key,checked FROM coaching_grocery_checks WHERE user_id=? AND plan_id=?').bind('user-grocery-1', planId).all()).results;
    assert.ok(d1AfterUncheck.length >= 4);
    assert.ok(d1AfterUncheck.every(r => r.checked === 0), 'all D1 grocery check rows for planId must be 0 after uncheckAll');
  } finally {
    await mf.dispose();
  }
});
