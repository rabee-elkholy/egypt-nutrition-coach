#!/usr/bin/env node
/**
 * Versioned Offline SQLite + FTS5 Reference Catalog Packager (KAN-127)
 *
 * Packages CuraFit's complete bilingual food catalog (curated Egyptian + reference foods),
 * 100%-video-backed MoveKit exercise catalog (588 exercises), and 14-region
 * 2D anatomy metadata into a compact gzipped SQLite FTS5 database
 * (`catalog-v4.sqlite.gz`) for Cloudflare R2 public CDN distribution.
 *
 * Uses Node 24's built-in `node:sqlite` (`DatabaseSync`) with zero native dependencies.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';

const DIST_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const DEFAULT_OUT_DIR = fs.existsSync('E:\\Workouts videos')
  ? 'E:\\Workouts videos\\r2-optimized-catalog\\bundles'
  : path.join(DIST_ROOT, 'build-artifacts', 'bundles');
const OUTPUT_DIR = process.env.CATALOG_BUNDLE_OUT_DIR || DEFAULT_OUT_DIR;
const BUNDLE_FILENAME = 'catalog-v4.sqlite.gz';

import { enrichExercise, enrichMuscleCatalog } from '../server/workouts-insights.mjs';
import { catalog, primaryRegions, muscleRegions } from '../server/workouts.mjs';
import { EGYPTIAN_SYNONYMS } from '../server/food-catalog.mjs';
import { normalize as normalizeAr } from '../core.mjs';
import {
  buildCuratedPortions,
  buildArchetypePortions,
  resolveCuratedClinicalValues,
  resolveYieldMetadata,
  resolveStructuredAllergens,
  classifyFoodArchetype,
  getCuratedMenaDishes
} from '../nutrition-portion-archetypes.mjs';

function loadJson(relPath) {
  return JSON.parse(fs.readFileSync(path.join(DIST_ROOT, relPath), 'utf8'));
}

function resolveServingUnitKey(portion, isLiquid = false) {
  const key = String(portion?.unit_key || '').trim();
  if (key) return key;
  return isLiquid ? 'cup' : 'serving';
}

function resolvePrimaryLegacyCategory(f) {
  if (f.beverage) return 'beverages';
  if (Array.isArray(f.consumer_categories) && f.consumer_categories.length) {
    return String(f.consumer_categories[0]);
  }
  const firstCat = Array.isArray(f.categories) && f.categories.length ? f.categories[0] : null;
  return String(firstCat || 'general');
}

function buildSynonymLookup() {
  const exactMap = new Map();
  const singleWordMap = new Map();
  const addLink = (map, term, syn) => {
    const k = normalizeAr(term);
    const v = normalizeAr(syn);
    if (!k || !v || k === v) return;
    if (!map.has(k)) map.set(k, new Set());
    map.get(k).add(v);
  };
  for (const [key, syns] of Object.entries(EGYPTIAN_SYNONYMS || {})) {
    const group = [key, ...(Array.isArray(syns) ? syns : [])];
    for (const a of group) {
      for (const b of group) {
        addLink(exactMap, a, b);
        if (!normalizeAr(a).includes(' ')) {
          addLink(singleWordMap, a, b);
        }
      }
    }
  }
  return { exactMap, singleWordMap };
}

function resolveFoodAliases(displayAr, displayEn, rawAliases, synonymLookup) {
  const out = new Set();
  const baseTerms = [
    ...(Array.isArray(rawAliases) ? rawAliases : []),
    displayAr,
    displayEn
  ].map(s => String(s || '').trim()).filter(Boolean);
  for (const raw of (Array.isArray(rawAliases) ? rawAliases : [])) {
    const cleaned = String(raw || '').trim();
    if (cleaned && cleaned !== displayAr && cleaned !== displayEn) out.add(cleaned);
  }
  for (const term of baseTerms) {
    const norm = normalizeAr(term);
    if (!norm) continue;
    const exactHits = synonymLookup.exactMap.get(norm);
    if (exactHits) {
      for (const syn of exactHits) out.add(syn);
    }
    const words = norm.split(' ').filter(Boolean);
    for (const w of words) {
      const wordHits = synonymLookup.singleWordMap.get(w);
      if (wordHits) {
        for (const syn of wordHits) {
          if (!syn.includes(' ')) out.add(syn);
        }
      }
    }
  }
  return [...out].join(' | ');
}

function resolveCuratedCategoriesText(entry) {
  const cats = new Set([entry.category].filter(Boolean).map(c => String(c).trim().toLowerCase()));
  if (entry.beverage) cats.add('beverages');
  if ((entry.meal_slots || []).includes('breakfast') && !entry.beverage) cats.add('breakfast');
  if (entry.role === 'protein') cats.add('protein');
  if (entry.role === 'carb') cats.add('carbs');
  if (entry.role === 'veg_side') cats.add('vegetables');
  if (entry.role === 'one_pot_dish') cats.add(entry.category === 'desserts' ? 'desserts' : 'dishes');
  return [...cats].filter(Boolean).join(' ');
}

function resolveIndexCategoriesText(f, planIng) {
  const cats = new Set([
    resolvePrimaryLegacyCategory(f),
    ...(Array.isArray(f.categories) ? f.categories : []),
    ...(Array.isArray(f.consumer_categories) ? f.consumer_categories : [])
  ].filter(Boolean).map(c => String(c).trim().toLowerCase()));
  if (f.beverage) cats.add('beverages');
  if (planIng?.role === 'protein') cats.add('protein');
  if (planIng?.role === 'carb') cats.add('carbs');
  if (planIng?.role === 'veg') cats.add('vegetables');
  if (planIng?.role === 'fruit') cats.add('fruits');
  if (planIng?.role === 'dairy') cats.add('breakfast');
  if (planIng?.role === 'fat') cats.add('fats');
  return [...cats].filter(Boolean).join(' ');
}

function main() {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  const rawDbPath = path.join(OUTPUT_DIR, 'catalog-v4.sqlite');
  const gzPath = path.join(OUTPUT_DIR, BUNDLE_FILENAME);
  if (fs.existsSync(rawDbPath)) fs.unlinkSync(rawDbPath);

  const foodsIndex = loadJson('data/index.json');
  const foodsMeta = loadJson('data/meta.json');
  const egyptianCurated = loadJson('data/egyptian-curated-catalog.json');
  const planningLibrary = loadJson('data/planning-library.json');
  const planningByFoodId = new Map();
  for (const ing of Object.values(planningLibrary.ingredients || {})) {
    if (ing.food_id) planningByFoodId.set(ing.food_id, ing);
  }
  const synonymLookup = buildSynonymLookup();
  const muscleCatalog = enrichMuscleCatalog();
  const regions = muscleCatalog.regions || [];

  const db = new DatabaseSync(rawDbPath);
  db.exec(`
    PRAGMA journal_mode = OFF;
    PRAGMA synchronous = OFF;
    PRAGMA page_size = 4096;

    CREATE TABLE catalog_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE muscle_regions (
      id TEXT PRIMARY KEY,
      name_en TEXT NOT NULL,
      name_ar TEXT NOT NULL,
      body_side TEXT NOT NULL,
      description_en TEXT NOT NULL,
      description_ar TEXT NOT NULL,
      exercise_count INTEGER NOT NULL
    );

    CREATE TABLE exercises (
      rowid INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT UNIQUE NOT NULL,
      slug TEXT NOT NULL,
      name_en TEXT NOT NULL,
      name_ar TEXT NOT NULL,
      aliases TEXT NOT NULL,
      tags TEXT NOT NULL,
      modality TEXT NOT NULL,
      pattern TEXT NOT NULL,
      difficulty TEXT NOT NULL,
      tracking TEXT NOT NULL,
      load_mode TEXT NOT NULL,
      laterality TEXT NOT NULL,
      mechanic TEXT NOT NULL,
      implements_needed INTEGER,
      primary_regions_json TEXT NOT NULL,
      all_regions_json TEXT NOT NULL,
      muscles_json TEXT NOT NULL,
      equipment_json TEXT NOT NULL,
      equipment_text TEXT NOT NULL,
      muscles_text TEXT NOT NULL,
      short_description_en TEXT,
      short_description_ar TEXT,
      benefits_en_json TEXT NOT NULL,
      benefits_ar_json TEXT NOT NULL,
      use_cases_json TEXT NOT NULL,
      instructions_en_json TEXT NOT NULL,
      instructions_ar_json TEXT NOT NULL,
      common_mistakes_en_json TEXT NOT NULL,
      common_mistakes_ar_json TEXT NOT NULL,
      coaching_cues_json TEXT NOT NULL,
      safe_for_injuries_json TEXT NOT NULL,
      media_url TEXT NOT NULL,
      thumbnail_url TEXT NOT NULL,
      duration_seconds REAL
    );

    CREATE VIRTUAL TABLE exercises_fts USING fts5(
      id UNINDEXED,
      name_en,
      name_ar,
      aliases,
      tags,
      muscles_text,
      equipment_text,
      content='exercises',
      content_rowid='rowid',
      tokenize='unicode61 remove_diacritics 2'
    );

    CREATE TABLE foods (
      rowid INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT UNIQUE NOT NULL,
      name_en TEXT NOT NULL,
      name_ar TEXT NOT NULL,
      aliases TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL,
      categories_text TEXT NOT NULL DEFAULT '',
      regions_json TEXT NOT NULL,
      serving_unit TEXT,
      serving_grams REAL,
      kcal REAL NOT NULL,
      protein REAL NOT NULL,
      carbs REAL NOT NULL,
      fat REAL NOT NULL,
      fiber REAL,
      sodium_mg REAL,
      potassium_mg REAL,
      phosphorus_mg REAL,
      saturated_g REAL,
      sugars_g REAL,
      iron_mg REAL,
      state TEXT NOT NULL DEFAULT 'ready_to_eat',
      archetype TEXT NOT NULL DEFAULT 'general_food',
      cooked_yield_ratio REAL NOT NULL DEFAULT 1.0,
      raw_to_cooked_available INTEGER NOT NULL DEFAULT 0,
      default_portion_id TEXT,
      portions_json TEXT NOT NULL DEFAULT '[]',
      allergens_json TEXT NOT NULL DEFAULT '[]',
      is_recipe INTEGER NOT NULL,
      source TEXT NOT NULL
    );

    CREATE VIRTUAL TABLE foods_fts USING fts5(
      id UNINDEXED,
      name_en,
      name_ar,
      aliases,
      category,
      content='foods',
      content_rowid='rowid',
      tokenize='unicode61 remove_diacritics 2'
    );
  `);

  const insertMeta = db.prepare('INSERT INTO catalog_meta (key, value) VALUES (?, ?)');
  const insertRegion = db.prepare(`
    INSERT INTO muscle_regions (id, name_en, name_ar, body_side, description_en, description_ar, exercise_count)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const insertExercise = db.prepare(`
    INSERT INTO exercises (
      id, slug, name_en, name_ar, aliases, tags, modality, pattern, difficulty,
      tracking, load_mode, laterality, mechanic, implements_needed,
      primary_regions_json, all_regions_json, muscles_json, equipment_json,
      equipment_text, muscles_text,
      short_description_en, short_description_ar,
      benefits_en_json, benefits_ar_json, use_cases_json,
      instructions_en_json, instructions_ar_json,
      common_mistakes_en_json, common_mistakes_ar_json,
      coaching_cues_json, safe_for_injuries_json,
      media_url, thumbnail_url, duration_seconds
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertFood = db.prepare(`
    INSERT INTO foods (
      id, name_en, name_ar, aliases, category, categories_text, regions_json, serving_unit, serving_grams,
      kcal, protein, carbs, fat, fiber,
      sodium_mg, potassium_mg, phosphorus_mg, saturated_g, sugars_g, iron_mg,
      state, archetype, cooked_yield_ratio, raw_to_cooked_available,
      default_portion_id, portions_json, allergens_json,
      is_recipe, source
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  db.exec('BEGIN');
  for (const r of regions) {
    const rid = r.regionId || r.id;
    insertRegion.run(
      rid,
      r.nameEn || rid,
      r.nameAr || rid,
      r.bodySide || 'both',
      r.descriptionEn || '',
      r.descriptionAr || '',
      Number(r.primaryExerciseCount ?? r.exerciseCount ?? 0)
    );
  }

  for (const ex of catalog.exercises) {
    const en = enrichExercise(ex);
    const primRegs = primaryRegions(ex);
    const allRegs = muscleRegions(ex);
    const equipText = (ex.equipment || []).map(e => e.equipment_id).join(' ');
    const musclesText = [...new Set([...allRegs, ...(ex.muscles || []).map(m => m.muscle_id)])].join(' ');
    insertExercise.run(
      ex.id,
      ex.slug,
      ex.name,
      en?.nameAr || ex.name,
      (ex.aliases || []).join(' | '),
      (ex.tags || []).join(' | '),
      ex.modality || 'strength',
      ex.pattern || 'other',
      ex.difficulty || 'intermediate',
      ex.tracking || 'weight_reps',
      ex.loadMode || 'external',
      ex.laterality || 'bilateral',
      ex.mechanic || 'compound',
      ex.implementsNeeded ?? null,
      JSON.stringify(primRegs),
      JSON.stringify(allRegs),
      JSON.stringify(ex.muscles || []),
      JSON.stringify(ex.equipment || []),
      equipText,
      musclesText,
      en?.shortDescriptionEn || ex.description || null,
      en?.shortDescriptionAr || null,
      JSON.stringify(en?.benefitsEn || []),
      JSON.stringify(en?.benefitsAr || []),
      JSON.stringify(ex.useCases || []),
      JSON.stringify(en?.instructionsEn || []),
      JSON.stringify(en?.instructionsAr || []),
      JSON.stringify(en?.commonMistakesEn || []),
      JSON.stringify(en?.commonMistakesAr || []),
      JSON.stringify(en?.coachingCues || null),
      JSON.stringify(ex.safeForInjuries || []),
      en?.mediaUrl || ex.mediaUrl || '',
      en?.thumbnailUrl || ex.thumbnailUrl || '',
      ex.durationSeconds ?? null
    );
  }

  const seenNormNames = new Set();
  let insertedFoodCount = 0;
  let curatedFoodCount = 0;

  // 1. Insert curated Egyptian building blocks & iconic dishes FIRST, followed by T1/T2 Levantine & Gulf clinical dishes.
  const curatedEntries = [
    ...(egyptianCurated.buildingBlocks || []),
    ...(egyptianCurated.iconicDishes || []),
    ...getCuratedMenaDishes()
  ];
  for (const item of curatedEntries) {
    const foodId = String(item.id || '').trim();
    const displayAr = String(item.name_ar || foodId).trim();
    const displayEn = String(item.name_en || displayAr).trim();
    if (!foodId || !displayAr) continue;
    const isMenaDeep = Boolean(item.sourceTitle);
    const cv = isMenaDeep ? (item.values || {}) : resolveCuratedClinicalValues(item);
    const kcal = Number(cv.energy ?? 0);
    const protein = Number(cv.protein ?? 0);
    const carbs = Number(cv.carbs ?? 0);
    const fat = Number(cv.fat ?? 0);
    const fiber = cv.fiber != null ? Number(cv.fiber) : null;
    const portions = buildCuratedPortions(item, isMenaDeep ? (item.regions?.[0] || 'gulf') : 'egypt');
    const defP = portions.find(p => p.isDefault) || portions[0] || null;
    const yieldMeta = resolveYieldMetadata(item);
    const allergens = Array.isArray(item.allergens) ? item.allergens : resolveStructuredAllergens(item);
    const categoriesText = resolveCuratedCategoriesText(item);
    const archetype = classifyFoodArchetype({ ...item, categories: categoriesText.split(' ') });
    const aliasesText = resolveFoodAliases(displayAr, displayEn, item.aliases, synonymLookup);
    insertFood.run(
      foodId,
      displayEn,
      displayAr,
      aliasesText,
      String(item.category || 'general'),
      categoriesText,
      JSON.stringify(Array.isArray(item.regions) && item.regions.length ? item.regions : ['egypt']),
      defP?.unitKey || resolveServingUnitKey(item.default_portion, Boolean(item.beverage)),
      Number(defP?.grams || item.default_portion?.grams || 100),
      Number.isFinite(kcal) ? kcal : 0,
      Number.isFinite(protein) ? protein : 0,
      Number.isFinite(carbs) ? carbs : 0,
      Number.isFinite(fat) ? fat : 0,
      fiber != null && Number.isFinite(fiber) ? fiber : null,
      cv.sodium != null ? Number(cv.sodium) : null,
      cv.potassium != null ? Number(cv.potassium) : null,
      cv.phosphorus != null ? Number(cv.phosphorus) : null,
      cv.saturated != null ? Number(cv.saturated) : null,
      cv.sugars != null ? Number(cv.sugars) : null,
      cv.iron != null ? Number(cv.iron) : null,
      yieldMeta.state,
      archetype,
      yieldMeta.cookedYieldRatio,
      yieldMeta.rawToCookedAvailable ? 1 : 0,
      defP?.id || null,
      JSON.stringify(portions),
      JSON.stringify(allergens),
      item.role === 'one_pot_dish' ? 1 : 0,
      isMenaDeep ? 'curafit-mena-v4' : 'curafit-egypt-v2'
    );
    seenNormNames.add(normalizeAr(displayAr));
    insertedFoodCount++;
    curatedFoodCount++;
  }

  // 2. Insert deduplicated, non-zero reference foods from data/index.json using verified [energy, protein, fat, carbs] order.
  for (const f of foodsIndex) {
    const foodId = String(f.id ?? f.slug ?? '').trim();
    if (!foodId) continue;
    const displayAr = String(f.name_presentation?.display_name || f.name_ar || f.name || foodId).trim();
    const displayEn = String(f.english || f.name_en || f.name_presentation?.source_title || f.name || foodId).trim();
    if (!displayAr || Boolean(f.is_noisy_usda)) continue;
    const normAr = normalizeAr(displayAr);
    if (normAr && seenNormNames.has(normAr)) continue;

    const [rawEnergy, rawProtein, rawFat, rawCarbs] = Array.isArray(f.macros) ? f.macros : [null, null, null, null];
    const nutrients = f.nutrients || f.per100g || {};
    const kcal = Number(rawEnergy ?? nutrients.kcal ?? nutrients.energy ?? f.kcal ?? 0);
    const protein = Number(rawProtein ?? nutrients.protein ?? f.protein ?? 0);
    const fat = Number(rawFat ?? nutrients.fat ?? f.fat ?? 0);
    const carbs = Number(rawCarbs ?? nutrients.carbs ?? nutrients.carbohydrates ?? f.carbs ?? 0);
    if (!f.beverage && (!Number.isFinite(kcal) || kcal <= 0)) continue;

    const planIng = planningByFoodId.get(foodId) || null;
    const aliasesText = resolveFoodAliases(displayAr, displayEn, f.aliases, synonymLookup);
    const categoriesText = resolveIndexCategoriesText(f, planIng);
    const seed = {
      id: foodId,
      key: planIng?.key || foodId,
      planningKey: planIng?.key || null,
      name_en: displayEn,
      categories: categoriesText.split(' '),
      beverage: Boolean(f.beverage),
      kind: f.kind,
      state: f.state
    };
    const portions = buildArchetypePortions(seed, 'egypt');
    const defP = portions.find(p => p.isDefault) || portions[0] || null;
    const yieldMeta = resolveYieldMetadata(seed);
    const allergens = resolveStructuredAllergens(seed);
    const archetype = classifyFoodArchetype(seed);
    const pValues = planIng?.values || {};
    const pEv = planIng?.nutrient_evidence || {};
    const fiberVal = pValues.fiber ?? nutrients.fiber ?? null;
    const sodiumVal = pValues.sodium ?? nutrients.sodium ?? null;
    const satVal = pValues.saturated ?? nutrients.saturated ?? null;
    const sugarsVal = pValues.sugars ?? nutrients.sugars ?? null;
    const potVal = pEv['fdc:1092']?.value ?? null;
    const phosVal = pEv['fdc:1091']?.value ?? null;
    const ironVal = pEv['fdc:1089']?.value ?? null;

    insertFood.run(
      foodId,
      displayEn,
      displayAr,
      aliasesText,
      resolvePrimaryLegacyCategory(f),
      categoriesText,
      JSON.stringify(Array.isArray(f.regions) ? f.regions : []),
      defP?.unitKey || (f.beverage ? 'cup' : 'serving'),
      Number(defP?.grams || 100),
      Number.isFinite(kcal) ? kcal : 0,
      Number.isFinite(protein) ? protein : 0,
      Number.isFinite(carbs) ? carbs : 0,
      Number.isFinite(fat) ? fat : 0,
      fiberVal != null && Number.isFinite(Number(fiberVal)) ? Number(fiberVal) : null,
      sodiumVal != null && Number.isFinite(Number(sodiumVal)) ? Number(sodiumVal) : null,
      potVal != null && Number.isFinite(Number(potVal)) ? Number(potVal) : null,
      phosVal != null && Number.isFinite(Number(phosVal)) ? Number(phosVal) : null,
      satVal != null && Number.isFinite(Number(satVal)) ? Number(satVal) : null,
      sugarsVal != null && Number.isFinite(Number(sugarsVal)) ? Number(sugarsVal) : null,
      ironVal != null && Number.isFinite(Number(ironVal)) ? Number(ironVal) : null,
      yieldMeta.state,
      archetype,
      yieldMeta.cookedYieldRatio,
      yieldMeta.rawToCookedAvailable ? 1 : 0,
      defP?.id || null,
      JSON.stringify(portions),
      JSON.stringify(allergens),
      f.source === 'editorial-estimates' ? 1 : 0,
      String(f.source || 'reference')
    );
    if (normAr) seenNormNames.add(normAr);
    insertedFoodCount++;
  }

  // Populate FTS5 virtual tables from content tables
  db.exec(`
    INSERT INTO exercises_fts(exercises_fts) VALUES('rebuild');
    INSERT INTO foods_fts(foods_fts) VALUES('rebuild');
  `);

  const metaEntries = {
    schemaVersion: '3',
    catalogVersion: catalog.manifest.version,
    foodCatalogVersion: `${String(foodsMeta.version || '0.6.0-data.5')}+mena-v4`,
    exerciseCount: String(catalog.exercises.length),
    foodCount: String(insertedFoodCount),
    curatedEgyptianFoodCount: String(curatedFoodCount),
    regionCount: String(regions.length),
    mediaBaseUrl: String(catalog.manifest.mediaBaseUrl || 'https://pub-2c247a5ddc9243d291db0b2dfa9d79c9.r2.dev'),
    builtAt: new Date().toISOString()
  };
  for (const [k, v] of Object.entries(metaEntries)) {
    insertMeta.run(k, v);
  }
  db.exec('COMMIT');

  // Verify FTS5, colloquial alias, multi-category & macro integrity before closing
  const sampleEn = db.prepare("SELECT count(*) AS c FROM exercises_fts WHERE exercises_fts MATCH 'bench'").get();
  const sampleAr = db.prepare("SELECT count(*) AS c FROM exercises_fts WHERE exercises_fts MATCH 'صدر'").get();
  const sampleFoodAr = db.prepare("SELECT count(*) AS c FROM foods_fts WHERE foods_fts MATCH 'فول'").get();
  const sampleAliasAr = db.prepare("SELECT count(*) AS c FROM foods_fts WHERE foods_fts MATCH 'طعميه'").get();
  const sampleMultiCat = db.prepare("SELECT count(*) AS c FROM foods WHERE id = 'eg_bb_foul_medames_plain' AND (' ' || lower(categories_text) || ' ') LIKE '% protein %'").get();
  const zeroNonBev = db.prepare("SELECT count(*) AS c FROM foods WHERE kcal <= 0 AND category != 'beverages'").get();
  const topFive = db.prepare("SELECT id, name_ar, category, categories_text, serving_unit, serving_grams, kcal, protein FROM foods ORDER BY rowid ASC LIMIT 5").all();
  db.exec('VACUUM');
  db.close();

  const rawBuf = fs.readFileSync(rawDbPath);
  const gzBuf = zlib.gzipSync(rawBuf, { level: 9 });
  fs.writeFileSync(gzPath, gzBuf);

  const sha256 = crypto.createHash('sha256').update(gzBuf).digest('hex');
  const rawSha256 = crypto.createHash('sha256').update(rawBuf).digest('hex');

  const manifest = {
    bundleFilename: BUNDLE_FILENAME,
    bundlePath: gzPath,
    rawSizeBytes: rawBuf.length,
    gzipSizeBytes: gzBuf.length,
    sha256,
    rawSha256,
    counts: {
      regions: regions.length,
      exercises: catalog.exercises.length,
      foods: insertedFoodCount,
      curatedEgyptianFoods: curatedFoodCount
    },
    ftsSmokeCheck: {
      exerciseEnBenchHits: sampleEn.c,
      exerciseArChestHits: sampleAr.c,
      foodArFoulHits: sampleFoodAr.c,
      foodAliasTaameyaHits: sampleAliasAr.c,
      foulInProteinCategory: sampleMultiCat.c,
      zeroKcalNonBeverages: zeroNonBev.c,
      topFiveFoods: topFive
    },
    catalogVersion: catalog.manifest.version,
    foodCatalogVersion: `${String(foodsMeta.version || '0.6.0-data.5')}+mena-v4`
  };
  fs.writeFileSync(path.join(OUTPUT_DIR, 'catalog-bundle-manifest.json'), JSON.stringify(manifest, null, 2));
  console.log(JSON.stringify(manifest, null, 2));
}

main();
