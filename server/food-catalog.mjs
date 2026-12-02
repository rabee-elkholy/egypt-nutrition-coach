import { REGIONAL_RECIPES } from '../regional-foods.mjs';
import { snapshotTemplate } from '../planner-core.mjs';
// Food Catalog Adapter & Egyptian Nutrition Search Engine
// Decouples `/v1/foods` and `/v1/beverages` from the 86-ingredient meal planner library,
// indexing the full reference dataset (`data/index.json`, `data/egypt_catalog.json`, `data/recipe_estimates.json`, `data/meta.json`)
// and providing a clean adapter interface for importing snapshots from the external `Egypt Nutrition Database`.

import library from '../data/planning-library.json' with {type:'json'};
import rawIndex from '../data/index.json' with {type:'json'};
import egyptCatalog from '../data/egypt_catalog.json' with {type:'json'};
import egyptianCurated from '../data/egyptian-curated-catalog.json' with {type:'json'};
import recipeEstimates from '../data/recipe_estimates.json' with {type:'json'};
import meta from '../data/meta.json' with {type:'json'};
import { normalize as normalizeAr, nameScore } from '../core.mjs';
import { aggregate } from '../calculator.mjs';
import { volumeGrams } from '../portions.mjs';
import { apiError } from '../coaching-error.mjs';
import { sanitizeFoodDisplayName } from '../egyptian-component-swaps.mjs';
import {
  buildCuratedPortions,
  buildArchetypePortions,
  resolveCuratedClinicalValues,
  resolveYieldMetadata,
  resolveStructuredAllergens,
  classifyFoodArchetype,
  normalizeRegionId,
  getCuratedMenaDishes
} from '../nutrition-portion-archetypes.mjs';

// Extended Egyptian Arabic / Gulf / Transliteration synonym & colloquial dictionary
export const EGYPTIAN_SYNONYMS = {
  'فول': ['فول مدمس', 'fava', 'broad beans', 'ful', 'foul'],
  'فول مدمس': ['فول مسلوق', 'فول مطبوخ', 'fava'],
  'طعميه': ['فلافل', 'taameya', 'tameya', 'falafel'],
  'فلافل': ['طعميه', 'طعمية', 'falafel', 'taameya'],
  'كشري': ['كشري مصري', 'koshary', 'koshari', 'kushari'],
  'ملوخيه': ['ملوخية', 'molokhia', 'mulukhiyah'],
  'محشي': ['ورق عنب', 'كرنب محشي', 'كوسه محشيه', 'فلفل محشي', 'باذنجان محشي', 'mahshi'],
  'عيش': ['خبز', 'عيش بلدي', 'baladi bread', 'pita'],
  'عيش بلدي': ['خبز بلدي', 'عيش بلدي'],
  'خبز': ['عيش', 'عيش بلدي', 'bread'],
  'رز': ['ارز', 'أرز', 'rice'],
  'ارز': ['رز', 'أرز', 'rice'],
  'مكرونه': ['ماكرونه', 'باستا', 'بشاميل', 'macaroni', 'pasta'],
  'فراخ': ['دجاج', 'chicken'],
  'دجاج': ['فراخ', 'chicken'],
  'لحمه': ['لحم', 'بقري', 'ضاني', 'كفته', 'كفتة', 'beef', 'meat'],
  'كفته': ['كفتة', 'kofta', 'kebab'],
  'فته': ['فتة', 'fattah', 'fatteh'],
  'فطير': ['فطير مشلتت', 'feteer'],
  'بطاطس': ['بطاطا', 'potato'],
  'كنافه': ['كنافة', 'kunafa', 'kanafeh', 'konafa'],
  'بسبوسه': ['بسبوسة', 'هريسه', 'basbousa'],
  'قطايف': ['atayef', 'katayef'],
  'ام علي': ['أم علي', 'om ali', 'umm ali'],
  'شاي': ['شاي احمر', 'شاي كشري', 'شاي بالنعناع', 'شاي باللبن', 'شاي بالسكر', 'مشروب شاي'],
  'شاي بسكر': ['شاي بالسكر', 'شاي احمر', 'مشروب شاي'],
  'قهوه': ['قهوة', 'قهوه تركي', 'قهوه باللبن', 'كابتشينو', 'لاتيه', 'اسبريسو'],
  'قهوه بلبن': ['قهوة باللبن', 'قهوه باللبن', 'لاتيه', 'كابتشينو', 'cafe con leche'],
  'مانجا': ['مانجو', 'عصير مانجو', 'عصير مانجو باللب', 'مانجو باللبن', 'mango'],
  'عصير مانجا': ['عصير مانجو باللب', 'مانجو باللبن', 'عصير مانجو', 'مانجو'],
  'عصير برتقال': ['عصير برتقال طبيعي', 'برتقال', 'orange juice'],
  'عصير جوافه': ['عصير جوافة باللب', 'عصير جوافة', 'جوافه', 'guava'],
  'قصب': ['عصير قصب', 'مشروب قصب السكر', 'sugarcane'],
  'تمر هندي': ['تمرهندي', 'tamarind'],
  'خروب': ['خروب باللب', 'carob'],
  'سوبيا': ['سوبيا باللبن وجوز الهند', 'sobia'],
  'دوم': ['doum'],
  'قمر الدين': ['قمر الدين باللب', 'قمرالدين'],
  'كركديه': ['كركديه سادة', 'كركديه محلى', 'عناب', 'hibiscus'],
  'سحلب': ['سحلب بالنشا', 'sahlab'],
  'حلبه': ['حلبة منقوعة', 'fenugreek'],
  'ينسون': ['يانسون', 'anise'],
  'لبن': ['حليب', 'milk'],
  'حليب': ['لبن', 'milk'],
  'زبادي': ['روب', 'لبن زبادي', 'yogurt', 'yoghurt'],
  'جبنه': ['جبن', 'قريش', 'فيتا', 'رومي', 'حلوم', 'موتزاريلا', 'cheese']
};

const COLLOQUIAL_TOKEN_MAP = Object.freeze({
  'بسكر': 'بالسكر',
  'بلبن': 'باللبن',
  'بحليب': 'باللبن',
  'مانجا': 'مانجو',
  'طعميه': 'فلافل'
});

function expandQuerySynonyms(rawQuery) {
  const norm = normalizeAr(rawQuery);
  if (!norm) return [];
  const phrases = new Set([norm]);
  if (EGYPTIAN_SYNONYMS[norm]) {
    for (const syn of EGYPTIAN_SYNONYMS[norm]) phrases.add(normalizeAr(syn));
  }
  const colloquialMapped = norm
    .split(' ')
    .map(token => COLLOQUIAL_TOKEN_MAP[token] || token)
    .join(' ');
  phrases.add(colloquialMapped);
  if (EGYPTIAN_SYNONYMS[colloquialMapped]) {
    for (const syn of EGYPTIAN_SYNONYMS[colloquialMapped]) phrases.add(normalizeAr(syn));
  }
  return [...phrases];
}

function resolveCuratedUnitKey(portion, isLiquid = false) {
  const key = String(portion?.unit_key || '').trim();
  if (key) return key;
  return isLiquid ? 'cup' : 'serving';
}

function resolveLegacyConsumerCategories(item, planIng) {
  const cats = new Set([
    ...(Array.isArray(item.categories) ? item.categories : []),
    ...(Array.isArray(item.consumer_categories) ? item.consumer_categories : [])
  ]);
  if (item.beverage) cats.add('beverages');
  if (planIng?.role === 'protein') cats.add('protein');
  if (planIng?.role === 'carb') cats.add('carbs');
  if (planIng?.role === 'veg') cats.add('vegetables');
  if (planIng?.role === 'fruit') cats.add('fruits');
  if (planIng?.role === 'dairy') cats.add('breakfast');
  if (planIng?.role === 'fat') cats.add('fats');
  return [...cats];
}

const AR_PREFIXES = ['بال', 'وال', 'لل', 'ال'];
const REGIONAL_METRICS = ['energy', 'protein', 'fat', 'carbs', 'fiber', 'saturated', 'sodium', 'sugars'];

function buildSearchNorms(searchNames) {
  const out = [];
  for (let i = 0; i < searchNames.length; i++) {
    const norm = normalizeAr(searchNames[i]);
    if (norm && !out.includes(norm)) out.push(norm);
  }
  return out;
}

function wordMatchesToken(word, token) {
  if (word === token) return true;
  for (let pi = 0; pi < AR_PREFIXES.length; pi++) {
    const prefix = AR_PREFIXES[pi];
    if (word.startsWith(prefix) && word.length - prefix.length >= 2 && word.slice(prefix.length) === token) {
      return true;
    }
  }
  return false;
}

function fastRegionalPer100gValues(recipe) {
  let totalGrams = 0;
  for (let i = 0; i < recipe.items.length; i++) totalGrams += Number(recipe.items[i].grams) || 0;
  if (totalGrams <= 0) {
    return { grams: 0, values: Object.fromEntries(REGIONAL_METRICS.map(k => [k, null])) };
  }
  const sums = { energy: 0, protein: 0, fat: 0, carbs: 0, fiber: 0, saturated: 0, sugars: 0 };
  const missing = { energy: false, protein: false, fat: false, carbs: false, fiber: false, saturated: false, sugars: false };
  let firstCarbId = null;
  let multiCarb = false;
  for (let i = 0; i < recipe.items.length; i++) {
    const part = recipe.items[i];
    const g = Number(part.grams) || 0;
    if (g <= 0) continue;
    const ing = library.ingredients[part.key];
    if (!ing) continue;
    const vals = ing.values;
    if (firstCarbId === null) firstCarbId = ing.carb_id;
    else if (ing.carb_id !== firstCarbId) multiCarb = true;
    for (const k of ['energy', 'protein', 'fat', 'carbs', 'fiber', 'saturated', 'sugars']) {
      if (vals[k] == null) missing[k] = true;
      else if (!missing[k]) sums[k] += Number(vals[k]) * g;
    }
  }
  const values = {
    energy: missing.energy ? null : String(sums.energy / totalGrams),
    protein: missing.protein ? null : String(sums.protein / totalGrams),
    fat: missing.fat ? null : String(sums.fat / totalGrams),
    carbs: (missing.carbs || multiCarb) ? null : String(sums.carbs / totalGrams),
    fiber: missing.fiber ? null : String(sums.fiber / totalGrams),
    saturated: missing.saturated ? null : String(sums.saturated / totalGrams),
    sodium: null,
    sugars: missing.sugars ? null : String(sums.sugars / totalGrams)
  };
  return { grams: totalGrams, values };
}

function buildCuratedCategories(entry) {
  const cats = new Set([entry.category].filter(Boolean));
  if (entry.beverage) cats.add('beverages');
  if ((entry.meal_slots || []).includes('breakfast') && !entry.beverage) cats.add('breakfast');
  if (entry.role === 'protein') cats.add('protein');
  if (entry.role === 'carb') cats.add('carbs');
  if (entry.role === 'veg_side') cats.add('vegetables');
  if (entry.role === 'one_pot_dish') cats.add(entry.category === 'desserts' ? 'desserts' : 'dishes');
  return [...cats];
}

function buildMenaCategories(entry) {
  const cats = new Set([entry.category].filter(Boolean));
  if (entry.role === 'protein') cats.add('protein');
  if (entry.role === 'carb') cats.add('carbs');
  if (entry.role === 'veg_side') cats.add('vegetables');
  if (entry.role === 'one_pot_dish') cats.add('dishes');
  return [...cats];
}

function buildCuratedSearchNames(entry) {
  const slugWords = entry.slug ? String(entry.slug).replace(/_/g, ' ') : null;
  return [...new Set([entry.name_ar, entry.name_en, slugWords, ...(entry.aliases || [])].filter(Boolean))];
}

function buildLegacyValues(item, planIng, estModel) {
  if (planIng?.values) return planIng.values;
  const [energy, protein, fat, carbs] = item.macros || [null, null, null, null];
  return {
    energy: energy ?? null,
    protein: protein ?? null,
    fat: fat ?? null,
    carbs: carbs ?? null,
    fiber: estModel?.calculation?.nutrients?.['fdc:1079'] ?? null,
    saturated: estModel?.calculation?.nutrients?.['fdc:1258'] ?? null,
    sodium: estModel?.calculation?.nutrients?.['fdc:1093'] ?? null,
    sugars: estModel?.calculation?.nutrients?.['fdc:2000'] ?? null
  };
}

function buildLegacySearchNames(item, planIng, egEntry, estModel) {
  return [...new Set([
    item.name,
    item.english,
    ...(item.names || []),
    ...(planIng ? [planIng.label, ...(planIng.aliases || [])] : []),
    ...(egEntry ? [egEntry.name_ar, egEntry.name_en, ...(egEntry.aliases || [])] : []),
    ...(estModel ? [estModel.name_ar, ...(estModel.aliases || [])] : [])
  ].filter(Boolean))];
}

function hydrateCuratedItem(entry, region = 'egypt', includePortions = true) {
  const normReg = normalizeRegionId(region || 'egypt');
  const cats = buildCuratedCategories(entry);
  const searchNames = buildCuratedSearchNames(entry);
  const values = resolveCuratedClinicalValues(entry);
  const portions = includePortions ? buildCuratedPortions(entry, normReg) : [];
  const defaultPortion = portions.find(p => p.isDefault) || portions[0] || null;
  return {
    id: entry.id,
    key: entry.id,
    slug: entry.slug || null,
    planningKey: null,
    name: entry.name_ar,
    name_ar: entry.name_ar,
    name_en: entry.name_en || null,
    aliases: searchNames,
    status: 'approved',
    reviewStatus: 'Approved',
    qualityTier: 'CuraFit Egyptian Reference',
    approvedForPlanning: false,
    isApproximate: false,
    kind: entry.beverage ? 'beverage' : (entry.role === 'one_pot_dish' ? 'recipe' : 'food'),
    beverage: Boolean(entry.beverage),
    state: entry.state || 'ready_to_eat',
    archetype: includePortions ? classifyFoodArchetype({ ...entry, categories: cats }) : null,
    yieldMeta: includePortions ? resolveYieldMetadata(entry) : null,
    allergens: includePortions ? resolveStructuredAllergens(entry) : null,
    categories: cats,
    region: 'EG',
    source: 'curafit-egypt-v2',
    sourceMeta: {
      id: 'curafit-egypt-v2',
      title: 'CuraFit Egyptian Cuisine & Nutrition Reference',
      region: 'EG',
      license: 'CuraFit Reference'
    },
    basis: entry.basis || (entry.beverage ? '100ml' : '100g'),
    basis_label: entry.basis || (entry.beverage ? '100ml' : '100g'),
    quantity_basis: { amount: 100, unit: entry.beverage ? 'ml' : 'g', grams_available: true },
    volume_evidence: null,
    portion_units: [...new Set(portions.map(p => p.unitKey))],
    portions,
    defaultPortionId: defaultPortion?.id || null,
    servingGrams: Number(defaultPortion?.grams || entry.default_portion?.grams || 100),
    servingUnitKey: defaultPortion?.unitKey || resolveCuratedUnitKey(entry.default_portion, entry.beverage),
    values
  };
}

function hydrateMenaItem(entry, region = 'egypt', includePortions = true) {
  const normReg = normalizeRegionId(region || 'egypt');
  const portionReg = normReg === 'egypt' ? (entry.regions?.[0] || 'gulf') : normReg;
  const cats = buildMenaCategories(entry);
  const searchNames = buildCuratedSearchNames(entry);
  const portions = includePortions ? buildCuratedPortions(entry, portionReg) : [];
  const defaultPortion = portions.find(p => p.isDefault) || portions[0] || null;
  const rawVals = entry.values || {};
  const values = {
    energy: rawVals.energy ?? null,
    protein: rawVals.protein ?? null,
    fat: rawVals.fat ?? null,
    carbs: rawVals.carbs ?? null,
    fiber: rawVals.fiber ?? null,
    saturated: rawVals.saturated ?? null,
    sodium: rawVals.sodium ?? null,
    sugars: rawVals.sugars ?? null,
    potassium: rawVals.potassium ?? null,
    phosphorus: rawVals.phosphorus ?? null,
    iron: rawVals.iron ?? null
  };
  return {
    id: entry.id,
    key: entry.id,
    slug: entry.slug || null,
    planningKey: null,
    name: entry.name_ar,
    name_ar: entry.name_ar,
    name_en: entry.name_en || null,
    aliases: searchNames,
    status: 'approved',
    reviewStatus: 'Approved',
    qualityTier: `CuraFit MENA Clinical Reference (${entry.dataTier || 'T1'})`,
    dataTier: entry.dataTier || 'T1',
    approvedForPlanning: false,
    isApproximate: entry.dataTier === 'T3',
    kind: entry.role === 'one_pot_dish' ? 'recipe' : 'food',
    beverage: false,
    state: entry.state || 'cooked',
    archetype: includePortions ? classifyFoodArchetype({ ...entry, categories: cats }) : null,
    yieldMeta: includePortions ? resolveYieldMetadata(entry) : null,
    allergens: includePortions ? (Array.isArray(entry.allergens) ? entry.allergens : resolveStructuredAllergens(entry)) : null,
    clinicalFlags: entry.clinicalFlags || null,
    categories: cats,
    region: entry.region || 'MENA',
    regions: entry.regions || ['gulf', 'levant'],
    source: 'curafit-mena-v4',
    sourceMeta: {
      id: 'curafit-mena-v4',
      title: entry.sourceTitle || 'CuraFit MENA Clinical Food Reference (NNI / LU / Bahrain / Saudi / USDA)',
      region: entry.region || 'MENA',
      license: 'CuraFit Reference'
    },
    basis: '100g',
    basis_label: '100g',
    quantity_basis: { amount: 100, unit: 'g', grams_available: true },
    volume_evidence: null,
    portion_units: [...new Set(portions.map(p => p.unitKey))],
    portions,
    defaultPortionId: defaultPortion?.id || null,
    servingGrams: Number(defaultPortion?.grams || entry.default_portion?.grams || 100),
    servingUnitKey: defaultPortion?.unitKey || 'serving',
    values,
    clinicalEstimatedValues: resolveCuratedClinicalValues(entry)
  };
}

function hydrateLegacyItem(item, lookup, region = 'egypt', includePortions = true) {
  const normReg = normalizeRegionId(region || 'egypt');
  const planIng = lookup.planningByFoodId.get(item.id);
  const egEntry = lookup.egyptByFoodId.get(item.id);
  const estModel = lookup.estimateById.get(item.id);
  const isApproved = item.status === 'approved';
  const qualityTier = isApproved
    ? 'Verified Source'
    : (item.source === 'editorial-estimates' ? 'Calculated from Verified Ingredients (Requires Specialist Review)' : 'Pending Review');
  const reviewStatus = isApproved ? 'Approved' : 'Pending Review';
  const values = buildLegacyValues(item, planIng, estModel);
  const rawDisplayName = planIng?.label || item.name_presentation?.display_name || item.name;
  const displayName = sanitizeFoodDisplayName(rawDisplayName, planIng?.key || null);
  const resolvedCategories = resolveLegacyConsumerCategories(item, planIng);
  const archetypeMetaSeed = {
    id: item.id,
    key: planIng?.key || item.id,
    planningKey: planIng?.key || null,
    name_en: item.english || egEntry?.name_en || item.name_presentation?.source_title || null,
    categories: resolvedCategories,
    beverage: Boolean(item.beverage),
    kind: item.kind,
    state: item.state
  };
  const humanPortions = includePortions ? buildArchetypePortions(archetypeMetaSeed, normReg) : [];
  const defaultPortion = humanPortions.find(p => p.isDefault) || humanPortions[0] || null;
  return {
    id: item.id,
    key: planIng?.key || item.id,
    planningKey: planIng?.key || null,
    name: displayName,
    name_ar: sanitizeFoodDisplayName(planIng?.label || egEntry?.name_ar || item.name_presentation?.display_name || item.name, planIng?.key || null),
    name_en: item.english || egEntry?.name_en || item.name_presentation?.source_title || null,
    aliases: includePortions ? buildLegacySearchNames(item, planIng, egEntry, estModel) : undefined,
    status: item.status,
    reviewStatus,
    qualityTier,
    approvedForPlanning: Boolean(planIng && isApproved),
    isApproximate: !isApproved,
    kind: item.kind,
    beverage: Boolean(item.beverage),
    state: item.state,
    archetype: includePortions ? classifyFoodArchetype(archetypeMetaSeed) : null,
    yieldMeta: includePortions ? resolveYieldMetadata(archetypeMetaSeed) : null,
    allergens: includePortions ? resolveStructuredAllergens(archetypeMetaSeed) : null,
    categories: resolvedCategories,
    region: egEntry ? 'EG' : (meta.sources?.[item.source]?.region || 'US'),
    source: item.source,
    sourceMeta: meta.sources?.[item.source] ? {
      id: meta.sources[item.source].id,
      title: meta.sources[item.source].title,
      region: meta.sources[item.source].region,
      license: meta.sources[item.source].license
    } : null,
    basis: item.basis,
    basis_label: item.basis_label,
    quantity_basis: item.quantity_basis,
    volume_evidence: item.volume_evidence || null,
    portion_units: [...new Set([...(item.portion_units || []), ...humanPortions.map(p => p.unitKey)])],
    portions: humanPortions,
    sourcePortions: planIng?.portions || [],
    defaultPortionId: defaultPortion?.id || null,
    servingGrams: Number(defaultPortion?.grams || 100),
    servingUnitKey: defaultPortion?.unitKey || (item.beverage ? 'cup' : 'serving'),
    values
  };
}

function hydrateRegionalItem(recipe, region = 'egypt', { includePortions = true, includeIngredients = true } = {}) {
  const normReg = normalizeRegionId(region || 'egypt');
  let grams;
  let values;
  let ingredients;
  if (includeIngredients) {
    const snapshot = snapshotTemplate(recipe, recipe.items, library);
    grams = recipe.items.reduce((sum, p) => sum + Number(p.grams), 0);
    values = Object.fromEntries(Object.entries(snapshot.values).map(([key, value]) => [key, value == null ? null : String(Number(value) * 100 / grams)]));
    ingredients = snapshot.ingredients;
  } else {
    const fast = fastRegionalPer100gValues(recipe);
    grams = fast.grams;
    values = fast.values;
  }
  const slugName = recipe.id.split('-').slice(2).join(' ');
  const names = [recipe.name, slugName];
  const regSeed = {
    id: recipe.id,
    key: recipe.id,
    name_en: slugName,
    kind: 'recipe',
    beverage: false,
    state: 'ready_to_eat',
    categories: ['regional_recipe', 'dishes'],
    source: 'regional-serving-models-v1',
    servingGrams: grams
  };
  const portionReg = normReg === 'egypt' ? (recipe.regions?.[0] || 'egypt') : normReg;
  const regPortions = includePortions ? buildArchetypePortions(regSeed, portionReg) : [];
  const regDefault = regPortions.find(p => p.isDefault) || regPortions[0] || null;
  return {
    id: recipe.id,
    key: recipe.id,
    planningKey: null,
    name: recipe.name,
    name_ar: recipe.name,
    name_en: null,
    aliases: names,
    status: 'estimated',
    reviewStatus: 'Pending Review',
    qualityTier: 'Editorial Regional Serving Estimate',
    modelKind: recipe.model_kind,
    approvedForPlanning: false,
    isApproximate: true,
    kind: 'recipe',
    beverage: false,
    state: 'ready_to_eat',
    archetype: includePortions ? classifyFoodArchetype(regSeed) : null,
    yieldMeta: includePortions ? resolveYieldMetadata(regSeed) : null,
    allergens: includePortions ? resolveStructuredAllergens(regSeed) : null,
    categories: ['regional_recipe', 'dishes'],
    region: recipe.country || 'MENA',
    regions: recipe.regions,
    source: 'regional-serving-models-v1',
    sourceMeta: { title: recipe.source_scope, url: recipe.source_url },
    basis: '100g',
    basis_label: '100g',
    quantity_basis: { amount: 100, unit: 'g', grams_available: true },
    volume_evidence: null,
    portion_units: regPortions.map(p => p.unitKey),
    portions: regPortions,
    defaultPortionId: regDefault?.id || null,
    servingGrams: grams,
    servingUnitKey: regDefault?.unitKey || 'medium_plate',
    values,
    ...(ingredients ? { ingredients } : {}),
    notes: recipe.notes
  };
}

// Tier 1: Lightweight O(1) lookup index (~1 ms CPU, ~1 MB RAM) for getFoodCatalogItem & recipe/grocery endpoints.
// Never constructs search pairs, portions, or regional snapshots upfront.
let _lookupCache = null;
function ensureLookupIndex() {
  if (_lookupCache) return _lookupCache;
  const planningByFoodId = new Map();
  const planningByKey = new Map();
  for (const ing of Object.values(library.ingredients)) {
    planningByKey.set(ing.key, ing);
    if (ing.food_id) planningByFoodId.set(ing.food_id, ing);
  }

  const egyptByFoodId = new Map();
  for (const eg of egyptCatalog) {
    for (const fid of (eg.linked_food_ids || [])) egyptByFoodId.set(fid, eg);
    for (const eid of (eg.estimate_links || [])) egyptByFoodId.set(eid, eg);
  }

  const estimateById = new Map();
  for (const e of recipeEstimates) estimateById.set(e.id, e);

  const byId = new Map();
  const curatedAll = [
    ...(egyptianCurated.buildingBlocks || []),
    ...(egyptianCurated.iconicDishes || [])
  ];
  for (const entry of curatedAll) {
    if (!byId.has(entry.id)) byId.set(entry.id, { kind: 'curated', raw: entry });
  }
  const menaAll = getCuratedMenaDishes();
  for (const entry of menaAll) {
    if (!byId.has(entry.id)) byId.set(entry.id, { kind: 'mena', raw: entry });
  }
  for (const item of rawIndex) {
    if (!byId.has(item.id)) byId.set(item.id, { kind: 'legacy', raw: item });
    const planIng = planningByFoodId.get(item.id);
    if (planIng?.key && !byId.has(planIng.key)) {
      byId.set(planIng.key, { kind: 'legacy', raw: item });
    }
  }
  for (const recipe of REGIONAL_RECIPES) {
    if (!byId.has(recipe.id)) byId.set(recipe.id, { kind: 'regional', raw: recipe });
  }

  _lookupCache = {
    planningByFoodId,
    planningByKey,
    egyptByFoodId,
    estimateById,
    byId,
    curatedAll,
    menaAll
  };
  return _lookupCache;
}

// Tier 2: Compact search index built lazily ONLY on searchFoodCatalog() requests.
// Defers heavy portion/yield/allergen/archetype enrichment strictly to the returned page slice (<= 40 items)
// and skips all 2,085 regional meal_combination entries from consumer searchItems.
let _searchCache = null;
function ensureSearchIndex() {
  if (_searchCache) return _searchCache;
  const lookup = ensureLookupIndex();
  const seenSearchNames = new Set();
  const searchItems = [];
  const planningLegacyItems = [];

  for (const entry of lookup.curatedAll) {
    const normName = normalizeAr(entry.name_ar || '');
    if (normName && seenSearchNames.has(normName)) continue;
    if (normName) seenSearchNames.add(normName);
    searchItems.push({
      _kind: 'curated',
      _raw: entry,
      id: entry.id,
      planningKey: null,
      name: entry.name_ar,
      status: 'approved',
      beverage: Boolean(entry.beverage),
      categories: buildCuratedCategories(entry),
      region: 'EG',
      source: 'curafit-egypt-v2',
      _curated: true,
      _noisyUsda: false,
      _searchNorms: buildSearchNorms(buildCuratedSearchNames(entry))
    });
  }

  for (const entry of lookup.menaAll) {
    const normName = normalizeAr(entry.name_ar || '');
    if (normName && seenSearchNames.has(normName)) continue;
    if (normName) seenSearchNames.add(normName);
    searchItems.push({
      _kind: 'mena',
      _raw: entry,
      id: entry.id,
      planningKey: null,
      name: entry.name_ar,
      status: 'approved',
      beverage: false,
      categories: buildMenaCategories(entry),
      region: entry.region || 'MENA',
      source: 'curafit-mena-v4',
      _curated: true,
      _noisyUsda: false,
      _searchNorms: buildSearchNorms(buildCuratedSearchNames(entry))
    });
  }

  for (const item of rawIndex) {
    const planIng = lookup.planningByFoodId.get(item.id);
    const egEntry = lookup.egyptByFoodId.get(item.id);
    const estModel = lookup.estimateById.get(item.id);
    const planningKey = planIng?.key || null;
    const rawEnergy = planIng?.values?.energy ?? item.macros?.[0] ?? 0;
    const kcal = Number(rawEnergy);
    const skipForConsumer = !planningKey && !item.beverage && (!Number.isFinite(kcal) || kcal <= 0);
    const rawDisplayName = planIng?.label || item.name_presentation?.display_name || item.name;
    const displayName = sanitizeFoodDisplayName(rawDisplayName, planningKey);
    const nameAr = sanitizeFoodDisplayName(planIng?.label || egEntry?.name_ar || item.name_presentation?.display_name || item.name, planningKey);
    const normName = normalizeAr(nameAr || displayName || '');
    const isDuplicateConsumer = Boolean(normName && seenSearchNames.has(normName) && !planningKey);

    if (skipForConsumer && !planningKey) continue;
    if (isDuplicateConsumer && !planningKey) continue;

    const searchNames = buildLegacySearchNames(item, planIng, egEntry, estModel);
    const descriptor = {
      _kind: 'legacy',
      _raw: item,
      id: item.id,
      planningKey,
      name: displayName,
      status: item.status,
      beverage: Boolean(item.beverage),
      categories: resolveLegacyConsumerCategories(item, planIng),
      region: egEntry ? 'EG' : (meta.sources?.[item.source]?.region || 'US'),
      source: item.source,
      _curated: false,
      _noisyUsda: !planIng && !egEntry && Boolean(item.is_noisy_usda),
      _searchNorms: buildSearchNorms(searchNames)
    };
    if (planningKey) planningLegacyItems.push(descriptor);
    if (!skipForConsumer && !isDuplicateConsumer) {
      if (normName) seenSearchNames.add(normName);
      searchItems.push(descriptor);
    }
  }

  // Only index the 352 dish_serving regional recipes for consumer searchItems (skip all 2,085 meal_combinations).
  for (const recipe of REGIONAL_RECIPES) {
    if (recipe.model_kind === 'meal_combination') continue;
    const normName = normalizeAr(recipe.name || '');
    if (normName && seenSearchNames.has(normName)) continue;
    const fast = fastRegionalPer100gValues(recipe);
    const kcal = Number(fast.values.energy ?? 0);
    if (!Number.isFinite(kcal) || kcal <= 0) continue;
    if (normName) seenSearchNames.add(normName);
    const slug = recipe.id.split('-').slice(2).join(' ');
    searchItems.push({
      _kind: 'regional',
      _raw: recipe,
      id: recipe.id,
      planningKey: null,
      name: recipe.name,
      status: 'estimated',
      beverage: false,
      categories: ['regional_recipe', 'dishes'],
      region: recipe.country || 'MENA',
      source: 'regional-serving-models-v1',
      modelKind: recipe.model_kind,
      _curated: false,
      _noisyUsda: false,
      _searchNorms: buildSearchNorms([recipe.name, slug])
    });
  }

  _searchCache = { searchItems, planningLegacyItems, planningPool: null };
  return _searchCache;
}

function ensurePlanningSearchPool() {
  const search = ensureSearchIndex();
  if (search.planningPool) return search.planningPool;
  const pool = [...search.planningLegacyItems];
  for (const recipe of REGIONAL_RECIPES) {
    const slug = recipe.id.split('-').slice(2).join(' ');
    pool.push({
      _kind: 'regional',
      _raw: recipe,
      id: recipe.id,
      planningKey: null,
      name: recipe.name,
      status: 'estimated',
      beverage: false,
      categories: ['regional_recipe', 'dishes'],
      region: recipe.country || 'MENA',
      source: 'regional-serving-models-v1',
      modelKind: recipe.model_kind,
      _curated: false,
      _noisyUsda: false,
      _searchNorms: buildSearchNorms([recipe.name, slug])
    });
  }
  search.planningPool = pool;
  return pool;
}

let externalCatalogSnapshot = null;

export function registerExternalFoodCatalogSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== 'object' || !Array.isArray(snapshot.items)) {
    throw apiError('EXTERNAL_CATALOG_SNAPSHOT_INVALID', 'External food catalog snapshot has an invalid format.', { status: 500 });
  }
  externalCatalogSnapshot = {
    version: String(snapshot.version || 'external-1.0'),
    importedAt: new Date().toISOString(),
    source: String(snapshot.source || 'egypt-nutrition-database'),
    items: snapshot.items.filter(x => x && x.id && x.name_ar)
  };
  return {
    version: externalCatalogSnapshot.version,
    count: externalCatalogSnapshot.items.length
  };
}

export function getFoodCatalogManifest() {
  return {
    version: meta.version,
    nutrientSourceEdition: meta.nutrient_source_edition,
    sqliteSha256: meta.sqlite_sha256,
    counts: {
      planningIngredients: Object.keys(library.ingredients).length,
      planningTemplates: library.templates.length,
      approvedReferenceFoods: meta.food_count,
      estimatedRecipes: meta.estimated_recipe_count,
      beverages: meta.beverage_count,
      estimatedBeverages: meta.estimated_beverage_count,
      egyptCatalogEntities: meta.catalog_count,
      regionalServingModels: REGIONAL_RECIPES.length,
      regionalDishModels: REGIONAL_RECIPES.filter(r=>r.model_kind==='dish_serving').length,
      regionalMealCombinations: REGIONAL_RECIPES.filter(r=>r.model_kind==='meal_combination').length,
      regionalServingModelsByRegion: Object.fromEntries(['egypt','gulf','levant','maghreb'].map(r=>[r,REGIONAL_RECIPES.filter(x=>x.regions.includes(r)).length])),
      totalIndexed: rawIndex.length + REGIONAL_RECIPES.length
    },
    externalDatabaseAdapter: {
      connected: Boolean(externalCatalogSnapshot),
      version: externalCatalogSnapshot?.version || null,
      itemCount: externalCatalogSnapshot?.items?.length || 0,
      status: externalCatalogSnapshot ? 'connected' : 'awaiting_external_snapshot_or_connection'
    }
  };
}

function fastNormScore(norm, qNorm, qTokens) {
  if (!qNorm) return 1;
  if (norm === qNorm) return 1000;
  for (let i = 0; i < qTokens.length; i++) {
    if (!norm.includes(qTokens[i])) return 0;
  }
  const baseWords = norm.split(' ');
  let allWhole = true;
  for (let ti = 0; ti < qTokens.length; ti++) {
    const tok = qTokens[ti];
    let matched = false;
    for (let wi = 0; wi < baseWords.length; wi++) {
      if (wordMatchesToken(baseWords[wi], tok)) { matched = true; break; }
    }
    if (!matched) { allWhole = false; break; }
  }
  const wholeWordBonus = allWhole ? 50 + (baseWords[0] === qTokens[0] ? 20 : 0) : 0;
  return 100 + wholeWordBonus + (norm.startsWith(qNorm) ? 30 : 0) + qNorm.length / Math.max(norm.length, 1);
}

function strictItemMatchScore(item, rawQuery, expandedTokenized) {
  if (!rawQuery) {
    const base = (item._curated ? 1200 : 0) + (item.planningKey ? 500 : 0) + (item.region === 'EG' ? 100 : 0) + (item.status === 'approved' ? 50 : 0);
    return item._noisyUsda ? Math.max(1, base - 250) : Math.max(1, base);
  }
  const primary = expandedTokenized[0];
  let best = 0;
  const norms = item._searchNorms;
  for (let ni = 0; ni < norms.length; ni++) {
    const norm = norms[ni];
    const s = fastNormScore(norm, primary.norm, primary.tokens);
    if (s > best) best = s;
    for (let i = 1; i < expandedTokenized.length; i++) {
      const syn = expandedTokenized[i];
      const synScore = fastNormScore(norm, syn.norm, syn.tokens);
      if (synScore >= 80) {
        const weighted = synScore * syn.weight;
        if (weighted > best) best = weighted;
      }
    }
  }
  if (best <= 0) return 0;
  if (item._curated) best += 45;
  if (item.planningKey) best += 20;
  if (item.region === 'EG') best += 15;
  if (item._noisyUsda) best = Math.max(1, best - 200);
  return best;
}

function hydrateDescriptor(desc, lookup, region, { includePortions = true, includeIngredients = false } = {}) {
  if (desc._kind === 'curated') return hydrateCuratedItem(desc._raw, region, includePortions);
  if (desc._kind === 'mena') return hydrateMenaItem(desc._raw, region, includePortions);
  if (desc._kind === 'regional') return hydrateRegionalItem(desc._raw, region, { includePortions, includeIngredients });
  return hydrateLegacyItem(desc._raw, lookup, region, includePortions);
}

export function searchFoodCatalog(options = {}) {
  const q = String(options.q || '').trim().slice(0, 100);
  const scope = options.scope || 'all'; // 'planning' | 'approved' | 'all' | 'beverages'
  const includeEstimated = options.includeEstimated === true || options.status === 'published' || options.status === 'all';
  const kindFilter = options.kind || null;
  const categoryFilter = options.category || null;
  const regionFilter = options.region || 'egypt';
  const offset = Math.max(0, Number(options.offset) || 0);
  const limit = Math.min(100, Math.max(1, Number(options.limit) || 40));

  const normQuery = normalizeAr(q);
  const qWordCount = normQuery ? normQuery.split(' ').length : 0;
  const expanded = expandQuerySynonyms(q);
  const expandedTokenized = expanded.map((phrase, idx) => ({
    norm: phrase,
    tokens: phrase.split(' '),
    weight: idx === 0 ? 1 : (phrase.split(' ').length >= qWordCount ? 0.96 : 0.75)
  }));

  const lookup = ensureLookupIndex();
  let pool = scope === 'planning' ? ensurePlanningSearchPool() : ensureSearchIndex().searchItems;
  if (scope === 'beverages' || kindFilter === 'beverage') {
    pool = pool.filter(x => x.beverage);
  }
  if (categoryFilter) {
    pool = pool.filter(x => x.categories.includes(categoryFilter));
  }

  const approvedScored = [];
  const estimatedScored = [];

  for (let i = 0; i < pool.length; i++) {
    const item = pool[i];
    const s = strictItemMatchScore(item, q, expandedTokenized);
    if (s <= 0) continue;
    if (item.status === 'approved') approvedScored.push([item, s]);
    else estimatedScored.push([item, s]);
  }

  approvedScored.sort((a, b) => b[1] - a[1] || a[0].name.localeCompare(b[0].name, 'ar'));
  estimatedScored.sort((a, b) => b[1] - a[1] || a[0].name.localeCompare(b[0].name, 'ar'));

  const topApprovedScore = approvedScored[0]?.[1] || 0;
  const topEstimatedScore = estimatedScored[0]?.[1] || 0;

  let combined;
  if (scope === 'approved') {
    combined = approvedScored;
  } else if (includeEstimated) {
    combined = [...approvedScored, ...estimatedScored].sort((a, b) => b[1] - a[1]);
  } else if (approvedScored.length > 0 && topApprovedScore >= topEstimatedScore * 0.85) {
    // If an estimated model is an exact match (e.g. شاي بالسكر / قهوة باللبن / عصير مانجو) while approved only matched generic tea/coffee, include exact estimated models flagged clearly
    const exactEstimates = estimatedScored.filter(([, sc]) => sc > topApprovedScore + 40);
    combined = [...exactEstimates, ...approvedScored];
  } else {
    combined = [...estimatedScored, ...approvedScored];
  }

  const total = combined.length;
  const slice = combined.slice(offset, offset + limit).map(([desc]) => {
    const item = hydrateDescriptor(desc, lookup, regionFilter, { includePortions: true, includeIngredients: false });
    const adaptedPortions = item.portions;
    const defP = adaptedPortions?.find(p => p.isDefault) || adaptedPortions?.[0] || null;
    return {
      id: item.id,
      key: item.key,
      planningKey: item.planningKey,
      name: item.name,
      name_ar: item.name_ar,
      name_en: item.name_en,
      state: item.state,
      kind: item.kind,
      beverage: item.beverage,
      archetype: item.archetype,
      yieldMeta: item.yieldMeta,
      allergens: item.allergens,
      status: item.status,
      reviewStatus: item.reviewStatus,
      qualityTier: item.qualityTier,
      approvedForPlanning: item.approvedForPlanning,
      isApproximate: item.isApproximate,
      region: item.region,
      ...(item.modelKind ? { modelKind: item.modelKind, regions: item.regions } : {}),
      basis: item.basis,
      basis_label: item.basis_label,
      portion_units: item.portion_units,
      ...(adaptedPortions?.length ? { portions: adaptedPortions, defaultPortionId: defP?.id || null } : {}),
      ...(defP?.grams != null ? { servingGrams: defP.grams } : (item.servingGrams != null ? { servingGrams: item.servingGrams } : {})),
      ...(defP?.unitKey ? { servingUnitKey: defP.unitKey } : (item.servingUnitKey ? { servingUnitKey: item.servingUnitKey } : {})),
      ...(item.categories?.length ? { categories: item.categories } : {}),
      values: item.values,
      source: item.source,
      sourceMeta: item.sourceMeta
    };
  });

  const hasApprovedInSlice = slice.some(x => x.status === 'approved');
  const hasEstimatedInSlice = slice.some(x => x.status === 'estimated');

  return {
    items: slice,
    total,
    offset,
    limit,
    nextOffset: offset + limit < total ? offset + limit : null,
    coverageStatus: total === 0
      ? 'missing_coverage'
      : (hasApprovedInSlice && !hasEstimatedInSlice
        ? 'verified_reference_available'
        : (hasApprovedInSlice && hasEstimatedInSlice
          ? 'mixed_verified_and_estimated'
          : 'estimated_model_only_requires_specialist_review'))
  };
}

export function getFoodCatalogItem(idOrKey, options = {}) {
  const lookup = ensureLookupIndex();
  const entry = lookup.byId.get(idOrKey);
  if (!entry) return null;
  const includePortions = options?.includePortions !== false;
  const item = hydrateDescriptor(
    { _kind: entry.kind, _raw: entry.raw },
    lookup,
    options?.region || 'egypt',
    { includePortions, includeIngredients: true }
  );
  const estModel = lookup.estimateById.get(item.id);
  const egEntry = lookup.egyptByFoodId.get(item.id);
  const adaptedPortions = item.portions;
  const defP = adaptedPortions?.find(p => p.isDefault) || adaptedPortions?.[0] || null;
  return {
    ...item,
    portions: adaptedPortions,
    defaultPortionId: defP?.id || item.defaultPortionId || null,
    servingGrams: defP?.grams ?? item.servingGrams,
    servingUnitKey: defP?.unitKey ?? item.servingUnitKey,
    egyptCatalogMetadata: egEntry || null,
    recipeEstimateModel: estModel ? {
      id: estModel.id,
      name_ar: estModel.name_ar,
      preparation: estModel.preparation,
      servings: estModel.servings,
      approval: estModel.approval,
      quality: estModel.quality,
      review_scope: estModel.review_scope,
      assumptions: estModel.assumptions,
      quantity_basis: estModel.quantity_basis,
      ingredients: estModel.ingredients?.map(i => ({
        key: i.key,
        food_id: i.food_id,
        name_ar: i.name_ar,
        grams: i.grams,
        state: i.state,
        source_id: i.source_id
      }))
    } : null
  };
}

export function calculatePreparedBeverageOrRecipe(input = {}) {
  const { ingredients = [], unit = 'grams', finalWeightGrams = null, additions = [] } = input;
  if (unit === 'ml' && !input.densityGPerMl && !input.volumeEvidence) {
    throw apiError('DENSITY_REQUIRED_FOR_ML', 'Milliliter conversion requires verified density or reference volume basis.', { status: 400 });
  }
  const metrics = ['energy', 'protein', 'fat', 'carbs', 'fiber', 'saturated', 'sodium', 'sugars'];
  const resolvedItems = [];

  const lookup = ensureLookupIndex();
  for (const part of [...ingredients, ...additions]) {
    const ingredientId = part.key || part.id;
    const entry = lookup.byId.get(ingredientId);
    const catItem = entry
      ? hydrateDescriptor({ _kind: entry.kind, _raw: entry.raw }, lookup, 'egypt', { includePortions: false, includeIngredients: false })
      : null;
    if (!catItem) throw apiError('INGREDIENT_NOT_IN_CATALOG', `Ingredient not found in approved catalog: ${ingredientId}.`, { status: 400, params: { ingredient: ingredientId } });
    if (catItem.status !== 'approved' && input.requireApproved !== false) {
      throw apiError('INGREDIENT_NOT_VERIFIED', `Ingredient is not reference-verified and cannot be used in verified calculations: ${ingredientId}.`, { status: 400, params: { ingredient: ingredientId } });
    }
    let grams = part.grams;
    if (part.ml != null) {
      if (catItem.volume_evidence) {
        grams = volumeGrams(String(part.ml), catItem.volume_evidence);
      } else if (part.densityGPerMl != null && Number(part.densityGPerMl) > 0) {
        grams = String(Number(part.ml) * Number(part.densityGPerMl));
      } else {
        throw apiError('LIQUID_DENSITY_MISSING', `Liquid ingredient lacks verified density factor to convert milliliters to grams: ${ingredientId}.`, { status: 400, params: { ingredient: ingredientId } });
      }
    }
    resolvedItems.push({
      grams: String(grams),
      values: catItem.values,
      factors: part.retentionFactors || Object.fromEntries(metrics.map(k => [k, '1']))
    });
  }

  const calc = aggregate(resolvedItems, metrics, finalWeightGrams ? String(finalWeightGrams) : null);
  return {
    qualityTier: finalWeightGrams ? 'Calculated from Verified Ingredients' : 'Calculated Input Formulation (Unmeasured Cooked Yield)',
    reviewStatus: 'Requires Specialist Review',
    approvedForAutonomousClinicalUse: false,
    inputWeightGrams: calc.input_weight_g,
    finalWeightGrams: finalWeightGrams ? calc.final_weight_g : null,
    yieldRatio: finalWeightGrams ? calc.yield_ratio : null,
    per100gAvailable: Boolean(finalWeightGrams),
    nutrients: Object.fromEntries(metrics.map(k => [
      k,
      {
        total: calc.nutrients[k].total,
        per100g: finalWeightGrams ? calc.nutrients[k].per_100g : null,
        coverageByWeight: calc.nutrients[k].coverage_by_input_weight
      }
    ]))
  };
}
