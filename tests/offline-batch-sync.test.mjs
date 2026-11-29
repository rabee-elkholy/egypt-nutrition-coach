import test from 'node:test';
import assert from 'node:assert/strict';
import { Miniflare } from 'miniflare';
import { migrateLocal } from '../scripts/local-migrations.mjs';
import cloudflareEntry from '../server/cloudflare-entry.mjs';
import { localDate } from '../coaching-shared.mjs';

const TEST_ENV = {
  AUTH_JWT_SECRET: 'offline-batch-sync-test-secret-key-256-bits',
  AUTH_ISSUER: 'https://auth.egypt-nutrition-coach.local',
  AUTH_AUDIENCE: 'egypt-nutrition-coach-kmm',
  RATE_LIMIT_PER_MINUTE: '500',
  OAUTH_GOOGLE_CLIENT_IDS: 'curafit-android-client-id',
  MIN_ANDROID_VERSION: '1.0.0',
  MIN_IOS_VERSION: '1.0.0',
};

function b64url(input) {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : new Uint8Array(input);
  return Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function createOidcSigner(kid = 'sync-k1') {
  const kp = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify']
  );
  const pubJwk = await crypto.subtle.exportKey('jwk', kp.publicKey);
  pubJwk.kid = kid;
  pubJwk.use = 'sig';
  pubJwk.alg = 'RS256';
  const signJwt = async payload => {
    const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid }));
    const body = b64url(JSON.stringify(payload));
    const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', kp.privateKey, new TextEncoder().encode(`${header}.${body}`));
    return `${header}.${body}.${b64url(sig)}`;
  };
  return { jwksJson: JSON.stringify({ keys: [pubJwk] }), signJwt };
}

test('Offline-First Batch Sync (POST /v1/commands/batch), Client UUIDs & Edge Cases', async t => {
  const mf = new Miniflare({
    modules: true,
    scriptPath: 'dist/server/index.js',
    compatibilityDate: '2025-10-11',
    compatibilityFlags: ['nodejs_als'],
    d1Databases: ['DB'],
    bindings: TEST_ENV,
  });

  try {
    const db = await mf.getD1Database('DB');
    await migrateLocal(db);
    const signer = await createOidcSigner();
    const today = localDate(Date.now(), 'Africa/Cairo');

    const call = async (path, opts = {}, envExtra = {}) => {
      const env = { ...TEST_ENV, OAUTH_GOOGLE_JWKS_JSON: signer.jwksJson, ...envExtra, DB: db };
      const req = new Request(`https://curafit-api-dev.egypt-nutrition-coach.workers.dev${path}`, opts);
      return await cloudflareEntry.fetch(req, env, { waitUntil() {} });
    };

    const okJson = async (res, expectedStatus = 200) => {
      const body = await res.json();
      assert.equal(res.status, expectedStatus, `Expected ${expectedStatus}, got ${res.status}: ${JSON.stringify(body)}`);
      assert.equal(body.ok, true);
      return body.data;
    };

    const errJson = async (res, expectedStatus, expectedCode) => {
      const body = await res.json();
      assert.equal(res.status, expectedStatus, `Expected ${expectedStatus}, got ${res.status}: ${JSON.stringify(body)}`);
      assert.equal(body.ok, false);
      assert.equal(body.error.code, expectedCode);
      return body.error;
    };

    const nowSec = Math.floor(Date.now() / 1000);
    const idToken = await signer.signJwt({
      iss: 'https://accounts.google.com',
      aud: 'curafit-android-client-id',
      sub: `sync-user-${crypto.randomUUID().slice(0, 8)}`,
      email: 'sync.tester@curafit.app',
      email_verified: true,
      name: 'Omar Sync',
      iat: nowSec,
      exp: nowSec + 3600,
    });
    const reg = await okJson(await call('/v1/auth/oauth/google', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken, name: 'Omar Sync', deviceId: 'dev-sync-a' }),
    }), 201);
    const headers = { Authorization: `Bearer ${reg.accessToken}`, 'Content-Type': 'application/json' };

    const gen = await okJson(await call('/v1/commands', {
      method: 'POST',
      headers: { ...headers, 'Idempotency-Key': 'sync-gen-1' },
      body: JSON.stringify({
        revision: 0,
        action: 'generate',
        payload: {
          name: 'Omar Sync',
          age: 29,
          sex: 'male',
          height: 178,
          weight: 82,
          targetWeight: 76,
          goal: 'lose',
          activity: 'moderate',
          dietType: 'balanced',
          serviceTrack: 'nutrition_and_workouts',
          selectedWorkoutDays: [0, 2, 4],
          healthConfirmed: true,
          timezone: 'Africa/Cairo',
          locale: 'en',
        },
      }),
    }));
    let rev = gen.revision;
    assert.equal(rev, 1);

    await t.test('1. /v1/capabilities advertises command_batch and client_generated_ids', async () => {
      const caps = await okJson(await call('/v1/capabilities'));
      assert.ok(caps.features.includes('command_batch'));
      assert.ok(caps.features.includes('client_generated_ids'));
    });

    await t.test('2. Client UUIDs accepted across food, cardio, activity, open workout, and invalid/duplicate rejected', async () => {
      const foodClientId = 'cf_food_manual_001';
      const cardioClientId = 'cf_cardio_001';
      const actClientId = 'cf_act_001';
      const openSessClientId = 'cf_open_sess_001';
      const openLogClientId = 'cf_open_log_001';

      const batchRes = await call('/v1/commands/batch', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          baseRevision: rev,
          commands: [
            {
              idempotencyKey: 'k-food-1',
              action: 'food_entry',
              payload: { clientId: foodClientId, date: today, slot: 'breakfast', source: 'manual', name: 'Oats Bowl', energy: 380, protein: 22, carbs: 50, fat: 9 },
            },
            {
              idempotencyKey: 'k-cardio-1',
              action: 'cardio_log',
              payload: { clientId: cardioClientId, date: today, modality: 'walking', durationMinutes: 30, intensity: 'moderate' },
            },
            {
              idempotencyKey: 'k-act-1',
              action: 'steps',
              payload: { clientId: actClientId, date: today, steps: 6500 },
            },
            {
              idempotencyKey: 'k-open-1',
              action: 'open_workout_session',
              payload: {
                clientId: openSessClientId,
                date: today,
                title: 'Quick Arm Pump',
                exercises: [{ clientId: openLogClientId, exerciseId: gen.workoutPlan.days[0].exercises[0].id, sets: [{ kg: 20, reps: 10, rir: 2, pain: false }] }],
              },
            },
          ],
        }),
      });
      const data = await okJson(batchRes);
      assert.equal(data.baseRevision, rev);
      assert.equal(data.finalRevision, rev + 4);
      assert.equal(batchRes.headers.get('ETag'), `W/"rev-${rev + 4}"`);
      assert.deepEqual(data.results.map(r => r.status), ['applied', 'applied', 'applied', 'applied']);
      assert.equal(data.results[0].entityId, foodClientId);
      assert.equal(data.results[1].entityId, cardioClientId);
      assert.equal(data.results[2].entityId, actClientId);
      rev = data.finalRevision;

      const diary = await okJson(await call(`/v1/food-diary?date=${today}`, { headers }));
      assert.ok(diary.entries.some(e => e.id === foodClientId && e.snapshot.name === 'Oats Bowl'));

      const cardio = await okJson(await call(`/v1/cardio-logs?from=${today}&to=${today}`, { headers }));
      assert.ok(cardio.items.some(c => c.id === cardioClientId));

      // Invalid clientId rejected with 400 INVALID_CLIENT_ID
      await errJson(await call('/v1/commands', {
        method: 'POST',
        headers: { ...headers, 'Idempotency-Key': 'k-bad-cid' },
        body: JSON.stringify({
          revision: rev,
          action: 'food_entry',
          payload: { clientId: 'bad id with spaces!', date: today, slot: 'snack', source: 'manual', name: 'Apple', energy: 95 },
        }),
      }), 400, 'INVALID_CLIENT_ID');

      // Duplicate clientId with a DIFFERENT Idempotency-Key rejected with 409 DUPLICATE_CLIENT_ID
      await errJson(await call('/v1/commands', {
        method: 'POST',
        headers: { ...headers, 'Idempotency-Key': 'k-dup-cid-new-key' },
        body: JSON.stringify({
          revision: rev,
          action: 'food_entry',
          payload: { clientId: foodClientId, date: today, slot: 'snack', source: 'manual', name: 'Duplicate Attempt', energy: 200 },
        }),
      }), 409, 'DUPLICATE_CLIENT_ID');
    });

    await t.test('3. Offline Create -> Update -> Delete chain in ONE batch using same clientId + delta sync feed', async () => {
      const chainId = 'cf_chain_meal_99';
      const beforeRev = rev;
      const data = await okJson(await call('/v1/commands/batch', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          baseRevision: rev,
          commands: [
            {
              idempotencyKey: 'k-chain-create',
              action: 'food_entry',
              payload: { clientId: chainId, date: today, slot: 'lunch', source: 'manual', name: 'Grilled Chicken', energy: 400, protein: 45, carbs: 10, fat: 12 },
            },
            {
              idempotencyKey: 'k-chain-update',
              action: 'food_entry_update',
              payload: { id: chainId, name: 'Grilled Chicken Double', energy: 650, protein: 70 },
            },
            {
              idempotencyKey: 'k-chain-delete',
              action: 'food_delete',
              payload: { id: chainId },
            },
          ],
        }),
      }));
      assert.equal(data.finalRevision, rev + 3);
      assert.deepEqual(data.results.map(r => r.status), ['applied', 'applied', 'applied']);
      rev = data.finalRevision;

      const diary = await okJson(await call(`/v1/food-diary?date=${today}`, { headers }));
      assert.ok(!diary.entries.some(e => e.id === chainId), 'Deleted offline-created meal must not remain in diary');

      const changes = await okJson(await call(`/v1/sync/changes?after=${beforeRev}`, { headers }));
      const chainDeltas = changes.deltas.filter(d => d.entityType === 'food_entry' && d.entityId === chainId);
      assert.equal(chainDeltas.length, 3);
      assert.deepEqual(chainDeltas.map(d => d.op), ['upsert', 'upsert', 'delete']);
      assert.ok(chainDeltas[0].seq < chainDeltas[1].seq && chainDeltas[1].seq < chainDeltas[2].seq);
    });

    await t.test('4. Full-batch timeout replay returns 200 Idempotency-Replayed even at stale baseRevision', async () => {
      const staleBase = rev;
      const payload = {
        baseRevision: staleBase,
        commands: [
          { idempotencyKey: 'k-replay-water', action: 'water', payload: { date: today, addCups: 3 } },
          { idempotencyKey: 'k-replay-weight', action: 'weight', payload: { date: today, kg: 81.2 } },
        ],
      };
      const first = await okJson(await call('/v1/commands/batch', { method: 'POST', headers, body: JSON.stringify(payload) }));
      assert.equal(first.finalRevision, staleBase + 2);
      rev = first.finalRevision;

      // Exact timeout retry at staleBase (server is already at staleBase + 2)
      const retryRes = await call('/v1/commands/batch', { method: 'POST', headers, body: JSON.stringify(payload) });
      assert.equal(retryRes.headers.get('Idempotency-Replayed'), 'true');
      const replayed = await okJson(retryRes);
      assert.equal(replayed.finalRevision, rev);
      assert.deepEqual(replayed.results.map(r => r.status), ['replayed', 'replayed']);

      // Verify water was NOT double-added (+3, not +6)
      const water = await okJson(await call(`/v1/water-logs?from=${today}&to=${today}`, { headers }));
      assert.equal(water.items[0].cups, 3);
    });

    await t.test('5. Partial replay + duplicate key inside same batch + poison-pill isolation', async () => {
      const mixed = await okJson(await call('/v1/commands/batch', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          baseRevision: rev,
          commands: [
            // Already committed in test 4 -> replayed
            { idempotencyKey: 'k-replay-water', action: 'water', payload: { date: today, addCups: 3 } },
            // Already committed key with DIFFERENT payload -> failed_terminal mismatch
            { idempotencyKey: 'k-replay-water', action: 'water', payload: { date: today, addCups: 9 } },
            // Valid new command -> applied
            { idempotencyKey: 'k-pill-good-1', action: 'water', payload: { date: today, addCups: 2 } },
            // Duplicate of k-pill-good-1 inside SAME batch (identical payload) -> replayed
            { idempotencyKey: 'k-pill-good-1', action: 'water', payload: { date: today, addCups: 2 } },
            // Poison pill 404 -> failed_terminal (must NOT abort command #6!)
            { idempotencyKey: 'k-pill-bad-404', action: 'food_delete', payload: { id: 'nonexistent-entry-id' } },
            // Valid new command AFTER poison pill -> applied!
            { idempotencyKey: 'k-pill-good-2', action: 'water', payload: { date: today, addCups: 1 } },
          ],
        }),
      }));
      assert.equal(mixed.finalRevision, rev + 2);
      assert.deepEqual(mixed.results.map(r => r.status), [
        'replayed',
        'failed_terminal',
        'applied',
        'replayed',
        'failed_terminal',
        'applied',
      ]);
      assert.equal(mixed.results[1].error.code, 'IDEMPOTENCY_KEY_REUSED_MISMATCH');
      assert.equal(mixed.results[4].error.code, 'FOOD_ENTRY_NOT_FOUND');
      rev = mixed.finalRevision;

      // Water total: 3 (test 4) + 2 + 1 = 6 cups (zero duplicates, zero lost valid items)
      const water = await okJson(await call(`/v1/water-logs?from=${today}&to=${today}`, { headers }));
      assert.equal(water.items[0].cups, 6);
    });

    await t.test('6. Stale baseRevision with new commands returns 409 REVISION_CONFLICT without mutating D1, then additive water rebase merges cleanly', async () => {
      const phoneARev = rev;
      // Phone B logs +1 cup online
      const phoneB = await okJson(await call('/v1/commands?view=receipt', {
        method: 'POST',
        headers: { ...headers, 'Idempotency-Key': 'k-phone-b-water' },
        body: JSON.stringify({ revision: rev, action: 'water', payload: { date: today, addCups: 1 } }),
      }));
      rev = phoneB.revision;

      // Phone A tries batch with stale baseRevision -> 409 REVISION_CONFLICT
      const conflictErr = await errJson(await call('/v1/commands/batch', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          baseRevision: phoneARev,
          commands: [{ idempotencyKey: 'k-phone-a-water', action: 'water', payload: { date: today, addCups: 2 } }],
        }),
      }), 409, 'REVISION_CONFLICT');
      assert.equal(conflictErr.details.currentRevision, rev);
      assert.equal(conflictErr.details.mergeHints.syncChangesEndpoint, `/v1/sync/changes?after=${phoneARev}`);

      // Phone A rebases and resubmits additive addCups: 2 -> merges with Phone B's +1 (6 + 1 + 2 = 9)
      const rebased = await okJson(await call('/v1/commands/batch', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          baseRevision: rev,
          commands: [{ idempotencyKey: 'k-phone-a-water', action: 'water', payload: { date: today, addCups: 2 } }],
        }),
      }));
      rev = rebased.finalRevision;
      const water = await okJson(await call(`/v1/water-logs?from=${today}&to=${today}`, { headers }));
      assert.equal(water.items[0].cups, 9);

      // Coalesced large burst addCups: 25 is accepted and clamped cleanly to 30
      const burst = await okJson(await call('/v1/commands/batch', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          baseRevision: rev,
          commands: [{ idempotencyKey: 'k-burst-water', action: 'water', payload: { date: today, addCups: 25 } }],
        }),
      }));
      rev = burst.finalRevision;
      const waterClamped = await okJson(await call(`/v1/water-logs?from=${today}&to=${today}`, { headers }));
      assert.equal(waterClamped.items[0].cups, 30);
    });

    await t.test('7. All-failed batch does not advance revision & withdrawn consent isolates gated action cleanly', async () => {
      const beforeRev = rev;
      const allFail = await okJson(await call('/v1/commands/batch', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          baseRevision: rev,
          commands: [{ idempotencyKey: 'k-only-fail', action: 'food_delete', payload: { id: 'missing-id' } }],
        }),
      }));
      assert.equal(allFail.finalRevision, beforeRev);
      assert.equal(allFail.results[0].status, 'failed_terminal');

      // Withdraw health consent -> gated renew_plan fails inside batch while non-gated water succeeds
      await okJson(await call('/v1/account/consents', {
        method: 'POST',
        headers,
        body: JSON.stringify({ items: [{ consentType: 'health_data_processing', version: '1.0.0', accepted: false }] }),
      }));
      const consentBatch = await okJson(await call('/v1/commands/batch', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          baseRevision: rev,
          commands: [
            { idempotencyKey: 'k-gated-renew', action: 'renew_plan', payload: {} },
            { idempotencyKey: 'k-safe-water-dec', action: 'water', payload: { date: today, addCups: -2 } },
          ],
        }),
      }));
      assert.equal(consentBatch.results[0].status, 'failed_terminal');
      assert.equal(consentBatch.results[0].error.code, 'HEALTH_CONSENT_REQUIRED');
      assert.equal(consentBatch.results[1].status, 'applied');
      assert.equal(consentBatch.finalRevision, rev + 1);
      rev = consentBatch.finalRevision;
    });

    await t.test('8. Batch envelope and size bounds enforced strictly', async () => {
      // Empty commands -> 400
      await errJson(await call('/v1/commands/batch', {
        method: 'POST',
        headers,
        body: JSON.stringify({ baseRevision: rev, commands: [] }),
      }), 400, 'INVALID_BATCH_ENVELOPE');

      // 26 commands (> 25 limit) -> 400
      const tooMany = Array.from({ length: 26 }, (_, i) => ({ idempotencyKey: `tm-${i}`, action: 'water', payload: { date: today, addCups: 1 } }));
      await errJson(await call('/v1/commands/batch', {
        method: 'POST',
        headers,
        body: JSON.stringify({ baseRevision: rev, commands: tooMany }),
      }), 400, 'INVALID_BATCH_ENVELOPE');

      // Missing idempotencyKey -> 400
      await errJson(await call('/v1/commands/batch', {
        method: 'POST',
        headers,
        body: JSON.stringify({ baseRevision: rev, commands: [{ action: 'water', payload: { date: today, addCups: 1 } }] }),
      }), 400, 'INVALID_BATCH_ENVELOPE');

      // Single item > 40 KB -> 413
      await errJson(await call('/v1/commands/batch', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          baseRevision: rev,
          commands: [{ idempotencyKey: 'k-big-item', action: 'water', payload: { date: today, addCups: 1, pad: 'x'.repeat(41000) } }],
        }),
      }), 413, 'PAYLOAD_TOO_LARGE');

      // Total body > 256 KB -> 413
      const hugeBatch = Array.from({ length: 8 }, (_, i) => ({
        idempotencyKey: `huge-${i}`,
        action: 'water',
        payload: { date: today, addCups: 1, pad: 'y'.repeat(35000) },
      }));
      await errJson(await call('/v1/commands/batch', {
        method: 'POST',
        headers,
        body: JSON.stringify({ baseRevision: rev, commands: hugeBatch }),
      }), 413, 'PAYLOAD_TOO_LARGE');
    });

    await t.test('9. dining_out_log, copy_meal, food_favorite clientIds + mid-batch timezone change work cleanly', async () => {
      const diningId = 'dining-client-001';
      const copiedId = 'copy-client-001';
      const favId = 'fav-client-001';

      const res = await okJson(await call('/v1/commands/batch', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          baseRevision: rev,
          commands: [
            { idempotencyKey: 'k-dining-1', action: 'dining_out_log', payload: { clientId: diningId, date: today, slot: 'dinner', optionId: 'grill_shish_tawook_plate' } },
            // Duplicate clientId in dining_out_log -> isolated 409 DUPLICATE_CLIENT_ID
            { idempotencyKey: 'k-dining-dup', action: 'dining_out_log', payload: { clientId: diningId, date: today, slot: 'dinner', optionId: 'grill_shish_tawook_plate' } },
            // Copy that exact dinner entry into lunch with deterministic clientIds, then update it offline in same batch!
            { idempotencyKey: 'k-copy-1', action: 'copy_meal', payload: { fromDate: today, toDate: today, slot: 'dinner', toSlot: 'lunch', entryIds: [diningId], clientIds: [copiedId] } },
            { idempotencyKey: 'k-copy-update', action: 'food_entry_update', payload: { id: copiedId, energy: 420 } },
            // food_favorite accepts clientId
            { idempotencyKey: 'k-fav-1', action: 'food_favorite', payload: { op: 'add', clientId: favId, item: { name: 'Shish Tawook', source: 'manual' } } },
            // Mid-batch timezone update updates returned timezone cleanly
            { idempotencyKey: 'k-tz-1', action: 'timezone', payload: { timezone: 'Asia/Riyadh' } },
          ],
        }),
      }));

      assert.deepEqual(res.results.map(r => r.status), [
        'applied',
        'failed_terminal',
        'applied',
        'applied',
        'applied',
        'applied',
      ]);
      assert.equal(res.results[0].entityId, diningId);
      assert.equal(res.results[1].error.code, 'DUPLICATE_CLIENT_ID');
      assert.equal(res.results[2].entityId, copiedId);
      assert.equal(res.results[3].entityId, copiedId);
      assert.equal(res.results[4].entityId, favId);
      assert.equal(res.timezone, 'Asia/Riyadh');
      assert.equal(res.finalRevision, rev + 5);
      rev = res.finalRevision;

      const diary = await okJson(await call(`/v1/food-diary?date=${today}`, { headers }));
      const copied = diary.entries.find(e => e.id === copiedId);
      assert.ok(copied, 'Copied meal entry should use client-generated UUID');
      assert.equal(copied.slot, 'lunch');
      assert.equal(copied.snapshot.values.energy, '420');
    });
  } finally {
    await mf.dispose();
  }
});
