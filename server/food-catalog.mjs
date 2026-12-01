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

// Extended Egyptian Arabic / Gulf / Transliteration synonym & colloquial dictionary
const EGYPTIAN_SYNONYMS = {
  'فول': ['فول مدمس', 'fava', 'broad beans', 'ful', 'foul'],
  'فول مدمس': ['فول مسلوق', 'فول مطبوخ', 'fava'],
  'طعميه': ['فلافل', 'taameya', 'tameya', 'falafel'],
  'فلافل': ['طعميه', 'طعمية', 'falafel', 'taameya'],
  'كشري': ['كشري مصري', 'koshary', 'koshari', 'kushari'],
  'ملوخيه': ['ملوخية', 'molokhia', 'mulukhiyah'],
  'محشي': ['ورق عنب', 'كرنب محشي', 'كوسه محشيه', 'فلفل محشي', 'باذنجان محشي', 'mahshi'],
  'عيش': ['خبز', 'عيش بلدي', 'baladi bread', 'pita'],
  'عيش بلدي': ['خبز بلدي', 'عيش بلدي — عينه المرجع'],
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

function expandQuerySynonyms(rawQuery) {
  const norm = normalizeAr(rawQuery);
  if (!norm) return [];
  const phrases = new Set([norm]);
  if (EGYPTIAN_SYNONYMS[norm]) {
    for (const syn of EGYPTIAN_SYNONYMS[norm]) phrases.add(normalizeAr(syn));
  }
  const colloquialMapped = norm
    .replace(/\bبسكر\b/g, 'بالسكر')
    .replace(/\bبلبن\b/g, 'باللبن')
    .replace(/\bبحليب\b/g, 'باللبن')
    .replace(/\bمانجا\b/g, 'مانجو')
    .replace(/\bطعميه\b/g, 'فلافل');
  phrases.add(colloquialMapped);
  if (EGYPTIAN_SYNONYMS[colloquialMapped]) {
    for (const syn of EGYPTIAN_SYNONYMS[colloquialMapped]) phrases.add(normalizeAr(syn));
  }
  return [...phrases];
}

const NOISY_USDA_RE = /طري سيرفي|مضاف إليه محلول|من نيوزيلندا|محضر بالماء من مسحوق/u;

function normalizeServingUnitKey(labelAr = '', isLiquid = false) {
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

function inferLegacyConsumerCategories(item, planIng) {
  const cats = new Set(Array.isArray(item.categories) ? item.categories : []);
  if (item.beverage) cats.add('beverages');
  if (planIng?.role === 'protein') cats.add('protein');
  if (planIng?.role === 'carb') cats.add('carbs');
  if (planIng?.role === 'veg') cats.add('vegetables');
  if (planIng?.role === 'fruit') cats.add('fruits');
  if (planIng?.role === 'dairy') cats.add('breakfast');
  if (planIng?.role === 'fat') cats.add('fats');
  const name = `${item.name || ''} ${item.english || ''}`.toLowerCase();
  if (/فول|طعمية|فلافل|بيض|جبنة|جبن|زبادي|لبن|شوفان|egg|cheese|yogurt|fava|oat/.test(name)) cats.add('breakfast');
  if (/فراخ|دجاج|لحم|لحمة|سمك|تونة|جمبري|كبدة|كفتة|رومي|سلمون|chicken|beef|fish|tuna|shrimp|turkey|salmon/.test(name)) cats.add('protein');
  if (/رز|أرز|مكرونة|عيش|خبز|توست|بطاطس|بطاطا|فريك|rice|pasta|bread|potato|bread/.test(name)) cats.add('carbs');
  if (/كشري|محشي|ملوخية|مسقعة|فتة|طاجن|بشاميل|كفتة|شاورما|فطير|حواوشي|koshary|mahshi|molokhia/.test(name)) cats.add('dishes');
  if (/مكسرات|لوز|فول سوداني|فشار|ترمس|شوكولاتة|بسكويت|كنافة|بسبوسة|nuts|snack|chocolate/.test(name)) cats.add('snacks');
  return [...cats];
}

function buildSearchPairs(searchNames) {
  return searchNames.map(n => {
    const norm = normalizeAr(n);
    const baseWords = norm.split(' ');
    const words = new Set(baseWords);
    for (const w of baseWords) {
      for (const prefix of ['بال', 'وال', 'لل', 'ال']) {
        if (w.startsWith(prefix) && w.length - prefix.length >= 2) words.add(w.slice(prefix.length));
      }
    }
    return { raw: n, norm, baseWords, words };
  });
}

// Lazily build unified catalog index on first food-catalog request to stay well within Cloudflare Worker startup CPU limits.
let _catalogCache = null;
function ensureCatalogIndex() {
  if (_catalogCache) return _catalogCache;
  const planningByFoodId = new Map();
  const planningByKey = new Map();
  for (const ing of Object.values(library.ingredients)) {
    planningByKey.set(ing.key, ing);
    if (ing.food_id) planningByFoodId.set(ing.food_id, ing);
  }

  const egyptByFoodId = new Map();
  for (const eg of egyptCatalog) {
    for (const fid of (eg.linked_food_ids || [])) {
      egyptByFoodId.set(fid, eg);
    }
    for (const eid of (eg.estimate_links || [])) {
      egyptByFoodId.set(eid, eg);
    }
  }

  const estimateById = new Map(recipeEstimates.map(e => [e.id, e]));

  const curatedItems = [
    ...(egyptianCurated.buildingBlocks || []),
    ...(egyptianCurated.iconicDishes || [])
  ].map(entry => {
    const searchNames = [...new Set([entry.name_ar, entry.name_en, ...(entry.aliases || [])].filter(Boolean))];
    const cats = new Set([entry.category].filter(Boolean));
    if (entry.beverage) cats.add('beverages');
    if ((entry.meal_slots || []).includes('breakfast') && !entry.beverage) cats.add('breakfast');
    if (entry.role === 'protein') cats.add('protein');
    if (entry.role === 'carb') cats.add('carbs');
    if (entry.role === 'veg_side') cats.add('vegetables');
    if (entry.role === 'one_pot_dish') cats.add(entry.category === 'desserts' ? 'desserts' : 'dishes');
    const portions = (entry.portions || []).map((p, idx) => ({
      id: `${entry.id}_p${idx}`,
      label: normalizeServingUnitKey(p.label_ar, entry.beverage),
      unitKey: normalizeServingUnitKey(p.label_ar, entry.beverage),
      grams: Number(p.grams),
      unit: p.unit || (entry.beverage ? 'ml' : 'g')
    }));
    const v = entry.values || {};
    return {
      id: entry.id,
      key: entry.id,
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
      categories: [...cats],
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
      portion_units: portions.map(p => p.unitKey),
      portions,
      servingGrams: Number(entry.default_portion?.grams || 100),
      servingUnitKey: normalizeServingUnitKey(entry.default_portion?.label_ar, entry.beverage),
      values: {
        energy: v.energy != null ? String(v.energy) : '0',
        protein: v.protein != null ? String(v.protein) : '0',
        fat: v.fat != null ? String(v.fat) : '0',
        carbs: v.carbs != null ? String(v.carbs) : '0',
        fiber: v.fiber != null ? String(v.fiber) : null,
        saturated: null,
        sodium: null,
        sugars: null
      },
      _curated: true,
      _noisyUsda: false,
      _searchPairs: buildSearchPairs(searchNames)
    };
  });

  const legacyItems = rawIndex.map(item => {
    const planIng = planningByFoodId.get(item.id);
    const egEntry = egyptByFoodId.get(item.id);
    const estModel = estimateById.get(item.id);
    const isApproved = item.status === 'approved';
    const qualityTier = isApproved
      ? 'Verified Source'
      : (item.source === 'editorial-estimates' ? 'Calculated from Verified Ingredients (Requires Specialist Review)' : 'Pending Review');
    const reviewStatus = isApproved ? 'Approved' : 'Pending Review';
    const [energy, protein, fat, carbs] = item.macros || [null, null, null, null];
    const values = planIng?.values || {
      energy: energy ?? null,
      protein: protein ?? null,
      fat: fat ?? null,
      carbs: carbs ?? null,
      fiber: estModel?.calculation?.nutrients?.['fdc:1079'] ?? null,
      saturated: estModel?.calculation?.nutrients?.['fdc:1258'] ?? null,
      sodium: estModel?.calculation?.nutrients?.['fdc:1093'] ?? null,
      sugars: estModel?.calculation?.nutrients?.['fdc:2000'] ?? null
    };
    const searchNames = [...new Set([
      item.name,
      item.english,
      ...(item.names || []),
      ...(planIng ? [planIng.label, ...(planIng.aliases || [])] : []),
      ...(egEntry ? [egEntry.name_ar, egEntry.name_en, ...(egEntry.aliases || [])] : []),
      ...(estModel ? [estModel.name_ar, ...(estModel.aliases || [])] : [])
    ].filter(Boolean))];
    const rawDisplayName = planIng?.label || item.name_presentation?.display_name || item.name;
    const displayName = sanitizeFoodDisplayName(rawDisplayName, planIng?.key || null);
    const isNoisyUsda = !planIng && !egEntry && NOISY_USDA_RE.test(displayName || '');

    return {
      id: item.id,
      key: planIng?.key || item.id,
      planningKey: planIng?.key || null,
      name: displayName,
      name_ar: sanitizeFoodDisplayName(planIng?.label || egEntry?.name_ar || item.name_presentation?.display_name || item.name, planIng?.key || null),
      name_en: item.english || egEntry?.name_en || item.name_presentation?.source_title || null,
      aliases: searchNames,
      status: item.status,
      reviewStatus,
      qualityTier,
      approvedForPlanning: Boolean(planIng && isApproved),
      isApproximate: !isApproved,
      kind: item.kind,
      beverage: Boolean(item.beverage),
      state: item.state,
      categories: inferLegacyConsumerCategories(item, planIng),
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
      portion_units: item.portion_units || [],
      portions: planIng?.portions || [],
      values,
      _curated: false,
      _noisyUsda: isNoisyUsda,
      _searchPairs: buildSearchPairs(searchNames)
    };
  });

  const items = [...curatedItems, ...legacyItems];

  // Regional entries share the planner's component calculations and stable IDs.
  for (const recipe of REGIONAL_RECIPES) {
    const snapshot = snapshotTemplate(recipe, recipe.items, library);
    const grams = recipe.items.reduce((sum, p) => sum + Number(p.grams), 0);
    const values = Object.fromEntries(Object.entries(snapshot.values).map(([key,value]) => [key,value == null ? null : String(Number(value) * 100 / grams)]));
    const names = [recipe.name, recipe.id.split('-').slice(2).join(' ')];
    items.push({id:recipe.id,key:recipe.id,planningKey:null,name:recipe.name,name_ar:recipe.name,name_en:null,
      aliases:names,status:'estimated',reviewStatus:'Pending Review',qualityTier:'Editorial Regional Serving Estimate',modelKind:recipe.model_kind,
      approvedForPlanning:false,isApproximate:true,kind:'recipe',beverage:false,state:'ready_to_eat',categories:['regional_recipe','dishes'],
      region:recipe.country || 'MENA',regions:recipe.regions,source:'regional-serving-models-v1',
      sourceMeta:{title:recipe.source_scope,url:recipe.source_url},
      basis:'100g',basis_label:'100g',quantity_basis:{amount:100,unit:'g',grams_available:true},
      portion_units:[],portions:[],values,ingredients:snapshot.ingredients,notes:recipe.notes,servingGrams:grams,
      _curated:false,_noisyUsda:false,
      _searchPairs:names.map(raw=>{const norm=normalizeAr(raw),baseWords=norm.split(' ');return {raw,norm,baseWords,words:new Set(baseWords)};})});
  }

  // Deduplicated consumer search pool: keep curated Egyptian items first, drop duplicate Arabic names & zero-kcal non-beverage noise.
  const seenSearchNames = new Set();
  const searchItems = [];
  for (const c of items) {
    if (c.source === 'regional-serving-models-v1' && c.modelKind === 'meal_combination') continue;
    const kcal = Number(c.values?.energy ?? 0);
    if (!c._curated && !c.planningKey && !c.beverage && (!Number.isFinite(kcal) || kcal <= 0)) continue;
    const normName = normalizeAr(c.name_ar || c.name || '');
    if (normName && seenSearchNames.has(normName) && !c.planningKey) continue;
    if (normName) seenSearchNames.add(normName);
    searchItems.push(c);
  }

  const byId = new Map();
  for (const c of items) {
    if (!byId.has(c.id)) byId.set(c.id, c);
    if (c.planningKey && !byId.has(c.planningKey)) byId.set(c.planningKey, c);
  }
  _catalogCache = { items, searchItems, byId, egyptByFoodId, estimateById };
  return _catalogCache;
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

function fastPrecomputedScore(pair, qNorm, qTokens) {
  const { norm, baseWords, words } = pair;
  if (!qNorm) return 1;
  if (norm === qNorm) return 1000;
  if (!qTokens.every(t => norm.includes(t))) return 0;
  const wholeWordBonus = qTokens.every(t => words.has(t)) ? 50 + (baseWords[0] === qTokens[0] ? 20 : 0) : 0;
  return 100 + wholeWordBonus + (norm.startsWith(qNorm) ? 30 : 0) + qNorm.length / Math.max(norm.length, 1);
}

function strictItemMatchScore(item, rawQuery, expandedTokenized) {
  if (!rawQuery) {
    const base = (item._curated ? 1200 : 0) + (item.planningKey ? 500 : 0) + (item.region === 'EG' ? 100 : 0) + (item.status === 'approved' ? 50 : 0);
    return item._noisyUsda ? Math.max(1, base - 250) : Math.max(1, base);
  }
  const primary = expandedTokenized[0];
  let best = 0;
  for (const pair of item._searchPairs) {
    const s = fastPrecomputedScore(pair, primary.norm, primary.tokens);
    if (s > best) best = s;
    for (let i = 1; i < expandedTokenized.length; i++) {
      const syn = expandedTokenized[i];
      const synScore = fastPrecomputedScore(pair, syn.norm, syn.tokens);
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

export function searchFoodCatalog(options = {}) {
  const q = String(options.q || '').trim().slice(0, 100);
  const scope = options.scope || 'all'; // 'planning' | 'approved' | 'all' | 'beverages'
  const includeEstimated = options.includeEstimated === true || options.status === 'published' || options.status === 'all';
  const kindFilter = options.kind || null;
  const categoryFilter = options.category || null;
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

  const cache = ensureCatalogIndex();
  let pool = scope === 'planning' ? cache.items : cache.searchItems;
  if (scope === 'planning') {
    pool = pool.filter(x => x.planningKey != null || x.source === 'regional-serving-models-v1');
  } else if (scope === 'beverages' || kindFilter === 'beverage') {
    pool = pool.filter(x => x.beverage);
  }
  if (categoryFilter) {
    pool = pool.filter(x => x.categories.includes(categoryFilter));
  }

  const approvedScored = [];
  const estimatedScored = [];

  for (const item of pool) {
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
  const slice = combined.slice(offset, offset + limit).map(([item]) => ({
    id: item.id,
    key: item.key,
    planningKey: item.planningKey,
    name: item.name,
    name_ar: item.name_ar,
    name_en: item.name_en,
    state: item.state,
    kind: item.kind,
    beverage: item.beverage,
    status: item.status,
    reviewStatus: item.reviewStatus,
    qualityTier: item.qualityTier,
    approvedForPlanning: item.approvedForPlanning,
    isApproximate: item.isApproximate,
    region: item.region,
    ...(item.modelKind ? {modelKind:item.modelKind,regions:item.regions} : {}),
    basis: item.basis,
    basis_label: item.basis_label,
    portion_units: item.portion_units,
    ...(item.portions?.length ? { portions: item.portions } : {}),
    ...(item.servingGrams != null ? { servingGrams: item.servingGrams } : {}),
    ...(item.servingUnitKey ? { servingUnitKey: item.servingUnitKey } : {}),
    ...(item.categories?.length ? { categories: item.categories } : {}),
    values: item.values,
    source: item.source,
    sourceMeta: item.sourceMeta
  }));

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

export function getFoodCatalogItem(idOrKey) {
  const { byId, estimateById, egyptByFoodId } = ensureCatalogIndex();
  const item = byId.get(idOrKey);
  if (!item) return null;
  const estModel = estimateById.get(item.id);
  const egEntry = egyptByFoodId.get(item.id);
  return {
    ...item,
    _searchPairs: undefined,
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

  const { byId } = ensureCatalogIndex();
  for (const part of [...ingredients, ...additions]) {
    const ingredientId = part.key || part.id;
    const catItem = byId.get(ingredientId);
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
