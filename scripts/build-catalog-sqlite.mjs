#!/usr/bin/env node
/**
 * Versioned Offline SQLite + FTS5 Reference Catalog Packager (KAN-127)
 *
 * Packages CuraFit's complete bilingual food catalog (3,291 foods & recipes),
 * 100%-video-backed MoveKit exercise catalog (588 exercises), and 14-region
 * 2D anatomy metadata into a compact gzipped SQLite FTS5 database
 * (`catalog-v1.sqlite.gz`) for Cloudflare R2 public CDN distribution.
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
const BUNDLE_FILENAME = 'catalog-v2.sqlite.gz';
const NOISY_USDA_RE = /طري سيرفي|مضاف إليه محلول|من نيوزيلندا|محضر بالماء من مسحوق/u;

import { enrichExercise, enrichMuscleCatalog } from '../server/workouts-insights.mjs';
import { catalog, primaryRegions, muscleRegions } from '../server/workouts.mjs';
import { normalize as normalizeAr } from '../core.mjs';

function loadJson(relPath) {
  return JSON.parse(fs.readFileSync(path.join(DIST_ROOT, relPath), 'utf8'));
}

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
  return isLiquid ? 'cup' : 'serving';
}

function inferLegacyCategory(f) {
  if (f.beverage) return 'beverages';
  const name = `${f.name || ''} ${f.english || ''}`.toLowerCase();
  if (/كشري|محشي|ملوخية|مسقعة|فتة|طاجن|بشاميل|حواوشي|شاورما|فطير|koshary|mahshi|molokhia/.test(name)) return 'dishes';
  if (/فول|طعمية|فلافل|بيض|جبنة|جبن|زبادي|لبن|شوفان|egg|cheese|yogurt|fava|oat/.test(name)) return 'breakfast';
  if (/فراخ|دجاج|لحم|لحمة|سمك|تونة|جمبري|كبدة|كفتة|رومي|سلمون|chicken|beef|fish|tuna|shrimp|turkey|salmon/.test(name)) return 'protein';
  if (/رز|أرز|مكرونة|عيش|خبز|توست|بطاطس|بطاطا|فريك|rice|pasta|bread|potato/.test(name)) return 'carbs';
  if (/تفاح|موز|برتقال|مانجو|جوافة|فراولة|بطيخ|عنب|تمر|بلح|تين|apple|banana|orange|mango|guava|dates/.test(name)) return 'fruits';
  if (/خيار|طماطم|خس|جرجير|سبانخ|كوسة|بامية|ملوخية|بروكلي|جزر|فلفل|cucumber|tomato|lettuce|spinach|okra|broccoli/.test(name)) return 'vegetables';
  if (/مكسرات|لوز|فول سوداني|فشار|ترمس|شوكولاتة|بسكويت|كنافة|بسبوسة|nuts|snack|chocolate|ice cream|آيس/.test(name)) return 'snacks';
  const firstCat = Array.isArray(f.categories) && f.categories.length ? f.categories[0] : null;
  return String(firstCat || 'general');
}

function main() {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  const rawDbPath = path.join(OUTPUT_DIR, 'catalog-v2.sqlite');
  const gzPath = path.join(OUTPUT_DIR, BUNDLE_FILENAME);
  if (fs.existsSync(rawDbPath)) fs.unlinkSync(rawDbPath);

  const foodsIndex = loadJson('data/index.json');
  const foodsMeta = loadJson('data/meta.json');
  const egyptianCurated = loadJson('data/egyptian-curated-catalog.json');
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
      category TEXT NOT NULL,
      regions_json TEXT NOT NULL,
      serving_unit TEXT,
      serving_grams REAL,
      kcal REAL NOT NULL,
      protein REAL NOT NULL,
      carbs REAL NOT NULL,
      fat REAL NOT NULL,
      fiber REAL,
      is_recipe INTEGER NOT NULL,
      source TEXT NOT NULL
    );

    CREATE VIRTUAL TABLE foods_fts USING fts5(
      id UNINDEXED,
      name_en,
      name_ar,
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
      id, name_en, name_ar, category, regions_json, serving_unit, serving_grams,
      kcal, protein, carbs, fat, fiber, is_recipe, source
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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

  // 1. Insert curated Egyptian building blocks & iconic dishes FIRST so rowid 1..267 lead browse & search.
  const curatedEntries = [
    ...(egyptianCurated.buildingBlocks || []),
    ...(egyptianCurated.iconicDishes || [])
  ];
  for (const item of curatedEntries) {
    const foodId = String(item.id || '').trim();
    const displayAr = String(item.name_ar || foodId).trim();
    const displayEn = String(item.name_en || displayAr).trim();
    if (!foodId || !displayAr) continue;
    const v = item.values || {};
    const kcal = Number(v.energy ?? 0);
    const protein = Number(v.protein ?? 0);
    const carbs = Number(v.carbs ?? 0);
    const fat = Number(v.fat ?? 0);
    const fiber = v.fiber != null ? Number(v.fiber) : null;
    insertFood.run(
      foodId,
      displayEn,
      displayAr,
      String(item.category || 'general'),
      JSON.stringify(['egypt']),
      normalizeServingUnitKey(item.default_portion?.label_ar, Boolean(item.beverage)),
      Number(item.default_portion?.grams || 100),
      Number.isFinite(kcal) ? kcal : 0,
      Number.isFinite(protein) ? protein : 0,
      Number.isFinite(carbs) ? carbs : 0,
      Number.isFinite(fat) ? fat : 0,
      fiber != null && Number.isFinite(fiber) ? fiber : null,
      0,
      'curafit-egypt-v2'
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
    if (!displayAr || NOISY_USDA_RE.test(displayAr)) continue;
    const normAr = normalizeAr(displayAr);
    if (normAr && seenNormNames.has(normAr)) continue;

    const [rawEnergy, rawProtein, rawFat, rawCarbs] = Array.isArray(f.macros) ? f.macros : [null, null, null, null];
    const nutrients = f.nutrients || f.per100g || {};
    const kcal = Number(rawEnergy ?? nutrients.kcal ?? nutrients.energy ?? f.kcal ?? 0);
    const protein = Number(rawProtein ?? nutrients.protein ?? f.protein ?? 0);
    const fat = Number(rawFat ?? nutrients.fat ?? f.fat ?? 0);
    const carbs = Number(rawCarbs ?? nutrients.carbs ?? nutrients.carbohydrates ?? f.carbs ?? 0);
    if (!f.beverage && (!Number.isFinite(kcal) || kcal <= 0)) continue;

    insertFood.run(
      foodId,
      displayEn,
      displayAr,
      inferLegacyCategory(f),
      JSON.stringify(Array.isArray(f.regions) ? f.regions : []),
      f.beverage ? 'ml' : 'g',
      100,
      Number.isFinite(kcal) ? kcal : 0,
      Number.isFinite(protein) ? protein : 0,
      Number.isFinite(carbs) ? carbs : 0,
      Number.isFinite(fat) ? fat : 0,
      nutrients.fiber != null && Number.isFinite(Number(nutrients.fiber)) ? Number(nutrients.fiber) : null,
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
    schemaVersion: '2',
    catalogVersion: catalog.manifest.version,
    foodCatalogVersion: `${String(foodsMeta.version || '0.6.0-data.5')}+egypt-v2`,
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

  // Verify FTS5 & macro integrity before closing
  const sampleEn = db.prepare("SELECT count(*) AS c FROM exercises_fts WHERE exercises_fts MATCH 'bench'").get();
  const sampleAr = db.prepare("SELECT count(*) AS c FROM exercises_fts WHERE exercises_fts MATCH 'صدر'").get();
  const sampleFoodAr = db.prepare("SELECT count(*) AS c FROM foods_fts WHERE foods_fts MATCH 'فول'").get();
  const zeroNonBev = db.prepare("SELECT count(*) AS c FROM foods WHERE kcal <= 0 AND category != 'beverages'").get();
  const topFive = db.prepare("SELECT id, name_ar, category, serving_unit, serving_grams, kcal, protein FROM foods ORDER BY rowid ASC LIMIT 5").all();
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
      zeroKcalNonBeverages: zeroNonBev.c,
      topFiveFoods: topFive
    },
    catalogVersion: catalog.manifest.version,
    foodCatalogVersion: `${String(foodsMeta.version || '0.6.0-data.5')}+egypt-v2`
  };
  fs.writeFileSync(path.join(OUTPUT_DIR, 'catalog-bundle-manifest.json'), JSON.stringify(manifest, null, 2));
  console.log(JSON.stringify(manifest, null, 2));
}

main();
