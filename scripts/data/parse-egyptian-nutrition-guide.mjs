#!/usr/bin/env node
/**
 * Parses the structured Egyptian Cuisine & Nutrition Reference Markdown report into
 * `data/egyptian-curated-catalog.json`:
 * - 212 modular building blocks across 6 roles with Egyptian household portions & pairing families
 * - 9 culinary pairing families & 12 hard anti-patterns
 * - 55 iconic unified Egyptian dishes with standard household portions
 * - 25 dining-out scenarios & healthier swaps
 * - Unified Egyptian household measures dictionary
 */

import fs from 'node:fs';
import path from 'node:path';

const DIST_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '../..');
const SOURCE_PATH = process.argv[2];
if (!SOURCE_PATH) {
  console.error('Usage: node scripts/data/parse-egyptian-nutrition-guide.mjs <path-to-guide.md>');
  process.exit(1);
}
const OUTPUT_PATH = path.join(DIST_ROOT, 'data', 'egyptian-curated-catalog.json');

function cleanCell(raw) {
  return String(raw || '')
    .replace(/\[span_\d+\]\((?:start_span|end_span)\)/g, '')
    .replace(/\\_/g, '_')
    .replace(/\\~/g, '~')
    .replace(/\\\*/g, '*')
    .replace(/\*?\(تقدير وصفي[^)]*\)\*?/g, '')
    .replace(/\*\*/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanId(raw) {
  return cleanCell(raw).toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
}

function parseNumber(raw) {
  const m = cleanCell(raw).replace(/,/g, '').match(/-?\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : 0;
}

function normalizeTier(raw) {
  const s = cleanCell(raw);
  if (s.includes('اقتصادي')) return 'low';
  if (s.includes('متوسط')) return 'medium';
  if (s.includes('فاخر') || s.includes('رياضي')) return 'high';
  return 'medium';
}

function parseTiers(raw) {
  const s = cleanCell(raw);
  const out = [];
  if (s.includes('اقتصادي')) out.push('low');
  if (s.includes('متوسط')) out.push('medium');
  if (s.includes('فاخر')) out.push('high');
  if (s.includes('رياضي')) out.push('athletic');
  return out.length ? out : ['medium'];
}

function parseSlots(raw) {
  const s = cleanCell(raw);
  const slots = [];
  if (s.includes('فطار') || s.includes('سحور')) slots.push('breakfast');
  if (s.includes('غداء')) slots.push('lunch');
  if (s.includes('عشاء')) slots.push('dinner');
  if (s.includes('سناك') || s.includes('تحلية') || s.includes('رمضان')) slots.push('snack');
  return [...new Set(slots.length ? slots : ['lunch', 'dinner'])];
}

function normalizeState(raw) {
  const s = cleanCell(raw);
  if (s.includes('نيئ') || s.includes('جاف')) return 'raw';
  if (s.includes('مطبوخ')) return 'cooked';
  return 'ready_to_eat';
}

function parsePortions(raw, isLiquid = false) {
  const text = cleanCell(raw);
  const parts = text.split(/[،؛;]/).map(x => x.trim()).filter(Boolean);
  const portions = [];
  for (const part of parts) {
    const match = part.match(/^(.+?)\s*\(([^)]*?)(\d+(?:\.\d+)?)(?:\s*[–\-]\s*(\d+(?:\.\d+)?))?\s*(?:جم|مل)[^)]*\)/);
    if (match) {
      const label = match[1].replace(/^[\s\-–•]+|[\s\-–•:]+$/g, '').trim();
      const n1 = Number(match[3]);
      const n2 = match[4] ? Number(match[4]) : n1;
      const grams = Math.round(((n1 + n2) / 2) * 10) / 10;
      if (label && grams > 0 && grams <= 2500) {
        portions.push({ label_ar: label, grams, unit: isLiquid ? 'ml' : 'g' });
      }
    }
  }
  return portions;
}

function splitRow(line) {
  const trimmed = line.trim();
  if (!trimmed.startsWith('|')) return null;
  const cells = trimmed.replace(/^\|/, '').replace(/\|$/, '').split('|');
  return cells.map(c => c.trim());
}

function parseTableRows(lines, startIdx) {
  const rows = [];
  let i = startIdx;
  while (i < lines.length && !lines[i].trim().startsWith('|')) i++;
  if (i >= lines.length) return { headers: [], rows: [], nextIdx: i };
  const headers = splitRow(lines[i]) || [];
  i++;
  if (i < lines.length && lines[i].includes('---')) i++;
  while (i < lines.length && lines[i].trim().startsWith('|')) {
    const r = splitRow(lines[i]);
    if (r && r.length >= 4) rows.push(r);
    i++;
  }
  return { headers, rows, nextIdx: i };
}

function mapPairingFamilies(raw) {
  const s = cleanCell(raw);
  const families = [];
  if (s.includes('فطار شعبي')) families.push('breakfast_popular');
  if (s.includes('فطار فندقي') || s.includes('فطار صحي')) families.push('breakfast_hotel_healthy');
  if (s.includes('طبيخ بيتي')) families.push('lunch_home_stew');
  if (s.includes('مشويات') || s.includes('حاتي')) families.push('lunch_grill_hati');
  if (s.includes('أسماك') || s.includes('سي فود')) families.push('lunch_seafood');
  if (s.includes('رياضي')) families.push('lunch_athletic');
  if (s.includes('مطاعم') || s.includes('فاخر')) families.push('lunch_restaurant_fine');
  if (s.includes('عشاء خفيف')) families.push('dinner_light');
  if (s.includes('سناك')) families.push('snack_refreshment');
  return families.length ? [...new Set(families)] : ['lunch_home_stew'];
}

function main() {
  const md = fs.readFileSync(SOURCE_PATH, 'utf8');
  const lines = md.split(/\r?\n/);

  const sectionRoleMap = [
    { heading: '### 1.1', role: 'protein', category: 'protein', isLiquid: false },
    { heading: '### 1.2', role: 'carb', category: 'carbs', isLiquid: false },
    { heading: '### 1.3', role: 'veg_side', category: 'vegetables', isLiquid: false },
    { heading: '### 1.4', role: 'fat_addon', category: 'fats', isLiquid: false },
    { heading: '### 1.5', role: 'snack_fruit', category: 'snacks', isLiquid: false },
    { heading: '### 1.6', role: 'beverage', category: 'beverages', isLiquid: true }
  ];

  const buildingBlocks = [];
  for (const sec of sectionRoleMap) {
    const idx = lines.findIndex(l => l.trim().startsWith(sec.heading));
    if (idx < 0) throw new Error(`Missing section ${sec.heading}`);
    const { rows } = parseTableRows(lines, idx + 1);
    for (const r of rows) {
      if (r.length < 13) continue;
      const id = cleanId(r[0]);
      if (!id) continue;
      const nameAr = cleanCell(r[1]);
      const nameEn = cleanCell(r[2]);
      const aliases = cleanCell(r[3]).split(/[،,\/]/).map(s => s.trim()).filter(Boolean);
      const tiers = parseTiers(r[4]);
      const budgetTier = normalizeTier(r[4]);
      const slots = parseSlots(r[5]);
      const state = normalizeState(r[6]);
      const energy = parseNumber(r[7]);
      const protein = parseNumber(r[8]);
      const carbs = parseNumber(r[9]);
      const fat = parseNumber(r[10]);
      const fiber = parseNumber(r[11]);
      const portions = parsePortions(r[12], sec.isLiquid);
      const pairingFamilies = mapPairingFamilies(r[13] || '');

      let category = sec.category;
      if (sec.role === 'snack_fruit' && (id.includes('fresh') || id.includes('dates') || id.includes('figs') || id.includes('pear') || id.includes('peach') || id.includes('apricot') || id.includes('kiwi') || id.includes('berries') || id.includes('pomegranate') || id.includes('mandarin') || id.includes('watermelon') || id.includes('cantaloupe') || id.includes('grapes') || id.includes('guava') || id.includes('mango') || id.includes('strawberry') || id.includes('orange') || id.includes('apple') || id.includes('banana'))) {
        category = 'fruits';
      } else if (slots.includes('breakfast') && !slots.includes('lunch') && sec.role === 'protein') {
        category = 'breakfast';
      }

      buildingBlocks.push({
        id: `eg_bb_${id}`,
        slug: id,
        name_ar: nameAr,
        name_en: nameEn,
        aliases: [...new Set([nameAr, nameEn, ...aliases])],
        role: sec.role,
        category,
        beverage: sec.isLiquid,
        budget_tier: budgetTier,
        tiers,
        meal_slots: slots,
        state,
        basis: sec.isLiquid ? '100ml' : '100g',
        basis_label: sec.isLiquid ? 'لكل 100 مل' : 'لكل 100 جم',
        values: { energy, protein, carbs, fat, fiber },
        portions,
        default_portion: portions[0] || { label_ar: sec.isLiquid ? 'كوب قياسي' : '100 جم', grams: sec.isLiquid ? 250 : 100, unit: sec.isLiquid ? 'ml' : 'g' },
        pairing_families: pairingFamilies
      });
    }
  }

  const sec3Idx = lines.findIndex(l => l.trim().startsWith('## القسم 3'));
  const dishes = [];
  if (sec3Idx >= 0) {
    let i = sec3Idx + 1;
    while (i < lines.length && !lines[i].trim().startsWith('| 1 |')) i++;
    while (i < lines.length && lines[i].trim().startsWith('|')) {
      const line = lines[i].trim();
      const rawParts = line.replace(/^\|/, '').replace(/\|$/, '').split('|').map(x => cleanCell(x));
      if (rawParts.length >= 13 && /^\d+$/.test(rawParts[0])) {
        const num = Number(rawParts[0]);
        const nameAr = rawParts[1];
        const nameEn = rawParts[2];
        const tiers = parseTiers(rawParts[3]);
        const budgetTier = normalizeTier(rawParts[3]);
        const slots = parseSlots(rawParts[4]);
        const usageRaw = rawParts[5];
        const ingredientsText = rawParts[6];
        const energy = parseNumber(rawParts[7]);
        const protein = parseNumber(rawParts[8]);
        const carbs = parseNumber(rawParts[9]);
        const fat = parseNumber(rawParts[10]);
        const fiber = parseNumber(rawParts[11]);
        const sides = rawParts[rawParts.length - 1];
        const portionText = rawParts.slice(12, rawParts.length - 1).join(' | ');
        const portionMatch = portionText.match(/^(.+?)\s*\((\d+(?:\.\d+)?)\s*جم[^)]*\)/);
        const stdGrams = portionMatch ? Number(portionMatch[2]) : 250;
        const stdLabel = portionMatch ? portionMatch[1].replace(/:\s*$/, '').trim() : 'طبق وسط';
        const isDessert = usageRaw.includes('تحلية') || (slots.includes('snack') && num >= 47);
        const isDailyEligible = usageRaw.includes('وجبة يومية') && !isDessert;
        const slug = nameEn.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');

        dishes.push({
          id: `eg_dish_${slug}`,
          dish_number: num,
          name_ar: nameAr,
          name_en: nameEn,
          aliases: [nameAr, nameEn],
          role: 'one_pot_dish',
          category: isDessert ? 'desserts' : 'dishes',
          beverage: false,
          budget_tier: budgetTier,
          tiers,
          meal_slots: slots,
          state: 'cooked',
          daily_plan_eligible: isDailyEligible,
          usage: usageRaw,
          ingredients_summary_ar: ingredientsText,
          recommended_sides_ar: sides,
          basis: '100g',
          basis_label: 'لكل 100 جم',
          values: { energy, protein, carbs, fat, fiber },
          portions: [
            { label_ar: stdLabel, grams: stdGrams, unit: 'g' },
            { label_ar: 'نصف حصة', grams: Math.round(stdGrams / 2), unit: 'g' }
          ],
          default_portion: { label_ar: stdLabel, grams: stdGrams, unit: 'g' }
        });
      }
      i++;
    }
  }

  const sec4Idx = lines.findIndex(l => l.trim().startsWith('## القسم 4'));
  const diningOutSwaps = [];
  if (sec4Idx >= 0) {
    let i = sec4Idx + 1;
    while (i < lines.length && !lines[i].trim().startsWith('| 1 |')) i++;
    while (i < lines.length && lines[i].trim().startsWith('|')) {
      const cells = lines[i].trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(x => cleanCell(x));
      if (cells.length >= 6 && /^\d+$/.test(cells[0])) {
        const venue = cells[1];
        const classicOrder = cells[2];
        const classicKcal = parseNumber(cells[3]);
        const swapColIdx = cells.findIndex((c, idx) => idx >= 4 && /[\u0600-\u06FF]{4,}/.test(c) && !/سعرة/.test(c));
        const healthierOrder = swapColIdx >= 0 ? cells[swapColIdx] : '';
        const healthierKcal = swapColIdx >= 0 && cells[swapColIdx + 1] ? parseNumber(cells[swapColIdx + 1]) : 0;
        diningOutSwaps.push({
          id: `eg_dining_${cells[0]}`,
          venue_ar: venue,
          classic_order_ar: classicOrder,
          classic_kcal: classicKcal,
          healthier_order_ar: healthierOrder,
          healthier_kcal: healthierKcal
        });
      }
      i++;
    }
  }

  const antiPatterns = [
    { id: 'taro_with_grills_tahini', description: 'Never pair taro stew with charcoal grills or tahini salad', groupA: ['taro'], groupB: ['chicken', 'chickenthigh', 'beef', 'lamb', 'tahini', 'cauliflower'] },
    { id: 'cottage_with_boiled_potato', description: 'Never pair Egyptian qareesh cheese with boiled potatoes', groupA: ['cottage'], groupB: ['potato', 'sweetpotato'] },
    { id: 'fish_with_red_stew', description: 'Never pair fish/seafood with red tomato stews (okra, peas, taro, greenbeans, spinach)', groupA: ['fish', 'seabass', 'salmon', 'shrimp', 'tuna'], groupB: ['okra', 'peas', 'taro', 'greenbeans', 'spinach', 'whitebeans', 'kidney'] },
    { id: 'fish_with_cold_dairy', description: 'Never pair fish/seafood with cold dairy (milk, yogurt, cottage, feta)', groupA: ['fish', 'seabass', 'salmon', 'shrimp', 'tuna'], groupB: ['milk', 'wholemilk', 'yogurt', 'greekyogurt', 'cottage', 'feta'] },
    { id: 'chickpeas_with_eggs', description: 'Never pair boiled chickpeas with eggs for Egyptian breakfast', groupA: ['chickpeas'], groupB: ['egg', 'friedegg', 'eggwhite'] },
    { id: 'molokhia_with_fastfood', description: 'Never pair molokhia with fries, mayo, or coleslaw', groupA: ['molokhia'], groupB: ['coleslaw', 'mayo', 'fries'] },
    { id: 'fava_with_rice_pasta', description: 'Never pair foul medames with white rice or pasta', groupA: ['fava'], groupB: ['rice', 'brownrice', 'basmati', 'pasta'] },
    { id: 'steak_with_okra_stew', description: 'Never pair fine-dining steak with okra/whitebeans stew', groupA: ['steak', 'lamb'], groupB: ['okra', 'whitebeans', 'taro'] },
    { id: 'falafel_with_oats_yogurt', description: 'Never pair falafel with oats or sweet yogurt', groupA: ['falafel'], groupB: ['oats', 'yogurt', 'greekyogurt'] },
    { id: 'cottage_with_rice', description: 'Never pair qareesh cheese with cooked rice as main lunch', groupA: ['cottage'], groupB: ['rice', 'brownrice', 'basmati'] },
    { id: 'eggs_with_rice', description: 'Never pair boiled eggs with cooked rice in Egyptian menus', groupA: ['egg', 'friedegg'], groupB: ['rice', 'brownrice', 'basmati', 'quinoa'] },
    { id: 'taro_with_cauliflower', description: 'Never pair taro with cauliflower tahini or beet salad', groupA: ['taro'], groupB: ['cauliflower', 'beetroot'] }
  ];

  const householdMeasures = {
    baladi_bread_subsidized: { label_ar: 'رغيف بلدي', label_en: 'baladi loaf', grams: 90, step: 0.25 },
    baladi_bread_siyahi: { label_ar: 'رغيف سياحي', label_en: 'siyahi loaf', grams: 80, step: 0.5 },
    fino_bread: { label_ar: 'رغيف فينو', label_en: 'fino roll', grams: 50, step: 0.5 },
    toast_slice: { label_ar: 'شريحة توست', label_en: 'toast slice', grams: 30, step: 0.5 },
    cooked_rice_tbsp: { label_ar: 'ملعقة كبيرة', label_en: 'tbsp', grams: 20, step: 1 },
    cooked_pasta_tbsp: { label_ar: 'ملعقة كبيرة', label_en: 'tbsp', grams: 20, step: 1 },
    stew_ladle: { label_ar: 'مغرفة', label_en: 'ladle', grams: 100, step: 0.5 },
    soup_bowl: { label_ar: 'بولة شوربة', label_en: 'soup bowl', grams: 250, step: 0.5 },
    egg_medium: { label_ar: 'بيضة وسط', label_en: 'medium egg', grams: 50, step: 1 },
    yogurt_tub: { label_ar: 'علبة زبادي', label_en: 'yogurt tub', grams: 105, step: 1 },
    greek_yogurt_tub: { label_ar: 'علبة زبادي يوناني', label_en: 'Greek yogurt tub', grams: 170, step: 0.5 },
    tuna_can_drained: { label_ar: 'علبة تونة مصفاة', label_en: 'drained tuna can', grams: 130, step: 0.5 },
    kofta_finger: { label_ar: 'صباع كفتة', label_en: 'kofta finger', grams: 50, step: 1 },
    taameya_patty: { label_ar: 'قرص طعمية', label_en: 'taameya patty', grams: 25, step: 1 },
    oil_tsp: { label_ar: 'ملعقة صغيرة', label_en: 'tsp', grams: 5, step: 0.5 },
    oil_tbsp: { label_ar: 'ملعقة كبيرة', label_en: 'tbsp', grams: 14, step: 0.5 }
  };

  const payload = {
    version: 'egypt-curated-2.0.0',
    source: 'CuraFit Egyptian Culinary & Nutrition Guide (NNI Egypt, FAO Near East, USDA FDC, Egyptian Market Measures)',
    counts: {
      buildingBlocks: buildingBlocks.length,
      iconicDishes: dishes.length,
      diningOutSwaps: diningOutSwaps.length,
      antiPatterns: antiPatterns.length
    },
    buildingBlocks,
    iconicDishes: dishes,
    diningOutSwaps,
    antiPatterns,
    householdMeasures
  };

  fs.writeFileSync(OUTPUT_PATH, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  console.log('Generated data/egyptian-curated-catalog.json:', payload.counts);
}

main();
