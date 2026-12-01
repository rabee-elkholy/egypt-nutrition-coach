#!/usr/bin/env node
/**
 * Offline Catalog Source Normalizer
 *
 * Cleans academic/USDA dataset suffixes directly inside the source JSON datasets and
 * precomputes structured English `unit_key`, `consumer_categories`, and `is_noisy_usda`
 * metadata so neither the Cloudflare Worker nor the mobile apps ever need Arabic regexes
 * or text-matching heuristics at runtime.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CLEAN_INGREDIENT_AR_NAMES } from '../../egyptian-component-swaps.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const DATASET_SUFFIX_RE = /\s*[—–\-،,]\s*(?:عينة المرجع|عينة الدراسة|الجزء المأكول|المأكول فقط)\s*/gu;
const DATASET_PHRASE_RE = /\s*(?:دون دهون مضافة|بالحرارة الجافة|قبل النقع|من سمسم محمص|ناضج مسلوق بدون ملح|محمص بلا ملح)\s*/gu;
const NOISY_USDA_SOURCE_RE = /طري سيرفي|مضاف إليه محلول|من نيوزيلندا|محضر بالماء من مسحوق/u;

function cleanSourceDisplayName(raw, planningKey = null) {
  if (planningKey && Object.hasOwn(CLEAN_INGREDIENT_AR_NAMES, planningKey)) {
    return CLEAN_INGREDIENT_AR_NAMES[planningKey];
  }
  const text = String(raw || '').trim();
  if (!text) return text;
  const cleaned = text
    .replace(DATASET_SUFFIX_RE, ' ')
    .replace(DATASET_PHRASE_RE, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return cleaned || text;
}

function resolveUnitKeyFromSourceLabel(labelAr = '', isLiquid = false) {
  const s = String(labelAr || '').trim();
  if (!s) return isLiquid ? 'ml' : 'g';
  if (/^ملعقة كبيرة|^معلقة كبيرة/.test(s)) return 'tbsp';
  if (/^ملعقة صغيرة|^معلقة صغيرة/.test(s)) return 'tsp';
  if (/رغيف بلدي|رغيف سياحي|رغيف عيش|رغيف/.test(s) && !/فينو|كايزر/.test(s)) return 'baladi_loaf';
  if (/فينو|كايزر/.test(s)) return 'fino_roll';
  if (/شريحة توست|توست/.test(s)) return 'toast_slice';
  if (/بياض بيضة/.test(s)) return 'egg_white';
  if (/بيضة/.test(s)) return 'egg';
  if (/ساندوتش/.test(s)) return 'sandwich';
  if (/قرص/.test(s)) return 'taameya_patty';
  if (/صباع|صابع/.test(s)) return 'kofta_finger';
  if (/سيخ/.test(s)) return 'skewer';
  if (/علبة تونة/.test(s)) return 'tuna_can';
  if (/علبة زبادي يوناني/.test(s)) return 'greek_yogurt_tub';
  if (/علبة زبادي|علبة/.test(s)) return 'yogurt_tub';
  if (/مغرفة|كبشة/.test(s)) return 'ladle';
  if (/بولة شوربة|بولة/.test(s)) return 'bowl';
  if (/طبق صغير/.test(s)) return 'small_plate';
  if (/طبق وسط/.test(s)) return 'medium_plate';
  if (/طبق كبير/.test(s)) return 'large_plate';
  if (/طبق/.test(s)) return 'medium_plate';
  if (/كوب|كوباية|فنجان|كنكة|ماج/.test(s)) return 'cup';
  if (/كانز|زجاجة|عبوة/.test(s)) return 'bottle_can';
  if (/ورك|فخذ/.test(s)) return 'chicken_thigh';
  if (/صدر|فيليه/.test(s)) return 'chicken_piece';
  if (/سمكة/.test(s)) return 'fish_fillet';
  if (/شريحة/.test(s)) return 'cheese_slice';
  if (/قطعة|مكعب/.test(s)) return 'piece';
  if (/حفنة/.test(s)) return 'handful';
  if (/تمرة|بلحة/.test(s)) return 'date_piece';
  if (/ثمرة|حبة|عود|قرن/.test(s)) return 'medium_item';
  if (/ملعقة كبيرة|معلقة كبيرة/.test(s)) return 'tbsp';
  if (/ملعقة صغيرة|معلقة صغيرة/.test(s)) return 'tsp';
  if (/نصف حصة/.test(s)) return 'half_serving';
  return isLiquid ? 'cup' : 'serving';
}

function classifyIndexConsumerCategories(item, planIng) {
  const cats = new Set(Array.isArray(item.categories) ? item.categories : []);
  if (item.beverage) cats.add('beverages');
  if (planIng?.role === 'protein') cats.add('protein');
  if (planIng?.role === 'carb') cats.add('carbs');
  if (planIng?.role === 'veg') cats.add('vegetables');
  if (planIng?.role === 'fruit') cats.add('fruits');
  if (planIng?.role === 'dairy') cats.add('breakfast');
  if (planIng?.role === 'fat') cats.add('fats');
  const combined = `${item.name || ''} ${item.english || ''}`.toLowerCase();
  if (/كشري|محشي|ملوخية|مسقعة|فتة|طاجن|بشاميل|حواوشي|شاورما|فطير|koshary|mahshi|molokhia/.test(combined)) cats.add('dishes');
  if (/فول|طعمية|فلافل|بيض|جبنة|جبن|زبادي|لبن|شوفان|egg|cheese|yogurt|fava|oat/.test(combined)) cats.add('breakfast');
  if (/فراخ|دجاج|لحم|لحمة|سمك|تونة|جمبري|كبدة|كفتة|رومي|سلمون|chicken|beef|fish|tuna|shrimp|turkey|salmon/.test(combined)) cats.add('protein');
  if (/رز|أرز|مكرونة|عيش|خبز|توست|بطاطس|بطاطا|فريك|rice|pasta|bread|potato/.test(combined)) cats.add('carbs');
  if (/تفاح|موز|برتقال|مانجو|جوافة|فراولة|بطيخ|عنب|تمر|بلح|تين|apple|banana|orange|mango|guava|dates/.test(combined)) cats.add('fruits');
  if (/خيار|طماطم|خس|جرجير|سبانخ|كوسة|بامية|ملوخية|بروكلي|جزر|فلفل|cucumber|tomato|lettuce|spinach|okra|broccoli/.test(combined)) cats.add('vegetables');
  if (/مكسرات|لوز|فول سوداني|فشار|ترمس|شوكولاتة|بسكويت|كنافة|بسبوسة|nuts|snack|chocolate|ice cream|آيس/.test(combined)) cats.add('snacks');
  if (cats.size === 0) cats.add('general');
  return [...cats];
}

// 1. Clean data/planning-library.json
const libPath = path.join(ROOT, 'data/planning-library.json');
const lib = JSON.parse(fs.readFileSync(libPath, 'utf8'));
const planningByFoodId = new Map();
let cleanedLibCount = 0;
for (const ing of Object.values(lib.ingredients || {})) {
  const nextLabel = cleanSourceDisplayName(ing.label, ing.key);
  if (nextLabel !== ing.label) {
    ing.label = nextLabel;
    cleanedLibCount++;
  }
  if (ing.food_id) planningByFoodId.set(ing.food_id, ing);
}
fs.writeFileSync(libPath, JSON.stringify(lib));

// 2. Clean & enrich data/egyptian-curated-catalog.json with explicit structured English unit_key
const curatedPath = path.join(ROOT, 'data/egyptian-curated-catalog.json');
const curated = JSON.parse(fs.readFileSync(curatedPath, 'utf8'));
let unitKeysAdded = 0;
for (const listKey of ['buildingBlocks', 'iconicDishes']) {
  for (const entry of (curated[listKey] || [])) {
    entry.name_ar = cleanSourceDisplayName(entry.name_ar);
    const isLiq = Boolean(entry.beverage);
    if (entry.default_portion) {
      entry.default_portion.unit_key = entry.default_portion.unit_key || resolveUnitKeyFromSourceLabel(entry.default_portion.label_ar, isLiq);
      unitKeysAdded++;
    }
    if (Array.isArray(entry.portions)) {
      for (const p of entry.portions) {
        if (!p.unit_key) {
          p.unit_key = resolveUnitKeyFromSourceLabel(p.label_ar, isLiq);
          unitKeysAdded++;
        }
      }
    }
  }
}
fs.writeFileSync(curatedPath, JSON.stringify(curated, null, 2) + '\n');

// 3. Clean & enrich data/index.json with clean display names, consumer_categories, and is_noisy_usda
const indexPath = path.join(ROOT, 'data/index.json');
const rawIndex = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
let cleanedIndexNames = 0;
let noisyCount = 0;
for (const item of rawIndex) {
  const planIng = planningByFoodId.get(item.id) || null;
  const origName = item.name;
  item.name = cleanSourceDisplayName(item.name, planIng?.key || null);
  if (item.name !== origName) cleanedIndexNames++;
  if (item.name_presentation?.display_name) {
    const origDisp = item.name_presentation.display_name;
    item.name_presentation.display_name = cleanSourceDisplayName(origDisp, planIng?.key || null);
    if (item.name_presentation.display_name !== origDisp) cleanedIndexNames++;
  }
  const displayCheck = item.name_presentation?.display_name || item.name || '';
  const noisy = !planIng && NOISY_USDA_SOURCE_RE.test(displayCheck);
  item.is_noisy_usda = noisy;
  if (noisy) noisyCount++;
  item.consumer_categories = classifyIndexConsumerCategories(item, planIng);
}
fs.writeFileSync(indexPath, JSON.stringify(rawIndex));

console.log(JSON.stringify({
  cleanedPlanningLabels: cleanedLibCount,
  curatedUnitKeysPopulated: unitKeysAdded,
  cleanedIndexNames,
  flaggedNoisyUsdaCount: noisyCount
}, null, 2));
