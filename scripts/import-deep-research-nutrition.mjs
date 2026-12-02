#!/usr/bin/env node
/**
 * Merges external Deep Research JSON nutrition/portion/yield overrides into
 * `data/deep-research-regional-overrides.json` for Catalog v4 (`KAN-130`).
 *
 * Usage:
 *   node scripts/import-deep-research-nutrition.mjs <path-to-deep-research.json>
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TARGET_PATH = path.join(ROOT, 'data', 'deep-research-regional-overrides.json');
const inputPath = process.argv[2];

if (!inputPath) {
  console.error('Usage: node scripts/import-deep-research-nutrition.mjs <path-to-deep-research.json>');
  process.exit(1);
}

const current = JSON.parse(fs.readFileSync(TARGET_PATH, 'utf8'));
const incoming = JSON.parse(fs.readFileSync(path.resolve(inputPath), 'utf8'));

if (incoming.regionalDialectDefaults && typeof incoming.regionalDialectDefaults === 'object') {
  for (const [reg, defs] of Object.entries(incoming.regionalDialectDefaults)) {
    current.regionalDialectDefaults[reg] = { ...(current.regionalDialectDefaults[reg] || {}), ...defs };
  }
}
if (incoming.bySlug && typeof incoming.bySlug === 'object') {
  current.bySlug = { ...(current.bySlug || {}), ...incoming.bySlug };
}
if (incoming.byId && typeof incoming.byId === 'object') {
  current.byId = { ...(current.byId || {}), ...incoming.byId };
}

fs.writeFileSync(TARGET_PATH, `${JSON.stringify(current, null, 2)}\n`);
console.log(`Merged Deep Research overrides into ${TARGET_PATH} (bySlug=${Object.keys(current.bySlug).length}, byId=${Object.keys(current.byId).length}).`);
