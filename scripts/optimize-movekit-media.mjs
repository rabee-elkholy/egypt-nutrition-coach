#!/usr/bin/env node
/**
 * MoveKit Exercise Media Optimizer & Quality-Comparison Sampler
 *
 * Optimizes licensed MoveKit MP4 exercise loops (H.264, silent `-an`, `+faststart`)
 * and PNG exercise posters (sharp WebP) for Cloudflare R2 public CDN delivery.
 *
 * Usage:
 *   node scripts/optimize-movekit-media.mjs --sample
 *   node scripts/optimize-movekit-media.mjs --all --preset 720p --concurrency 4
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

const MOVEKIT_ROOT = process.env.MOVEKIT_ROOT || 'E:\\Workouts videos';
const VIDEO_DIR = path.join(
  MOVEKIT_ROOT,
  'complete-exercise-library-fixes-20261112-11MGSbUqaQ1FnSYQ7PUrbCGXMhNbWJ'
);
const POSTER_DIR = path.join(
  MOVEKIT_ROOT,
  'complete-exercise-library-posters-HAyGORtLdL4VILpiqoGAHH9vEwgPsc',
  'posters'
);
const METADATA_PATH = path.join(
  MOVEKIT_ROOT,
  'complete-exercise-library-metadata',
  'metadata.json'
);

function parseArgs(argv) {
  const args = {
    mode: 'sample',
    preset: '720p',
    crf: 21,
    posterWidth: 720,
    posterQuality: 85,
    outputDir: null,
    concurrency: 4
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--sample') args.mode = 'sample';
    else if (a === '--all') args.mode = 'all';
    else if (a === '--preset' && argv[i + 1]) args.preset = argv[++i];
    else if (a === '--crf' && argv[i + 1]) args.crf = Number(argv[++i]);
    else if (a === '--poster-width' && argv[i + 1]) args.posterWidth = Number(argv[++i]);
    else if (a === '--poster-quality' && argv[i + 1]) args.posterQuality = Number(argv[++i]);
    else if (a === '--output' && argv[i + 1]) args.outputDir = argv[++i];
    else if (a === '--concurrency' && argv[i + 1]) args.concurrency = Number(argv[++i]);
  }
  if (!args.outputDir) {
    args.outputDir = args.mode === 'sample'
      ? path.join(MOVEKIT_ROOT, 'quality-test-samples')
      : path.join(MOVEKIT_ROOT, 'r2-optimized-catalog');
  }
  return args;
}

function resolveBinary(name) {
  // 1. Check PATH
  const probe = spawnSync(name, ['-version'], { encoding: 'utf8', windowsHide: true });
  if (probe.status === 0) return name;

  // 2. Check common Windows install locations (WinGet, Chocolatey, Scoop, local tools)
  const candidates = [
    process.env.FFMPEG_PATH,
    path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WinGet', 'Links', `${name}.exe`),
    `C:\\ffmpeg\\bin\\${name}.exe`,
    `C:\\ProgramData\\chocolatey\\bin\\${name}.exe`,
    path.join(process.env.USERPROFILE || '', 'scoop', 'shims', `${name}.exe`)
  ].filter(Boolean);

  // Also scan WinGet Packages dir for Gyan.FFmpeg
  const wingetPkgDir = path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WinGet', 'Packages');
  if (fs.existsSync(wingetPkgDir)) {
    for (const entry of fs.readdirSync(wingetPkgDir)) {
      if (entry.toLowerCase().includes('ffmpeg')) {
        const sub = path.join(wingetPkgDir, entry);
        for (const inner of fs.readdirSync(sub)) {
          const binPath = path.join(sub, inner, 'bin', `${name}.exe`);
          if (fs.existsSync(binPath)) candidates.push(binPath);
        }
      }
    }
  }

  for (const c of candidates) {
    if (fs.existsSync(c)) {
      const check = spawnSync(c, ['-version'], { encoding: 'utf8', windowsHide: true });
      if (check.status === 0) return c;
    }
  }

  // 3. Optional npm ffmpeg-static / ffprobe-static fallback
  try {
    if (name === 'ffmpeg') {
      const staticPath = require('ffmpeg-static');
      if (staticPath && fs.existsSync(staticPath)) return staticPath;
    }
    if (name === 'ffprobe') {
      const staticMod = require('ffprobe-static');
      if (staticMod?.path && fs.existsSync(staticMod.path)) return staticMod.path;
    }
  } catch {
    // Optional dependency not installed
  }

  return null;
}

function loadSharp() {
  try {
    return require('sharp');
  } catch {
    // Miniflare ships sharp in nested node_modules if hoisted sharp isn't present
    const candidates = [
      path.resolve('node_modules/sharp'),
      path.resolve('node_modules/miniflare/node_modules/sharp')
    ];
    for (const p of candidates) {
      if (fs.existsSync(p)) return require(p);
    }
    return null;
  }
}

function formatSize(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function probeVideo(ffprobeBin, filePath) {
  if (!ffprobeBin) return null;
  const out = execFileSync(ffprobeBin, [
    '-v', 'error',
    '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height,r_frame_rate,codec_name,bit_rate,pix_fmt',
    '-show_entries', 'format=duration,size,bit_rate',
    '-of', 'json',
    filePath
  ], { encoding: 'utf8', windowsHide: true });
  const parsed = JSON.parse(out);
  const stream = parsed.streams?.[0] || {};
  const format = parsed.format || {};
  return {
    width: stream.width,
    height: stream.height,
    codec: stream.codec_name,
    pixFmt: stream.pix_fmt,
    fps: stream.r_frame_rate,
    durationSec: Number(format.duration || 0).toFixed(2),
    bitrateKbps: Math.round(Number(format.bit_rate || stream.bit_rate || 0) / 1000),
    sizeBytes: Number(format.size || fs.statSync(filePath).size)
  };
}

function encodeVideo(ffmpegBin, inputPath, outputPath, { height, crf, preset = 'slow' }) {
  const vf = height
    ? `scale=-2:'min(${height},ih)':flags=lanczos`
    : 'scale=trunc(iw/2)*2:trunc(ih/2)*2';
  const args = [
    '-y',
    '-i', inputPath,
    '-an',
    '-c:v', 'libx264',
    '-profile:v', 'high',
    '-level', '4.0',
    '-pix_fmt', 'yuv420p',
    '-vf', vf,
    '-crf', String(crf),
    '-preset', preset,
    '-movflags', '+faststart',
    outputPath
  ];
  execFileSync(ffmpegBin, args, { stdio: 'pipe', windowsHide: true });
  return fs.statSync(outputPath).size;
}

async function encodePoster(sharp, inputPath, outputPath, { width, quality }) {
  sharp.cache(false);
  const inputBuf = fs.readFileSync(inputPath);
  const meta = await sharp(inputBuf).metadata();
  const { data: outBuf, info } = await sharp(inputBuf)
    .resize({ width, withoutEnlargement: true, kernel: sharp.kernel.lanczos3 })
    .webp({ quality, effort: 6, smartSubsample: true })
    .toBuffer({ resolveWithObject: true });
  fs.writeFileSync(outputPath, outBuf);
  return {
    origWidth: meta.width,
    origHeight: meta.height,
    origBytes: inputBuf.length,
    outWidth: info.width,
    outHeight: info.height,
    outBytes: outBuf.length
  };
}

async function runSample(args) {
  const metadata = JSON.parse(fs.readFileSync(METADATA_PATH, 'utf8'));
  const preferredSlugs = [
    'barbell-bench-press',
    'push-up',
    'barbell-squat',
    'bodyweight-squat',
    'dumbbell-bicep-curl',
    '90-90-hip-switches'
  ];

  const samples = [];
  for (const slug of preferredSlugs) {
    const match = metadata.find(item => item.slug === slug);
    if (match && samples.length < 3) {
      const vp = path.join(VIDEO_DIR, match.videoFile);
      const pp = path.join(POSTER_DIR, path.basename(match.posterFile || ''));
      if (fs.existsSync(vp) && fs.existsSync(pp)) samples.push(match);
    }
  }
  for (const item of metadata) {
    if (samples.length >= 3) break;
    if (samples.some(s => s.slug === item.slug)) continue;
    const vp = path.join(VIDEO_DIR, item.videoFile);
    const pp = path.join(POSTER_DIR, path.basename(item.posterFile || ''));
    if (fs.existsSync(vp) && fs.existsSync(pp)) samples.push(item);
  }

  fs.mkdirSync(args.outputDir, { recursive: true });
  const ffmpegBin = resolveBinary('ffmpeg');
  const ffprobeBin = resolveBinary('ffprobe');
  const sharp = loadSharp();

  console.log('=== Toolchain Status ===');
  console.log({
    ffmpeg: ffmpegBin || 'NOT_FOUND',
    ffprobe: ffprobeBin || 'NOT_FOUND',
    sharp: sharp ? 'AVAILABLE' : 'NOT_FOUND',
    outputDir: args.outputDir,
    sampleSlugs: samples.map(s => s.slug)
  });

  const report = [];

  for (const item of samples) {
    const slug = item.slug;
    const srcVideo = path.join(VIDEO_DIR, item.videoFile);
    const srcPoster = path.join(POSTER_DIR, path.basename(item.posterFile));

    const row = {
      slug,
      name: item.name,
      videoOriginalBytes: fs.statSync(srcVideo).size,
      posterOriginalBytes: fs.statSync(srcPoster).size
    };

    // Copy originals into sample dir for side-by-side visual comparison
    fs.copyFileSync(srcVideo, path.join(args.outputDir, `${slug}__1_ORIGINAL.mp4`));
    fs.copyFileSync(srcPoster, path.join(args.outputDir, `${slug}__1_ORIGINAL.png`));

    if (ffprobeBin) {
      row.videoProbe = probeVideo(ffprobeBin, srcVideo);
    }

    if (ffmpegBin) {
      const out720 = path.join(args.outputDir, `${slug}__2_720p_crf21.mp4`);
      const out1080 = path.join(args.outputDir, `${slug}__3_ORIGRES_crf21.mp4`);
      row.video720Bytes = encodeVideo(ffmpegBin, srcVideo, out720, { height: 720, crf: 21, preset: 'slow' });
      row.videoOrigResBytes = encodeVideo(ffmpegBin, srcVideo, out1080, { height: null, crf: 21, preset: 'slow' });
      row.video720SavingsPct = `${(100 - (row.video720Bytes / row.videoOriginalBytes) * 100).toFixed(1)}%`;
      row.videoOrigResSavingsPct = `${(100 - (row.videoOrigResBytes / row.videoOriginalBytes) * 100).toFixed(1)}%`;
    }

    if (sharp) {
      const p720 = path.join(args.outputDir, `${slug}__2_720px_q85.webp`);
      const p480 = path.join(args.outputDir, `${slug}__3_480px_q82.webp`);
      row.poster720 = await encodePoster(sharp, srcPoster, p720, { width: 720, quality: 85 });
      row.poster480 = await encodePoster(sharp, srcPoster, p480, { width: 480, quality: 82 });
    }

    report.push(row);
  }

  console.log('\n=== Sample Quality Comparison ===');
  for (const r of report) {
    console.log(`\n[${r.slug}] (${r.name})`);
    if (r.videoProbe) {
      console.log(`  Original Video : ${r.videoProbe.width}x${r.videoProbe.height} | ${r.videoProbe.codec} | ${r.videoProbe.fps} fps | ${r.videoProbe.durationSec}s | ${r.videoProbe.bitrateKbps} kbps | ${formatSize(r.videoOriginalBytes)}`);
    } else {
      console.log(`  Original Video : ${formatSize(r.videoOriginalBytes)}`);
    }
    if (r.video720Bytes) {
      console.log(`  720p CRF 21    : ${formatSize(r.video720Bytes)} (saved ${r.video720SavingsPct})`);
      console.log(`  OrigRes CRF 21 : ${formatSize(r.videoOrigResBytes)} (saved ${r.videoOrigResSavingsPct})`);
    }
    if (r.poster720) {
      console.log(`  Original PNG   : ${r.poster720.origWidth}x${r.poster720.origHeight} | ${formatSize(r.poster720.origBytes)}`);
      console.log(`  WebP 720px Q85 : ${r.poster720.outWidth}x${r.poster720.outHeight} | ${formatSize(r.poster720.outBytes)} (saved ${(100 - (r.poster720.outBytes / r.poster720.origBytes) * 100).toFixed(1)}%)`);
      console.log(`  WebP 480px Q82 : ${r.poster480.outWidth}x${r.poster480.outHeight} | ${formatSize(r.poster480.outBytes)} (saved ${(100 - (r.poster480.outBytes / r.poster480.origBytes) * 100).toFixed(1)}%)`);
    }
  }
}

function encodeVideoAsync(ffmpegBin, inputPath, outputPath, { height, crf, preset = 'slow', threads = 2 }) {
  return new Promise((resolve, reject) => {
    const tmpPath = `${outputPath}.tmp.mp4`;
    const vf = height
      ? `scale=-2:'min(${height},ih)':flags=lanczos`
      : 'scale=trunc(iw/2)*2:trunc(ih/2)*2';
    const args = [
      '-y',
      '-i', inputPath,
      '-an',
      '-c:v', 'libx264',
      '-profile:v', 'high',
      '-level', '4.0',
      '-pix_fmt', 'yuv420p',
      '-threads', String(threads),
      '-vf', vf,
      '-crf', String(crf),
      '-preset', preset,
      '-movflags', '+faststart',
      tmpPath
    ];
    const child = spawn(ffmpegBin, args, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
    let stderr = '';
    child.stderr.on('data', chunk => { stderr += chunk.toString(); });
    child.on('error', reject);
    child.on('close', code => {
      if (code !== 0) {
        try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch {}
        reject(new Error(`ffmpeg exited ${code} for ${path.basename(inputPath)}: ${stderr.slice(-300)}`));
        return;
      }
      fs.renameSync(tmpPath, outputPath);
      resolve(fs.statSync(outputPath).size);
    });
  });
}

function extractFallbackFrameAsync(ffmpegBin, videoPath, pngPath) {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegBin, [
      '-y', '-ss', '00:00:01', '-i', videoPath, '-vframes', '1', pngPath
    ], { stdio: 'ignore', windowsHide: true });
    child.on('error', reject);
    child.on('close', code => {
      if (code === 0 && fs.existsSync(pngPath)) resolve(pngPath);
      else reject(new Error(`Failed to extract fallback frame from ${videoPath}`));
    });
  });
}

async function runAll(args) {
  const ffmpegBin = resolveBinary('ffmpeg');
  const sharp = loadSharp();
  if (!ffmpegBin || !sharp) {
    console.error('Missing required binary: ffmpeg=', ffmpegBin, 'sharp=', Boolean(sharp));
    process.exit(1);
  }
  const metadata = JSON.parse(fs.readFileSync(METADATA_PATH, 'utf8'));
  const outVideosDir = path.join(args.outputDir, 'videos');
  const outPostersDir = path.join(args.outputDir, 'posters');
  fs.mkdirSync(outVideosDir, { recursive: true });
  fs.mkdirSync(outPostersDir, { recursive: true });

  const height = args.preset === 'orig' ? null : 720;
  const concurrency = Math.max(1, Math.min(8, args.concurrency || 4));
  const startedAt = Date.now();

  let totalOrigVideo = 0;
  let totalOutVideo = 0;
  let totalOrigPoster = 0;
  let totalOutPoster = 0;
  let processed = 0;
  let fallbackPosters = 0;
  const failures = [];
  let cursor = 0;

  async function worker() {
    while (true) {
      const idx = cursor++;
      if (idx >= metadata.length) return;
      const item = metadata[idx];
      const slug = item.slug;
      try {
        const srcVideo = path.join(VIDEO_DIR, item.videoFile);
        const dstVideo = path.join(outVideosDir, `${slug}.mp4`);
        if (fs.existsSync(srcVideo)) {
          totalOrigVideo += fs.statSync(srcVideo).size;
          if (!fs.existsSync(dstVideo)) {
            await encodeVideoAsync(ffmpegBin, srcVideo, dstVideo, {
              height,
              crf: args.crf,
              preset: 'slow',
              threads: 2
            });
          }
          totalOutVideo += fs.statSync(dstVideo).size;
        }

        const posterBase = path.basename(item.posterFile || '');
        let srcPoster = posterBase ? path.join(POSTER_DIR, posterBase) : null;
        const dstPoster = path.join(outPostersDir, `${slug}.webp`);
        const staleTmpPoster = `${dstPoster}.tmp.webp`;
        if (fs.existsSync(staleTmpPoster)) {
          try { fs.unlinkSync(staleTmpPoster); } catch {}
        }
        if (!fs.existsSync(dstPoster)) {
          let tmpFallbackPng = null;
          if ((!srcPoster || !fs.existsSync(srcPoster)) && fs.existsSync(srcVideo)) {
            tmpFallbackPng = path.join(outPostersDir, `${slug}.fallback.png`);
            await extractFallbackFrameAsync(ffmpegBin, srcVideo, tmpFallbackPng);
            srcPoster = tmpFallbackPng;
            fallbackPosters += 1;
          }
          if (srcPoster && fs.existsSync(srcPoster)) {
            totalOrigPoster += fs.statSync(srcPoster).size;
            await encodePoster(sharp, srcPoster, dstPoster, {
              width: args.posterWidth,
              quality: args.posterQuality
            });
            if (tmpFallbackPng && fs.existsSync(tmpFallbackPng)) fs.unlinkSync(tmpFallbackPng);
          }
        } else if (srcPoster && fs.existsSync(srcPoster)) {
          totalOrigPoster += fs.statSync(srcPoster).size;
        }
        if (fs.existsSync(dstPoster)) {
          totalOutPoster += fs.statSync(dstPoster).size;
        }
      } catch (err) {
        failures.push({ slug, error: err.message });
      }

      processed += 1;
      if (processed % 25 === 0 || processed === metadata.length) {
        const elapsedSec = Math.round((Date.now() - startedAt) / 1000);
        console.log(
          `Progress: ${processed}/${metadata.length} (${elapsedSec}s) | Videos: ${formatSize(totalOrigVideo)} -> ${formatSize(totalOutVideo)} | Posters: ${formatSize(totalOrigPoster)} -> ${formatSize(totalOutPoster)} | FallbackPosters: ${fallbackPosters} | Failures: ${failures.length}`
        );
      }
    }
  }

  console.log(`Starting parallel MoveKit optimization (${metadata.length} exercises, preset=${args.preset}, crf=${args.crf}, poster=${args.posterWidth}px Q${args.posterQuality}, concurrency=${concurrency}) -> ${args.outputDir}`);
  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  const summary = {
    totalExercises: metadata.length,
    videosDir: outVideosDir,
    postersDir: outPostersDir,
    videoCount: fs.readdirSync(outVideosDir).filter(f => f.endsWith('.mp4')).length,
    posterCount: fs.readdirSync(outPostersDir).filter(f => f.endsWith('.webp')).length,
    totalOrigVideoBytes: totalOrigVideo,
    totalOutVideoBytes: totalOutVideo,
    totalOrigPosterBytes: totalOrigPoster,
    totalOutPosterBytes: totalOutPoster,
    fallbackPosters,
    failures,
    elapsedSeconds: Math.round((Date.now() - startedAt) / 1000)
  };
  fs.writeFileSync(path.join(args.outputDir, 'optimization-summary.json'), JSON.stringify(summary, null, 2));
  console.log('\n=== Optimization Complete ===');
  console.log(JSON.stringify(summary, null, 2));
  if (failures.length > 0) process.exit(1);
}

const args = parseArgs(process.argv.slice(2));
if (args.mode === 'all') {
  await runAll(args);
} else {
  await runSample(args);
}
