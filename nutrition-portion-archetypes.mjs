// Unified Culinary Portion Archetypes, Raw-to-Cooked Yield Factors, Hand Cues & Clinical Micronutrient Resolver (Catalog v4 / KAN-130)
// Runtime-hygiene safe: zero Arabic regexes; 100% structured English keys, roles, categories, and slug tokens.

import deepResearchOverrides from './data/deep-research-regional-overrides.json' with { type: 'json' };

export const STANDARD_FRACTION_MULTIPLIERS = Object.freeze([0.25, 0.5, 0.75, 1, 1.5, 2]);

const UNIT_KEY_LABELS = Object.freeze({
  baladi_loaf: { ar: 'رغيف بلدي', en: 'Baladi Loaf', handAr: '≈ رغيف قياسي كامل', handEn: '≈ 1 standard loaf' },
  arabic_loaf: { ar: 'رغيف خبز عربي', en: 'Arabic Flatbread', handAr: '≈ رغيف عربي متوسط', handEn: '≈ 1 medium flatbread' },
  pita_loaf: { ar: 'رغيف خبز شامي', en: 'Levantine Pita', handAr: '≈ رغيف شامي متوسط', handEn: '≈ 1 medium pita' },
  khobz_piece: { ar: 'قطعة خبز متوسط', en: 'Traditional Bread Piece', handAr: '≈ بحجم الكف المفتوح', handEn: '≈ open-hand piece' },
  half_loaf: { ar: 'نصف رغيف', en: 'Half Loaf', handAr: '≈ نصف رغيف قياسي', handEn: '≈ half loaf' },
  toast_slice: { ar: 'شريحة توست', en: 'Toast Slice', handAr: '≈ شريحة خبز مربعة', handEn: '≈ 1 standard slice' },
  fino_roll: { ar: 'رغيف فينو وسط', en: 'Medium Fino Roll', handAr: '≈ رغيف ساندوتش متوسط', handEn: '≈ 1 medium roll' },
  tbsp: { ar: 'ملعقة كبيرة', en: 'Tablespoon', handAr: '≈ ملعقة طعام ممسوحة', handEn: '≈ 1 level tablespoon' },
  five_tbsp: { ar: '5 ملاعق غرف مطبوخة', en: '5 Cooked Tablespoons', handAr: '≈ بحجم قبضة يد صغيرة', handEn: '≈ small cupped fist' },
  tsp: { ar: 'ملعقة صغيرة', en: 'Teaspoon', handAr: '≈ طرف الإبهام', handEn: '≈ 1 thumb tip' },
  cup: { ar: 'كوب قياسي', en: 'Cup', handAr: '≈ بحجم قبضة اليد (240 مل)', handEn: '≈ 1 closed fist (240 ml)' },
  half_cup_dry: { ar: 'نصف كوب جاف', en: '1/2 Dry Cup', handAr: '≈ نصف كوب قبل الطهي', handEn: '≈ 1/2 cup uncooked' },
  mug: { ar: 'مج متوسط', en: 'Medium Mug', handAr: '≈ مج شاي أو قهوة (200 مل)', handEn: '≈ 200 ml mug' },
  small_glass: { ar: 'كوب صغير', en: 'Small Glass', handAr: '≈ استكانة/كوب صغير (150 مل)', handEn: '≈ 150 ml glass' },
  ladle: { ar: 'مغرفة متوسطة (كبشة)', en: 'Medium Ladle', handAr: '≈ مغرفة غرف منزلية', handEn: '≈ 1 soup ladle' },
  small_plate: { ar: 'طبق صغير', en: 'Small Plate', handAr: '≈ بولة صغيرة', handEn: '≈ 1 small bowl' },
  medium_plate: { ar: 'طبق وسط', en: 'Medium Plate', handAr: '≈ طبق غرف فردي معتدل', handEn: '≈ 1 balanced plate' },
  large_plate: { ar: 'طبق كبير', en: 'Large Plate', handAr: '≈ طبق غرف مشبع', handEn: '≈ 1 hearty plate' },
  sandwich: { ar: 'ساندوتش متوسط', en: 'Medium Sandwich', handAr: '≈ ساندوتش معتدل الحشو', handEn: '≈ 1 standard sandwich' },
  egg: { ar: 'بيضة كبيرة', en: 'Large Egg', handAr: '≈ بيضة كاملة قياسية', handEn: '≈ 1 large egg' },
  egg_white: { ar: 'بياض بيضة', en: 'Egg White', handAr: '≈ بياض بيضة واحدة', handEn: '≈ 1 egg white' },
  taameya_patty: { ar: 'قرص طعمية وسط', en: 'Medium Taameya Patty', handAr: '≈ قرص متوسط القطر', handEn: '≈ 1 medium patty' },
  falafel_piece: { ar: 'حبة فلافل وسط', en: 'Medium Falafel Piece', handAr: '≈ حبة متوسطة', handEn: '≈ 1 medium piece' },
  kofta_finger: { ar: 'صباع كفتة مشوي', en: 'Grilled Kofta Skewer Finger', handAr: '≈ صباع كفتة متوسط', handEn: '≈ 1 medium kofta finger' },
  chicken_piece: { ar: 'قطعة صدر مطبوخة', en: 'Cooked Breast Piece', handAr: '≈ بحجم كف اليد بدون الأصابع', handEn: '≈ palm-sized piece' },
  chicken_thigh: { ar: 'قطعة ورك مطبوخة', en: 'Cooked Thigh Piece', handAr: '≈ ورك متوسط مخلي/بدون جلد', handEn: '≈ 1 skinless thigh' },
  meat_piece: { ar: 'قطعة لحم مطبوخة', en: 'Cooked Lean Meat Piece', handAr: '≈ بحجم كف اليد (سمك أوراق اللعب)', handEn: '≈ deck-of-cards palm piece' },
  raw_portion: { ar: 'حصة نيئة قبل الطهي', en: 'Raw Uncooked Portion', handAr: '≈ وزن الميزان قبل التسوية', handEn: '≈ kitchen scale raw weight' },
  fish_fillet: { ar: 'شريحة سمك مشوية/فيليه', en: 'Cooked Fish Fillet', handAr: '≈ بحجم الكف الكامل', handEn: '≈ full-hand flat fillet' },
  tuna_can: { ar: 'علبة تونة مصفاة', en: 'Drained Tuna Can', handAr: '≈ علبة قياسية مصفاة تماماً', handEn: '≈ 1 drained standard can' },
  shrimp_portion: { ar: 'حصة جمبري متوسطة (10-12 حبة)', en: 'Medium Shrimp Portion (10-12 pcs)', handAr: '≈ حفنتان متوسطتان مقشرتان', handEn: '≈ 10-12 medium shrimp' },
  yogurt_tub: { ar: 'علبة زبادي قياسية', en: 'Standard Yogurt Cup', handAr: '≈ علبة زبادي فردية', handEn: '≈ 1 single-serve cup' },
  greek_yogurt_tub: { ar: 'علبة زبادي يوناني', en: 'Greek Yogurt Tub', handAr: '≈ عبوة زبادي يوناني فردية', handEn: '≈ 1 Greek yogurt cup' },
  cheese_piece: { ar: 'قطعة جبن متوسطة', en: 'Medium Cheese Piece', handAr: '≈ بحجم علبة الكبريت', handEn: '≈ matchbox-sized piece' },
  cheese_slice: { ar: 'شريحة جبن', en: 'Cheese Slice', handAr: '≈ بحجم إصبعين متجاورين', handEn: '≈ two-finger slice' },
  medium_item: { ar: 'ثمرة/حبة متوسطة', en: 'Medium Whole Piece', handAr: '≈ بحجم كرة التنس / قبضة اليد', handEn: '≈ tennis-ball sized piece' },
  small_item: { ar: 'ثمرة/حبة صغيرة', en: 'Small Whole Piece', handAr: '≈ حبة صغيرة', handEn: '≈ 1 small piece' },
  date_piece: { ar: 'تمرة متوسطة', en: 'Medium Date', handAr: '≈ تمرة واحدة منزوعة النوى', handEn: '≈ 1 pitted date' },
  three_dates: { ar: '3 تمرات متوسطة', en: '3 Medium Dates', handAr: '≈ سنة الإفطار (3 تمرات)', handEn: '≈ 3 pitted dates' },
  mahshi_finger: { ar: 'صباع محشي', en: 'Stuffed Roll/Piece', handAr: '≈ صباع ملفوف متوسط', handEn: '≈ 1 stuffed roll' },
  six_mahshi: { ar: '6 أصابع محشي', en: '6 Stuffed Rolls', handAr: '≈ حصة معتدلة بجانب البروتين', handEn: '≈ 6 medium rolls' },
  casserole_piece: { ar: 'خرطة/قطعة صينية متوسطة', en: 'Medium Baked Square', handAr: '≈ بحجم كف اليد', handEn: '≈ palm-sized square' },
  handful: { ar: 'حفنة يد معتدلة', en: 'Small Cupped Handful', handAr: '≈ ملء راحة اليد المضمومة', handEn: '≈ 1 cupped palm' },
  clove: { ar: 'فص ثوم', en: 'Garlic Clove', handAr: '≈ فص واحد متوسط', handEn: '≈ 1 medium clove' },
  serving: { ar: 'حصة منزلية معتدلة', en: 'Standard Serving', handAr: '≈ حصة فردية متوازنة', handEn: '≈ 1 standard serving' },
  half_serving: { ar: 'نصف حصة', en: 'Half Serving', handAr: '≈ نصف طبق فردي', handEn: '≈ 1/2 standard serving' }
});

function hasAnyWord(text, words) {
  const lower = String(text || '').toLowerCase();
  return words.some(w => lower.includes(w));
}

export function normalizeRegionId(region) {
  const r = String(region || 'egypt').trim().toLowerCase();
  if (r === 'eg' || r === 'egypt') return 'egypt';
  if (['gulf', 'sa', 'ae', 'kw', 'qa', 'bh', 'om', 'ksa', 'uae'].includes(r)) return 'gulf';
  if (['levant', 'lb', 'jo', 'sy', 'ps', 'iq'].includes(r)) return 'levant';
  if (['maghreb', 'ma', 'dz', 'tn', 'ly'].includes(r)) return 'maghreb';
  return 'global';
}

export function resolveYieldMetadata(item) {
  const state = String(item?.state || 'ready_to_eat').toLowerCase();
  const slugAndEn = `${item?.id || ''} ${item?.slug || ''} ${item?.planningKey || ''} ${item?.name_en || ''}`.toLowerCase();
  const cats = Array.isArray(item?.categories) ? item.categories.join(' ').toLowerCase() : '';
  const override = deepResearchOverrides.byId?.[item?.id] || deepResearchOverrides.bySlug?.[item?.slug] || null;
  if (override?.cookedYieldRatio) {
    return {
      state: state === 'raw' ? 'raw' : 'cooked',
      cookedYieldRatio: Number(override.cookedYieldRatio),
      rawToCookedAvailable: true
    };
  }
  if (hasAnyWord(slugAndEn, ['rice', 'basmati', 'bulgur', 'couscous', 'quinoa', 'freekeh'])) {
    const isDry = state === 'raw' || hasAnyWord(slugAndEn, ['dry', 'uncooked', 'raw']);
    return {
      state: isDry ? 'raw' : 'cooked',
      cookedYieldRatio: deepResearchOverrides.yieldFactors?.rice_boiled ?? 3.0,
      rawToCookedAvailable: true
    };
  }
  if (hasAnyWord(slugAndEn, ['pasta', 'macaroni', 'spaghetti'])) {
    const isDry = state === 'raw' || hasAnyWord(slugAndEn, ['dry', 'uncooked', 'raw']);
    return {
      state: isDry ? 'raw' : 'cooked',
      cookedYieldRatio: deepResearchOverrides.yieldFactors?.pasta_boiled ?? 2.4,
      rawToCookedAvailable: true
    };
  }
  if (hasAnyWord(slugAndEn, ['oats'])) {
    const isDry = state === 'raw' || !hasAnyWord(slugAndEn, ['cooked', 'porridge']);
    return {
      state: isDry ? 'raw' : 'cooked',
      cookedYieldRatio: deepResearchOverrides.yieldFactors?.oats_cooked ?? 3.0,
      rawToCookedAvailable: true
    };
  }
  if (hasAnyWord(slugAndEn, ['lentil', 'chickpea', 'fava', 'foul', 'whitebean', 'kidney', 'beans', 'lupin']) && !hasAnyWord(slugAndEn, ['green bean', 'greenbeans'])) {
    const isDry = state === 'raw' || hasAnyWord(slugAndEn, ['dry', 'uncooked', 'raw']);
    const yRatio = hasAnyWord(slugAndEn, ['fava', 'foul'])
      ? (deepResearchOverrides.yieldFactors?.fava_boiled ?? 3.0)
      : hasAnyWord(slugAndEn, ['chickpea'])
        ? (deepResearchOverrides.yieldFactors?.chickpeas_boiled ?? 2.3)
        : hasAnyWord(slugAndEn, ['lentil'])
          ? (deepResearchOverrides.yieldFactors?.lentils_boiled ?? 2.6)
          : (deepResearchOverrides.yieldFactors?.dry_beans_boiled ?? 2.4);
    return {
      state: isDry ? 'raw' : 'cooked',
      cookedYieldRatio: yRatio,
      rawToCookedAvailable: true
    };
  }
  if (hasAnyWord(slugAndEn, ['salmon', 'tilapia', 'bolti', 'seabass', 'fish', 'shrimp', 'sardine', 'mackerel']) && !hasAnyWord(slugAndEn, ['soup', 'broth', 'sandwich', 'tuna'])) {
    const isRaw = state === 'raw' || hasAnyWord(slugAndEn, ['raw', 'uncooked']);
    return {
      state: isRaw ? 'raw' : 'cooked',
      cookedYieldRatio: deepResearchOverrides.yieldFactors?.fish_dry_heat ?? 0.77,
      rawToCookedAvailable: true
    };
  }
  if (hasAnyWord(slugAndEn, ['chicken', 'turkey', 'beef', 'veal', 'lamb', 'kofta', 'liver', 'duck', 'rabbit']) && !hasAnyWord(slugAndEn, ['soup', 'broth', 'sandwich', 'pizza', 'shawarma'])) {
    const isRaw = state === 'raw' || hasAnyWord(slugAndEn, ['raw', 'uncooked']);
    return {
      state: isRaw ? 'raw' : 'cooked',
      cookedYieldRatio: deepResearchOverrides.yieldFactors?.meat_poultry_lean_cooked ?? 0.75,
      rawToCookedAvailable: true
    };
  }
  if (cats.includes('beverages') || item?.beverage) {
    return { state: 'ready_to_eat', cookedYieldRatio: 1.0, rawToCookedAvailable: false };
  }
  return {
    state: state === 'raw' ? 'raw' : (state === 'cooked' ? 'cooked' : 'ready_to_eat'),
    cookedYieldRatio: 1.0,
    rawToCookedAvailable: false
  };
}

export function classifyFoodArchetype(item) {
  if (item?.beverage || (item?.categories || []).includes('beverages')) return 'liquid_beverage';
  if (item?.source === 'regional-serving-models-v1' || item?.kind === 'recipe' || (item?.categories || []).includes('dishes')) {
    const en = `${item?.id || ''} ${item?.name_en || ''}`.toLowerCase();
    if (hasAnyWord(en, ['soup', 'molokhia', 'shorba', 'broth', 'lentil_soup'])) return 'soup_stew';
    if (hasAnyWord(en, ['mahshi', 'vine_leaves', 'grape_leaves', 'dolma', 'cabbage_roll'])) return 'stuffed_mahshi';
    if (hasAnyWord(en, ['bechamel', 'moussaka', 'tagine', 'tray', 'casserole', 'lasagna', 'fattah'])) return 'baked_casserole';
    return 'composite_dish';
  }
  const key = String(item?.planningKey || item?.slug || item?.id || '').toLowerCase();
  const en = `${key} ${item?.name_en || ''}`.toLowerCase();
  const cats = (item?.categories || []).join(' ').toLowerCase();

  if (key === 'bread' || key === 'wholebread' || hasAnyWord(en, ['baladi', 'pita', 'flatbread', 'shami', 'saj', 'tortilla', 'khobz', 'libanais'])) return 'flatbread';
  if (key === 'toast' || hasAnyWord(en, ['toast', 'fino', 'baguette', 'ciabatta', 'bun', 'roll', 'croissant', 'bread slice'])) return 'sliced_bakery';
  if (['egg', 'friedegg'].includes(key) || (hasAnyWord(en, ['egg', 'omelet', 'poached']) && !hasAnyWord(en, ['eggplant']))) return 'egg_unit';
  if (key === 'eggwhite') return 'egg_white';
  if (key === 'falafel' || hasAnyWord(en, ['taameya', 'falafel'])) return 'falafel_patty';
  if (hasAnyWord(en, ['kofta', 'kebab', 'patty', 'burger', 'sausage', 'hawawshi'])) return 'patty_kofta';
  if (key === 'tuna' || hasAnyWord(en, ['canned tuna', 'tuna'])) return 'canned_fish';
  if (['fish', 'seabass', 'salmon'].includes(key) || hasAnyWord(en, ['fish', 'tilapia', 'bolti', 'salmon', 'seabass', 'mackerel', 'sardine', 'fillet', 'bouri', 'mullet'])) return 'cooked_fish';
  if (key === 'shrimp' || hasAnyWord(en, ['shrimp', 'prawn', 'calamari', 'squid'])) return 'shrimp_seafood';
  if (['chicken', 'chickenboiled', 'chickenthigh', 'turkey', 'beef', 'lamb', 'liver', 'shawarma_chicken', 'shawarma_beef'].includes(key) || hasAnyWord(en, ['chicken', 'turkey', 'beef', 'lamb', 'veal', 'liver', 'steak', 'meat', 'poultry', 'duck', 'pigeon'])) {
    return String(item?.state || '').toLowerCase() === 'raw' ? 'raw_meat_poultry' : 'cooked_meat_poultry';
  }
  if (['yogurt', 'greekyogurt'].includes(key) || hasAnyWord(en, ['yogurt', 'yoghurt', 'laban rayeb', 'kefir', 'labneh'])) return 'yogurt_dairy';
  if (['milk', 'wholemilk'].includes(key) || hasAnyWord(en, ['milk'])) return 'liquid_beverage';
  if (['cottage', 'feta', 'mozzarella'].includes(key) || hasAnyWord(en, ['cheese', 'areesh', 'kareesh', 'halloumi', 'roumi', 'cheddar', 'feta', 'ricotta'])) return 'cheese_solid';
  if (['olive', 'sunfloweroil', 'tahini', 'peanutbutter', 'honey'].includes(key) || cats.includes('fats') || hasAnyWord(en, ['oil', 'ghee', 'butter', 'tahini', 'honey', 'jam', 'molasses', 'mayonnaise', 'sauce', 'dressing', 'sugar', 'syrup', 'halawa'])) return 'spoon_condiment_fat';
  if (key === 'dates' || hasAnyWord(en, ['date', 'dates'])) return 'dates_dried';
  if (['almonds', 'peanuts', 'walnuts', 'cashews'].includes(key) || hasAnyWord(en, ['almond', 'walnut', 'peanut', 'cashew', 'pistachio', 'hazelnut', 'seeds', 'nuts', 'raisin', 'lupin'])) return 'nuts_seeds';
  if (['oats'].includes(key) || (hasAnyWord(en, ['raw', 'uncooked', 'dry', 'flour', 'oats', 'cornflakes', 'granola']) && (cats.includes('carbs') || cats.includes('grains')))) return 'dry_grain';
  if (['rice', 'basmati', 'brownrice', 'pasta', 'bulgur', 'couscous', 'quinoa'].includes(key) || hasAnyWord(en, ['rice', 'pasta', 'spaghetti', 'macaroni', 'noodle', 'bulgur', 'couscous', 'quinoa', 'freekeh'])) return 'cooked_grain';
  if (['fava', 'lentils', 'chickpeas', 'whitebeans', 'kidney', 'soybeans'].includes(key) || hasAnyWord(en, ['fava', 'foul', 'lentil', 'chickpea', 'hummus', 'bean', 'peas', 'cowpea', 'besara'])) return 'stewed_legumes';
  if (cats.includes('fruits') || ['apple', 'banana', 'orange', 'guava', 'mango', 'pear', 'fig', 'avocado', 'strawberry', 'grape', 'melon', 'watermelon'].includes(key) || hasAnyWord(en, ['apple', 'banana', 'orange', 'mango', 'guava', 'pear', 'peach', 'plum', 'apricot', 'pomegranate', 'watermelon', 'melon', 'strawberry', 'berry', 'grape', 'kiwi', 'mandarin', 'fig'])) return 'whole_fruit';
  if (['okra', 'peas', 'greenbeans', 'zucchini', 'spinach', 'eggplant', 'taro', 'tomatocooked'].includes(key)) return 'cooked_veg_stew';
  if (cats.includes('vegetables') || hasAnyWord(en, ['tomato', 'cucumber', 'lettuce', 'arugula', 'carrot', 'pepper', 'onion', 'broccoli', 'cauliflower', 'cabbage', 'potato', 'sweet potato', 'salad', 'parsley', 'mushroom', 'beet'])) return 'fresh_vegetable';
  if (cats.includes('desserts') || hasAnyWord(en, ['kunafa', 'basbousa', 'baklava', 'cake', 'biscuit', 'cookie', 'chocolate', 'ice cream', 'om ali', 'roz bel laban', 'pudding'])) return 'dessert_piece';
  return 'general_food';
}

function makePortion(itemId, idx, unitKey, grams, unit = 'g', overrides = {}) {
  const meta = UNIT_KEY_LABELS[unitKey] || UNIT_KEY_LABELS.serving;
  const labelAr = overrides.labelAr || meta.ar;
  const labelEn = overrides.labelEn || meta.en;
  return {
    id: overrides.id || `${itemId}_p${idx}`,
    unitKey,
    label: labelEn,
    labelAr,
    labelEn,
    grams: Math.round(Number(grams) * 10) / 10,
    unit,
    isDefault: Boolean(overrides.isDefault),
    isGramOption: Boolean(overrides.isGramOption),
    handCueAr: overrides.handCueAr ?? meta.handAr ?? null,
    handCueEn: overrides.handCueEn ?? meta.handEn ?? null,
    quickMultipliers: overrides.quickMultipliers || STANDARD_FRACTION_MULTIPLIERS
  };
}

function appendGramFallback(itemId, portions, isLiquid = false) {
  const baseUnit = isLiquid ? 'ml' : 'g';
  const baseKey = isLiquid ? 'ml_100' : 'g_100';
  const has100 = portions.some(p => p.isGramOption || (Math.abs(Number(p.grams) - 100) < 0.5 && (p.unitKey === 'g' || p.unitKey === 'ml' || p.unitKey === baseKey)));
  if (!has100) {
    portions.push({
      id: `${itemId}_100${baseUnit}`,
      unitKey: baseKey,
      label: isLiquid ? '100 ml' : '100 g',
      labelAr: isLiquid ? '100 مل (بالمكيال)' : '100 جم (بالميزان)',
      labelEn: isLiquid ? '100 ml (Measured)' : '100 g (Kitchen Scale)',
      grams: 100,
      unit: baseUnit,
      isDefault: portions.length === 0,
      isGramOption: true,
      handCueAr: null,
      handCueEn: null,
      quickMultipliers: [0.5, 1, 1.5, 2, 2.5, 3]
    });
  }
  if (!portions.some(p => p.isDefault) && portions.length > 0) {
    portions[0].isDefault = true;
  }
  return portions;
}

export function buildCuratedPortions(entry, region = 'egypt') {
  const normReg = normalizeRegionId(region);
  const isLiquid = Boolean(entry.beverage);
  const rawPortions = Array.isArray(entry.portions) ? entry.portions : [];
  const defaultGrams = Number(entry.default_portion?.grams || rawPortions[0]?.grams || 100);
  const defaultUnitKey = String(entry.default_portion?.unit_key || rawPortions[0]?.unit_key || (isLiquid ? 'cup' : 'serving'));

  // Detect duplicate unit_keys with different weights (e.g., small/medium/large taameya patties)
  const keyGroups = new Map();
  rawPortions.forEach((p, idx) => {
    const k = String(p.unit_key || (isLiquid ? 'cup' : 'serving'));
    if (!keyGroups.has(k)) keyGroups.set(k, []);
    keyGroups.get(k).push({ idx, grams: Number(p.grams) });
  });

  const out = rawPortions.map((p, idx) => {
    const baseKey = String(p.unit_key || (isLiquid ? 'cup' : 'serving'));
    const group = keyGroups.get(baseKey) || [];
    let sizeVariant = null;
    let sizeSuffixEn = '';
    if (group.length > 1) {
      const sorted = [...group].sort((a, b) => a.grams - b.grams);
      const pos = sorted.findIndex(x => x.idx === idx);
      if (pos === 0) {
        sizeVariant = 'sm';
        sizeSuffixEn = ' (Small)';
      } else if (pos === sorted.length - 1) {
        sizeVariant = 'lg';
        sizeSuffixEn = ' (Large)';
      } else {
        sizeVariant = 'md';
        sizeSuffixEn = ' (Medium)';
      }
    }
    const baseMeta = UNIT_KEY_LABELS[baseKey] || UNIT_KEY_LABELS.serving;
    // Prefer standard/medium size over tiny small variant when multiple sizes share the same baseKey
    const isMediumDefault = group.length >= 2 && sizeVariant === 'md';
    const isSingleOrDefault = group.length === 1 && Math.abs(Number(p.grams) - defaultGrams) < 0.5 && baseKey === defaultUnitKey;
    const isTwoItemLargerDefault = group.length === 2 && sizeVariant === 'lg' && baseKey === defaultUnitKey;
    return {
      ...makePortion(entry.id, idx, baseKey, p.grams, p.unit || (isLiquid ? 'ml' : 'g'), {
        labelAr: p.label_ar || baseMeta.ar,
        labelEn: `${baseMeta.en}${sizeSuffixEn} (${Number(p.grams)} ${p.unit || (isLiquid ? 'ml' : 'g')})`,
        isDefault: isMediumDefault || isSingleOrDefault || isTwoItemLargerDefault,
        handCueAr: baseMeta.handAr,
        handCueEn: baseMeta.handEn
      }),
      ...(sizeVariant ? { sizeVariant } : {}),
      ...(p.netWeightGrams != null ? { netWeightGrams: p.netWeightGrams, ediblePct: p.ediblePct } : {})
    };
  });

  // Inject regulatory 2026 bread variants / drained tuna cans when matching canonical staples
  const slugLower = String(entry.slug || entry.id || '').toLowerCase();
  const regDefaults = deepResearchOverrides.regionalDialectDefaults?.[normReg] || deepResearchOverrides.regionalDialectDefaults.egypt;
  if (slugLower.includes('tuna') && Array.isArray(deepResearchOverrides.drainedCannedPortions?.tuna)) {
    const drained = deepResearchOverrides.drainedCannedPortions.tuna.map((t, idx) => ({
      ...makePortion(entry.id, 80 + idx, t.unitKey, t.grams, 'g', {
        id: `${entry.id}_drained_${idx}`,
        labelAr: t.labelAr,
        labelEn: t.labelEn,
        isDefault: Boolean(t.isDefault)
      }),
      netWeightGrams: t.netWeightGrams,
      ediblePct: t.ediblePct
    }));
    return appendGramFallback(entry.id, drained, false);
  }
  if (slugLower.includes('baladi_bread') || slugLower.includes('bread_baladi')) {
    const variants = regDefaults.flatbread_variants;
    if (Array.isArray(variants) && variants.length) {
      const mapped = variants.map((v, idx) => makePortion(entry.id, 70 + idx, v.unitKey, v.grams, 'g', {
        id: `${entry.id}_${normReg}_${idx}`,
        labelAr: v.labelAr,
        labelEn: v.labelEn,
        isDefault: Boolean(v.isDefault)
      }));
      return appendGramFallback(entry.id, mapped, false);
    }
  }
  if (slugLower.includes('fino') && normReg === 'egypt' && Array.isArray(regDefaults.fino_variants)) {
    const mapped = regDefaults.fino_variants.map((v, idx) => makePortion(entry.id, 75 + idx, v.unitKey, v.grams, 'g', {
      id: `${entry.id}_fino_${idx}`,
      labelAr: v.labelAr,
      labelEn: v.labelEn,
      isDefault: Boolean(v.isDefault)
    }));
    return appendGramFallback(entry.id, mapped, false);
  }

  return appendGramFallback(entry.id, out, isLiquid);
}

export function buildArchetypePortions(item, region = 'egypt') {
  const normReg = normalizeRegionId(region);
  const regDefaults = deepResearchOverrides.regionalDialectDefaults?.[normReg] || deepResearchOverrides.regionalDialectDefaults.egypt;
  const archetype = classifyFoodArchetype(item);
  const id = String(item.id || item.key || 'food');
  const isLiquid = archetype === 'liquid_beverage' || Boolean(item.beverage);
  const out = [];

  switch (archetype) {
    case 'flatbread': {
      const variants = regDefaults.flatbread_variants;
      if (Array.isArray(variants) && variants.length) {
        variants.forEach((v, idx) => {
          out.push(makePortion(id, idx, v.unitKey, v.grams, 'g', { labelAr: v.labelAr, labelEn: v.labelEn, isDefault: Boolean(v.isDefault) }));
        });
      } else {
        const fb = regDefaults.flatbread;
        out.push(makePortion(id, 0, fb.unitKey, fb.grams, 'g', { labelAr: fb.labelAr, labelEn: fb.labelEn, isDefault: true }));
        out.push(makePortion(id, 1, 'half_loaf', Math.round(fb.grams * 0.5 * 10) / 10, 'g', { labelAr: `نصف ${fb.labelAr}`, labelEn: `Half ${fb.labelEn}` }));
      }
      break;
    }
    case 'sliced_bakery':
      out.push(makePortion(id, 0, 'toast_slice', 30, 'g', { isDefault: true }));
      out.push(makePortion(id, 1, 'fino_roll', 50, 'g'));
      break;
    case 'cooked_grain':
      out.push(makePortion(id, 0, 'five_tbsp', 100, 'g', { isDefault: true }));
      out.push(makePortion(id, 1, 'tbsp', 20, 'g'));
      out.push(makePortion(id, 2, 'cup', 160, 'g', { labelAr: 'كوب/بولة مطبوخة', labelEn: 'Cooked Cup (160g)' }));
      out.push(makePortion(id, 3, 'medium_plate', 220, 'g'));
      break;
    case 'dry_grain':
      out.push(makePortion(id, 0, 'half_cup_dry', 40, 'g', { isDefault: true }));
      out.push(makePortion(id, 1, 'tbsp', 10, 'g'));
      out.push(makePortion(id, 2, 'cup', 80, 'g', { labelAr: 'كوب جاف', labelEn: 'Dry Cup (80g)' }));
      break;
    case 'stewed_legumes':
      out.push(makePortion(id, 0, 'ladle', 120, 'g', { isDefault: true }));
      out.push(makePortion(id, 1, 'tbsp', 25, 'g'));
      out.push(makePortion(id, 2, 'small_plate', 180, 'g'));
      break;
    case 'egg_unit':
      out.push(makePortion(id, 0, 'egg', 50, 'g', { isDefault: true }));
      break;
    case 'egg_white':
      out.push(makePortion(id, 0, 'egg_white', 33, 'g', { isDefault: true }));
      out.push(makePortion(id, 1, 'cup', 135, 'g'));
      break;
    case 'falafel_patty': {
      const fl = regDefaults.falafel;
      out.push(makePortion(id, 0, fl.unitKey, fl.grams, 'g', { labelAr: fl.labelAr, labelEn: fl.labelEn, isDefault: true }));
      break;
    }
    case 'patty_kofta':
      out.push(makePortion(id, 0, 'kofta_finger', 40, 'g', { isDefault: true }));
      out.push(makePortion(id, 1, 'meat_piece', 120, 'g', { labelAr: '3 أصابع متوسطة', labelEn: '3 Medium Skewers/Pieces' }));
      break;
    case 'cooked_meat_poultry':
      out.push(makePortion(id, 0, 'chicken_piece', 120, 'g', { labelAr: 'قطعة مطبوخة بحجم الكف', labelEn: 'Palm-Sized Cooked Piece (120g)', isDefault: true }));
      out.push(makePortion(id, 1, 'meat_piece', 85, 'g', { labelAr: 'قطعة صغيرة', labelEn: 'Small Cooked Piece (85g)' }));
      out.push(makePortion(id, 2, 'large_plate', 180, 'g', { labelAr: 'حصة رياضية كبيرة', labelEn: 'Large Athletic Portion (180g)' }));
      break;
    case 'raw_meat_poultry':
      out.push(makePortion(id, 0, 'raw_portion', 150, 'g', { isDefault: true }));
      break;
    case 'canned_fish': {
      const tunaList = deepResearchOverrides.drainedCannedPortions?.tuna;
      if (Array.isArray(tunaList) && tunaList.length) {
        tunaList.forEach((t, idx) => {
          out.push({
            ...makePortion(id, idx, t.unitKey, t.grams, 'g', { labelAr: t.labelAr, labelEn: t.labelEn, isDefault: Boolean(t.isDefault) }),
            netWeightGrams: t.netWeightGrams,
            ediblePct: t.ediblePct
          });
        });
      } else {
        out.push(makePortion(id, 0, 'tuna_can', 130, 'g', { isDefault: true }));
        out.push(makePortion(id, 1, 'tbsp', 20, 'g'));
      }
      break;
    }
    case 'cooked_fish':
      out.push(makePortion(id, 0, 'fish_fillet', 150, 'g', { isDefault: true }));
      out.push(makePortion(id, 1, 'meat_piece', 100, 'g', { labelAr: 'شريحة صغيرة', labelEn: 'Small Fillet (100g)' }));
      break;
    case 'shrimp_seafood':
      out.push(makePortion(id, 0, 'shrimp_portion', 100, 'g', { isDefault: true }));
      break;
    case 'yogurt_dairy': {
      const yg = regDefaults.yogurt;
      out.push(makePortion(id, 0, yg.unitKey, yg.grams, 'g', { labelAr: yg.labelAr, labelEn: yg.labelEn, isDefault: true }));
      out.push(makePortion(id, 1, 'cup', 200, 'g', { labelAr: 'كوب كبير', labelEn: 'Large Cup (200g)' }));
      break;
    }
    case 'cheese_solid':
      out.push(makePortion(id, 0, 'cheese_piece', 60, 'g', { isDefault: true }));
      out.push(makePortion(id, 1, 'cheese_slice', 30, 'g'));
      out.push(makePortion(id, 2, 'tbsp', 20, 'g'));
      break;
    case 'liquid_beverage':
      out.push(makePortion(id, 0, 'cup', 240, 'ml', { labelAr: 'كوب قياسي (240 مل)', labelEn: 'Standard Cup (240 ml)', isDefault: true }));
      out.push(makePortion(id, 1, 'mug', 200, 'ml'));
      out.push(makePortion(id, 2, 'small_glass', 150, 'ml'));
      break;
    case 'soup_stew':
      out.push(makePortion(id, 0, 'ladle', 200, 'g', { labelAr: 'بولة/مغرفة شوربة (200 جم)', labelEn: 'Soup Bowl / Ladle (200g)', isDefault: true }));
      out.push(makePortion(id, 1, 'small_plate', 140, 'g'));
      break;
    case 'stuffed_mahshi':
      out.push(makePortion(id, 0, 'six_mahshi', 150, 'g', { isDefault: true }));
      out.push(makePortion(id, 1, 'mahshi_finger', 25, 'g'));
      break;
    case 'baked_casserole':
      out.push(makePortion(id, 0, 'casserole_piece', Number(item.servingGrams) > 80 ? Math.round(Number(item.servingGrams)) : 220, 'g', { isDefault: true }));
      out.push(makePortion(id, 1, 'small_plate', 150, 'g'));
      break;
    case 'spoon_condiment_fat':
      out.push(makePortion(id, 0, 'tbsp', 15, 'g', { isDefault: true }));
      out.push(makePortion(id, 1, 'tsp', 5, 'g'));
      break;
    case 'dates_dried':
      out.push(makePortion(id, 0, 'three_dates', 25, 'g', { isDefault: true }));
      out.push(makePortion(id, 1, 'date_piece', 8.5, 'g'));
      break;
    case 'nuts_seeds':
      out.push(makePortion(id, 0, 'handful', 28, 'g', { isDefault: true }));
      out.push(makePortion(id, 1, 'tbsp', 10, 'g'));
      break;
    case 'whole_fruit':
      out.push(makePortion(id, 0, 'medium_item', 135, 'g', { labelAr: 'ثمرة متوسطة', labelEn: 'Medium Whole Fruit', isDefault: true }));
      out.push(makePortion(id, 1, 'small_item', 90, 'g', { labelAr: 'ثمرة صغيرة', labelEn: 'Small Fruit' }));
      out.push(makePortion(id, 2, 'cup', 150, 'g', { labelAr: 'كوب قطع فاكهة', labelEn: 'Chopped Cup (150g)' }));
      break;
    case 'cooked_veg_stew':
      out.push(makePortion(id, 0, 'ladle', 120, 'g', { isDefault: true }));
      out.push(makePortion(id, 1, 'small_plate', 180, 'g'));
      break;
    case 'fresh_vegetable':
      out.push(makePortion(id, 0, 'medium_item', 110, 'g', { isDefault: true }));
      out.push(makePortion(id, 1, 'cup', 100, 'g', { labelAr: 'كوب خضار مقطع', labelEn: 'Chopped Cup (100g)' }));
      break;
    case 'dessert_piece':
      out.push(makePortion(id, 0, 'casserole_piece', 90, 'g', { labelAr: 'قطعة متوسطة', labelEn: 'Medium Piece (90g)', isDefault: true }));
      out.push(makePortion(id, 1, 'small_item', 50, 'g', { labelAr: 'قطعة صغيرة', labelEn: 'Small Piece (50g)' }));
      break;
    case 'composite_dish': {
      const dishG = Number(item.servingGrams) > 60 ? Math.round(Number(item.servingGrams)) : 280;
      out.push(makePortion(id, 0, 'medium_plate', dishG, 'g', { labelAr: 'طبق/حصة قياسية', labelEn: `Standard Dish Serving (${dishG}g)`, isDefault: true }));
      out.push(makePortion(id, 1, 'half_serving', Math.round(dishG * 0.5), 'g'));
      out.push(makePortion(id, 2, 'small_plate', 180, 'g'));
      break;
    }
    default:
      out.push(makePortion(id, 0, 'serving', Number(item.servingGrams) > 20 ? Math.round(Number(item.servingGrams)) : 120, 'g', { isDefault: true }));
      out.push(makePortion(id, 1, 'tbsp', 20, 'g'));
      break;
  }

  return appendGramFallback(id, out, isLiquid);
}

export function resolveStructuredAllergens(entryOrItem) {
  const override = deepResearchOverrides.byId?.[entryOrItem?.id] || deepResearchOverrides.bySlug?.[entryOrItem?.slug] || null;
  if (Array.isArray(override?.allergens)) return [...override.allergens];

  const text = `${entryOrItem?.id || ''} ${entryOrItem?.slug || ''} ${entryOrItem?.planningKey || ''} ${entryOrItem?.name_en || ''}`.toLowerCase();
  const tags = new Set();

  // Safe plant-milk / gluten-free / lactose-free explicit exceptions
  const isPlantMilk = hasAnyWord(text, ['almond milk', 'oat milk', 'soy milk', 'coconut milk', 'almond_milk', 'oat_milk', 'soy_milk', 'coconut_milk']);
  const isGlutenFree = hasAnyWord(text, ['gluten_free', 'gluten-free', 'gluten free']);
  const isLactoseFree = hasAnyWord(text, ['lactose_free', 'lactose-free', 'lactose free']);

  if ((hasAnyWord(text, ['fava', 'foul', 'taameya', 'broad bean', 'besara'])) && !hasAnyWord(text, ['peanut', 'soy', 'chickpea_falafel'])) {
    tags.add('fava');
    tags.add('legumes');
  }
  if (hasAnyWord(text, ['lentil', 'chickpea', 'hummus', 'whitebean', 'kidney_bean', 'cowpea', 'lupin', 'legume', 'koshary'])) {
    tags.add('legumes');
  }
  if (hasAnyWord(text, ['peanut', 'groundnut'])) {
    tags.add('peanuts');
    tags.add('nuts');
  }
  if (hasAnyWord(text, ['almond', 'walnut', 'cashew', 'pistachio', 'hazelnut', 'pecan', 'pine_nut', 'macadamia'])) {
    tags.add('tree_nuts');
    tags.add('nuts');
  }
  if (hasAnyWord(text, ['sesame', 'tahini', 'halawa', 'dukkah'])) {
    tags.add('sesame');
  }
  if (hasAnyWord(text, ['soy', 'tofu', 'edamame'])) {
    tags.add('soy');
  }
  if (!isGlutenFree && hasAnyWord(text, ['bread', 'wheat', 'baladi', 'fino', 'shami', 'toast', 'pita', 'pasta', 'macaroni', 'spaghetti', 'noodle', 'bulgur', 'couscous', 'freekeh', 'semolina', 'flour', 'bechamel', 'kunafa', 'basbousa', 'baklava', 'feteer', 'hawawshi', 'koshary', 'biscuit', 'cake', 'oat'])) {
    tags.add('gluten');
  }
  if (!isPlantMilk && !isLactoseFree && hasAnyWord(text, ['milk', 'yogurt', 'yoghurt', 'cheese', 'feta', 'areesh', 'kareesh', 'cottage', 'roumi', 'halloumi', 'mozzarella', 'cheddar', 'labneh', 'cream', 'butter', 'whey', 'bechamel', 'om_ali', 'roz_bel_laban', 'sahlab'])) {
    tags.add('dairy');
  }
  if (hasAnyWord(text, ['egg', 'omelet', 'shakshuka', 'bechamel', 'mayonnaise']) && !hasAnyWord(text, ['eggplant'])) {
    tags.add('eggs');
  }
  if (hasAnyWord(text, ['fish', 'tilapia', 'bolti', 'salmon', 'tuna', 'seabass', 'mackerel', 'sardine', 'bouri', 'mullet', 'herring', 'feseekh', 'renga'])) {
    tags.add('fish');
  }
  if (hasAnyWord(text, ['shrimp', 'prawn', 'crab', 'lobster', 'calamari', 'squid', 'mussel', 'oyster'])) {
    tags.add('shellfish');
  }
  return [...tags];
}

export function resolveCuratedClinicalValues(entry) {
  const v = entry.values || {};
  const override = deepResearchOverrides.byId?.[entry.id] || deepResearchOverrides.bySlug?.[entry.slug] || null;
  const slug = `${entry.id || ''} ${entry.slug || ''} ${entry.name_en || ''}`.toLowerCase();
  const fat = Number(v.fat ?? 0);
  const carbs = Number(v.carbs ?? 0);
  const protein = Number(v.protein ?? 0);
  const fiber = v.fiber != null ? Number(v.fiber) : null;

  // 1. Sodium (mg / 100g) — clinically calibrated by preparation & food group (NNI Egypt / USDA FDC)
  let sodium = v.sodium != null ? Number(v.sodium) : (override?.sodium ?? null);
  if (sodium == null) {
    if (hasAnyWord(slug, ['mish', 'feseekh', 'pickled', 'torshi', 'olives_pickled'])) sodium = 1450;
    else if (hasAnyWord(slug, ['renga', 'roumi', 'feta', 'istanbuli', 'baramili', 'pastrami', 'basturma', 'sausage', 'luncheon', 'salami'])) sodium = 920;
    else if (hasAnyWord(slug, ['halloumi', 'cheddar', 'processed_cheese', 'kashkaval'])) sodium = 680;
    else if (hasAnyWord(slug, ['areesh', 'kareesh', 'cottage'])) sodium = 260;
    else if (hasAnyWord(slug, ['bread', 'baladi', 'fino', 'shami', 'toast', 'feteer', 'taameya', 'falafel', 'hawawshi'])) sodium = 460;
    else if (hasAnyWord(slug, ['kofta', 'shawarma', 'kebab', 'grilled_chicken', 'pane', 'fried_chicken', 'fried_fish', 'koshary', 'bechamel', 'mahshi', 'moussaka'])) sodium = 380;
    else if (hasAnyWord(slug, ['plain', 'raw', 'fresh', 'fruit', 'unsalted', 'milk', 'yogurt', 'oats', 'honey', 'oil', 'ghee', 'sugar', 'tea', 'coffee', 'herbal', 'hibiscus', 'anise'])) {
      sodium = entry.role === 'protein' ? 75 : (entry.beverage ? 12 : 18);
    } else if (entry.role === 'One_pot_dish' || entry.role === 'one_pot_dish' || entry.state === 'cooked') {
      sodium = 290;
    } else {
      sodium = entry.beverage ? 18 : 140;
    }
  }

  // 2. Potassium (mg / 100g) & Phosphorus (mg / 100g) — vital for CKD guardrails
  let potassium = v.potassium != null ? Number(v.potassium) : (override?.potassium ?? null);
  if (potassium == null) {
    if (hasAnyWord(slug, ['dates', 'dried_apricot', 'raisin', 'pistachio', 'almond', 'peanut', 'avocado', 'spinach', 'molokhia', 'taro', 'potato', 'sweet_potato', 'banana', 'guava', 'pomegranate', 'tomato_paste'])) potassium = 420;
    else if (hasAnyWord(slug, ['foul', 'fava', 'lentil', 'chickpea', 'white_bean', 'kidney_bean', 'salmon', 'tilapia', 'bolti', 'chicken', 'beef', 'liver'])) potassium = 310;
    else if (entry.beverage) potassium = hasAnyWord(slug, ['orange', 'mango', 'guava', 'sugarcane', 'sobia', 'tamarind', 'hibiscus']) ? 165 : 25;
    else potassium = 180;
  }

  let phosphorus = v.phosphorus != null ? Number(v.phosphorus) : (override?.phosphorus ?? null);
  if (phosphorus == null) {
    if (hasAnyWord(slug, ['liver', 'sardine', 'salmon', 'cheese', 'roumi', 'cheddar', 'almonds', 'peanuts', 'seeds', 'oats'])) phosphorus = 260;
    else if (entry.role === 'protein' || hasAnyWord(slug, ['yogurt', 'milk', 'egg', 'foul', 'lentil', 'chickpea'])) phosphorus = 165;
    else phosphorus = entry.beverage ? 15 : 85;
  }

  // 3. Saturated Fat (g / 100g)
  let saturated = v.saturated != null ? Number(v.saturated) : (override?.saturated ?? null);
  if (saturated == null) {
    if (fat <= 0.2) saturated = 0;
    else if (hasAnyWord(slug, ['ghee', 'butter', 'samna', 'cream', 'qishta', 'coconut'])) saturated = Math.round(fat * 0.62 * 10) / 10;
    else if (hasAnyWord(slug, ['cheese', 'milk', 'yogurt', 'lamb', 'beef', 'kofta', 'hawawshi', 'sausage', 'feteer', 'kunafa', 'basbousa', 'bechamel'])) saturated = Math.round(fat * 0.44 * 10) / 10;
    else if (hasAnyWord(slug, ['olive', 'tahini', 'sesame', 'almond', 'walnut', 'avocado', 'fish', 'salmon', 'tilapia', 'sunflower'])) saturated = Math.round(fat * 0.15 * 10) / 10;
    else saturated = Math.round(fat * 0.24 * 10) / 10;
  }

  // 4. Total / Free Sugars (g / 100g) — vital for Diabetes & Fatty Liver (NAFLD)
  let sugars = v.sugars != null ? Number(v.sugars) : (override?.sugars ?? null);
  if (sugars == null) {
    if (carbs <= 0.5) sugars = 0;
    else if (hasAnyWord(slug, ['honey', 'sugar', 'molasses', 'asal', 'jam', 'halawa', 'dates', 'kunafa', 'basbousa', 'atayef', 'baklava', 'sweet', 'sugarcane', 'sobia', 'qamar'])) sugars = Math.round(carbs * 0.72 * 10) / 10;
    else if (entry.category === 'fruits' || hasAnyWord(slug, ['juice', 'mango', 'orange', 'guava', 'banana', 'apple', 'watermelon', 'grape', 'fig'])) sugars = Math.round(Math.max(0, carbs - (fiber || 0)) * 0.78 * 10) / 10;
    else if (hasAnyWord(slug, ['milk', 'yogurt', 'rayeb'])) sugars = Math.round(carbs * 0.85 * 10) / 10;
    else sugars = Math.round(Math.min(3.5, carbs * 0.08) * 10) / 10;
  }

  // 5. Iron (mg / 100g) — vital for Anemia support
  let iron = v.iron != null ? Number(v.iron) : (override?.iron ?? null);
  if (iron == null) {
    if (hasAnyWord(slug, ['liver', 'spleen', 'molasses', 'asal_aswad'])) iron = 6.5;
    else if (hasAnyWord(slug, ['beef', 'lamb', 'kofta', 'duck', 'pigeon', 'sardine', 'lentil', 'spinach', 'molokhia', 'tahini', 'foul', 'taameya', 'chickpea'])) iron = 2.6;
    else if (protein >= 15) iron = 1.3;
    else iron = entry.beverage ? 0.1 : 0.7;
  }

  return {
    energy: v.energy != null ? String(v.energy) : '0',
    protein: v.protein != null ? String(v.protein) : '0',
    fat: v.fat != null ? String(v.fat) : '0',
    carbs: v.carbs != null ? String(v.carbs) : '0',
    fiber: fiber != null ? String(fiber) : null,
    saturated: String(saturated),
    sodium: String(Math.round(sodium)),
    sugars: String(sugars),
    potassium: String(Math.round(potassium)),
    phosphorus: String(Math.round(phosphorus)),
    iron: String(iron)
  };
}

export function getCuratedMenaDishes() {
  return Array.isArray(deepResearchOverrides.curatedMenaDishes) ? deepResearchOverrides.curatedMenaDishes : [];
}

export function getClinicalDecisionRules() {
  return Array.isArray(deepResearchOverrides.clinicalDecisionRules) ? deepResearchOverrides.clinicalDecisionRules : [];
}
