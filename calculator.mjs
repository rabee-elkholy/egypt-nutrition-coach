// Portable dependency-free calculator: exact decimal-scaled BigInt & rational arithmetic, 12-place output.
// ES2020 BigInt required. Null values/factors propagate. Units are caller-provided
// nutrient IDs from the SQLite nutrients table, never inferred from display names.
const POW10 = Array.from({ length: 33 }, (_, i) => 10n ** BigInt(i));
const pow10 = (n) => (n < POW10.length ? POW10[n] : 10n ** BigInt(n));
const DEC_RE = /^\d+(?:\.\d+)?$/;

function dec(x) {
  const s = typeof x === 'string' ? x : String(x);
  if (!DEC_RE.test(s)) throw Error('Expected finite nonnegative decimal string');
  const dot = s.indexOf('.');
  if (dot === -1) return [BigInt(s), 0];
  return [BigInt(s.slice(0, dot) + s.slice(dot + 1)), s.length - dot - 1];
}

function addDec(a, sa, b, sb) {
  if (a === 0n) return [b, sb];
  if (b === 0n) return [a, sa];
  if (sa === sb) return [a + b, sa];
  if (sa > sb) return [a + b * pow10(sa - sb), sa];
  return [a * pow10(sb - sa) + b, sb];
}

function formatScaledInt(q, places) {
  if (q === 0n) return '0';
  if (places === 0) return String(q);
  const s = String(q);
  if (s.length <= places) {
    const frac = ('0'.repeat(places - s.length) + s).replace(/0+$/, '');
    return frac ? `0.${frac}` : '0';
  }
  const split = s.length - places;
  const intPart = s.slice(0, split);
  const frac = s.slice(split).replace(/0+$/, '');
  return frac ? `${intPart}.${frac}` : intPart;
}

function fmtDec(a, sa, places = 12) {
  if (a === 0n) return '0';
  if (sa <= places) return formatScaledInt(a, sa);
  const d = pow10(sa - places);
  let q = a / d;
  const r = a % d;
  // Round half-even, matching Decimal's default rounding mode.
  const r2 = r << 1n;
  if (r2 > d || (r2 === d && (q & 1n) === 1n)) q++;
  return formatScaledInt(q, places);
}

function fmtRational(num, den, places = 12) {
  if (den === 0n) throw Error('Zero denominator');
  if (num === 0n) return '0';
  const scaled = num * pow10(places);
  let q = scaled / den;
  const r = scaled % den;
  // Round half-even, matching Decimal's default rounding mode.
  const r2 = r << 1n;
  if (r2 > den || (r2 === den && (q & 1n) === 1n)) q++;
  return formatScaledInt(q, places);
}

function fmtDivDec(a, sa, b, sb, places = 12) {
  if (b === 0n) throw Error('Zero denominator');
  if (a === 0n) return '0';
  if (sb >= sa) return fmtRational(a * pow10(sb - sa), b, places);
  return fmtRational(a, b * pow10(sa - sb), places);
}

export function aggregate(items, nutrientIds, finalWeight = null) {
  if (!items.length) throw Error('Ingredients required');
  const weights = items.map((i) => {
    const w = dec(i.grams);
    if (w[0] === 0n) throw Error('Positive weight required');
    return w;
  });
  let wNum = 0n;
  let wScale = 0;
  for (let i = 0; i < weights.length; i++) {
    [wNum, wScale] = addDec(wNum, wScale, weights[i][0], weights[i][1]);
  }
  const final = finalWeight === null ? [wNum, wScale] : dec(finalWeight);
  if (final[0] === 0n) throw Error('Positive final weight required');
  const nutrients = {};
  for (let ni = 0; ni < nutrientIds.length; ni++) {
    const n = nutrientIds[ni];
    let totNum = 0n;
    let totScale = 0;
    let knownNum = 0n;
    let knownScale = 0;
    let missing = false;
    for (let index = 0; index < items.length; index++) {
      const item = items[index];
      const v = item.values[n];
      const f = item.factors?.[n];
      if (v === null || v === undefined || f === null || f === undefined) {
        missing = true;
        continue;
      }
      const wi = weights[index];
      let termNum;
      let termScale;
      if (f === '1' || f === 1) {
        const [vNum, vScale] = dec(v);
        termNum = vNum * wi[0];
        termScale = vScale + wi[1] + 2;
      } else {
        const [fNum, fScale] = dec(f);
        if (fNum > pow10(fScale)) throw Error('Retention factor above one');
        const [vNum, vScale] = dec(v);
        termNum = vNum * wi[0] * fNum;
        termScale = vScale + wi[1] + 2 + fScale;
      }
      if (!missing) {
        [totNum, totScale] = addDec(totNum, totScale, termNum, termScale);
      }
      [knownNum, knownScale] = addDec(knownNum, knownScale, wi[0], wi[1]);
    }
    let per100g = null;
    if (!missing) {
      if (totNum === 0n) {
        per100g = '0';
      } else if (totScale >= 2) {
        per100g = fmtDivDec(totNum, totScale - 2, final[0], final[1], 12);
      } else {
        per100g = fmtDivDec(totNum * pow10(2 - totScale), 0, final[0], final[1], 12);
      }
    }
    nutrients[n] = {
      total: missing ? null : fmtDec(totNum, totScale, 12),
      per_100g: per100g,
      coverage_by_input_weight: fmtDivDec(knownNum, knownScale, wNum, wScale, 12)
    };
  }
  return {
    input_weight_g: fmtDec(wNum, wScale, 12),
    final_weight_g: fmtDec(final[0], final[1], 12),
    yield_ratio: fmtDivDec(final[0], final[1], wNum, wScale, 12),
    nutrients
  };
}

// Reference count only. Unknown mass cannot be normalized to 100 grams.
export function referenceTotals(items, nutrientIds) {
  if (!items.length) throw Error('Food items required');
  const scales = items.map((i) => {
    if (i.scale === '1' || i.scale === 1) return [1n, 0];
    const n = dec(i.scale);
    if (n[0] === 0n) throw Error('Positive quantity required');
    return n;
  });
  const countBig = BigInt(items.length);
  const nutrients = {};
  for (let ni = 0; ni < nutrientIds.length; ni++) {
    const n = nutrientIds[ni];
    let totNum = 0n;
    let totScale = 0;
    let known = 0;
    for (let k = 0; k < items.length; k++) {
      const v = items[k].values[n];
      if (v === null || v === undefined) continue;
      const [vNum, vScale] = dec(v);
      const sc = scales[k];
      if (sc[0] === 1n && sc[1] === 0) {
        [totNum, totScale] = addDec(totNum, totScale, vNum, vScale);
      } else {
        [totNum, totScale] = addDec(totNum, totScale, vNum * sc[0], vScale + sc[1]);
      }
      known++;
    }
    nutrients[n] = {
      total: known === items.length ? fmtDec(totNum, totScale, 12) : null,
      per_100g: null,
      coverage_by_item_count: fmtRational(BigInt(known), countBig, 12)
    };
  }
  return { input_weight_g: null, final_weight_g: null, yield_ratio: null, nutrients };
}

// Approximate model quantities; exact source arithmetic does not validate the recipe.
export function estimateTotals(model, count = '1', weights = {}) {
  const servings = dec(model.servings);
  const scale = dec(count);
  if (servings[0] === 0n || scale[0] === 0n || scale[0] > 1000n * pow10(scale[1])) {
    throw Error('Invalid modeled portion count');
  }
  const keys = new Set(model.ingredients.map((i) => i.key));
  if (keys.size !== model.ingredients.length || Object.keys(weights).some((k) => !keys.has(k))) {
    throw Error('Unknown or duplicate ingredient');
  }
  const quantities = model.ingredients.map((i) => {
    const w = dec(weights[i.key] ?? i.grams);
    if (w[0] > 100000n * pow10(w[1])) throw Error('Ingredient grams exceed limit');
    return w;
  });
  const nutrients = {};
  for (const nid of ['fdc:1008', 'fdc:1003', 'fdc:1004', 'fdc:1005', 'fdc:1079', 'fdc:2000', 'fdc:1258', 'fdc:1253', 'fdc:1093']) {
    let totNum = 0n;
    let totScale = 0;
    let missing = false;
    for (let k = 0; k < model.ingredients.length; k++) {
      const qk = quantities[k];
      if (qk[0] === 0n) continue;
      const v = model.ingredients[k].values_per_100g[nid];
      if (v === null || v === undefined) {
        missing = true;
        continue;
      }
      const [vNum, vScale] = dec(v);
      if (!missing) {
        [totNum, totScale] = addDec(totNum, totScale, vNum * qk[0], vScale + qk[1] + 2);
      }
    }
    nutrients[nid] = missing
      ? null
      : fmtDivDec(totNum * scale[0], totScale + scale[1], servings[0], servings[1], 8);
  }
  const fixed8 = (a, sa) => {
    const [intPart, frac = ''] = fmtDivDec(a * scale[0], sa + scale[1], servings[0], servings[1], 8).split('.');
    return intPart + '.' + frac.padEnd(8, '0');
  };
  const ingredientQuantities = model.ingredients.map((i, k) => ({
    key: i.key,
    name_ar: i.name_ar,
    state: i.state,
    batch_grams: String(weights[i.key] ?? i.grams),
    allocated_grams: fixed8(quantities[k][0], quantities[k][1])
  }));
  let massNum = 0n;
  let massScale = 0;
  for (let k = 0; k < quantities.length; k++) {
    [massNum, massScale] = addDec(massNum, massScale, quantities[k][0], quantities[k][1]);
  }
  const quantity_basis = {
    type: 'ingredient_formulation',
    multiplier: String(count),
    batch_divisor: String(model.servings),
    ingredients: ingredientQuantities,
    input_mass_g: fixed8(massNum, massScale),
    input_mass_is_cooked_mass: false,
    cooked_mass_g: null,
    volume_ml: null,
    household_serving_available: false,
    quantity_rounding: 'Display only: 8dp half even; exact quantity = batch_grams * multiplier / batch_divisor'
  };
  return {
    quality: 'calculated_estimate',
    approval: 'not_reference_approved',
    basis: 'modeled_portion',
    count: String(count),
    label: model.estimate_type === 'reference_proxy' ? 'مقادير المرجع البديل المحددة' : 'مقادير الوصفة المحددة',
    quantity_basis,
    grams_available: false,
    final_weight_g: null,
    per_100g: null,
    per_100ml: null,
    nutrients
  };
}
