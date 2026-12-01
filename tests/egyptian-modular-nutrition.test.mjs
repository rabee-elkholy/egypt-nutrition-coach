import test from 'node:test';
import assert from 'node:assert/strict';
import library from '../data/planning-library.json' with { type: 'json' };
import { makeWeek, snapshotTemplate } from '../planner-core.mjs';
import { egyptianMenus } from '../egyptian-menu.mjs';
import { resolveEgyptianHouseholdMeasure } from '../planner-household.mjs';
import { buildNaturalMealTitleEn, buildUpdatedMealName, CLEAN_INGREDIENT_EN_NAMES, hasCulinaryAntiPattern, sanitizeFoodDisplayNameEn } from '../egyptian-component-swaps.mjs';
import { command, empty } from '../server/coaching.mjs';
import { activePlan, mealComponentAlternatives, enrichNutritionPlan } from '../server/food.mjs';
import { getPlanGroceryList } from '../server/nutrition-tools.mjs';
import { searchFoodCatalog, getFoodCatalogItem } from '../server/food-catalog.mjs';
import { runRuntimeHygieneAudit } from '../scripts/quality/check-runtime-hygiene.mjs';

test('Egyptian weekly plan eliminates blind Cartesian Frankenstein meals and attaches modular household metadata', () => {
  const profile = {
    age: 29,
    sex: 'male',
    weight: 82,
    height: 178,
    activity: 'moderate',
    goal: 'lose',
    goalPace: 'moderate',
    region: 'egypt'
  };
  const prefs = {
    budget: 'medium',
    diet: 'balanced',
    region: 'egypt',
    meals: 4,
    proteins: ['legumes', 'eggs', 'dairy', 'chicken', 'fish', 'meat', 'nuts'],
    excludedKeys: [],
    excludedGroups: []
  };

  const plan = makeWeek(profile, prefs, library, '2026-12-01', 'egypt-modular-seed');
  assert.ok(plan.days.length === 7, 'should generate 7 plan days');

  let checkedMeals = 0;
  let swappableIngredients = 0;
  let householdTagged = 0;

  for (const day of plan.days) {
    for (const meal of day.meals) {
      checkedMeals++;
      const keys = (meal.snapshot?.ingredients || []).map(i => i.key);
      assert.equal(
        hasCulinaryAntiPattern(keys),
        false,
        `Meal "${meal.snapshot?.name}" (${keys.join(', ')}) violated an Egyptian culinary anti-pattern`
      );
      assert.notEqual(
        meal.snapshot?.model_kind,
        'meal_combination',
        `Meal "${meal.snapshot?.name}" should not use retired Cartesian meal_combination`
      );
      for (const ing of meal.snapshot?.ingredients || []) {
        assert.ok(ing.component_role, `ingredient ${ing.key} should carry component_role`);
        assert.equal(typeof ing.swappable, 'boolean', `ingredient ${ing.key} should carry boolean swappable`);
        if (ing.swappable) swappableIngredients++;
        if (ing.household_unit_key && ing.household_unit_count > 0) householdTagged++;
      }
    }
  }

  assert.ok(checkedMeals >= 20, 'should inspect generated meals');
  assert.ok(swappableIngredients >= 15, 'plan should expose swappable meal components');
  assert.ok(householdTagged >= 15, 'plan should expose structured English household unit keys');
});

test('GET /v1/meal-component-alternatives and replace_meal_component swap one component cleanly and unlimitedly', () => {
  let state = empty();
  state = command(state, 'generate', {
    name: 'Rabee',
    age: 30,
    sex: 'male',
    weight: 80,
    height: 176,
    activity: 'moderate',
    goal: 'lose',
    budget: 'medium',
    dietType: 'balanced',
    region: 'egypt',
    serviceTrack: 'nutrition_only',
    timezone: 'Africa/Cairo'
  });

  const activePlan = state.plans.find(p => p.id === state.active_plan_id);
  assert.ok(activePlan, 'active plan should exist');

  // Find a future/today meal with a swappable protein or carb component
  const targetDay = activePlan.days[activePlan.days.length - 1];
  let chosenMeal = null;
  let chosenIng = null;
  for (const meal of targetDay.meals) {
    const swappable = (meal.snapshot?.ingredients || []).find(
      i => i.swappable && (i.component_role === 'protein' || i.component_role === 'carb')
    );
    if (swappable) {
      chosenMeal = meal;
      chosenIng = swappable;
      break;
    }
  }
  assert.ok(chosenMeal && chosenIng, 'should find a meal with a swappable protein or carb component');

  const altRes = mealComponentAlternatives(state, chosenMeal.id, chosenIng.key, 12);
  assert.equal(altRes.freeUnlimited, true, 'component swaps must be free and unlimited');
  assert.equal(altRes.fromKey, chosenIng.key);
  assert.ok(altRes.items.length > 0, 'should return culturally compatible component alternatives');
  assert.equal(altRes.items[0].snapshot, undefined, 'GET response must omit heavy nested snapshot');
  assert.ok(altRes.items[0].grams >= 15, 'alternative grams must be positive and practical');
  assert.ok(altRes.items[0].householdUnitKey, 'alternative should include structured English householdUnitKey');

  const firstAlt = altRes.items[0];
  const prevPlanId = state.active_plan_id;
  const swapped = command(state, 'replace_meal_component', {
    mealId: chosenMeal.id,
    fromKey: chosenIng.key,
    toKey: firstAlt.toKey
  });

  assert.notEqual(swapped.active_plan_id, prevPlanId, 'plan should fork to a new immutable plan ID');
  const nextPlan = swapped.plans.find(p => p.id === swapped.active_plan_id);
  const updatedDay = nextPlan.days.find(d => d.date === targetDay.date);
  const updatedMeal = updatedDay.meals.find(m => m.id === chosenMeal.id);
  assert.ok(
    updatedMeal.snapshot.ingredients.some(i => i.key === firstAlt.toKey),
    'swapped meal must contain the chosen replacement component'
  );
  assert.equal(
    hasCulinaryAntiPattern(updatedMeal.snapshot.ingredients.map(i => i.key)),
    false,
    'swapped meal must never introduce a culinary anti-pattern'
  );

  // Swap again immediately to confirm multiple sequential swaps succeed without quota errors
  const secondAlts = mealComponentAlternatives(swapped, chosenMeal.id, firstAlt.toKey, 12);
  assert.ok(secondAlts.items.length > 0);
  const secondPlanId = swapped.active_plan_id;
  const swappedTwice = command(swapped, 'replace_meal_component', {
    mealId: chosenMeal.id,
    fromKey: firstAlt.toKey,
    toKey: secondAlts.items[0].toKey
  });
  assert.notEqual(swappedTwice.active_plan_id, secondPlanId);
});

test('Egyptian food catalog promotes curated Egyptian foods, eliminates duplicates, and preserves non-zero macros', () => {
  const browse = searchFoodCatalog({ q: '', limit: 20 });
  assert.ok(browse.items.length >= 20);
  assert.equal(browse.items[0].source, 'curafit-egypt-v2', 'empty browse should lead with curated Egyptian staples');
  assert.ok(Number(browse.items[0].values.energy) > 0, 'top browsed staple must have non-zero kcal');

  const seenAr = new Set();
  for (const item of browse.items) {
    assert.equal(seenAr.has(item.name_ar), false, `duplicate Arabic food name found in browse: ${item.name_ar}`);
    seenAr.add(item.name_ar);
  }

  const dishes = searchFoodCatalog({ q: '', category: 'dishes', limit: 20 });
  assert.ok(dishes.items.some(i => i.name_ar.includes('كشري') || i.name_ar.includes('ملوخية') || i.name_ar.includes('محشي')));

  const foul = searchFoodCatalog({ q: 'فول', limit: 10 });
  assert.ok(foul.items.length > 0);
  assert.ok(Number(foul.items[0].values.energy) > 0);
  assert.ok(Number(foul.items[0].values.protein) > 0);

  const detail = getFoodCatalogItem('eg_bb_foul_medames_plain');
  assert.ok(detail, 'curated Egyptian item should be retrievable by ID');
  assert.ok(Array.isArray(detail.portions) && detail.portions.length > 0, 'curated item should expose household portions');
});

test('Cooking-prep oils deduplicate cleanly, main proteins like liver stay swappable, and legacy plans backfill on read', () => {
  const snap = snapshotTemplate(
    { id: 'test-turkey-olive', name: 'صدور رومي مشوية مع بطاطس وسلطة', budget_tier: 'medium', regions: ['egypt'] },
    [
      { key: 'turkey', grams: 160 },
      { key: 'olive', grams: 7 },
      { key: 'potato', grams: 300 },
      { key: 'olive', grams: 7 },
      { key: 'tomato', grams: 112 }
    ],
    library
  );
  const olives = snap.ingredients.filter(i => i.key === 'olive');
  assert.equal(olives.length, 1, 'duplicate olive oil rows must merge into one cooking_prep item');
  assert.equal(Number(olives[0].grams), 14, 'merged olive oil must preserve exact summed grams');
  assert.equal(olives[0].component_role, 'cooking_prep');
  assert.equal(olives[0].swappable, false);

  const liverSnap = snapshotTemplate(
    { id: 'egypt-liver-potato', name: 'بطاطس بالكبدة والبصل', budget_tier: 'medium', regions: ['egypt'] },
    [
      { key: 'potato', grams: 220 },
      { key: 'liver', grams: 140 },
      { key: 'onion', grams: 53 },
      { key: 'pepper', grams: 60 },
      { key: 'sunfloweroil', grams: 9 }
    ],
    library
  );
  const liverIng = liverSnap.ingredients.find(i => i.key === 'liver');
  assert.equal(liverIng?.component_role, 'protein');
  assert.equal(liverIng?.swappable, true, 'main protein liver must remain swappable');
  const onionIng = liverSnap.ingredients.find(i => i.key === 'onion');
  const oilIng = liverSnap.ingredients.find(i => i.key === 'sunfloweroil');
  assert.equal(onionIng?.component_role, 'cooking_prep');
  assert.equal(oilIng?.component_role, 'cooking_prep');
  assert.equal(onionIng?.swappable, false);
  assert.equal(oilIng?.swappable, false);

  const legacyPlan = {
    id: 'plan-legacy-1',
    days: [
      {
        date: '2026-12-01',
        meals: [
          {
            id: 'meal-legacy-b1',
            slot: 'breakfast',
            snapshot: {
              name: 'جبنة قريش مع خبز قمح كامل وطماطم',
              values: { energy: '518', protein: '39', carbs: '69', fat: '11' },
              ingredients: [
                { key: 'cottage', name: 'جبنة قريش / كوتج قليلة الدسم', grams: '226' },
                { key: 'olive', name: 'زيت زيتون', grams: '7' },
                { key: 'olive', name: 'زيت زيتون', grams: '7' }
              ]
            }
          }
        ]
      }
    ]
  };
  const enriched = enrichNutritionPlan(legacyPlan);
  const enrichedIngs = enriched.days[0].meals[0].snapshot.ingredients;
  const cottage = enrichedIngs.find(i => i.key === 'cottage');
  const enrichedOlives = enrichedIngs.filter(i => i.key === 'olive');
  assert.equal(cottage?.component_role, 'protein');
  assert.equal(cottage?.swappable, true, 'legacy cottage cheese must become swappable on read');
  assert.ok(cottage?.household_unit_key && cottage?.household_unit_count > 0, 'legacy cottage must receive household unit');
  assert.equal(enrichedOlives.length, 1);
  assert.equal(Number(enrichedOlives[0].grams), 14);
  assert.equal(enrichedOlives[0].component_role, 'cooking_prep');

  // Household counts must snap to clean whole or half increments (never 1.25 or 1.3)
  const bread115 = resolveEgyptianHouseholdMeasure('bread', 115); // 115 / 90 = 1.277 -> 1.5
  assert.equal(bread115?.unitCount, 1.5, '1.28 baladi loaves should round to clean 1.5');
  const bread105 = resolveEgyptianHouseholdMeasure('bread', 105); // 105 / 90 = 1.166 -> 1.0
  assert.equal(bread105?.unitCount, 1, '1.17 baladi loaves should round to clean 1');
  const bread65 = resolveEgyptianHouseholdMeasure('bread', 65); // 65 / 90 = 0.722 -> 0.5
  assert.equal(bread65?.unitCount, 0.5, '0.72 baladi loaves should round to clean 0.5');
  for (const ing of snap.ingredients) {
    if (ing.household_unit_count != null) {
      assert.equal(
        Math.round(ing.household_unit_count * 2),
        ing.household_unit_count * 2,
        `household_unit_count (${ing.household_unit_count}) for ${ing.key} must be a whole or half increment`
      );
    }
  }

  // Legacy meal with pre-existing sibling quirk (chickpeas + egg) must still offer bread swaps & clean names
  let legacyState = empty();
  legacyState = command(legacyState, 'generate', {
    name: 'Rabee',
    age: 30,
    sex: 'male',
    weight: 80,
    height: 176,
    activity: 'moderate',
    goal: 'lose',
    budget: 'medium',
    dietType: 'balanced',
    region: 'egypt',
    serviceTrack: 'nutrition_only',
    timezone: 'Africa/Cairo'
  });
  const active = legacyState.plans.find(p => p.id === legacyState.active_plan_id);
  const lastDay = active.days[active.days.length - 1];
  const legacyMeal = {
    id: 'legacy-chickpeas-egg-bread',
    slot: 'dinner',
    snapshot: snapshotTemplate(
      { id: 'legacy-ceb', name: 'حمص بالبيض والعيش', budget_tier: 'low', regions: ['egypt'] },
      [
        { key: 'chickpeas', grams: '123' },
        { key: 'egg', grams: '150' },
        { key: 'bread', grams: '29' },
        { key: 'tomato', grams: '75' },
        { key: 'olive', grams: '2' }
      ],
      library
    )
  };
  lastDay.meals[0] = legacyMeal;
  const breadAlts = mealComponentAlternatives(legacyState, legacyMeal.id, 'bread', 12);
  assert.equal(breadAlts.fromNameAr, 'عيش بلدي', 'bread display name must strip academic reference suffix');
  assert.ok(breadAlts.items.length >= 3, 'baladi bread in legacy meal must offer carb swap alternatives');
  assert.ok(breadAlts.items.some(i => i.toKey === 'wholebread' || i.toKey === 'toast' || i.toKey === 'potato'));
  assert.equal(
    breadAlts.items.some(i => i.nameAr.includes('عينة المرجع') || i.nameAr.includes('الجزء المأكول')),
    false,
    'swap alternatives must not expose raw USDA/reference suffixes'
  );
  const enrichedLegacy = enrichNutritionPlan(active);
  const enrichedBread = enrichedLegacy.days.at(-1).meals[0].snapshot.ingredients.find(i => i.key === 'bread');
  assert.equal(enrichedBread?.name, 'عيش بلدي');

  // Legacy meal with retired taro + cauliflower + tahini siblings must still offer chicken thigh protein swaps
  const legacyTaroMeal = {
    id: 'legacy-chickenthigh-taro',
    slot: 'lunch',
    snapshot: snapshotTemplate(
      { id: 'legacy-ct-taro', name: 'ورك دجاج مشوي مع قلقاس مطبوخ وقرنبيط بالطحينة', budget_tier: 'medium', regions: ['egypt'] },
      [
        { key: 'chickenthigh', grams: '190' },
        { key: 'olive', grams: '5' },
        { key: 'taro', grams: '180' },
        { key: 'cauliflower', grams: '150' },
        { key: 'tahini', grams: '11' },
        { key: 'lemon', grams: '16' }
      ],
      library
    )
  };
  lastDay.meals[1] = legacyTaroMeal;
  const thighAlts = mealComponentAlternatives(legacyState, legacyTaroMeal.id, 'chickenthigh', 12);
  assert.equal(thighAlts.fromNameAr, 'وراك فراخ مشوية');
  assert.ok(thighAlts.items.length >= 4, 'grilled chicken thigh in legacy taro meal must always return protein swaps');
  assert.ok(thighAlts.items.some(i => i.toKey === 'chicken' || i.toKey === 'beef' || i.toKey === 'turkey'));

  // Healthy snack nuts (e.g. peanuts 60g) must be swappable to almonds / walnuts / cashews / peanutbutter
  const peanutsSnack = {
    id: 'snack-peanuts-60',
    slot: 'snack',
    snapshot: snapshotTemplate(
      { id: 'snack-peanuts', name: 'فول سوداني', budget_tier: 'low', regions: ['egypt'] },
      [{ key: 'peanuts', grams: '60' }],
      library
    )
  };
  assert.equal(peanutsSnack.snapshot.ingredients[0].swappable, true, 'roasted peanuts snack must be swappable');
  lastDay.meals[2] = peanutsSnack;
  const nutAlts = mealComponentAlternatives(legacyState, peanutsSnack.id, 'peanuts', 12);
  assert.ok(nutAlts.items.length >= 3, 'peanuts snack should return healthy nut/fat swaps');
  assert.ok(nutAlts.items.some(i => i.toKey === 'almonds' || i.toKey === 'walnuts' || i.toKey === 'peanutbutter'));
});

test('Exhaustive audit: zero dead-end swappable components, zero academic suffixes, and clean half-step counts across all templates and catalog queries', () => {
  const forbiddenNoiseRe = /عينة المرجع|عينة الدراسة|الجزء المأكول|المأكول فقط|بالحرارة الجافة|قبل النقع|دون دهون مضافة|من سمسم محمص|ناضج مسلوق بدون ملح|محمص بلا ملح/u;

  let state = empty();
  state = command(state, 'generate', {
    name: 'AuditUser',
    age: 30,
    sex: 'male',
    weight: 80,
    height: 176,
    activity: 'moderate',
    goal: 'lose',
    budget: 'medium',
    dietType: 'balanced',
    region: 'egypt',
    serviceTrack: 'nutrition_only',
    timezone: 'Africa/Cairo'
  });
  const active = state.plans.find(p => p.id === state.active_plan_id);
  const lastDay = active.days[active.days.length - 1];

  const deadEnds = [];
  const noisyNames = [];
  let checkedComponents = 0;
  const allTemplates = [...library.templates, ...egyptianMenus(library)];

  for (const tpl of allTemplates) {
    const slot = (tpl.meal_slots && tpl.meal_slots[0]) || 'lunch';
    const snap = snapshotTemplate(tpl, tpl.items, library);
    const enrichedPlan = enrichNutritionPlan({
      id: 'audit-plan',
      days: [{ date: lastDay.date, meals: [{ id: `audit-${tpl.id}`, slot, snapshot: snap }] }]
    });
    const enrichedMeal = enrichedPlan.days[0].meals[0];
    const origMeal = lastDay.meals[0];
    lastDay.meals[0] = enrichedMeal;

    const prepKeysSeen = new Set();
    for (const ing of enrichedMeal.snapshot.ingredients) {
      if (forbiddenNoiseRe.test(ing.name || '')) {
        noisyNames.push(`${tpl.id}:${ing.key} -> ${ing.name}`);
      }
      if (ing.component_role === 'cooking_prep') {
        assert.equal(prepKeysSeen.has(ing.key), false, `duplicate cooking_prep ${ing.key} in ${tpl.id}`);
        prepKeysSeen.add(ing.key);
      }
      if (ing.household_unit_count != null) {
        const isQuarterLoaf = ing.household_unit_key === 'baladi_loaf' && ing.household_unit_count === 0.25;
        assert.equal(
          isQuarterLoaf || Math.round(ing.household_unit_count * 2) === ing.household_unit_count * 2,
          true,
          `non-half household count ${ing.household_unit_count} for ${ing.key} in ${tpl.id}`
        );
      }
      if (ing.swappable) {
        checkedComponents++;
        const alts = mealComponentAlternatives(state, enrichedMeal.id, ing.key, 12);
        if (forbiddenNoiseRe.test(alts.fromNameAr || '')) {
          noisyNames.push(`from:${tpl.id}:${ing.key} -> ${alts.fromNameAr}`);
        }
        for (const a of alts.items) {
          if (forbiddenNoiseRe.test(a.nameAr || '')) {
            noisyNames.push(`alt:${tpl.id}:${ing.key}->${a.toKey} (${a.nameAr})`);
          }
        }
        if (alts.items.length === 0) {
          deadEnds.push(`${tpl.id} [${slot}] -> ${ing.key} (${ing.name}, ${ing.grams}g)`);
        }
      }
    }
    lastDay.meals[0] = origMeal;
  }

  for (const q of ['', 'عيش', 'موز', 'برتقال', 'بلطي', 'فول', 'كشري', 'جبنة', 'فراخ', 'شوفان', 'بطاطس']) {
    const res = searchFoodCatalog({ q, limit: 30 });
    for (const item of res.items) {
      if (forbiddenNoiseRe.test(item.name_ar || '') || forbiddenNoiseRe.test(item.name || '')) {
        noisyNames.push(`catalog(${q}): ${item.id} -> ${item.name_ar || item.name}`);
      }
    }
  }

  assert.ok(checkedComponents >= 400, `expected to audit >= 400 swappable components, audited ${checkedComponents}`);
  assert.deepEqual(deadEnds, [], `Found swappable components returning 0 alternatives:\n${deadEnds.join('\n')}`);
  assert.deepEqual(noisyNames, [], `Found raw academic/reference suffixes in food names:\n${noisyNames.join('\n')}`);
});

test('Permanent architecture guard: zero Arabic runtime regexes, clean source datasets, and structural cooking_prep exclusion in portionSummary', () => {
  assert.deepEqual(runRuntimeHygieneAudit(), [], 'Runtime hygiene guard must have zero Arabic regexes or noisy catalog labels');

  const mealWithPrep = {
    id: 'home-portion-guard-1',
    slot: 'lunch',
    snapshot: snapshotTemplate(
      { id: 'lunch-prep-guard', name: 'وراك فراخ مشوية مع قلقاس', budget_tier: 'medium', regions: ['egypt'] },
      [
        { key: 'chickenthigh', grams: '190' },
        { key: 'olive', grams: '5' },
        { key: 'garlic', grams: '4' },
        { key: 'taro', grams: '180' }
      ],
      library
    )
  };
  const enriched = enrichNutritionPlan({
    id: 'guard-plan',
    days: [{ date: '2026-12-01', meals: [mealWithPrep] }]
  });
  const m = enriched.days[0].meals[0];
  assert.ok(m.portionSummaryAr && m.portionSummaryAr.includes('وراك فراخ مشوية'), 'Arabic portion summary should include main protein');
  assert.ok(m.portionSummaryAr.includes('قلقاس'), 'Arabic portion summary should include main carb/side');
  assert.equal(m.portionSummaryAr.includes('زيت'), false, 'Arabic portion summary must structurally exclude cooking_prep olive oil');
  assert.equal(m.portionSummaryAr.includes('ثوم'), false, 'Arabic portion summary must structurally exclude cooking_prep garlic');
  assert.ok(m.portionSummary && !/olive|garlic/i.test(m.portionSummary), 'English portion summary must structurally exclude cooking_prep items');
});

test('Swapped meal titles use natural Arabic مع/و conjunctions and group raw salad vegetables with zero + separators', () => {
  const titleWithSalad = buildUpdatedMealName(
    'حمص بالطحينة وعيش بلدي',
    'حمص مسلوق',
    'فول مسلوق',
    [
      { key: 'fava', grams: '320' },
      { key: 'tahini', grams: '11' },
      { key: 'bread', grams: '29' },
      { key: 'tomato', grams: '75' },
      { key: 'cucumber', grams: '90' },
      { key: 'pepper', grams: '50' },
      { key: 'lemon', grams: '16' },
      { key: 'garlic', grams: '2' }
    ],
    library
  );
  assert.equal(titleWithSalad.includes('+'), false, `Swapped meal title must not use '+': ${titleWithSalad}`);
  assert.equal(titleWithSalad, 'فول مسلوق مع عيش بلدي وخضار طازج');

  const titleTwoItems = buildUpdatedMealName(
    'حمص بالعيش',
    'حمص مسلوق',
    'فول مسلوق',
    [
      { key: 'fava', grams: '250' },
      { key: 'bread', grams: '50' }
    ],
    library
  );
  assert.equal(titleTwoItems, 'فول مسلوق مع عيش بلدي');

  const titleSingleNut = buildUpdatedMealName(
    'فول سوداني',
    'فول سوداني محمص',
    'لوز',
    [{ key: 'almonds', grams: '50' }],
    library
  );
  assert.equal(titleSingleNut.includes('+'), false);
  assert.ok(titleSingleNut.length > 0);
});

test('All 94 planning ingredients expose clean English display names and natural English meal titles with zero USDA noise', () => {
  const forbiddenEnRe = /broilers or fryers|Toukh study|mature seeds|year round average|without salt|separable lean|Food Distribution Program|shawarma djeij|Fatouch|tabbouli/i;
  for (const [key, ing] of Object.entries(library.ingredients)) {
    assert.equal(Object.hasOwn(CLEAN_INGREDIENT_EN_NAMES, key), true, `Missing CLEAN_INGREDIENT_EN_NAMES entry for ${key}`);
    const cleanEn = sanitizeFoodDisplayNameEn(ing.source_name || ing.english, key);
    assert.ok(cleanEn.length >= 3, `Expected clean English name for ${key}`);
    assert.equal(forbiddenEnRe.test(cleanEn), false, `Academic/raw English noise leaked for ${key}: ${cleanEn}`);
  }
  const enTitle = buildNaturalMealTitleEn(
    [
      { key: 'fava', grams: '320' },
      { key: 'bread', grams: '29' },
      { key: 'tomato', grams: '75' },
      { key: 'cucumber', grams: '90' },
      { key: 'pepper', grams: '50' },
      { key: 'lemon', grams: '16' }
    ],
    library
  );
  assert.equal(enTitle, 'Boiled Fava Beans with Baladi Bread & Fresh Vegetables');
});

test('Guarded remove_meal_component removes eligible side items, forks plan with natural AR/EN titles, and blocks clinical/cap/protein/last-item violations', () => {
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
  const active = state.plans.find(p => p.id === state.active_plan_id);
  const lastDay = active.days[active.days.length - 1];
  const testMeal = {
    id: 'guarded-removal-breakfast',
    slot: 'breakfast',
    snapshot: snapshotTemplate(
      { id: 'fava-salad-test', name: 'فول مسلوق مع عيش بلدي وخضار طازج', budget_tier: 'low', regions: ['egypt'] },
      [
        { key: 'fava', grams: '320' },
        { key: 'bread', grams: '60' },
        { key: 'tomato', grams: '75' },
        { key: 'cucumber', grams: '90' },
        { key: 'pepper', grams: '50' },
        { key: 'olive', grams: '5' }
      ],
      library
    )
  };
  lastDay.meals[0] = testMeal;
  const enriched = enrichNutritionPlan(active, state.profile);
  const enrichedMeal = enriched.days[enriched.days.length - 1].meals[0];
  assert.equal(enrichedMeal.snapshot.name_en, 'Boiled Fava Beans with Baladi Bread & Fresh Vegetables');
  const favaIng = enrichedMeal.snapshot.ingredients.find(i => i.key === 'fava');
  const pepperIng = enrichedMeal.snapshot.ingredients.find(i => i.key === 'pepper');
  const oliveIng = enrichedMeal.snapshot.ingredients.find(i => i.key === 'olive');
  assert.equal(favaIng?.removable, false, 'Sole main-meal protein must not be removable');
  assert.equal(favaIng?.removal_blocked_reason, 'SOLE_MAIN_PROTEIN');
  assert.equal(oliveIng?.removable, false, 'Cooking-prep oil must not be removable');
  assert.equal(pepperIng?.removable, true, 'Side pepper must be removable');
  assert.ok(pepperIng?.removal_energy_delta < 0, 'Removable item must report negative kcal delta');

  // Cannot remove sole main-meal protein
  assert.throws(
    () => command(state, 'remove_meal_component', { mealId: testMeal.id, componentKey: 'fava' }),
    err => err?.code === 'COMPONENT_REMOVAL_UNAVAILABLE' && err?.params?.reasonCode === 'SOLE_MAIN_PROTEIN'
  );

  // Remove 1st side component (pepper) -> succeeds & forks plan
  const originalPlanId = active.id;
  const afterOne = command(state, 'remove_meal_component', { mealId: testMeal.id, componentKey: 'pepper' });
  assert.notEqual(afterOne.active_plan_id, originalPlanId);
  const firstForkId = afterOne.active_plan_id;
  const m1 = afterOne.plans.find(p => p.id === firstForkId).days.at(-1).meals[0];
  assert.equal(m1.snapshot.ingredients.some(i => i.key === 'pepper'), false);
  assert.equal(m1.snapshot.name.includes('+'), false);
  assert.ok(m1.snapshot.name_en && !m1.snapshot.name_en.includes('Pepper'));

  // Remove 2nd side component (cucumber) -> succeeds (hits cap of 2)
  const afterTwo = command(afterOne, 'remove_meal_component', { mealId: testMeal.id, componentKey: 'cucumber' });
  assert.notEqual(afterTwo.active_plan_id, firstForkId);
  const latestPlan = afterTwo.plans.find(p => p.id === afterTwo.active_plan_id);
  const m2 = latestPlan.days.at(-1).meals[0];
  assert.equal(m2.snapshot.ingredients.some(i => i.key === 'cucumber'), false);
  assert.equal(m2.snapshot.removed_component_keys.length, 2);

  // 3rd removal on the same meal must be rejected with REMOVAL_CAP_REACHED
  assert.throws(
    () => command(afterTwo, 'remove_meal_component', { mealId: testMeal.id, componentKey: 'tomato' }),
    err => err?.code === 'COMPONENT_REMOVAL_UNAVAILABLE' && err?.params?.reasonCode === 'REMOVAL_CAP_REACHED'
  );

  // Single-component snack must reject LAST_COMPONENT
  const snackMeal = {
    id: 'single-item-snack',
    slot: 'snack',
    snapshot: snapshotTemplate(
      { id: 'single-peanuts', name: 'فول سوداني', budget_tier: 'low', regions: ['egypt'] },
      [{ key: 'peanuts', grams: '50' }],
      library
    )
  };
  latestPlan.days.at(-1).meals[1] = snackMeal;
  assert.throws(
    () => command(afterTwo, 'remove_meal_component', { mealId: snackMeal.id, componentKey: 'peanuts' }),
    err => err?.code === 'COMPONENT_REMOVAL_UNAVAILABLE' && err?.params?.reasonCode === 'LAST_COMPONENT'
  );
});

test('getPlanGroceryList exposes clean bilingual names, structured household units, and budgetTier', () => {
  const state = empty();
  command(state, 'generate', {
    sex: 'male',
    age: 30,
    weight: 82,
    height: 178,
    activity: 'moderate',
    goal: 'lose',
    budget: 'low',
    meals: 4,
    proteins: ['chicken', 'eggs', 'dairy', 'legumes'],
    dietType: 'balanced',
    region: 'egypt',
    serviceTrack: 'nutrition_only',
    timezone: 'Africa/Cairo'
  });
  const plan = activePlan(state);
  const full = getPlanGroceryList(state, plan, 'all', plan.start_date, { preview: false });
  assert.equal(full.budgetTier, 'low');
  assert.equal(full.previewMode, false);
  const allItems = full.categories.flatMap(c => c.items);
  assert.ok(allItems.length > 0);
  for (const item of allItems) {
    assert.ok(item.nameAr && item.nameAr.trim().length > 0, `Missing nameAr for ${item.ingredientKey}`);
    assert.ok(item.nameEn && !/[\u0600-\u06FF]/.test(item.nameEn), `Arabic leaked in grocery nameEn for ${item.ingredientKey}: ${item.nameEn}`);
    assert.ok(item.preparationState, `Missing preparationState for ${item.ingredientKey}`);
  }
  const withHousehold = allItems.find(i => i.householdUnitKey && i.householdUnitCount > 0);
  assert.ok(withHousehold, 'Expected at least one grocery item with structured householdUnitKey/Count');

  const preview = getPlanGroceryList(state, plan, 'all', plan.start_date, { preview: true });
  assert.equal(preview.previewMode, true);
  assert.equal(preview.categories.flatMap(c => c.items).length, 2);
  assert.equal(preview.lockedCount, Math.max(0, full.totalItemsCount - 2));
});
