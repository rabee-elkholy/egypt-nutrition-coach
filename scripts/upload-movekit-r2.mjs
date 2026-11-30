#!/usr/bin/env node
/**
 * Resumable Parallel Cloudflare R2 Catalog Uploader (S3-Compatible AWS SigV4)
 *
 * Uploads optimized MoveKit videos (`v1/exercises/videos/<slug>.mp4`),
 * WebP posters (`v1/exercises/posters/<slug>.webp`), and optional versioned
 * SQLite catalog bundles (`v1/bundles/<filename>`) directly to R2's S3 endpoint
 * with zero Cloudflare v4 REST API rate throttling.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const ACCOUNT_ID = process.env.CLOUDFLARE_ACCOUNT_ID || '92fd9fe3297cce200bf249c9f168b311';
const BUCKET_NAME = process.env.R2_CATALOG_BUCKET || 'curafit-catalog-public';
const PUBLIC_BASE_URL = process.env.CATALOG_PUBLIC_BASE_URL || 'https://pub-2c247a5ddc9243d291db0b2dfa9d79c9.r2.dev';
const SOURCE_DIR = process.env.MOVEKIT_OPTIMIZED_DIR || 'E:\\Workouts videos\\r2-optimized-catalog';
const CACHE_CONTROL = 'public, max-age=31536000, immutable';
const S3_HOST = `${ACCOUNT_ID}.r2.cloudflarestorage.com`;

function parseArgs(argv) {
  const args = {
    sample: false,
    concurrency: 8,
    bundlePath: null,
    bundleKey: null
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--sample') args.sample = true;
    else if (a === '--concurrency' && argv[i + 1]) args.concurrency = Number(argv[++i]);
    else if (a === '--bundle' && argv[i + 1]) args.bundlePath = argv[++i];
    else if (a === '--bundle-key' && argv[i + 1]) args.bundleKey = argv[++i];
  }
  return args;
}

function loadS3Credentials() {
  if (process.env.R2_ACCESS_KEY_ID && process.env.R2_SECRET_ACCESS_KEY) {
    return {
      accessKeyId: process.env.R2_ACCESS_KEY_ID.trim(),
      secretAccessKey: process.env.R2_SECRET_ACCESS_KEY.trim()
    };
  }
  const scriptDir = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
  const credPath = path.resolve(scriptDir, '..', '.wrangler', 'r2-upload-temp.json');
  if (fs.existsSync(credPath)) {
    const parsed = JSON.parse(fs.readFileSync(credPath, 'utf8'));
    if (parsed.accessKeyId && parsed.secretAccessKey) return parsed;
  }
  throw new Error('Missing R2 S3 credentials (set R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY).');
}

function sha256Hex(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function hmacSha256(key, data) {
  return crypto.createHmac('sha256', key).update(data).digest();
}

function signS3Put({ creds, bucket, objectKey, body, contentType, cacheControl }) {
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const region = 'auto';
  const service = 's3';
  const payloadHash = sha256Hex(body);
  const canonicalUri = `/${bucket}/${objectKey.split('/').map(encodeURIComponent).join('/')}`;

  const canonicalHeaders = [
    `cache-control:${cacheControl}`,
    `content-type:${contentType}`,
    `host:${S3_HOST}`,
    `x-amz-content-sha256:${payloadHash}`,
    `x-amz-date:${amzDate}`
  ].join('\n') + '\n';
  const signedHeaders = 'cache-control;content-type;host;x-amz-content-sha256;x-amz-date';

  const canonicalRequest = [
    'PUT',
    canonicalUri,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash
  ].join('\n');

  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest)
  ].join('\n');

  const kDate = hmacSha256(`AWS4${creds.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');

  return {
    url: `https://${S3_HOST}${canonicalUri}`,
    headers: {
      Host: S3_HOST,
      'Content-Type': contentType,
      'Cache-Control': cacheControl,
      'Content-Length': String(body.length),
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
      Authorization: `AWS4-HMAC-SHA256 Credential=${creds.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`
    }
  };
}

function formatSize(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

async function uploadObject({ creds, objectKey, filePath, contentType, cacheControl = CACHE_CONTROL }) {
  const body = fs.readFileSync(filePath);
  let lastError = null;

  for (let attempt = 1; attempt <= 4; attempt += 1) {
    try {
      const { url, headers } = signS3Put({
        creds,
        bucket: BUCKET_NAME,
        objectKey,
        body,
        contentType,
        cacheControl
      });
      const res = await fetch(url, {
        method: 'PUT',
        headers,
        body,
        signal: AbortSignal.timeout(120_000)
      });

      if (res.ok) {
        return {
          key: objectKey,
          size: body.length,
          etag: (res.headers.get('etag') || '').replace(/"/g, '') || null
        };
      }

      const text = await res.text().catch(() => '');
      lastError = new Error(`HTTP ${res.status} uploading ${objectKey}: ${text.slice(0, 240)}`);
      if (res.status < 500 && res.status !== 429) throw lastError;
    } catch (err) {
      lastError = err;
    }
    await new Promise(r => setTimeout(r, 1200 * attempt));
  }

  throw lastError || new Error(`Failed uploading ${objectKey}`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const creds = loadS3Credentials();

  if (args.bundlePath) {
    const key = args.bundleKey || `v1/bundles/${path.basename(args.bundlePath)}`;
    const ct = args.bundlePath.endsWith('.gz') ? 'application/gzip' : 'application/octet-stream';
    const res = await uploadObject({ creds, objectKey: key, filePath: args.bundlePath, contentType: ct });
    console.log(JSON.stringify({
      uploaded: res,
      publicUrl: `${PUBLIC_BASE_URL}/${key}`
    }, null, 2));
    return;
  }

  const videosDir = path.join(SOURCE_DIR, 'videos');
  const postersDir = path.join(SOURCE_DIR, 'posters');
  const manifestPath = path.join(SOURCE_DIR, 'r2-upload-manifest.json');
  const manifest = fs.existsSync(manifestPath)
    ? JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
    : { bucket: BUCKET_NAME, publicBaseUrl: PUBLIC_BASE_URL, objects: {} };

  const tasks = [];
  const posterFiles = fs.readdirSync(postersDir).filter(f => f.endsWith('.webp')).sort();
  const videoFiles = fs.readdirSync(videosDir).filter(f => f.endsWith('.mp4')).sort();

  const selectedPosters = args.sample ? posterFiles.slice(0, 1) : posterFiles;
  const selectedVideos = args.sample ? videoFiles.slice(0, 1) : videoFiles;

  for (const file of selectedPosters) {
    const filePath = path.join(postersDir, file);
    const size = fs.statSync(filePath).size;
    const key = `v1/exercises/posters/${file}`;
    if (manifest.objects[key]?.size === size) continue;
    tasks.push({ key, filePath, size, contentType: 'image/webp' });
  }

  for (const file of selectedVideos) {
    const filePath = path.join(videosDir, file);
    const size = fs.statSync(filePath).size;
    const key = `v1/exercises/videos/${file}`;
    if (manifest.objects[key]?.size === size) continue;
    tasks.push({ key, filePath, size, contentType: 'video/mp4' });
  }

  const totalBytes = tasks.reduce((acc, t) => acc + t.size, 0);
  console.log(`Uploading ${tasks.length} objects (${formatSize(totalBytes)}) via R2 S3 API to '${BUCKET_NAME}' (concurrency=${args.concurrency})...`);

  const startedAt = Date.now();
  let completed = 0;
  let uploadedBytes = 0;
  const failures = [];
  let cursor = 0;

  function flushManifest() {
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  }

  async function worker() {
    while (true) {
      const idx = cursor++;
      if (idx >= tasks.length) return;
      const task = tasks[idx];
      try {
        const res = await uploadObject({
          creds,
          objectKey: task.key,
          filePath: task.filePath,
          contentType: task.contentType
        });
        manifest.objects[task.key] = { size: res.size, etag: res.etag, uploadedAt: new Date().toISOString() };
        uploadedBytes += res.size;
      } catch (err) {
        failures.push({ key: task.key, error: err.message });
      }
      completed += 1;
      if (completed % 50 === 0 || completed === tasks.length) {
        flushManifest();
        const elapsedSec = Math.round((Date.now() - startedAt) / 1000);
        console.log(`Uploaded ${completed}/${tasks.length} (${formatSize(uploadedBytes)} / ${formatSize(totalBytes)}) in ${elapsedSec}s | Failures: ${failures.length}`);
      }
    }
  }

  await Promise.all(Array.from({ length: Math.max(1, Math.min(16, args.concurrency)) }, () => worker()));
  flushManifest();

  console.log(JSON.stringify({
    bucket: BUCKET_NAME,
    publicBaseUrl: PUBLIC_BASE_URL,
    totalInManifest: Object.keys(manifest.objects).length,
    uploadedThisRun: completed - failures.length,
    failuresCount: failures.length,
    failures: failures.slice(0, 20),
    elapsedSeconds: Math.round((Date.now() - startedAt) / 1000)
  }, null, 2));

  if (failures.length > 0) process.exit(1);
}

await main();
