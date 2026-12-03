import test from 'node:test';
import assert from 'node:assert/strict';
import { assessDay, assessDayCodes, makeWeek, snapshotTemplate } from '../planner-core.mjs';
import { canonicalGroceryKey, formatEgyptianMarketWeight, resolveShoppingDisplayNames } from '../grocery-consolidation.mjs';
import { command, empty } from '../server/coaching.mjs';
import { activePlan, enrichNutritionPlan, foodCommand, library, replaceMeal, replaceMealComponent, removeMealComponent } from '../server/food.mjs';
import { getPlanGroceryList } from '../server/nutrition-tools.mjs';
import { withClock } from '../server/clock.mjs';

const NOW = new Date('2026-12-03T10:00:00Z');

test('Per-ingredient meal customization supports gram overrides, zero-gram exclusion, addedIngredients, and idempotent updates', () => withClock(NOW, () => {
  const s = empty('custom-meal-user');
  command(s, 'generate', {
    name: 'Tester',
    sex: 'male',
    age: 30,
    weight: 80,
    height: 178,
    activity: 'moderate',
    goal: 'maintain',
    healthConfirmed: true,
    serviceTrack: 'nutrition_only',
    dietType: 'balanced',
    region: 'egypt',
    budget: 'medium',
    meals: 4,
    proteins: ['chicken', 'eggs', 'dairy', 'legumes', 'fish'],
    timezone: 'Africa/Cairo',
    startDate: '2026-12-03'
  });

  const enriched = enrichNutritionPlan(activePlan(s), s.profile);
  const day = enriched.days[0];
  const meal = day.meals.find(m => (m.snapshot?.ingredients || []).length >= 2) || day.meals[0];
  assert.ok(meal, 'Expected a planned meal with ingredients');
  assert.equal(day.userModified, false, 'Untouched system day must report userModified=false');
  assert.equal(meal.userModified, false, 'Untouched system meal must report userModified=false');

  // Every read-enriched ingredient exposes values_per_100g for instant local recalc
  for (const ing of meal.snapshot.ingredients) {
    assert.ok(ing.values_per_100g && ing.values_per_100g.energy != null, `Missing values_per_100g on ${ing.key}`);
  }

  const firstIng = meal.snapshot.ingredients[0];
  const secondIng = meal.snapshot.ingredients[1];
  const newGrams = Math.round(Number(firstIng.grams) * 1.5);

  // Log planned meal with per-ingredient override, exclusion (grams=0), and an added ingredient
  foodCommand(s, 'food_entry', {
    clientId: 'custom-log-1',
    date: day.date,
    slot: meal.slot,
    source: 'planned',
    mealId: meal.id,
    ingredientOverrides: [
      { key: firstIng.key, grams: newGrams },
      ...(secondIng ? [{ key: secondIng.key, grams: 0 }] : [])
    ],
    addedIngredients: [
      { key: 'banana', grams: 120 }
    ]
  });

  const logged = s.foodEntries.find(e => e.id === 'custom-log-1');
  assert.ok(logged, 'Customized planned meal entry should be stored');
  assert.equal(logged.mealId, meal.id, 'Must preserve planned mealId linkage');
  assert.equal(logged.snapshot.user_modified, true, 'Must mark customized snapshot user_modified=true');
  assert.equal(logged.snapshot.ingredients.find(i => i.key === firstIng.key)?.grams, String(newGrams));
  if (secondIng) {
    assert.equal(logged.snapshot.ingredients.some(i => i.key === secondIng.key), false, '0-gram override must omit ingredient');
  }
  const addedBanana = logged.snapshot.ingredients.find(i => i.key === 'banana');
  assert.ok(addedBanana, 'Added banana ingredient should be included');
  assert.equal(addedBanana.user_added, true);
  assert.equal(addedBanana.grams, '120');

  // Re-editing the logged planned meal replaces addedIngredients idempotently without duplication
  foodCommand(s, 'food_entry_update', {
    id: 'custom-log-1',
    ingredientOverrides: [
      { key: firstIng.key, grams: newGrams + 30 }
    ],
    addedIngredients: [
      { key: 'apple', grams: 150 }
    ]
  });

  const updated = s.foodEntries.find(e => e.id === 'custom-log-1');
  assert.equal(updated.snapshot.ingredients.find(i => i.key === firstIng.key)?.grams, String(newGrams + 30));
  assert.equal(updated.snapshot.ingredients.filter(i => i.user_added).length, 1, 'Re-edit must not duplicate user_added items');
  assert.equal(updated.snapshot.ingredients.find(i => i.user_added)?.key, 'apple');
}));

test('Honest plan warnings omit MIXED_CARB_DEFINITIONS/MISSING_ENERGY, scale fiber dynamically, and scope tolerances to userModified & clinical profile', () => {
  // Technical database flags must never be surfaced as day warnings
  const techCodes = assessDayCodes(
    { fruit_veg_g: 450, values: { energy: null, protein: '120', carbs: null, fiber: '26', sodium: '1500', saturated: '10' } },
    { energy: 1800, protein: 120 }
  );
  assert.equal(techCodes.includes('MIXED_CARB_DEFINITIONS'), false);
  assert.equal(techCodes.includes('MISSING_ENERGY'), false);

  // Untouched system day with 9.5% calorie drift and 88% protein stays silent (within 12% / 85% system bounds)
  const untouchedCodes = assessDayCodes(
    { fruit_veg_g: 420, values: { energy: '1810', protein: '106', carbs: '190', fiber: '25', sodium: '2200', saturated: '22' } },
    { energy: 2000, protein: 120 },
    { userModified: false, diet: 'balanced', conditions: [] }
  );
  assert.equal(untouchedCodes.includes('CALORIE_DRIFT_OVER_8PCT'), false);
  assert.equal(untouchedCodes.includes('LOW_PROTEIN_UNDER_90PCT'), false);
  assert.equal(untouchedCodes.includes('HIGH_SODIUM_OVER_2000MG'), false, 'Healthy user sodium 2200mg stays below 2600mg threshold');
  assert.equal(untouchedCodes.includes('HIGH_SATURATED_FAT'), false, 'Healthy user saturated fat ~10.9% stays below 13% threshold');

  // Same 9.5% drift on a USER-MODIFIED day fires honest positive feedback
  const editedCodes = assessDayCodes(
    { fruit_veg_g: 420, values: { energy: '1810', protein: '106', carbs: '190', fiber: '25', sodium: '2200', saturated: '22' } },
    { energy: 2000, protein: 120 },
    { userModified: true, diet: 'balanced', conditions: [] }
  );
  assert.ok(editedCodes.includes('CALORIE_DRIFT_OVER_8PCT'));
  assert.ok(editedCodes.includes('LOW_PROTEIN_UNDER_90PCT'));
  const editedMsgs = assessDay(
    { fruit_veg_g: 420, values: { energy: '1810', protein: '106', carbs: '190', fiber: '25', sodium: '2200', saturated: '22' } },
    { energy: 2000, protein: 120 },
    { userModified: true, diet: 'balanced', conditions: [] }
  );
  assert.ok(editedMsgs.some(m => m.startsWith('After your plan adjustments,')));

  // Dynamic fiber: 1300 kcal weight-loss plan uses 18g floor (not 25g); keto & IBS skip fiber warning
  const lowCalCodes = assessDayCodes(
    { fruit_veg_g: 420, values: { energy: '1300', protein: '100', carbs: '130', fiber: '19', sodium: '1500', saturated: '10' } },
    { energy: 1300, protein: 100 },
    { userModified: false, diet: 'balanced', conditions: [] }
  );
  assert.equal(lowCalCodes.includes('LOW_FIBER_UNDER_25G'), false, '19g fiber meets 18g IOM floor for 1300 kcal plan');

  const ketoCodes = assessDayCodes(
    { fruit_veg_g: 180, values: { energy: '1800', protein: '120', carbs: '35', fiber: '10', sodium: '2200', saturated: '30' } },
    { energy: 1800, protein: 120 },
    { userModified: false, diet: 'keto', conditions: [] }
  );
  assert.equal(ketoCodes.includes('LOW_FIBER_UNDER_25G'), false);
  assert.equal(ketoCodes.includes('LOW_FRUIT_VEG_UNDER_400G'), false);
  assert.equal(ketoCodes.includes('HIGH_SATURATED_FAT'), false);

  // Hypertension & cholesterol retain strict clinical ceilings
  const clinicalCodes = assessDayCodes(
    { fruit_veg_g: 450, values: { energy: '2000', protein: '120', carbs: '200', fiber: '28', sodium: '2150', saturated: '25' } },
    { energy: 2000, protein: 120, medical_conditions: ['hypertension', 'cholesterol'] },
    { userModified: false, diet: 'dash', conditions: ['hypertension', 'cholesterol'] }
  );
  assert.ok(clinicalCodes.includes('HIGH_SODIUM_OVER_2000MG'));
  assert.ok(clinicalCodes.includes('HIGH_SATURATED_FAT'));
});

test('Grocery list merges eggwhite into egg with accurate whole-egg count, puts potatoes in produce, strips cooking adjectives, and formats Egyptian kilo fractions', () => {
  assert.equal(canonicalGroceryKey('eggwhite'), 'egg');

  const weight250 = formatEgyptianMarketWeight(260);
  assert.ok(weight250.marketQuantityAr.startsWith('ربع كيلو'));
  const weight500 = formatEgyptianMarketWeight(510);
  assert.ok(weight500.marketQuantityAr.startsWith('نص كيلو'));
  const weight750 = formatEgyptianMarketWeight(740);
  assert.ok(weight750.marketQuantityAr.startsWith('كيلو إلا ربع'));
  const weight1250 = formatEgyptianMarketWeight(1260);
  assert.ok(weight1250.marketQuantityAr.startsWith('كيلو وربع'));

  const stripped = resolveShoppingDisplayNames('custom_grilled_turkey', 'صدور رومي مشوية بالفرن', 'Roasted Turkey Breast');
  assert.equal(stripped.nameAr, 'صدور رومي');
  assert.equal(stripped.nameEn, 'Turkey Breast');

  const plan = {
    id: 'plan-heba-grocery',
    start_date: '2026-12-03',
    targets: { energy: 1800, protein: 120, carbs: 190, fat: 60 },
    days: [{
      date: '2026-12-03',
      meals: [
        {
          id: 'm1',
          slot: 'breakfast',
          snapshot: snapshotTemplate(
            { id: 't-egg-mix', name: 'بيض وبياض بيض', budget_tier: 'low', regions: ['egypt'] },
            [{ key: 'egg', grams: '100' }, { key: 'eggwhite', grams: '132' }],
            library
          )
        },
        {
          id: 'm2',
          slot: 'lunch',
          snapshot: snapshotTemplate(
            { id: 't-potato-chicken', name: 'بطاطس وفراخ وأرز', budget_tier: 'medium', regions: ['egypt'] },
            [{ key: 'potato', grams: '300' }, { key: 'sweetpotato', grams: '200' }, { key: 'chicken', grams: '900' }, { key: 'rice', grams: '1300' }],
            library
          )
        }
      ]
    }]
  };

  const groc = getPlanGroceryList({ preferences: { budget: 'medium', region: 'egypt' }, foodEntries: [], groceryChecks: {} }, plan, 'all', '2026-12-03');
  const allItems = groc.categories.flatMap(c => c.items);

  // Egg + eggwhite merged into ONE egg row: 2 whole eggs (100g/50) + 4 egg whites (132g/33) = 6 eggs total
  const eggItems = allItems.filter(i => i.ingredientKey === 'egg' || i.ingredientKey === 'eggwhite');
  assert.equal(eggItems.length, 1);
  assert.equal(eggItems[0].ingredientKey, 'egg');
  assert.equal(eggItems[0].householdUnitCount, 6);
  assert.equal(eggItems[0].includesEggWhitesCount, 4);

  // Potato and sweetpotato must appear in 'produce', NOT 'grains_bakery'
  const produce = groc.categories.find(c => c.categoryId === 'produce');
  const grains = groc.categories.find(c => c.categoryId === 'grains_bakery');
  assert.ok(produce?.items.some(i => i.ingredientKey === 'potato'), 'potato must be in produce');
  assert.ok(produce?.items.some(i => i.ingredientKey === 'sweetpotato'), 'sweetpotato must be in produce');
  assert.equal(grains?.items.some(i => i.ingredientKey === 'potato' || i.ingredientKey === 'sweetpotato'), false);

  // Bulk weight staples expose Egyptian kilo-fraction label (chicken 900g cooked -> 1200g raw -> كيلو وربع)
  const chicken = allItems.find(i => i.ingredientKey === 'chicken');
  assert.equal(chicken?.nameAr, 'صدور فراخ');
  assert.ok(chicken?.marketQuantityAr?.includes('كيلو وربع'), `Expected كيلو وربع on chicken raw ~1200g, got: ${chicken?.marketQuantityAr}`);
});

test('Weekly planner avoids excessive weekly eggs and multi-rice fragmentation for typical Egyptian profiles', () => {
  const plan = makeWeek(
    { sex: 'female', age: 28, weight: 70, height: 165, activity: 'light', goal: 'lose' },
    { diet: 'balanced', region: 'egypt', budget: 'medium', meals: 4, proteins: ['chicken', 'eggs', 'dairy', 'legumes', 'fish'] },
    library,
    '2026-12-03'
  );
  const groc = getPlanGroceryList({ preferences: { budget: 'medium', region: 'egypt' }, foodEntries: [], groceryChecks: {} }, plan, 'all', '2026-12-03');
  const items = groc.categories.flatMap(c => c.items);
  const egg = items.find(i => i.ingredientKey === 'egg');
  assert.ok(!egg || egg.householdUnitCount <= 22, `Weekly egg count should stay realistic (<=22), got ${egg?.householdUnitCount}`);
  const riceTypes = items.filter(i => ['rice', 'basmati', 'brownrice'].includes(i.ingredientKey));
  assert.ok(riceTypes.length <= 2, `Should avoid fragmenting across all 3 rice varieties in one week, got ${riceTypes.map(r => r.ingredientKey).join(', ')}`);
});
