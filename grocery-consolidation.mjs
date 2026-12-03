// Supermarket Shopping Consolidation, Temporal Window Resolver & Raw Purchase Yield Engine
// Acyclic domain module: depends only on planner-household.mjs, egyptian-component-swaps.mjs, and coaching-shared.mjs.
import { resolveEgyptianHouseholdMeasure } from './planner-household.mjs';
import { sanitizeFoodDisplayName, sanitizeFoodDisplayNameEn } from './egyptian-component-swaps.mjs';
import { dateOffset } from './coaching-shared.mjs';

/**
 * Canonical supermarket staple key mapping collapsing cooking-method variants into the single
 * raw or packaged item a shopper buys at the grocery store.
 */
export const CANONICAL_SHOPPING_ALIAS_MAP = Object.freeze({
  friedegg: 'egg',
  eggwhite: 'egg',
  chickenboiled: 'chicken',
  shawarma_chicken: 'chicken',
  shawarma_beef: 'beef',
  tomatocooked: 'tomato',
  carrotcooked: 'carrot'
});

const REVERSE_ALIAS_MAP = Object.freeze(
  Object.entries(CANONICAL_SHOPPING_ALIAS_MAP).reduce((acc, [alias, canonical]) => {
    if (!acc[canonical]) acc[canonical] = [];
    acc[canonical].push(alias);
    return acc;
  }, {})
);

/**
 * Clean supermarket Arabic staple names stripped of meal-preparation adjectives
 * (e.g. "بيض" instead of "بيض عيون" / "بيض مسلوق", "كوسة" instead of "كوسة مسلوقة").
 */
const SHOPPING_STAPLE_NAMES_AR = Object.freeze({
  egg: 'بيض',
  eggwhite: 'بياض بيض',
  chicken: 'صدور فراخ',
  chickenthigh: 'وراك فراخ',
  beef: 'لحم بقري قليل الدهن',
  lamb: 'لحم ضاني قليل الدهن',
  turkey: 'صدور رومي',
  liver: 'كبدة بقري',
  fish: 'سمك بلطي',
  seabass: 'سمك قاروص',
  salmon: 'سلمون',
  shrimp: 'جمبري',
  tuna: 'تونة مصفاة',
  rice: 'أرز أبيض',
  basmati: 'أرز بسمتي',
  brownrice: 'أرز بني',
  pasta: 'مكرونة',
  bulgur: 'برغل',
  couscous: 'كسكسي',
  quinoa: 'كينوا',
  oats: 'شوفان',
  fava: 'فول مدمس',
  lentils: 'عدس',
  chickpeas: 'حمص',
  whitebeans: 'فاصوليا بيضاء',
  kidney: 'فاصوليا حمراء',
  soybeans: 'فول صويا',
  potato: 'بطاطس',
  sweetpotato: 'بطاطا حلوة',
  zucchini: 'كوسة',
  okra: 'بامية',
  peas: 'بسلة خضراء',
  greenbeans: 'فاصوليا خضراء',
  spinach: 'سبانخ',
  eggplant: 'باذنجان',
  broccoli: 'بروكلي',
  cauliflower: 'قرنبيط',
  taro: 'قلقاس',
  beetroot: 'بنجر',
  pumpkin: 'قرع عسل',
  mushrooms: 'مشروم',
  corn: 'ذرة حلوة',
  tomato: 'طماطم',
  carrot: 'جزر',
  onion: 'بصل',
  cucumber: 'خيار',
  pepper: 'فلفل أخضر رومي',
  lettuce: 'خس',
  cabbage: 'كرنب سلطة',
  parsley: 'بقدونس',
  garlic: 'ثوم',
  lemon: 'ليمون'
});

/**
 * Clean supermarket English staple names stripped of cooked/prepared adjectives.
 */
const SHOPPING_STAPLE_NAMES_EN = Object.freeze({
  egg: 'Eggs',
  eggwhite: 'Egg Whites',
  chicken: 'Chicken Breast',
  chickenthigh: 'Chicken Thighs',
  beef: 'Lean Beef',
  lamb: 'Lean Lamb',
  turkey: 'Turkey Breast',
  liver: 'Beef Liver',
  fish: 'Tilapia',
  seabass: 'Sea Bass',
  salmon: 'Salmon',
  shrimp: 'Shrimp',
  tuna: 'Canned Tuna',
  rice: 'White Rice',
  basmati: 'Basmati Rice',
  brownrice: 'Brown Rice',
  pasta: 'Pasta',
  bulgur: 'Bulgur',
  couscous: 'Couscous',
  quinoa: 'Quinoa',
  oats: 'Oats',
  fava: 'Fava Beans',
  lentils: 'Lentils',
  chickpeas: 'Chickpeas',
  whitebeans: 'White Beans',
  kidney: 'Red Kidney Beans',
  soybeans: 'Soybeans',
  potato: 'Potatoes',
  sweetpotato: 'Sweet Potatoes',
  zucchini: 'Zucchini',
  okra: 'Okra',
  peas: 'Green Peas',
  greenbeans: 'Green Beans',
  spinach: 'Spinach',
  eggplant: 'Eggplant',
  broccoli: 'Broccoli',
  cauliflower: 'Cauliflower',
  taro: 'Taro',
  beetroot: 'Beets',
  pumpkin: 'Pumpkin',
  mushrooms: 'Mushrooms',
  corn: 'Sweet Corn',
  tomato: 'Tomatoes',
  carrot: 'Carrots',
  onion: 'Onions',
  cucumber: 'Cucumber',
  pepper: 'Green Bell Pepper',
  lettuce: 'Lettuce',
  cabbage: 'Cabbage',
  parsley: 'Parsley',
  garlic: 'Garlic',
  lemon: 'Lemons'
});

/**
 * Items purchased directly raw/fresh as sold.
 */
const RAW_SHOPPING_KEYS = new Set([
  'egg', 'tomato', 'cucumber', 'pepper', 'lettuce', 'cabbage', 'carrot', 'onion',
  'garlic', 'parsley', 'lemon', 'avocado', 'apple', 'banana', 'orange', 'guava',
  'mango', 'melon', 'watermelon', 'fig', 'grape', 'strawberry', 'pear',
  'oats', 'olive', 'sunfloweroil'
]);

/**
 * Items purchased canned, packaged, bakery-ready, or dairy ready-to-eat (never "cooked").
 */
const READY_TO_EAT_SHOPPING_KEYS = new Set([
  'tuna', 'bread', 'wholebread', 'toast', 'yogurt', 'greekyogurt', 'milk', 'wholemilk',
  'cottage', 'feta', 'mozzarella', 'peanuts', 'almonds', 'walnuts', 'cashews',
  'peanutbutter', 'tahini', 'honey', 'dates', 'falafel', 'tabbouleh', 'fattoush', 'babaghanouj'
]);

/**
 * Documented USDA reference yield factors (cooked weight / raw or dry weight) used to
 * provide an additive `estimatedRawGrams` supermarket guidance figure without altering
 * macro-audited `totalGrams`.
 */
const COOKING_YIELD_FACTORS = Object.freeze({
  // Lean meat, poultry, fish, liver, and shrimp lose ~25% moisture when grilled/boiled/baked (yield ~0.75)
  chicken: 0.75,
  chickenthigh: 0.75,
  beef: 0.75,
  lamb: 0.75,
  turkey: 0.75,
  liver: 0.75,
  fish: 0.75,
  seabass: 0.75,
  salmon: 0.78,
  shrimp: 0.75,
  // Dry grains and pasta absorb water (~2.6x cooked weight)
  rice: 2.6,
  basmati: 2.6,
  brownrice: 2.5,
  pasta: 2.4,
  bulgur: 2.5,
  couscous: 2.5,
  quinoa: 2.6,
  // Dry legumes expand ~2.4x when boiled
  lentils: 2.4,
  chickpeas: 2.3,
  whitebeans: 2.4,
  kidney: 2.4,
  soybeans: 2.3,
  // Cooked vegetables retain ~90% of fresh weight
  potato: 0.9,
  sweetpotato: 0.88,
  zucchini: 0.9,
  okra: 0.9,
  peas: 0.92,
  greenbeans: 0.9,
  spinach: 0.85,
  eggplant: 0.85,
  broccoli: 0.92,
  cauliflower: 0.92,
  taro: 0.9,
  beetroot: 0.9,
  pumpkin: 0.88,
  mushrooms: 0.8
});

/**
 * Discrete supermarket items that benefit from countable household units on a shopping list
 * (using raw/fresh equivalent weight where appropriate so produce never shows ladles).
 */
const SHOPPING_DISCRETE_UNITS = Object.freeze({
  egg: { unitKey: 'egg', unitGrams: 50, step: 1 },
  eggwhite: { unitKey: 'egg_white', unitGrams: 33, step: 1 },
  tuna: { unitKey: 'tuna_can', unitGrams: 130, step: 0.5 },
  yogurt: { unitKey: 'yogurt_tub', unitGrams: 105, step: 1 },
  greekyogurt: { unitKey: 'greek_yogurt_tub', unitGrams: 170, step: 0.5 },
  bread: { unitKey: 'baladi_loaf', unitGrams: 90, step: 0.5, quarterBelow: 0.38 },
  wholebread: { unitKey: 'baladi_loaf', unitGrams: 90, step: 0.5, quarterBelow: 0.38 },
  toast: { unitKey: 'toast_slice', unitGrams: 30, step: 1 },
  dates: { unitKey: 'date_piece', unitGrams: 10, step: 1 },
  falafel: { unitKey: 'taameya_patty', unitGrams: 25, step: 1 },
  garlic: { unitKey: 'clove', unitGrams: 3, step: 1 },
  fish: { unitKey: 'fish_fillet', unitGrams: 150, step: 0.5 },
  seabass: { unitKey: 'fish_fillet', unitGrams: 150, step: 0.5 },
  salmon: { unitKey: 'fish_fillet', unitGrams: 150, step: 0.5 },
  zucchini: { unitKey: 'medium_item', unitGrams: 120, step: 0.5 },
  potato: { unitKey: 'medium_item', unitGrams: 150, step: 0.5 },
  sweetpotato: { unitKey: 'medium_item', unitGrams: 150, step: 0.5 },
  tomato: { unitKey: 'medium_item', unitGrams: 120, step: 0.5 },
  cucumber: { unitKey: 'medium_item', unitGrams: 120, step: 0.5 },
  pepper: { unitKey: 'medium_item', unitGrams: 100, step: 0.5 },
  carrot: { unitKey: 'medium_item', unitGrams: 80, step: 0.5 },
  onion: { unitKey: 'medium_item', unitGrams: 90, step: 0.5 },
  lemon: { unitKey: 'medium_item', unitGrams: 50, step: 0.5 },
  avocado: { unitKey: 'medium_item', unitGrams: 150, step: 0.5 },
  apple: { unitKey: 'medium_item', unitGrams: 160, step: 0.5 },
  banana: { unitKey: 'medium_item', unitGrams: 120, step: 0.5 },
  orange: { unitKey: 'medium_item', unitGrams: 160, step: 0.5 },
  guava: { unitKey: 'medium_item', unitGrams: 150, step: 0.5 },
  pear: { unitKey: 'medium_item', unitGrams: 160, step: 0.5 },
  mango: { unitKey: 'medium_item', unitGrams: 180, step: 0.5 },
  fig: { unitKey: 'medium_item', unitGrams: 50, step: 1 }
});

/**
 * Bulk supermarket staples normally purchased by weight (grams/kg) rather than ladles/tbsp.
 */
const BULK_WEIGHT_ONLY_SHOPPING_KEYS = new Set([
  'rice', 'basmati', 'brownrice', 'pasta', 'bulgur', 'couscous', 'quinoa', 'oats',
  'fava', 'lentils', 'chickpeas', 'whitebeans', 'kidney', 'soybeans',
  'chicken', 'chickenthigh', 'beef', 'lamb', 'turkey', 'liver', 'shrimp',
  'cottage', 'feta', 'mozzarella',
  'okra', 'peas', 'greenbeans', 'spinach', 'eggplant', 'broccoli', 'cauliflower',
  'taro', 'beetroot', 'pumpkin', 'mushrooms', 'corn', 'lettuce', 'cabbage', 'parsley',
  'strawberry', 'grape', 'melon', 'watermelon',
  'almonds', 'peanuts', 'walnuts', 'cashews', 'olive', 'sunfloweroil', 'tahini', 'peanutbutter', 'honey'
]);

/**
 * Maps any ingredient key (including legacy cooking-variant keys) to its canonical supermarket staple key.
 */
export function canonicalGroceryKey(rawKey) {
  const clean = typeof rawKey === 'string' ? rawKey.trim() : '';
  if (!clean) return '';
  return Object.hasOwn(CANONICAL_SHOPPING_ALIAS_MAP, clean)
    ? CANONICAL_SHOPPING_ALIAS_MAP[clean]
    : clean;
}

/**
 * Returns the canonical key plus all legacy variant keys that fold into it.
 */
export function groceryAliasKeysFor(rawKey) {
  const canonical = canonicalGroceryKey(rawKey);
  if (!canonical) return [];
  return [canonical, ...(REVERSE_ALIAS_MAP[canonical] || [])];
}

const AR_COOKING_ADJECTIVE_TOKENS = new Set([
  'مشوي', 'مشوية', 'مسلوق', 'مسلوقة', 'مقلي', 'مقلية',
  'محمر', 'محمرة', 'مطبوخ', 'مطبوخة', 'بالفرن', 'بالبخار', 'طازج', 'طازجة'
]);
const AR_COOKING_PHRASES = ['في الفرن'];
const EN_COOKING_ADJECTIVES_RE = /\b(?:Grilled|Boiled|Roasted|Baked|Pan-Seared|Fried|Steamed|Stewed|Cooked|Drained|Shredded)\b\s*/gi;

function stripShoppingCookingAdjectivesAr(text) {
  if (!text) return text;
  let cleaned = String(text);
  for (const phrase of AR_COOKING_PHRASES) {
    cleaned = cleaned.split(phrase).join(' ');
  }
  const tokens = cleaned.trim().split(/\s+/).filter(token => !AR_COOKING_ADJECTIVE_TOKENS.has(token));
  return tokens.length ? tokens.join(' ') : String(text).trim();
}

function stripShoppingCookingAdjectivesEn(text) {
  if (!text) return text;
  const stripped = String(text).replace(EN_COOKING_ADJECTIVES_RE, '').replace(/\s+/g, ' ').trim();
  return stripped || text;
}

/**
 * Resolves clean supermarket Arabic and English staple names for a canonical grocery key,
 * stripping cooking-method adjectives so shopping lists show raw/market staple names.
 */
export function resolveShoppingDisplayNames(canonicalKey, fallbackAr, fallbackEn) {
  const nameAr = Object.hasOwn(SHOPPING_STAPLE_NAMES_AR, canonicalKey)
    ? SHOPPING_STAPLE_NAMES_AR[canonicalKey]
    : stripShoppingCookingAdjectivesAr(sanitizeFoodDisplayName(fallbackAr, canonicalKey));
  const nameEn = Object.hasOwn(SHOPPING_STAPLE_NAMES_EN, canonicalKey)
    ? SHOPPING_STAPLE_NAMES_EN[canonicalKey]
    : stripShoppingCookingAdjectivesEn(sanitizeFoodDisplayNameEn(fallbackEn, canonicalKey));
  return { nameAr, nameEn };
}

/**
 * Formats an Egyptian supermarket kilo-fraction weight label (e.g. "ربع كيلو", "نص كيلو", "كيلو إلا ربع",
 * "كيلو وربع", "كيلو ونص") alongside exact grams for bulk weight-sold items >= 200g.
 */
export function formatEgyptianMarketWeight(grams) {
  const g = Math.round(Number(grams));
  if (!Number.isFinite(g) || g < 200) return null;
  const quarters = Math.max(1, Math.round(g / 250));
  const marketWeightGrams = quarters * 250;
  const wholeKg = Math.floor(quarters / 4);
  const rem = quarters % 4;

  let arUnit;
  if (wholeKg === 0) {
    arUnit = rem === 1 ? 'ربع كيلو' : rem === 2 ? 'نص كيلو' : 'كيلو إلا ربع';
  } else if (wholeKg === 1) {
    arUnit = rem === 0 ? 'كيلو' : rem === 1 ? 'كيلو وربع' : rem === 2 ? 'كيلو ونص' : 'كيلو وتلات أرباع';
  } else if (wholeKg === 2 && rem === 0) {
    arUnit = '2 كيلو';
  } else {
    arUnit = rem === 0
      ? `${wholeKg} كيلو`
      : rem === 1
        ? `${wholeKg} كيلو وربع`
        : rem === 2
          ? `${wholeKg} كيلو ونص`
          : `${wholeKg} كيلو وتلات أرباع`;
  }

  const kgValue = marketWeightGrams / 1000;
  const enUnit = kgValue < 1
    ? (quarters === 1 ? 'Quarter kilo' : quarters === 2 ? 'Half kilo' : 'Three-quarter kilo')
    : `${Number(kgValue.toFixed(2))} kg`;

  return {
    marketWeightGrams,
    marketQuantityAr: `${arUnit} (${g} جم)`,
    marketQuantityEn: `${enUnit} (${g} g)`
  };
}

/**
 * Resolves the accurate supermarket purchase state (`raw`, `ready_to_eat`, or `cooked`).
 */
export function resolveShoppingPurchaseState(canonicalKey, rawFallbackState = null) {
  if (RAW_SHOPPING_KEYS.has(canonicalKey)) return 'raw';
  if (READY_TO_EAT_SHOPPING_KEYS.has(canonicalKey)) return 'ready_to_eat';
  const normalized = typeof rawFallbackState === 'string' ? rawFallbackState.trim().toLowerCase() : '';
  if (['raw', 'dry', 'uncooked', 'as_sold'].includes(normalized)) return 'raw';
  if (['canned', 'packaged', 'ready_to_eat', 'bakery'].includes(normalized)) return 'ready_to_eat';
  return 'cooked';
}

/**
 * Computes an optional documented USDA estimated raw/dry purchase weight in grams for cooked items.
 * Never mutates or replaces exact macro-audited `totalGrams`.
 */
export function estimateRawPurchaseGrams(canonicalKey, totalGrams, purchaseState) {
  if (purchaseState !== 'cooked') return null;
  const g = Number(totalGrams);
  if (!Number.isFinite(g) || g <= 0) return null;
  if (!Object.hasOwn(COOKING_YIELD_FACTORS, canonicalKey)) return null;
  const yieldFactor = COOKING_YIELD_FACTORS[canonicalKey];
  if (!Number.isFinite(yieldFactor) || yieldFactor <= 0) return null;
  const raw = g / yieldFactor;
  const rounded = raw >= 100 ? Math.round(raw / 10) * 10 : Math.round(raw / 5) * 5;
  return Math.max(5, rounded);
}

/**
 * Resolves a supermarket-realistic household quantity for a consolidated grocery item,
 * omitting impractical ladles/tablespoons for bulk weight-sold staples.
 */
export function resolveShoppingHouseholdMeasure(canonicalKey, totalGrams, estimatedRawGrams = null) {
  const g = Number(totalGrams);
  if (!canonicalKey || !Number.isFinite(g) || g <= 0) return null;
  if (BULK_WEIGHT_ONLY_SHOPPING_KEYS.has(canonicalKey)) return null;
  if (Object.hasOwn(SHOPPING_DISCRETE_UNITS, canonicalKey)) {
    const spec = SHOPPING_DISCRETE_UNITS[canonicalKey];
    const basisGrams = (spec.unitKey === 'medium_item' && Number.isFinite(Number(estimatedRawGrams)) && Number(estimatedRawGrams) > 0)
      ? Number(estimatedRawGrams)
      : g;
    const rawCount = basisGrams / spec.unitGrams;
    if (spec.quarterBelow && rawCount < spec.quarterBelow) {
      return { unitKey: spec.unitKey, unitCount: 0.25, unitGrams: spec.unitGrams, step: 0.25 };
    }
    const effectiveStep = spec.step >= 1 ? 1 : 0.5;
    const snapped = Math.max(effectiveStep, Math.round(rawCount / effectiveStep) * effectiveStep);
    return {
      unitKey: spec.unitKey,
      unitCount: Math.round(snapped * 2) / 2,
      unitGrams: spec.unitGrams,
      step: effectiveStep
    };
  }
  return resolveEgyptianHouseholdMeasure(canonicalKey, g);
}

/**
 * Resolves authoritative plan-week temporal metadata and the exact filtered day slice
 * for a requested grocery `daysScope` (`all` | `7` | `3` | `remaining`).
 */
export function resolveGroceryWindow(plan, daysScope = 'all', todayDate = null) {
  const normalizedScope = daysScope === 'remaining' || daysScope === '3' || daysScope === '7'
    ? daysScope
    : 'all';
  const allDays = Array.isArray(plan?.days) ? plan.days : [];
  const planStartDate = allDays[0]?.date || plan?.start_date || null;
  const planEndDate = allDays.at(-1)?.date || null;
  const serverDate = typeof todayDate === 'string' && todayDate.trim() ? todayDate.trim() : null;

  const remainingDays = serverDate
    ? allDays.filter(d => d?.date && d.date >= serverDate)
    : allDays;
  const remainingPlanDaysCount = remainingDays.length;

  let planWindowStatus = 'active';
  if (serverDate && planEndDate && serverDate > planEndDate) {
    planWindowStatus = 'expired';
  } else if (serverDate && planStartDate && serverDate < planStartDate) {
    planWindowStatus = 'upcoming';
  } else if (remainingPlanDaysCount >= 1 && remainingPlanDaysCount <= 2) {
    planWindowStatus = 'ending_soon';
  }

  let scopeDays = allDays;
  let excludesLoggedMeals = false;
  if (normalizedScope === 'remaining') {
    scopeDays = remainingDays;
    excludesLoggedMeals = true;
  } else if (normalizedScope === '3') {
    excludesLoggedMeals = true;
    if (serverDate) {
      const startIdx = allDays.findIndex(d => d?.date && d.date >= serverDate);
      scopeDays = startIdx >= 0 ? allDays.slice(startIdx, startIdx + 3) : [];
    } else {
      scopeDays = allDays.slice(0, 3);
    }
  }

  const scopeStartDate = scopeDays[0]?.date || null;
  const scopeEndDate = scopeDays.at(-1)?.date || null;
  const scopeDaysCount = scopeDays.length;

  const isMidWeek = (planWindowStatus === 'active' || planWindowStatus === 'ending_soon') &&
    allDays.length > 0 &&
    remainingPlanDaysCount > 0 &&
    remainingPlanDaysCount < allDays.length;
  const recommendedScope = isMidWeek ? 'remaining' : 'all';

  const canPrepareNextWeek = planWindowStatus === 'expired' || planWindowStatus === 'ending_soon';
  const nextWeekStartDate = canPrepareNextWeek && serverDate
    ? (planWindowStatus === 'expired' ? serverDate : dateOffset(serverDate, 1))
    : null;
  const nextWeekEndDate = nextWeekStartDate ? dateOffset(nextWeekStartDate, 6) : null;

  return {
    daysScope: normalizedScope,
    serverDate,
    planStartDate,
    planEndDate,
    scopeStartDate,
    scopeEndDate,
    scopeDaysCount,
    remainingPlanDaysCount,
    planWindowStatus,
    recommendedScope,
    excludesLoggedMeals,
    canPrepareNextWeek,
    nextWeekStartDate,
    nextWeekEndDate,
    scopeDays
  };
}
