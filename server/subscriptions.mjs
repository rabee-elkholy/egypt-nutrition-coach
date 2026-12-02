// Unified Subscription Entitlements, Atomic Free Quotas, StoreKit 2 & Google Play Billing + Webhooks
// Single source of truth: coaching_subscriptions + coaching_usage_quotas + coaching_trial_tombstones.

import { fetchWithTimeout, getGoogleServiceAccountToken, signEs256Jwt } from './external-crypto.mjs';
import { createApiError, logEvent } from './logger.mjs';
import { isoNow, clockNow } from './clock.mjs';
import { localDate } from '../coaching-shared.mjs';

export const FREE_FEATURES = [
  'core_nutrition',
  'core_workouts',
  'offline_sync',
  'arabic_food_search',
  'pantry_finder',
  'ramadan_fasting',
  'safety_recovery_deload',
  'workout_reschedule',
  'injury_safety_swaps',
  'comeback_protocol',
  'custom_recipes',
  'cardio_tracking',
  'cycle_awareness',
  'zero_guilt_reset',
  'open_workout_session',
  'anatomy_2d_explorer',
  'custom_workout_single_day',
  'custom_meal_builder_preview',
  'custom_meal_single_routine',
  'weekly_plan_renewals',
  'public_challenges',
  'friend_challenges_join',
  'badges_vault_24',
  'private_circles'
];

export const PRO_FEATURES = [
  ...FREE_FEATURES,
  'unlimited_meal_swaps',
  'unlimited_exercise_swaps',
  'unlimited_plan_renewals',
  'custom_recipes_unlimited',
  'pantry_finder_unlimited',
  'seasonal_flex',
  'cycle_gentle_session',
  'weekly_streak_freeze',
  'custom_workout_plan_builder',
  'custom_meal_plan_builder',
  'grocery_list',
  'barcode_scanner',
  'adaptive_calorie_volume',
  'advanced_analytics',
  'progress_photos_cloud',
  'dining_out_concierge',
  'batch_prep_mode',
  'gentle_spread_rebalance',
  'pro_impact_ledger',
  'clinical_summary_pdf',
  'visual_photo_diff_unlimited',
  'friend_challenges_unlimited',
  'travel_session_override',
  'muscle_heatmap',
  'meal_capture_unlimited',
  'specialist_consultation_unlimited'
];

const ACTIVE_SUB_STATUSES = new Set(['active', 'trialing', 'grace_period', 'cancelled_active']);
const KNOWN_SUB_STATUSES = new Set(['active', 'trialing', 'grace_period', 'cancelled_active', 'account_hold', 'paused', 'billing_retry', 'expired']);
export const FREE_LIMITS = {
  weeklyMealSwapsLimit: 2,
  dailyMealSwapsLimit: 2,
  weeklyExerciseSwapsLimit: 1,
  weeklyBarcodeScansLimit: 3,
  barcodeScansDailyLimit: 3,
  dailyBarcodeScansLimit: 3,
  weeklyPantryQueriesLimit: 2,
  customRecipesLimit: 3,
  monthlyStreakFreezesLimit: 1,
  customWorkoutDaysLimit: 1,
  customRoutineMealsLimit: 1,
  mealCaptureLifetimeLimit: 3,
  mealCaptureMonthlyLimit: 3,
  mealCaptureStarterLimit: 3,
  specialistConsultationLifetimeLimit: 5,
  specialistConsultationMonthlyLimit: 5,
  photoDiffStarterLimit: 0,
  activeHostedFriendChallengesLimit: 1,
  // Backward-compatible keys
  aiParsesFreeTotal: 3,
  aiCoachMessagesFreeTotal: 5
};

export const TRIAL_FAIR_USE_LIMITS = Object.freeze({
  meal_capture: { total: 15 },
  specialist_consultation: { total: 20 },
  photo_diff_analysis: { total: 1 }
});

export const PRO_FAIR_USE_LIMITS = Object.freeze({
  meal_capture: { daily: 8, monthly: 150 },
  specialist_consultation: { daily: 20, monthly: 250 },
  photo_diff_analysis: { daily: null, monthly: 4 }
});

function isoWeekKey(dateStr) {
  const d = new Date(`${dateStr}T12:00:00Z`);
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

async function sha256Hex(str) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(str)));
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
}

function resolveAppleBundleId(env) {
  return env?.APPLE_BUNDLE_ID || env?.APPLE_CLIENT_ID || env?.APNS_BUNDLE_ID || 'com.brightideas.curafit';
}

function timingSafeEqualStrings(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length === 0 || b.length === 0) return false;
  const enc = new TextEncoder();
  const aBytes = enc.encode(a);
  const bBytes = enc.encode(b);
  let diff = aBytes.length ^ bBytes.length;
  const maxLen = Math.max(aBytes.length, bBytes.length);
  for (let i = 0; i < maxLen; i++) {
    diff |= (aBytes[i] ?? 0) ^ (bBytes[i] ?? 0);
  }
  return diff === 0;
}

async function buildAppleStoreJwt(env) {
  const now = Math.floor(Date.now() / 1000);
  return signEs256Jwt({
    header: { kid: env.APPLE_KEY_ID, typ: 'JWT' },
    payload: {
      iss: env.APPLE_ISSUER_ID,
      iat: now,
      exp: now + 300,
      aud: 'appstoreconnect-v1',
      bid: resolveAppleBundleId(env)
    },
    privateKeyPem: env.APPLE_PRIVATE_KEY
  });
}

async function fetchAppleTransaction(transactionId, env) {
  const jwt = await buildAppleStoreJwt(env);
  const endpoints = [
    `https://api.storekit.itunes.apple.com/inApps/v1/transactions/${encodeURIComponent(transactionId)}`,
    `https://api.storekit-sandbox.itunes.apple.com/inApps/v1/transactions/${encodeURIComponent(transactionId)}`
  ];
  let sawUpstreamFailure = false;
  for (const url of endpoints) {
    let res;
    try {
      res = await fetchWithTimeout(url, { headers: { Authorization: `Bearer ${jwt}` } });
    } catch {
      sawUpstreamFailure = true;
      continue;
    }
    if (res.ok) {
      const json = await res.json();
      const decoded = parseJwsPayload(json?.signedTransactionInfo);
      if (decoded) return decoded;
    } else if (res.status >= 500 || res.status === 429) {
      sawUpstreamFailure = true;
    }
  }
  if (sawUpstreamFailure) {
    throw createApiError('Subscription verification provider is temporarily unavailable; retry shortly.', 503, {
      code: 'BILLING_VERIFICATION_UNAVAILABLE',
      retryable: true,
      params: { platform: 'apple' }
    });
  }
  throw createApiError('Store subscription receipt could not be verified.', 400, {
    code: 'INVALID_SUBSCRIPTION_RECEIPT',
    params: { platform: 'apple' }
  });
}

async function fetchGoogleSubscriptionV2(purchaseToken, productId, env, shouldAcknowledge = true) {
  const pkg = env.GOOGLE_PLAY_PACKAGE_NAME || 'com.brightideas.curafit';
  const { accessToken } = await getGoogleServiceAccountToken(
    env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON,
    'https://www.googleapis.com/auth/androidpublisher'
  );
  const getUrl = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${encodeURIComponent(pkg)}/purchases/subscriptionsv2/tokens/${encodeURIComponent(purchaseToken)}`;
  let res;
  try {
    res = await fetchWithTimeout(getUrl, { headers: { Authorization: `Bearer ${accessToken}` } });
  } catch {
    throw createApiError('Subscription verification provider is temporarily unavailable; retry shortly.', 503, {
      code: 'BILLING_VERIFICATION_UNAVAILABLE',
      retryable: true,
      params: { platform: 'google' }
    });
  }
  if (!res.ok) {
    if (res.status >= 500 || res.status === 429) {
      throw createApiError('Subscription verification provider is temporarily unavailable; retry shortly.', 503, {
        code: 'BILLING_VERIFICATION_UNAVAILABLE',
        retryable: true,
        params: { platform: 'google' }
      });
    }
    throw createApiError('Store subscription receipt could not be verified.', 400, {
      code: 'INVALID_SUBSCRIPTION_RECEIPT',
      params: { platform: 'google' }
    });
  }
  const sub = await res.json();
  const lineItem = sub?.lineItems?.[0] || {};
  const resolvedProductId = lineItem.productId || productId;
  if (shouldAcknowledge && sub?.acknowledgementState && sub.acknowledgementState !== 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED' && resolvedProductId) {
    const ackUrl = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${encodeURIComponent(pkg)}/purchases/subscriptions/${encodeURIComponent(resolvedProductId)}/tokens/${encodeURIComponent(purchaseToken)}:acknowledge`;
    await fetchWithTimeout(ackUrl, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    }).catch(() => {});
  }
  return sub;
}

export async function getQuotaUsage(db, userId, quotaKey, windowKey) {
  try {
    const row = await db.prepare(
      'SELECT used_count FROM coaching_usage_quotas WHERE user_id=? AND quota_key=? AND window_key=?'
    ).bind(userId, quotaKey, windowKey).first();
    return Number(row?.used_count || 0);
  } catch (e) {
    if (/no such table/i.test(e?.message || '')) return 0;
    throw e;
  }
}

export async function incrementQuotaUsage(db, userId, quotaKey, windowKey) {
  const now = isoNow();
  await db.prepare(
    'INSERT INTO coaching_usage_quotas(user_id,quota_key,window_key,used_count,updated_at) VALUES(?,?,?,1,?) ON CONFLICT(user_id,quota_key,window_key) DO UPDATE SET used_count=used_count+1, updated_at=excluded.updated_at'
  ).bind(userId, quotaKey, windowKey, now).run();
}

async function hasTrialTombstone(db, userId) {
  try {
    const hashes = new Set();
    const userRow = await db.prepare('SELECT email FROM coaching_users WHERE user_id=?').bind(userId).first();
    if (userRow?.email) hashes.add(await sha256Hex(`email:${userRow.email.toLowerCase()}`));
    const oauthRows = await db.prepare('SELECT provider, subject FROM coaching_oauth_identities WHERE user_id=?').bind(userId).all();
    for (const r of oauthRows?.results || []) {
      hashes.add(await sha256Hex(`oauth:${r.provider}:${r.subject}`));
    }
    for (const h of hashes) {
      const hit = await db.prepare('SELECT identity_hash FROM coaching_trial_tombstones WHERE identity_hash=?').bind(h).first();
      if (hit) return true;
    }
    return false;
  } catch (e) {
    if (/no such table/i.test(e?.message || '')) return false;
    throw e;
  }
}

export async function recordTrialTombstones(db, userId) {
  try {
    const subRows = await db.prepare('SELECT provider, external_tx_id, trial_used FROM coaching_subscriptions WHERE user_id=?').bind(userId).all();
    const list = subRows?.results || [];
    if (!list.length) return 0;
    const now = isoNow();
    const stmts = [];
    const userRow = await db.prepare('SELECT email FROM coaching_users WHERE user_id=?').bind(userId).first();
    if (userRow?.email) {
      const h = await sha256Hex(`email:${userRow.email.toLowerCase()}`);
      stmts.push(db.prepare('INSERT OR IGNORE INTO coaching_trial_tombstones(identity_hash,provider,recorded_at) VALUES(?,?,?)').bind(h, list[0].provider, now));
    }
    const oauthRows = await db.prepare('SELECT provider, subject FROM coaching_oauth_identities WHERE user_id=?').bind(userId).all();
    for (const r of oauthRows?.results || []) {
      const h = await sha256Hex(`oauth:${r.provider}:${r.subject}`);
      stmts.push(db.prepare('INSERT OR IGNORE INTO coaching_trial_tombstones(identity_hash,provider,recorded_at) VALUES(?,?,?)').bind(h, r.provider, now));
    }
    for (const sRow of list) {
      const h = await sha256Hex(`tx:${sRow.provider}:${sRow.external_tx_id}`);
      stmts.push(db.prepare('INSERT OR IGNORE INTO coaching_trial_tombstones(identity_hash,provider,recorded_at) VALUES(?,?,?)').bind(h, sRow.provider, now));
    }
    if (stmts.length) await db.batch(stmts);
    return stmts.length;
  } catch (e) {
    if (/no such table/i.test(e?.message || '')) return 0;
    return 0;
  }
}

export async function resolveEntitlements(db, s, userId, todayDate = null, env = null) {
  const tz = s?.profile?.timezone || 'Africa/Cairo';
  const today = todayDate || localDate(clockNow(), tz);
  const weekKey = isoWeekKey(today);

  let sub = null;
  let hasSubRows = false;
  let trialUsedEver = false;
  try {
    const rows = await db.prepare(
      'SELECT * FROM coaching_subscriptions WHERE user_id=? ORDER BY expires_at DESC'
    ).bind(userId).all();
    const list = rows?.results || [];
    hasSubRows = list.length > 0;
    trialUsedEver = list.some(r => Number(r.trial_used) === 1);
    const nowIso = isoNow();
    sub = list.find(r => ACTIVE_SUB_STATUSES.has(r.status) && r.expires_at > nowIso) || list[0] || null;
  } catch (e) {
    if (!/no such table/i.test(e?.message || '')) throw e;
  }

  if (!trialUsedEver) {
    trialUsedEver = await hasTrialTombstone(db, userId);
  }

  const nowIso = isoNow();
  const isProFromSub = Boolean(sub && ACTIVE_SUB_STATUSES.has(sub.status) && sub.expires_at > nowIso);
  // Only fall back to aggregate state when no subscription rows exist in D1 (prevents sticky Pro after downgrade/refund webhooks)
  const isProFromState = !hasSubRows && (s?.entitlements?.tier === 'pro' || s?.entitlements?.tier === 'premium');
  const isPro = isProFromSub || isProFromState;
  const isTrialOrBonus = Boolean(isProFromSub && (sub.status === 'trialing' || sub.provider === 'referral'));
  const fairUseTier = !isPro ? 'free' : (isTrialOrBonus ? 'trial' : 'pro');
  const trialWindowKey = isTrialOrBonus
    ? `trial:${sub.provider || 'store'}:${sub.external_tx_id || String(sub.expires_at || '').slice(0, 10)}`
    : null;

  const monthKey = today.slice(0, 7);
  const [
    mealSwapsUsed,
    exerciseSwapsUsed,
    barcodeScansUsed,
    pantryQueriesUsed,
    streakFreezesMonthUsed,
    mealCaptureLifetimeUsed,
    mealCaptureMonthUsed,
    mealCaptureDayUsed,
    mealCaptureTrialUsed,
    specialistConsultLifetimeUsed,
    specialistConsultMonthUsed,
    specialistConsultDayUsed,
    specialistConsultTrialUsed,
    photoDiffLifetimeUsed,
    photoDiffMonthUsed,
    photoDiffTrialUsed,
    hostedFriendChallengesActive
  ] = await Promise.all([
    getQuotaUsage(db, userId, 'meal_swap', today),
    getQuotaUsage(db, userId, 'exercise_swap', weekKey),
    getQuotaUsage(db, userId, 'barcode_scan', weekKey),
    getQuotaUsage(db, userId, 'pantry_query', weekKey),
    getQuotaUsage(db, userId, 'streak_freeze', monthKey),
    getQuotaUsage(db, userId, 'meal_capture', 'lifetime'),
    getQuotaUsage(db, userId, 'meal_capture', monthKey),
    getQuotaUsage(db, userId, 'meal_capture_daily', today),
    trialWindowKey ? getQuotaUsage(db, userId, 'meal_capture', trialWindowKey) : Promise.resolve(0),
    getQuotaUsage(db, userId, 'specialist_consultation', 'lifetime'),
    getQuotaUsage(db, userId, 'specialist_consultation', monthKey),
    getQuotaUsage(db, userId, 'specialist_consultation_daily', today),
    trialWindowKey ? getQuotaUsage(db, userId, 'specialist_consultation', trialWindowKey) : Promise.resolve(0),
    getQuotaUsage(db, userId, 'photo_diff_analysis', 'lifetime'),
    getQuotaUsage(db, userId, 'photo_diff_analysis', monthKey),
    trialWindowKey ? getQuotaUsage(db, userId, 'photo_diff_analysis', trialWindowKey) : Promise.resolve(0),
    (async () => {
      try {
        const r = await db.prepare(
          "SELECT COUNT(*) AS n FROM friend_challenges WHERE creator_user_id=? AND status='active' AND end_date>=?"
        ).bind(userId, today).first();
        return Number(r?.n || 0);
      } catch {
        return 0;
      }
    })()
  ]);

  let status = 'none';
  if (isProFromSub) {
    status = sub.status;
  } else if (sub) {
    status = ['account_hold', 'paused', 'billing_retry'].includes(sub.status) ? sub.status : 'expired';
  } else if (isProFromState) {
    status = 'active';
  }

  const provider = sub?.provider || null;
  const playPkg = env?.GOOGLE_PLAY_PACKAGE_NAME || 'com.brightideas.curafit';
  const managementUrl = provider === 'apple'
    ? 'https://apps.apple.com/account/subscriptions'
    : provider === 'google'
      ? (sub?.product_id
        ? `https://play.google.com/store/account/subscriptions?sku=${encodeURIComponent(sub.product_id)}&package=${encodeURIComponent(playPkg)}`
        : 'https://play.google.com/store/account/subscriptions')
      : null;

  const customRecipesSaved = Array.isArray(s?.customRecipes) ? s.customRecipes.length : 0;
  const mealCaptureRemaining = isPro ? null : Math.max(0, FREE_LIMITS.mealCaptureLifetimeLimit - mealCaptureLifetimeUsed);
  const specialistConsultRemaining = isPro ? null : Math.max(0, FREE_LIMITS.specialistConsultationLifetimeLimit - specialistConsultLifetimeUsed);
  const barcodeScansRemaining = isPro ? null : Math.max(0, FREE_LIMITS.weeklyBarcodeScansLimit - barcodeScansUsed);
  const mealSwapsRemaining = isPro ? null : Math.max(0, FREE_LIMITS.weeklyMealSwapsLimit - mealSwapsUsed);
  const exerciseSwapsRemaining = isPro ? null : Math.max(0, FREE_LIMITS.weeklyExerciseSwapsLimit - exerciseSwapsUsed);
  const pantryQueriesRemaining = isPro ? null : Math.max(0, FREE_LIMITS.weeklyPantryQueriesLimit - pantryQueriesUsed);
  const customRecipesRemaining = isPro ? null : Math.max(0, FREE_LIMITS.customRecipesLimit - customRecipesSaved);
  const monthlyStreakFreezesRemaining = isPro ? null : Math.max(0, FREE_LIMITS.monthlyStreakFreezesLimit - streakFreezesMonthUsed);
  const photoDiffRemainingFree = isPro ? null : Math.max(0, FREE_LIMITS.photoDiffStarterLimit - photoDiffLifetimeUsed);
  const hostedFriendChallengesRemaining = isPro ? null : Math.max(0, FREE_LIMITS.activeHostedFriendChallengesLimit - hostedFriendChallengesActive);

  const result = {
    tier: isPro ? 'pro' : 'free',
    fairUseTier,
    status,
    provider,
    productId: sub?.product_id || null,
    expiresAt: sub?.expires_at || null,
    autoRenewEnabled: sub ? Number(sub.auto_renew_enabled) === 1 : false,
    trialEligible: !trialUsedEver && !isPro,
    isInGracePeriod: status === 'grace_period',
    isOnHold: status === 'account_hold' || status === 'billing_retry',
    isPaused: status === 'paused',
    managementUrl,
    features: isPro ? PRO_FEATURES : FREE_FEATURES,
    quotas: {
      weeklyBarcodeScansLimit: isPro ? null : FREE_LIMITS.weeklyBarcodeScansLimit,
      weeklyBarcodeScansRemaining: barcodeScansRemaining,
      dailyMealSwapsLimit: isPro ? null : FREE_LIMITS.dailyMealSwapsLimit,
      dailyMealSwapsRemaining: mealSwapsRemaining,
      weeklyMealSwapsLimit: isPro ? null : FREE_LIMITS.weeklyMealSwapsLimit,
      weeklyMealSwapsRemaining: mealSwapsRemaining,
      weeklyPantryQueriesLimit: isPro ? null : FREE_LIMITS.weeklyPantryQueriesLimit,
      weeklyPantryQueriesRemaining: pantryQueriesRemaining,
      customRecipesLimit: isPro ? null : FREE_LIMITS.customRecipesLimit,
      customRecipesSaved,
      customRecipesRemaining,
      monthlyStreakFreezesLimit: isPro ? null : FREE_LIMITS.monthlyStreakFreezesLimit,
      monthlyStreakFreezesRemaining,
      customWorkoutDaysLimit: isPro ? null : FREE_LIMITS.customWorkoutDaysLimit,
      customRoutineMealsLimit: isPro ? null : FREE_LIMITS.customRoutineMealsLimit,
      dailyBarcodeScansLimit: isPro ? null : FREE_LIMITS.weeklyBarcodeScansLimit,
      dailyBarcodeScansRemaining: barcodeScansRemaining,
      barcodeScansDailyLimit: isPro ? null : FREE_LIMITS.weeklyBarcodeScansLimit,
      barcodeScansDailyRemaining: barcodeScansRemaining,
      mealCaptureStarterLimit: isPro ? null : FREE_LIMITS.mealCaptureLifetimeLimit,
      mealCaptureLifetime: isPro
        ? { limit: null, used: mealCaptureLifetimeUsed, remaining: null }
        : { limit: FREE_LIMITS.mealCaptureLifetimeLimit, used: mealCaptureLifetimeUsed, remaining: mealCaptureRemaining },
      mealCaptureMonthly: isPro
        ? (isTrialOrBonus
          ? { limit: null, used: mealCaptureTrialUsed, remaining: null, trialTotalLimit: TRIAL_FAIR_USE_LIMITS.meal_capture.total, trialRemaining: Math.max(0, TRIAL_FAIR_USE_LIMITS.meal_capture.total - mealCaptureTrialUsed), fairUseDailyLimit: PRO_FAIR_USE_LIMITS.meal_capture.daily, fairUseMonthlyLimit: PRO_FAIR_USE_LIMITS.meal_capture.monthly }
          : { limit: null, used: mealCaptureMonthUsed, remaining: null, fairUseDailyLimit: PRO_FAIR_USE_LIMITS.meal_capture.daily, fairUseMonthlyLimit: PRO_FAIR_USE_LIMITS.meal_capture.monthly })
        : { limit: FREE_LIMITS.mealCaptureLifetimeLimit, used: mealCaptureLifetimeUsed, remaining: mealCaptureRemaining },
      specialistConsultationLifetime: isPro
        ? { limit: null, used: specialistConsultLifetimeUsed, remaining: null }
        : { limit: FREE_LIMITS.specialistConsultationLifetimeLimit, used: specialistConsultLifetimeUsed, remaining: specialistConsultRemaining },
      specialistConsultationMonthly: isPro
        ? (isTrialOrBonus
          ? { limit: null, used: specialistConsultTrialUsed, remaining: null, trialTotalLimit: TRIAL_FAIR_USE_LIMITS.specialist_consultation.total, trialRemaining: Math.max(0, TRIAL_FAIR_USE_LIMITS.specialist_consultation.total - specialistConsultTrialUsed), fairUseDailyLimit: PRO_FAIR_USE_LIMITS.specialist_consultation.daily, fairUseMonthlyLimit: PRO_FAIR_USE_LIMITS.specialist_consultation.monthly }
          : { limit: null, used: specialistConsultMonthUsed, remaining: null, fairUseDailyLimit: PRO_FAIR_USE_LIMITS.specialist_consultation.daily, fairUseMonthlyLimit: PRO_FAIR_USE_LIMITS.specialist_consultation.monthly })
        : { limit: FREE_LIMITS.specialistConsultationLifetimeLimit, used: specialistConsultLifetimeUsed, remaining: specialistConsultRemaining },
      photoDiffStarterLimit: isPro ? null : FREE_LIMITS.photoDiffStarterLimit,
      photoDiffRemainingFree,
      ...(isPro ? {
        photoDiffMonthly: isTrialOrBonus
          ? { limit: TRIAL_FAIR_USE_LIMITS.photo_diff_analysis.total, used: photoDiffTrialUsed, remaining: Math.max(0, TRIAL_FAIR_USE_LIMITS.photo_diff_analysis.total - photoDiffTrialUsed), window: 'trial' }
          : { limit: PRO_FAIR_USE_LIMITS.photo_diff_analysis.monthly, used: photoDiffMonthUsed, remaining: Math.max(0, PRO_FAIR_USE_LIMITS.photo_diff_analysis.monthly - photoDiffMonthUsed) }
      } : {}),
      activeHostedFriendChallengesLimit: isPro ? null : FREE_LIMITS.activeHostedFriendChallengesLimit,
      activeHostedFriendChallengesActive: hostedFriendChallengesActive,
      activeHostedFriendChallengesRemaining: hostedFriendChallengesRemaining,
      trialLimits: isTrialOrBonus
        ? {
            active: true,
            mealCapture: { totalLimit: TRIAL_FAIR_USE_LIMITS.meal_capture.total, used: mealCaptureTrialUsed, remaining: Math.max(0, TRIAL_FAIR_USE_LIMITS.meal_capture.total - mealCaptureTrialUsed) },
            specialistConsultation: { totalLimit: TRIAL_FAIR_USE_LIMITS.specialist_consultation.total, used: specialistConsultTrialUsed, remaining: Math.max(0, TRIAL_FAIR_USE_LIMITS.specialist_consultation.total - specialistConsultTrialUsed) },
            photoDiffAnalysis: { totalLimit: TRIAL_FAIR_USE_LIMITS.photo_diff_analysis.total, used: photoDiffTrialUsed, remaining: Math.max(0, TRIAL_FAIR_USE_LIMITS.photo_diff_analysis.total - photoDiffTrialUsed) }
          }
        : {
            active: false,
            mealCapture: { totalLimit: TRIAL_FAIR_USE_LIMITS.meal_capture.total },
            specialistConsultation: { totalLimit: TRIAL_FAIR_USE_LIMITS.specialist_consultation.total },
            photoDiffAnalysis: { totalLimit: TRIAL_FAIR_USE_LIMITS.photo_diff_analysis.total }
          },
      fairUseCaps: {
        mealCapture: {
          dailyLimit: PRO_FAIR_USE_LIMITS.meal_capture.daily,
          ...(mealCaptureDayUsed ? { dailyUsed: mealCaptureDayUsed } : {}),
          monthlyLimit: PRO_FAIR_USE_LIMITS.meal_capture.monthly,
          ...(mealCaptureMonthUsed ? { monthlyUsed: mealCaptureMonthUsed } : {})
        },
        specialistConsultation: {
          dailyLimit: PRO_FAIR_USE_LIMITS.specialist_consultation.daily,
          ...(specialistConsultDayUsed ? { dailyUsed: specialistConsultDayUsed } : {}),
          monthlyLimit: PRO_FAIR_USE_LIMITS.specialist_consultation.monthly,
          ...(specialistConsultMonthUsed ? { monthlyUsed: specialistConsultMonthUsed } : {})
        },
        photoDiffAnalysis: {
          monthlyLimit: PRO_FAIR_USE_LIMITS.photo_diff_analysis.monthly,
          ...(photoDiffMonthUsed ? { monthlyUsed: photoDiffMonthUsed } : {})
        }
      },
      // Backward-compatible quota aliases
      aiParsesRemainingFree: mealCaptureRemaining,
      aiCoachMessagesRemainingFree: specialistConsultRemaining,
      freePlanRenewalsRemaining: null,
      weeklyExerciseSwapsLimit: isPro ? null : FREE_LIMITS.weeklyExerciseSwapsLimit,
      weeklyExerciseSwapsRemaining: exerciseSwapsRemaining
    },
    updatedAt: sub?.updated_at || s?.entitlements?.updatedAt || null
  };
  Object.defineProperty(result, '_trialWindowKey', { value: trialWindowKey, enumerable: false });
  return result;
}

export async function enforceTrialFairUseCap(db, userId, { feature, quotaKey, trialWindowKey, totalLimit }) {
  const usedTrial = await getQuotaUsage(db, userId, quotaKey, trialWindowKey);
  if (totalLimit != null && usedTrial >= totalLimit) {
    throw createApiError(
      'You have reached the 7-day trial fair-use allowance for this feature. Full paid CuraFit Pro unlocks expanded monthly ceilings immediately.',
      429,
      {
        code: 'FAIR_USE_LIMIT_REACHED',
        retryable: false,
        params: { feature, window: 'trial', limit: totalLimit }
      }
    );
  }
  await incrementQuotaUsage(db, userId, quotaKey, trialWindowKey);
  return {
    dailyRemaining: null,
    monthlyRemaining: null,
    trialRemaining: totalLimit != null ? Math.max(0, totalLimit - usedTrial - 1) : null
  };
}

export async function enforceProFairUseCap(db, userId, { feature, quotaKey, today, dailyLimit = null, monthlyLimit = null }) {
  const monthKey = String(today || isoNow().slice(0, 10)).slice(0, 7);
  const dailyKey = `${quotaKey}_daily`;
  const [usedDay, usedMonth] = await Promise.all([
    dailyLimit != null ? getQuotaUsage(db, userId, dailyKey, today) : Promise.resolve(0),
    monthlyLimit != null ? getQuotaUsage(db, userId, quotaKey, monthKey) : Promise.resolve(0)
  ]);
  if (dailyLimit != null && usedDay >= dailyLimit) {
    throw createApiError(
      'You have reached today\'s generous CuraFit Pro fair-use ceiling for this feature. Standard manual, barcode, and catalog tools remain completely unrestricted.',
      429,
      {
        code: 'FAIR_USE_LIMIT_REACHED',
        retryable: true,
        params: { feature, window: 'daily', limit: dailyLimit }
      }
    );
  }
  if (monthlyLimit != null && usedMonth >= monthlyLimit) {
    throw createApiError(
      'You have reached this month\'s generous CuraFit Pro fair-use ceiling for this feature. Standard manual, barcode, and catalog tools remain completely unrestricted.',
      429,
      {
        code: 'FAIR_USE_LIMIT_REACHED',
        retryable: true,
        params: { feature, window: 'monthly', limit: monthlyLimit }
      }
    );
  }
  if (dailyLimit != null) await incrementQuotaUsage(db, userId, dailyKey, today);
  if (monthlyLimit != null) await incrementQuotaUsage(db, userId, quotaKey, monthKey);
  return {
    dailyRemaining: dailyLimit != null ? Math.max(0, dailyLimit - usedDay - 1) : null,
    monthlyRemaining: monthlyLimit != null ? Math.max(0, monthlyLimit - usedMonth - 1) : null,
    trialRemaining: null
  };
}

export async function consumeFeatureAccess(
  db,
  s,
  userId,
  {
    feature,
    quotaKey,
    today,
    freeWindowKey = 'lifetime',
    freeLimit = 0,
    trialTotalLimit = null,
    proDailyLimit = null,
    proMonthlyLimit = null,
    enforceEntitlements = true
  },
  env = null
) {
  const ent = await resolveEntitlements(db, s, userId, today, env);
  if (ent.tier === 'pro') {
    if (ent.fairUseTier === 'trial' && ent._trialWindowKey && trialTotalLimit != null) {
      const cap = await enforceTrialFairUseCap(db, userId, {
        feature,
        quotaKey,
        trialWindowKey: ent._trialWindowKey,
        totalLimit: trialTotalLimit
      });
      return { tier: 'pro', fairUseTier: 'trial', remainingFree: null, ...cap };
    }
    const cap = await enforceProFairUseCap(db, userId, {
      feature,
      quotaKey,
      today,
      dailyLimit: proDailyLimit,
      monthlyLimit: proMonthlyLimit
    });
    return { tier: 'pro', fairUseTier: 'pro', remainingFree: null, ...cap };
  }
  const winKey = freeWindowKey || 'lifetime';
  const used = await getQuotaUsage(db, userId, quotaKey, winKey);
  if (enforceEntitlements && (freeLimit <= 0 || used >= freeLimit)) {
    throw createApiError('This feature requires an active CuraFit Pro subscription.', 402, {
      code: 'PRO_ENTITLEMENT_REQUIRED',
      params: { feature }
    });
  }
  await incrementQuotaUsage(db, userId, quotaKey, winKey);
  return {
    tier: 'free',
    fairUseTier: 'free',
    remainingFree: Math.max(0, freeLimit - used - 1),
    dailyRemaining: null,
    monthlyRemaining: null,
    trialRemaining: null
  };
}

export async function checkProOrQuotaAvailable(db, s, userId, { feature, quotaKey = null, windowKey = 'lifetime', freeLimit = 0 }, env = null) {
  const ent = await resolveEntitlements(db, s, userId, null, env);
  if (ent.tier === 'pro') return { allowed: true, tier: 'pro', needsConsume: false };
  if (!quotaKey || freeLimit <= 0) {
    throw createApiError('This feature requires an active CuraFit Pro subscription.', 402, {
      code: 'PRO_ENTITLEMENT_REQUIRED',
      params: { feature }
    });
  }
  const used = await getQuotaUsage(db, userId, quotaKey, windowKey);
  if (used >= freeLimit) {
    throw createApiError('This feature requires an active CuraFit Pro subscription.', 402, {
      code: 'PRO_ENTITLEMENT_REQUIRED',
      params: { feature }
    });
  }
  return { allowed: true, tier: 'free', needsConsume: true, remainingAfterConsume: Math.max(0, freeLimit - used - 1) };
}

export async function requireProOrConsumeQuota(db, s, userId, { feature, quotaKey = null, windowKey = 'lifetime', freeLimit = 0 }, env = null) {
  const check = await checkProOrQuotaAvailable(db, s, userId, { feature, quotaKey, windowKey, freeLimit }, env);
  if (!check.needsConsume) return { allowed: true, tier: 'pro' };
  await incrementQuotaUsage(db, userId, quotaKey, windowKey);
  return { allowed: true, tier: 'free', remaining: check.remainingAfterConsume };
}

export function getSubscriptionOfferings(platform = 'android', region = 'egypt', trialEligible = true) {
  const prefix = platform === 'ios' ? 'com.curafit.pro' : 'curafit_pro';
  return {
    platform: platform === 'ios' ? 'ios' : 'android',
    region,
    trialEligible,
    products: [
      { productId: `${prefix}.monthly`, period: 'monthly', trialDays: trialEligible ? 7 : 0 },
      { productId: `${prefix}.annual`, period: 'annual', bestValuePct: 42, trialDays: trialEligible ? 7 : 0 }
    ]
  };
}

function parseJwsPayload(jws) {
  const parts = String(jws || '').trim().split('.');
  if (parts.length !== 3) return null;
  try {
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
    return JSON.parse(atob(b64 + pad));
  } catch {
    return null;
  }
}

export async function verifyStoreSubscription(db, env, s, userId, body = {}) {
  const platform = body?.platform || body?.provider;
  if (!['apple', 'ios', 'google', 'android'].includes(platform)) {
    throw createApiError('Store subscription receipt could not be verified.', 400, {
      code: 'INVALID_SUBSCRIPTION_RECEIPT',
      params: { platform: String(platform || 'unknown') }
    });
  }
  const provider = (platform === 'apple' || platform === 'ios') ? 'apple' : 'google';
  let productId = String(body?.productId || '').trim();
  let externalTxId = null;
  let expiresAt = null;
  let status = 'active';
  let trialUsed = 0;
  let autoRenew = 1;

  // Cross-store double-billing guard: prevent subscribing on a second store while Pro is already active on the first (referral bonus passes excluded)
  const nowIso = isoNow();
  try {
    const otherActive = await db.prepare(
      "SELECT provider, status, expires_at FROM coaching_subscriptions WHERE user_id=? AND provider!=? AND provider!='referral' ORDER BY expires_at DESC LIMIT 1"
    ).bind(userId, provider).first();
    if (otherActive && ACTIVE_SUB_STATUSES.has(otherActive.status) && otherActive.expires_at > nowIso) {
      throw createApiError(
        `You already have an active Pro subscription on ${otherActive.provider}; manage or cancel it there before subscribing on ${provider}.`,
        409,
        {
          code: 'ACTIVE_SUBSCRIPTION_ON_OTHER_PLATFORM',
          params: { activeProvider: otherActive.provider, requestedProvider: provider }
        }
      );
    }
  } catch (e) {
    if (e?.code === 'ACTIVE_SUBSCRIPTION_ON_OTHER_PLATFORM') throw e;
    if (!/no such table/i.test(e?.message || '')) throw e;
  }

  if (provider === 'apple') {
    const jws = body?.signedTransactionJws || body?.signedTransactionInfo;
    let parsed = jws ? parseJwsPayload(jws) : null;
    const rawTxId = parsed?.transactionId || body?.transactionId;
    if (!parsed && !rawTxId) {
      throw createApiError('Store subscription receipt could not be verified.', 400, {
        code: 'INVALID_SUBSCRIPTION_RECEIPT',
        params: { platform: 'apple' }
      });
    }
    if (env?.APPLE_ISSUER_ID && env?.APPLE_KEY_ID && env?.APPLE_PRIVATE_KEY) {
      if (!rawTxId) {
        throw createApiError('Store subscription receipt could not be verified.', 400, {
          code: 'INVALID_SUBSCRIPTION_RECEIPT',
          params: { platform: 'apple' }
        });
      }
      parsed = await fetchAppleTransaction(String(rawTxId), env);
    } else if (env?.STRICT_STORE_VERIFICATION === 'true') {
      throw createApiError('Apple App Store Server API credentials are not configured.', 503, { code: 'SERVICE_UNAVAILABLE', retryable: true });
    }
    const expectedBundleId = env?.APPLE_BUNDLE_ID || env?.APPLE_CLIENT_ID;
    if (expectedBundleId && parsed?.bundleId && parsed.bundleId !== expectedBundleId) {
      throw createApiError('Store subscription receipt could not be verified.', 400, {
        code: 'INVALID_SUBSCRIPTION_RECEIPT',
        params: { platform: 'apple' }
      });
    }
    externalTxId = String(parsed?.originalTransactionId || parsed?.transactionId || body.transactionId).trim();
    if (!productId && parsed?.productId) productId = String(parsed.productId);
    const nowMs = clockNow();
    const expMs = Number(parsed?.expiresDate || (nowMs + 30 * 86400000));
    expiresAt = new Date(expMs).toISOString();
    if (parsed?.offerType === 1 || body?.isTrial === true) { status = 'trialing'; trialUsed = 1; }
    if (parsed?.revocationDate || expMs <= nowMs) status = 'expired';
  } else {
    const purchaseToken = String(body?.purchaseToken || '').trim();
    if (!purchaseToken || purchaseToken.length < 10) {
      throw createApiError('Store subscription receipt could not be verified.', 400, {
        code: 'INVALID_SUBSCRIPTION_RECEIPT',
        params: { platform: 'google' }
      });
    }
    externalTxId = purchaseToken;
    if (env?.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON) {
      const gSub = await fetchGoogleSubscriptionV2(purchaseToken, productId, env, true);
      const item = gSub?.lineItems?.[0] || {};
      if (item.productId) productId = item.productId;
      expiresAt = item.expiryTime || new Date(clockNow() + 30 * 86400000).toISOString();
      autoRenew = item.autoRenewingPlan?.autoRenewEnabled === false ? 0 : 1;
      const gState = String(gSub?.subscriptionState || '');
      if (gState === 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD') status = 'grace_period';
      else if (gState === 'SUBSCRIPTION_STATE_ON_HOLD') status = 'account_hold';
      else if (gState === 'SUBSCRIPTION_STATE_PAUSED') status = 'paused';
      else if (gState === 'SUBSCRIPTION_STATE_CANCELED') { status = expiresAt > nowIso ? 'cancelled_active' : 'expired'; autoRenew = 0; }
      else if (gState === 'SUBSCRIPTION_STATE_EXPIRED' || expiresAt <= nowIso) status = 'expired';
      else status = body?.isTrial === true ? 'trialing' : 'active';
      if (status === 'trialing' || body?.isTrial === true) trialUsed = 1;
    } else if (env?.STRICT_STORE_VERIFICATION === 'true') {
      throw createApiError('Google Play Billing API credentials are not configured.', 503, { code: 'SERVICE_UNAVAILABLE', retryable: true });
    } else {
      const nowMs = clockNow();
      const expMs = Number(body?.expiresAtMs || (nowMs + 30 * 86400000));
      expiresAt = new Date(expMs).toISOString();
      if (body?.isTrial === true) { status = 'trialing'; trialUsed = 1; }
      if (expMs <= nowMs) status = 'expired';
    }
  }

  if (!externalTxId || !productId) {
    throw createApiError('Store subscription receipt could not be verified.', 400, {
      code: 'INVALID_SUBSCRIPTION_RECEIPT',
      params: { platform: provider }
    });
  }

  // Ownership conflict check
  const ownerRow = await db.prepare(
    'SELECT user_id FROM coaching_subscriptions WHERE provider=? AND external_tx_id=?'
  ).bind(provider, externalTxId).first();
  if (ownerRow && ownerRow.user_id !== userId) {
    throw createApiError('This store subscription is already linked to a different CuraFit account.', 409, {
      code: 'SUBSCRIPTION_OWNED_BY_OTHER_ACCOUNT'
    });
  }

  const now = isoNow();
  const nextEnt = ACTIVE_SUB_STATUSES.has(status) ? 'pro' : 'free';
  const stmts = [
    db.prepare(
      'INSERT OR REPLACE INTO coaching_subscriptions(user_id,provider,external_tx_id,product_id,status,trial_used,auto_renew_enabled,expires_at,raw_state_json,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)'
    ).bind(userId, provider, externalTxId, productId, status, trialUsed, autoRenew, expiresAt, JSON.stringify({ verifiedAt: now, orderId: body?.orderId || null }), now),
    db.prepare('UPDATE coaching_users SET entitlement=?, updated_at=? WHERE user_id=?').bind(nextEnt, now, userId)
  ];
  await db.batch(stmts);
  if (trialUsed === 1) await recordTrialTombstones(db, userId);

  const entitlements = await resolveEntitlements(db, s, userId, null, env);
  return { verified: true, entitlements };
}

export async function restoreStoreSubscriptions(db, env, s, userId, body = {}) {
  const tokens = Array.isArray(body?.tokens) ? body.tokens : [];
  const provider = (body?.platform === 'apple' || body?.platform === 'ios' || body?.provider === 'apple') ? 'apple' : 'google';
  let restored = false;
  for (const rawItem of tokens.slice(0, 10)) {
    const tk = typeof rawItem === 'string' ? rawItem : String(rawItem?.purchaseToken || rawItem?.transactionId || rawItem?.signedTransactionJws || rawItem?.signedTransactionInfo || '').trim();
    if (!tk) continue;
    const jwsParsed = provider === 'apple' && tk.includes('.') ? parseJwsPayload(tk) : null;
    const txLookup = String(jwsParsed?.originalTransactionId || jwsParsed?.transactionId || tk).trim();
    const row = await db.prepare(
      'SELECT * FROM coaching_subscriptions WHERE provider=? AND external_tx_id=?'
    ).bind(provider, txLookup).first();
    if (row && row.user_id !== userId) {
      throw createApiError('This store subscription is already linked to a different CuraFit account.', 409, {
        code: 'SUBSCRIPTION_OWNED_BY_OTHER_ACCOUNT'
      });
    }
    if (row && row.user_id === userId && ACTIVE_SUB_STATUSES.has(row.status) && row.expires_at > isoNow()) {
      restored = true;
    } else if (!row && typeof rawItem === 'object' && rawItem?.productId) {
      // Allow re-verifying a paid store receipt on a newly created account (e.g. after GDPR deletion)
      const verified = await verifyStoreSubscription(db, env, s, userId, { ...rawItem, platform: provider });
      if (verified.entitlements.tier === 'pro') restored = true;
    }
  }
  const entitlements = await resolveEntitlements(db, s, userId, null, env);
  if (entitlements.tier === 'pro') restored = true;
  return { restored, entitlements };
}

export async function handleStoreWebhook(db, env, provider, request) {
  const secretHeader = (provider === 'apple' ? env?.APPLE_WEBHOOK_SECRET : env?.GOOGLE_PUBSUB_TOKEN) || env?.STORE_WEBHOOK_SECRET;
  if (secretHeader || env?.STRICT_STORE_VERIFICATION === 'true') {
    let queryToken = null;
    try {
      const parsedUrl = new URL(request.url);
      queryToken = parsedUrl.searchParams.get('secret') || parsedUrl.searchParams.get('token');
    } catch {
      queryToken = null;
    }
    const provided =
      request.headers.get('X-Webhook-Secret') ||
      request.headers.get('Authorization')?.replace(/^Bearer\s+/i, '') ||
      queryToken;
    if (!secretHeader || !provided || !timingSafeEqualStrings(provided, secretHeader)) {
      throw createApiError('Store webhook signature or authorization token is invalid.', 401, {
        code: 'WEBHOOK_SIGNATURE_INVALID',
        params: { provider }
      });
    }
  }
  const rawBody = await request.json().catch(() => null);
  if (!rawBody || typeof rawBody !== 'object') {
    throw createApiError('Request body must be a JSON object.', 400, { code: 'INVALID_REQUEST_BODY' });
  }
  let body = rawBody;
  // Unwrap Google Pub/Sub envelope or Apple signedPayload JWS (and nested v2 signedTransactionInfo / signedRenewalInfo)
  if (provider === 'google' && typeof rawBody?.message?.data === 'string') {
    try { body = JSON.parse(atob(rawBody.message.data)); } catch { /* keep rawBody */ }
  } else if (provider === 'apple' && typeof rawBody?.signedPayload === 'string') {
    const decoded = parseJwsPayload(rawBody.signedPayload);
    if (decoded) body = decoded;
  }

  const now = isoNow();
  const rtdn = body.subscriptionNotification || null;
  const appleData = body.data || null;
  const appleTx = appleData?.signedTransactionInfo ? parseJwsPayload(appleData.signedTransactionInfo) : null;
  const appleRenewal = appleData?.signedRenewalInfo ? parseJwsPayload(appleData.signedRenewalInfo) : null;

  const txId = String(
    appleTx?.originalTransactionId || body.originalTransactionId || appleData?.originalTransactionId ||
    body.purchaseToken || rtdn?.purchaseToken ||
    body.externalTxId || ''
  ).trim();

  let nextStatus = KNOWN_SUB_STATUSES.has(body.status) ? body.status : null;
  let autoRenew = body.autoRenewEnabled == null ? null : (body.autoRenewEnabled ? 1 : 0);
  let nextProductId = appleRenewal?.autoRenewProductId || appleTx?.productId || rtdn?.subscriptionId || body.productId || null;
  let nextExpiresAt = appleTx?.expiresDate ? new Date(Number(appleTx.expiresDate)).toISOString() : (body.expiresAt || null);

  // Google Play RTDN notificationType mapping
  if (!nextStatus && rtdn?.notificationType != null) {
    const nt = Number(rtdn.notificationType);
    if ([1, 2, 4, 7].includes(nt)) { nextStatus = 'active'; autoRenew ??= 1; }
    else if (nt === 3) { nextStatus = 'cancelled_active'; autoRenew = 0; }
    else if (nt === 5) { nextStatus = 'account_hold'; }
    else if (nt === 6) { nextStatus = 'grace_period'; }
    else if (nt === 10) { nextStatus = 'paused'; }
    else if ([12, 13].includes(nt)) { nextStatus = 'expired'; autoRenew = 0; }
    // Refresh authoritative expiryTime from Google Play API when configured
    if (txId && env?.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON) {
      try {
        const gSub = await fetchGoogleSubscriptionV2(txId, nextProductId, env, false);
        const item = gSub?.lineItems?.[0] || {};
        if (item.expiryTime) nextExpiresAt = item.expiryTime;
        if (item.productId) nextProductId = item.productId;
      } catch (err) {
        logEvent('warn', 'google_rtdn_refresh_failed', { details: { message: err?.message } });
      }
    }
  }

  // Apple App Store Server Notifications v2 notificationType + subtype mapping
  if (!nextStatus && typeof body.notificationType === 'string') {
    const nt = body.notificationType.toUpperCase();
    const subtype = String(body.subtype || '').toUpperCase();
    if (['SUBSCRIBED', 'DID_RENEW'].includes(nt)) {
      nextStatus = 'active';
      autoRenew ??= 1;
    } else if (nt === 'DID_CHANGE_RENEWAL_STATUS') {
      if (subtype === 'AUTO_RENEW_ENABLED') { nextStatus = 'active'; autoRenew = 1; }
      else { nextStatus = 'cancelled_active'; autoRenew = 0; }
    } else if (nt === 'DID_CHANGE_RENEWAL_PREF') {
      nextStatus = 'active';
      autoRenew ??= 1;
    } else if (nt === 'DID_FAIL_TO_RENEW') {
      nextStatus = subtype === 'GRACE_PERIOD' ? 'grace_period' : 'billing_retry';
    } else if (['EXPIRED', 'GRACE_PERIOD_EXPIRED', 'REVOKE', 'REFUND'].includes(nt)) {
      nextStatus = 'expired';
      autoRenew = 0;
    }
  }

  if (txId && nextStatus) {
    const existing = await db.prepare('SELECT user_id, product_id, expires_at FROM coaching_subscriptions WHERE provider=? AND external_tx_id=?').bind(provider, txId).first();
    if (existing) {
      const nextEnt = ACTIVE_SUB_STATUSES.has(nextStatus) ? 'pro' : 'free';
      if (nextStatus === 'expired') {
        nextExpiresAt = now;
      } else if (nextStatus === 'active' && !nextExpiresAt && existing.expires_at <= now) {
        const isAnnual = String(nextProductId || existing.product_id || '').includes('annual');
        nextExpiresAt = new Date(Date.now() + (isAnnual ? 365 : 30) * 86400000).toISOString();
      }
      await db.batch([
        db.prepare('UPDATE coaching_subscriptions SET status=?, product_id=COALESCE(?,product_id), expires_at=COALESCE(?,expires_at), auto_renew_enabled=COALESCE(?,auto_renew_enabled), updated_at=? WHERE provider=? AND external_tx_id=?')
          .bind(nextStatus, nextProductId, nextExpiresAt, autoRenew, now, provider, txId),
        db.prepare('UPDATE coaching_users SET entitlement=?, updated_at=? WHERE user_id=?').bind(nextEnt, now, existing.user_id)
      ]);
    }
  }
  return { received: true, provider, processedAt: now };
}

export function isoWeekKeyForDate(dateStr) {
  return isoWeekKey(dateStr);
}

export async function applyDevSandboxEntitlement(db, env, s, userId, body = {}, currDateOverride = null) {
  if (env?.ALLOW_DEV_ENTITLEMENT_SANDBOX !== 'true') {
    throw createApiError('API endpoint not found.', 404, { code: 'ROUTE_NOT_FOUND' });
  }
  const tier = String(body?.tier || '').trim().toLowerCase();
  if (!['free', 'trial', 'pro'].includes(tier)) {
    throw createApiError('Sandbox tier must be one of free, trial, or pro.', 400, {
      code: 'VALIDATION_ERROR',
      params: { field: 'tier' }
    });
  }
  const now = isoNow();
  const tz = s?.profile?.timezone || 'Africa/Cairo';
  const today = currDateOverride || localDate(clockNow(), tz);
  const stmts = [];
  if (body?.resetQuotas === true) {
    stmts.push(db.prepare('DELETE FROM coaching_usage_quotas WHERE user_id=?').bind(userId));
    stmts.push(db.prepare('DELETE FROM coaching_trial_tombstones WHERE user_id=?').bind(userId));
  }
  if (tier === 'free') {
    stmts.push(
      db.prepare("UPDATE coaching_subscriptions SET status='expired', auto_renew_enabled=0, expires_at=?, updated_at=? WHERE user_id=?")
        .bind(now, now, userId)
    );
    if (s?.entitlements) s.entitlements.tier = 'free';
  } else {
    const isTrial = tier === 'trial';
    const expiresAt = new Date(clockNow() + (isTrial ? 7 : 365) * 86400000).toISOString();
    const txId = `dev-sandbox-${tier}-${userId}`;
    stmts.push(
      db.prepare("UPDATE coaching_subscriptions SET status='expired', auto_renew_enabled=0, expires_at=?, updated_at=? WHERE user_id=? AND external_tx_id!=?")
        .bind(now, now, userId, txId),
      db.prepare(`
        INSERT OR REPLACE INTO coaching_subscriptions (
          user_id, provider, external_tx_id, product_id, status, trial_used, auto_renew_enabled, expires_at, raw_state_json, updated_at
        ) VALUES (?, 'google', ?, 'curafit_pro.annual', ?, ?, 1, ?, ?, ?)
      `).bind(userId, txId, isTrial ? 'trialing' : 'active', isTrial ? 1 : 0, expiresAt, JSON.stringify({ sandbox: true, tier }), now)
    );
    if (s?.entitlements) s.entitlements.tier = 'pro';
  }
  await db.batch(stmts);
  const entitlements = await resolveEntitlements(db, s, userId, today, env);
  return { ...entitlements, sandboxApplied: true, requestedTier: tier, entitlements };
}
