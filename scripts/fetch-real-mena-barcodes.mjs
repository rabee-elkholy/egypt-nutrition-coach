#!/usr/bin/env node
// Fetches real, GS1-checksum-validated MENA supermarket barcodes from OpenFoodFacts API v2
// and generates drizzle/0009_real_mena_barcodes.sql with provenance='openfoodfacts'.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT_SQL = path.join(ROOT, 'drizzle', '0009_real_mena_barcodes.sql');
const SEED_0007 = path.join(ROOT, 'drizzle', '0007_wave2_production.sql');
const JOURNAL = path.join(ROOT, 'drizzle', 'meta', '_journal.json');

const USER_AGENT = 'CuraFit-MENA-Nutrition/1.0 (https://curafit-api.egypt-nutrition-coach.workers.dev)';
const FIELDS = [
  'code',
  'product_name',
  'product_name_en',
  'product_name_ar',
  'brands',
  'countries_tags',
  'serving_size',
  'serving_quantity',
  'unique_scans_n',
  'nutriments'
].join(',');

function isValidGs1(code) {
  if (!/^\d{8,14}$/.test(code)) return false;
  if (![8, 12, 13, 14].includes(code.length)) return false;
  // Reject trivial placeholder runs like 00000000 or 12345678
  if (/^(\d)\1+$/.test(code)) return false;
  const digits = code.split('').map(Number);
  const check = digits.pop();
  let sum = 0;
  for (let i = digits.length - 1, pos = 0; i >= 0; i--, pos++) {
    sum += digits[i] * (pos % 2 === 0 ? 3 : 1);
  }
  const expected = (10 - (sum % 10)) % 10;
  return check === expected;
}

function cleanText(s, maxLen = 140) {
  if (!s || typeof s !== 'string') return null;
  const t = s.replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (t.length < 2) return null;
  if (/^(test|unknown|n\/a|none|null|xxx+|\d+)$/i.test(t)) return null;
  return t.slice(0, maxLen);
}

function hasArabic(s) {
  return /[\u0600-\u06FF]/.test(String(s || ''));
}

function hasLatin(s) {
  return /[A-Za-z]/.test(String(s || ''));
}

function sqlStr(v) {
  if (v === null || v === undefined) return 'NULL';
  return `'${String(v).replace(/'/g, "''")}'`;
}

function num(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function round1(v) {
  return Math.round(v * 10) / 10;
}

function normalizeProduct(p) {
  const code = String(p?.code || '').trim();
  if (!isValidGs1(code)) return null;

  const rawEn = cleanText(p.product_name_en, 150);
  const rawAr = cleanText(p.product_name_ar, 150);
  const rawGeneric = cleanText(p.product_name, 150);

  let nameEn = rawEn || (rawGeneric && hasLatin(rawGeneric) ? rawGeneric : null);
  let nameAr = rawAr || (rawGeneric && hasArabic(rawGeneric) ? rawGeneric : null);
  if (!nameEn && !nameAr) return null;
  if (!nameEn) nameEn = nameAr; // fallback for schema NOT NULL name_en

  const brand = cleanText(String(p.brands || '').split(',')[0], 100);
  const n = p?.nutriments;
  if (!n || typeof n !== 'object') return null;

  let energy = num(n['energy-kcal_100g']);
  if (energy === null) {
    const kj = num(n['energy-kj_100g'] ?? n['energy_100g']);
    if (kj !== null && kj >= 0 && kj <= 4000) energy = kj / 4.184;
  }
  const protein = num(n['proteins_100g']);
  const carbs = num(n['carbohydrates_100g']);
  const fat = num(n['fat_100g']);

  if (energy === null || protein === null || carbs === null || fat === null) return null;
  if (energy < 0 || energy > 900) return null;
  if (protein < 0 || protein > 100 || carbs < 0 || carbs > 100 || fat < 0 || fat > 100) return null;
  if (protein + carbs + fat > 105) return null;

  const atwater = protein * 4 + carbs * 4 + fat * 9;
  if (energy === 0 && (protein > 1 || carbs > 1 || fat > 1)) return null;
  if (energy > 25 && (atwater <= 0 || Math.abs(energy - atwater) > Math.max(50, energy * 0.25))) return null;
  // Require meaningful product name (>= 3 chars unless Arabic)
  if (!hasArabic(nameEn) && nameEn.length < 4) return null;

  const fiberRaw = num(n['fiber_100g']);
  const satRaw = num(n['saturated-fat_100g']);
  const sugarsRaw = num(n['sugars_100g']);
  const sodiumRaw = num(n['sodium_100g']);
  const saltRaw = num(n['salt_100g']);

  const fiber = fiberRaw !== null && fiberRaw >= 0 && fiberRaw <= 100 ? round1(fiberRaw) : null;
  const saturated = satRaw !== null && satRaw >= 0 && satRaw <= fat + 1 && satRaw <= 100 ? round1(satRaw) : null;
  const sugars = sugarsRaw !== null && sugarsRaw >= 0 && sugarsRaw <= carbs + 1 && sugarsRaw <= 100 ? round1(sugarsRaw) : null;
  let sodiumMg = null;
  if (sodiumRaw !== null && sodiumRaw >= 0 && sodiumRaw <= 40) sodiumMg = Math.round(sodiumRaw * 1000);
  else if (saltRaw !== null && saltRaw >= 0 && saltRaw <= 100) sodiumMg = Math.round((saltRaw / 2.5) * 1000);

  const sq = num(p.serving_quantity);
  const servingSizeGrams = sq !== null && sq >= 5 && sq <= 2000 ? Math.round(sq) : 100;
  const servingLabel = cleanText(p.serving_size, 70) || `${servingSizeGrams} g`;

  const valuesPer100g = {
    energy: Math.round(energy),
    protein: round1(protein),
    carbs: round1(carbs),
    fat: round1(fat),
    ...(fiber !== null ? { fiber } : {}),
    ...(saturated !== null ? { saturated } : {}),
    ...(sodiumMg !== null ? { sodium: sodiumMg } : {}),
    ...(sugars !== null ? { sugars } : {})
  };

  return {
    barcode: code,
    nameAr,
    nameEn,
    brand,
    servingSizeGrams,
    servingLabel,
    valuesPer100g,
    scans: Number(p.unique_scans_n || 0),
    countries: Array.isArray(p.countries_tags) ? p.countries_tags : []
  };
}

async function fetchPage(params) {
  const qs = new URLSearchParams({
    fields: FIELDS,
    sort_by: 'unique_scans_n',
    page_size: '100',
    ...params
  });
  const url = `https://world.openfoodfacts.org/api/v2/search?${qs.toString()}`;
  let lastErr = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
        signal: AbortSignal.timeout(25000)
      });
      if (res.ok) {
        const data = await res.json();
        return Array.isArray(data?.products) ? data.products : [];
      }
      lastErr = new Error(`HTTP ${res.status}`);
      if (res.status === 429 || res.status >= 500) {
        await sleep(2200 * attempt);
        continue;
      }
      throw lastErr;
    } catch (err) {
      lastErr = err;
      if (attempt < 3) await sleep(2200 * attempt);
    }
  }
  throw lastErr;
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

async function main() {
  const seed0007Text = fs.existsSync(SEED_0007) ? fs.readFileSync(SEED_0007, 'utf8') : '';
  const existingSeeded = new Set([...seed0007Text.matchAll(/\('(\d{8,14})'/g)].map(m => m[1]));
  console.log(`Loaded ${existingSeeded.size} existing seeded_reference barcodes from 0007.`);

  const queries = [
    // MENA countries by scan popularity
    { label: 'egypt-p1', params: { countries_tags_en: 'egypt', page: '1' } },
    { label: 'egypt-p2', params: { countries_tags_en: 'egypt', page: '2' } },
    { label: 'egypt-p3', params: { countries_tags_en: 'egypt', page: '3' } },
    { label: 'saudi-p1', params: { countries_tags_en: 'saudi-arabia', page: '1' } },
    { label: 'saudi-p2', params: { countries_tags_en: 'saudi-arabia', page: '2' } },
    { label: 'saudi-p3', params: { countries_tags_en: 'saudi-arabia', page: '3' } },
    { label: 'uae-p1', params: { countries_tags_en: 'united-arab-emirates', page: '1' } },
    { label: 'uae-p2', params: { countries_tags_en: 'united-arab-emirates', page: '2' } },
    { label: 'jordan-p1', params: { countries_tags_en: 'jordan', page: '1' } },
    { label: 'kuwait-p1', params: { countries_tags_en: 'kuwait', page: '1' } },
    { label: 'lebanon-p1', params: { countries_tags_en: 'lebanon', page: '1' } },
    { label: 'qatar-p1', params: { countries_tags_en: 'qatar', page: '1' } },
    { label: 'morocco-p1', params: { countries_tags_en: 'morocco', page: '1' } },
    // Flagship MENA brands
    { label: 'brand-almarai', params: { brands_tags: 'almarai', page: '1' } },
    { label: 'brand-juhayna', params: { brands_tags: 'juhayna', page: '1' } },
    { label: 'brand-nadec', params: { brands_tags: 'nadec', page: '1' } },
    { label: 'brand-domty', params: { brands_tags: 'domty', page: '1' } },
    { label: 'brand-beyti', params: { brands_tags: 'beyti', page: '1' } },
    { label: 'brand-lamar', params: { brands_tags: 'lamar', page: '1' } },
    { label: 'brand-puck', params: { brands_tags: 'puck', page: '1' } },
    { label: 'brand-kiri', params: { brands_tags: 'kiri', page: '1' } },
    { label: 'brand-indomie', params: { brands_tags: 'indomie', page: '1' } },
    { label: 'brand-al-rawabi', params: { brands_tags: 'al-rawabi', page: '1' } },
    { label: 'brand-sadafco', params: { brands_tags: 'sadafco', page: '1' } },
    { label: 'brand-saudia', params: { brands_tags: 'saudia', page: '1' } },
    { label: 'brand-al-ain', params: { brands_tags: 'al-ain', page: '1' } },
  ];

  const byCode = new Map();
  let collisionsWith0007 = 0;

  for (const q of queries) {
    try {
      const products = await fetchPage(q.params);
      let kept = 0;
      for (const raw of products) {
        const rec = normalizeProduct(raw);
        if (!rec) continue;
        if (existingSeeded.has(rec.barcode)) {
          collisionsWith0007++;
          continue; // keep 0007 seeded_reference count >= 600 intact
        }
        const prev = byCode.get(rec.barcode);
        if (!prev) {
          byCode.set(rec.barcode, rec);
          kept++;
        } else {
          // Merge missing Arabic or English name if newer hit has it
          if (!prev.nameAr && rec.nameAr) prev.nameAr = rec.nameAr;
          if ((!hasLatin(prev.nameEn) && hasLatin(rec.nameEn))) prev.nameEn = rec.nameEn;
          if (!prev.brand && rec.brand) prev.brand = rec.brand;
        }
      }
      console.log(`  [${q.label}] fetched=${products.length} kept_new=${kept} total=${byCode.size}`);
    } catch (err) {
      console.warn(`  [${q.label}] WARN: ${err.message}`);
    }
    await sleep(1600);
  }

  // Sort by GS1 MENA prefix preference (622 Egypt, 628 KSA, 629 UAE, 625 Jordan, 627 Kuwait, 528 Lebanon, 611 Morocco) then scan count desc
  const menaPrefixScore = code => {
    if (code.startsWith('622')) return 100; // Egypt
    if (code.startsWith('628')) return 95;  // Saudi Arabia
    if (code.startsWith('629')) return 90;  // UAE
    if (code.startsWith('625') || code.startsWith('627') || code.startsWith('528') || code.startsWith('608') || code.startsWith('630') || code.startsWith('611')) return 85;
    return 50; // Global SKUs physically scanned in MENA supermarkets
  };

  const sorted = [...byCode.values()]
    .sort((a, b) => (menaPrefixScore(b.barcode) - menaPrefixScore(a.barcode)) || (b.scans - a.scans) || a.barcode.localeCompare(b.barcode))
    .slice(0, 650);

  if (sorted.length < 150) {
    throw new Error(`Too few real MENA barcodes retrieved (${sorted.length}); aborting SQL generation.`);
  }

  const prefixCounts = {
    egypt_622: sorted.filter(x => x.barcode.startsWith('622')).length,
    ksa_628: sorted.filter(x => x.barcode.startsWith('628')).length,
    uae_629: sorted.filter(x => x.barcode.startsWith('629')).length,
    levant_gulf_maghreb: sorted.filter(x => /^(625|627|528|608|630|611|619|613)/.test(x.barcode)).length,
    mena_sold_global: 0
  };
  prefixCounts.mena_sold_global = sorted.length - prefixCounts.egypt_622 - prefixCounts.ksa_628 - prefixCounts.uae_629 - prefixCounts.levant_gulf_maghreb;

  const createdAt = '2026-11-29T09:30:00.000Z';
  const lines = [
    '-- CuraFit Migration 0009: Real Verified Scanned MENA Supermarket Barcodes (OpenFoodFacts API v2)',
    `-- Total GS1-checksum-verified real products: ${sorted.length}`,
    `-- Breakdown: Egypt (622)=${prefixCounts.egypt_622}, KSA (628)=${prefixCounts.ksa_628}, UAE (629)=${prefixCounts.uae_629}, Levant/Gulf/Maghreb=${prefixCounts.levant_gulf_maghreb}, MENA-Sold Intl=${prefixCounts.mena_sold_global}`,
    '-- Source: https://world.openfoodfacts.org (ODbL) — provenance="openfoodfacts"',
    ''
  ];

  // Emit in clean batches of 25 rows with Drizzle breakpoint markers for fast D1 remote execution
  const BATCH = 25;
  for (let i = 0; i < sorted.length; i += BATCH) {
    const chunk = sorted.slice(i, i + BATCH);
    lines.push('INSERT OR REPLACE INTO `food_barcodes` (`barcode`, `name_ar`, `name_en`, `brand`, `serving_size_grams`, `serving_label`, `values_per_100g_json`, `provenance`, `submitted_by_user_id`, `created_at`) VALUES');
    chunk.forEach((r, idx) => {
      const comma = idx === chunk.length - 1 ? ';' : ',';
      lines.push(
        `  (${sqlStr(r.barcode)}, ${sqlStr(r.nameAr)}, ${sqlStr(r.nameEn)}, ${sqlStr(r.brand)}, ${r.servingSizeGrams}, ${sqlStr(r.servingLabel)}, ${sqlStr(JSON.stringify(r.valuesPer100g))}, 'openfoodfacts', NULL, '${createdAt}')${comma}`
      );
    });
    if (i + BATCH < sorted.length) lines.push('--> statement-breakpoint');
  }
  lines.push('');

  fs.writeFileSync(OUT_SQL, lines.join('\n'), 'utf8');
  console.log(`\nWrote ${OUT_SQL} with ${sorted.length} real GS1-verified MENA barcodes!`);
  console.log('Prefix breakdown:', JSON.stringify(prefixCounts));
  console.log('Collisions skipped with 0007:', collisionsWith0007);
  console.log('Sample rows:');
  for (const s of sorted.slice(0, 8)) {
    console.log(`  ${s.barcode} | ${s.brand || '-'} | ${s.nameEn} | ${s.nameAr || '-'} | ${s.valuesPer100g.energy} kcal`);
  }

  // Register migration in drizzle/meta/_journal.json if not already registered
  const journal = JSON.parse(fs.readFileSync(JOURNAL, 'utf8'));
  if (!journal.entries.some(e => e.tag === '0009_real_mena_barcodes')) {
    journal.entries.push({
      idx: journal.entries.length,
      version: '6',
      when: 1795900000000,
      tag: '0009_real_mena_barcodes',
      breakpoints: true
    });
    fs.writeFileSync(JOURNAL, JSON.stringify(journal, null, 2) + '\n', 'utf8');
    console.log('Registered 0009_real_mena_barcodes in drizzle/meta/_journal.json');
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
