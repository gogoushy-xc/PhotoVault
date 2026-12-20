'use strict';

const { nativeImage } = require('electron');
const { Worker } = require('node:worker_threads');
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL, fileURLToPath } = require('node:url');
const sizeOf = require('image-size');
const exifr = require('exifr');
const { isHeic, extOf, isSupportedImage } = require('./library');

const WORKER_PATH = path.join(__dirname, 'heic-worker.js');
const THUMB_DEFAULT = 360;
const PREVIEW_DEFAULT = 1600;
const JPEG_ALPHA_EXTS = new Set(['png', 'gif', 'webp', 'avif', 'svg', 'ico']);
const THUMBS_MAX_BYTES = 128 * 1024 * 1024;
const THUMBS_MAX_FILES = 15000;
const MEDIA_MAX_BYTES = 192 * 1024 * 1024;
const MEDIA_MAX_FILES = 2000;
const CACHE_MAX_BYTES = THUMBS_MAX_BYTES + MEDIA_MAX_BYTES;
const CACHE_MAX_FILES = THUMBS_MAX_FILES + MEDIA_MAX_FILES;
const CACHE_TRIM_RATIO = 0.85;
const CACHE_RECENT_GRACE_MS = 60 * 1000;
const CACHE_TOUCH_INTERVAL_MS = 60 * 60 * 1000;

let cacheRoot = '';
let cacheReady = null;
let pool = null;
let tempCounter = 0;
let thumbsBytes = 0;
let thumbsFiles = 0;
let mediaBytes = 0;
let mediaFiles = 0;
let cacheSweepTimer = null;
let cacheSweepRunning = false;

const cacheInflight = new Map();
const heicInflight = new Map();
const metaCache = new Map();
const dimensionCache = new Map();
const liveDirCache = new Map();

class HeicPool {
  constructor(size = 2) {
    this.size = Math.max(1, Math.min(size, 4));
    this.workers = new Set();
    this.idle = [];
    this.queue = [];
    this.seq = 0;
    this.closed = false;
    for (let index = 0; index < this.size; index += 1) this.spawn();
  }

  spawn() {
    if (this.closed) return null;
    let worker;
    try {
      worker = new Worker(WORKER_PATH);
    } catch (error) {
      console.error('[heic] worker 启动失败', error);
      return null;
    }
    worker.current = null;
    this.workers.add(worker);

    worker.on('message', (message) => {
      const task = worker.current;
      worker.current = null;
      if (task) {
        if (message && message.error) {
          task.reject(new Error(message.error));
        } else {
          task.resolve(Buffer.from(message.data));
        }
      }
      if (!this.closed) {
        this.idle.push(worker);
        this.dispatch();
      }
    });

    const retire = (error) => {
      if (!this.workers.has(worker)) return;
      this.workers.delete(worker);
      this.idle = this.idle.filter((item) => item !== worker);
      const task = worker.current;
      worker.current = null;
      if (task) task.reject(error instanceof Error ? error : new Error(String(error || 'HEIC 解码线程已退出')));
      if (!this.closed) {
        this.spawn();
        this.dispatch();
      }
    };

    worker.on('error', retire);
    worker.on('exit', (code) => {
      if (code !== 0) retire(new Error(`HEIC 解码线程退出 (${code})`));
      else retire(new Error('HEIC 解码线程已关闭'));
    });

    this.idle.push(worker);
    this.dispatch();
    return worker;
  }

  decode(buffer) {
    return new Promise((resolve, reject) => {
      this.queue.push({ id: ++this.seq, buffer, resolve, reject });
      this.dispatch();
    });
  }

  dispatch() {
    while (this.idle.length > 0 && this.queue.length > 0) {
      const worker = this.idle.pop();
      if (!this.workers.has(worker)) continue;
      const task = this.queue.shift();
      worker.current = task;
      try {
        worker.postMessage({ id: task.id, buffer: task.buffer, quality: 0.94 });
      } catch (error) {
        worker.current = null;
        task.reject(error);
        this.workers.delete(worker);
        try { worker.terminate(); } catch { /* noop */ }
        if (!this.closed) {
          this.spawn();
          this.dispatch();
        }
      }
    }
  }

  close() {
    this.closed = true;
    for (const worker of this.workers) {
      try { worker.terminate(); } catch { /* noop */ }
    }
    this.workers.clear();
    this.idle = [];
    for (const task of this.queue) task.reject(new Error('HEIC 解码器已关闭'));
    this.queue = [];
  }
}

function init(cacheDir) {
  cacheRoot = cacheDir;
  thumbsBytes = 0;
  thumbsFiles = 0;
  mediaBytes = 0;
  mediaFiles = 0;
  cacheReady = (async () => {
    for (const folder of ['thumbs', 'previews', 'full']) {
      await fsp.mkdir(path.join(cacheRoot, folder), { recursive: true });
    }
  })();
  pool = new HeicPool(2);
  refreshCacheUsage()
    .then(() => sweepCacheIfNeeded(true))
    .catch((error) => console.warn('[cache] 初始化缓存清理失败', error.message));
}

function close() {
  clearTimeout(cacheSweepTimer);
  cacheSweepTimer = null;
  if (pool) pool.close();
  pool = null;
}

function ensureReady() {
  if (!cacheReady) return Promise.reject(new Error('图像缓存服务尚未初始化'));
  return cacheReady;
}

function hashFor(parts) {
  return crypto.createHash('sha1').update(parts.join('|')).digest('hex').slice(0, 32);
}

function fileUrl(filePath) {
  return pathToFileURL(filePath).href;
}

async function getStat(filePath) {
  const stat = await fsp.stat(filePath);
  if (!stat.isFile()) throw new Error('文件不存在');
  return stat;
}

function cacheFile(filePath, stat, variant, max, ext) {
  const digest = hashFor([filePath, stat.mtimeMs, stat.size, variant, max || 0]);
  return path.join(cacheRoot, variant, `${digest}.${ext}`);
}

function bucketExceedsLimit() {
  return thumbsBytes > THUMBS_MAX_BYTES
    || thumbsFiles > THUMBS_MAX_FILES
    || mediaBytes > MEDIA_MAX_BYTES
    || mediaFiles > MEDIA_MAX_FILES;
}

async function atomicWrite(target, data, bucket = 'media') {
  const temp = `${target}.${process.pid}.${++tempCounter}.tmp`;
  await fsp.writeFile(temp, data);
  await fsp.rename(temp, target).catch(async (error) => {
    await fsp.rm(temp, { force: true }).catch(() => {});
    throw error;
  });
  const size = Buffer.isBuffer(data) ? data.length : 0;
  if (bucket === 'thumbs') {
    thumbsBytes += size;
    thumbsFiles += 1;
  } else {
    mediaBytes += size;
    mediaFiles += 1;
  }
  if (bucketExceedsLimit()) scheduleCacheSweep(5000);
}

async function fileUsable(filePath) {
  try {
    const stat = await fsp.stat(filePath);
    if (!stat.isFile() || stat.size === 0) return false;
    if (Date.now() - stat.mtimeMs > CACHE_TOUCH_INTERVAL_MS) {
      const now = new Date();
      fsp.utimes(filePath, now, now).catch(() => {});
    }
    return true;
  } catch {
    return false;
  }
}

async function decodeHeic(filePath, stat) {
  const key = `${filePath}|${stat.mtimeMs}|${stat.size}`;
  if (heicInflight.has(key)) return heicInflight.get(key);
  const promise = (async () => {
    const buffer = await fsp.readFile(filePath);
    if (!pool) throw new Error('HEIC 解码器未初始化');
    return pool.decode(buffer);
  })().finally(() => {
    heicInflight.delete(key);
  });
  heicInflight.set(key, promise);
  return promise;
}

/**
 * Return a HEIC's full-resolution JPEG. Full-resolution files are only
 * persisted for actual single-image views; thumbnails and strip previews
 * reuse an existing full cache but never fill the disk with one full JPEG per
 * thumbnail.
 */
async function loadHeicJpeg(filePath, stat, options = {}) {
  const warm = Boolean(options.warm);
  const target = cacheFile(filePath, stat, 'full', 0, 'jpg');
  if (await fileUsable(target)) {
    return { buffer: await fsp.readFile(target), target, cached: true };
  }

  const buffer = await decodeHeic(filePath, stat);
  if (warm) {
    if (!(await fileUsable(target))) {
      try {
        await atomicWrite(target, buffer, 'media');
      } catch (error) {
        console.warn('[heic] 全图缓存写入失败', error.message);
        throw new Error(`HEIC 缓存写入失败：${error.message}`);
      }
    }
  }
  return { buffer, target, cached: false };
}

function jpegTargetFor(filePath, variant, max, ext) {
  if (variant === 'thumbs' || variant === 'full') return 'jpg';
  const alpha = JPEG_ALPHA_EXTS.has(ext);
  return alpha ? 'png' : 'jpg';
}

async function createNativeThumbnail(filePath, max) {
  const image = await nativeImage.createThumbnailFromPath(filePath, { width: max, height: max });
  if (!image || image.isEmpty()) throw new Error('无法生成缩略图');
  return image;
}

async function buildThumbLike(filePath, variant, max) {
  const stat = await getStat(filePath);
  if (!isSupportedImage(filePath)) throw new Error('不支持的文件格式');
  const ext = extOf(filePath).slice(1);
  const outputExt = jpegTargetFor(filePath, variant, max, ext);
  const target = cacheFile(filePath, stat, variant, max, outputExt);
  if (await fileUsable(target)) {
    return { url: fileUrl(target), cached: true };
  }

  const key = target;
  if (cacheInflight.has(key)) return cacheInflight.get(key);

  const promise = (async () => {
    let image;
    if (isHeic(filePath)) {
      const full = await loadHeicJpeg(filePath, stat);
      image = nativeImage.createFromBuffer(full.buffer);
    } else {
      image = await createNativeThumbnail(filePath, max);
    }
    if (!image || image.isEmpty()) throw new Error('图像解码失败');

    const source = image.getSize();
    const scale = Math.min(1, max / Math.max(source.width, source.height));
    const width = Math.max(1, Math.round(source.width * scale));
    const height = Math.max(1, Math.round(source.height * scale));
    const resized = (width === source.width && height === source.height)
      ? image
      : image.resize({ width, height, quality: 'best' });
    const buffer = outputExt === 'png' ? resized.toPNG() : resized.toJPEG(variant === 'thumbs' ? 82 : 88);
    await atomicWrite(target, buffer, variant === 'thumbs' ? 'thumbs' : 'media');
    return { url: fileUrl(target), cached: false, width: source.width, height: source.height };
  })().finally(() => {
    cacheInflight.delete(key);
  });

  cacheInflight.set(key, promise);
  return promise;
}

async function getThumbnail(filePath, max = THUMB_DEFAULT) {
  await ensureReady();
  const safeMax = Math.max(64, Math.min(Number(max) || THUMB_DEFAULT, 1024));
  try {
    return await buildThumbLike(filePath, 'thumbs', safeMax);
  } catch (error) {
    try {
      const stat = await getStat(filePath);
      console.warn('[thumb] 生成失败，回退原图', filePath, error.message);
      return { url: fileUrl(filePath), cached: false, fallback: true, size: stat.size };
    } catch (statError) {
      throw new Error(`无法读取图片：${statError.message}`);
    }
  }
}

async function getPreview(filePath, max = PREVIEW_DEFAULT) {
  await ensureReady();
  const safeMax = Math.max(320, Math.min(Number(max) || PREVIEW_DEFAULT, 3200));
  try {
    return await buildThumbLike(filePath, 'previews', safeMax);
  } catch (error) {
    try {
      await getStat(filePath);
      console.warn('[preview] 生成失败，回退原图', filePath, error.message);
      return { url: fileUrl(filePath), cached: false, fallback: true };
    } catch (statError) {
      throw new Error(`无法读取图片：${statError.message}`);
    }
  }
}

async function getFullImage(filePath) {
  await ensureReady();
  const stat = await getStat(filePath);
  if (!isHeic(filePath)) {
    return { url: fileUrl(filePath), original: true };
  }
  const target = cacheFile(filePath, stat, 'full', 0, 'jpg');
  const key = target;
  if (cacheInflight.has(key)) return cacheInflight.get(key);
  const promise = loadHeicJpeg(filePath, stat, { warm: true })
    .then((full) => ({ url: fileUrl(full.target), cached: full.cached, original: false }))
    .finally(() => cacheInflight.delete(key));
  cacheInflight.set(key, promise);
  return promise;
}

function normalizeOrientation(value) {
  if (typeof value === 'string') {
    const text = value.toLowerCase();
    if (text.includes('90 cw')) return 6;
    if (text.includes('90 ccw') || text.includes('270 cw')) return 8;
    if (text.includes('180')) return 3;
    if (text.includes('mirror horizontal')) return 2;
    if (text.includes('mirror vertical')) return 4;
    if (text.includes('transpose')) return 5;
    if (text.includes('transverse')) return 7;
    if (/^[1-8]$/.test(text.trim())) value = Number(text.trim());
  }
  const num = Number(value);
  if (!Number.isFinite(num) || num < 1 || num > 8) return 1;
  return Math.round(num);
}

function safeDate(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

function cleanString(value) {
  if (value == null) return null;
  const text = String(value).replace(/\0/g, '').trim();
  return text || null;
}

function remember(cache, key, value, max) {
  if (cache.has(key)) cache.delete(key);
  cache.set(key, value);
  while (cache.size > max) {
    const oldest = cache.keys().next().value;
    cache.delete(oldest);
  }
  return value;
}

/**
 * Lightweight HDR/wide-gamut probe.
 *
 * This does not pretend to decode Apple's gain map. It reads container colour
 * metadata so the UI can tell the truth: an HDR source that is currently being
 * shown as its SDR base must not be labelled "HDR" in the viewer.
 */
async function probeHdr(filePath) {
  const ext = extOf(filePath);
  if (!['.heic', '.heif', '.hif', '.jpg', '.jpeg', '.jfif', '.avif', '.png'].includes(ext)) {
    return null;
  }
  let handle;
  try {
    handle = await fsp.open(filePath, 'r');
    const stat = await handle.stat();
    const length = Math.min(stat.size, 512 * 1024);
    const buffer = Buffer.alloc(length);
    await handle.read(buffer, 0, length, 0);
    const latin = buffer.toString('latin1');
    const lower = latin.toLowerCase();

    let colorSpace = null;
    let wideGamut = false;
    let hdrTransfer = null;
    const nclx = latin.indexOf('nclx');
    if (nclx >= 0 && nclx + 9 < buffer.length) {
      const primaries = buffer.readUInt16BE(nclx + 4);
      const transfer = buffer.readUInt16BE(nclx + 6);
      if (primaries === 12) {
        colorSpace = 'Display P3';
        wideGamut = true;
      } else if (primaries === 9) {
        colorSpace = 'BT.2020';
        wideGamut = true;
      } else if (primaries === 1) {
        colorSpace = 'sRGB';
      }
      if (transfer === 16) hdrTransfer = 'PQ';
      else if (transfer === 18) hdrTransfer = 'HLG';
    }

    if (!wideGamut && /Display P3|Display-P3|P3 D65/.test(latin)) {
      colorSpace = 'Display P3';
      wideGamut = true;
    }

    const gainMap = lower.includes('urn:com:apple:photo:2020:aux:hdrgainmap')
      || lower.includes('hdrgm:version')
      || lower.includes('hdrgm:');

    let bitDepth = null;
    const pixi = latin.indexOf('pixi');
    if (pixi >= 0 && pixi + 9 < buffer.length) {
      const channels = buffer.readUInt8(pixi + 8);
      let maxBits = 0;
      for (let index = 0; index < Math.min(channels, 4); index += 1) {
        const bits = buffer.readUInt8(pixi + 9 + index);
        if (bits > maxBits) maxBits = bits;
      }
      if (maxBits >= 8 && maxBits <= 16) bitDepth = maxBits;
    }

    const hdrSource = Boolean(gainMap || hdrTransfer);
    return {
      hdrSource,
      gainMap,
      wideGamut,
      transfer: hdrTransfer,
      bitDepth,
      colorSpace: colorSpace || (wideGamut ? '广色域' : 'sRGB'),
      displayMode: hdrSource
        ? (isHeic(filePath) ? 'SDR（HEIC 基准层）' : 'HDR 源 · 由系统与 Chromium 决定')
        : (wideGamut ? 'SDR · 广色域' : 'SDR')
    };
  } catch {
    return null;
  } finally {
    if (handle) await handle.close().catch(() => {});
  }
}

async function getMetadata(filePath) {
  await ensureReady();
  const stat = await getStat(filePath);
  const key = `${filePath}|${stat.mtimeMs}|${stat.size}`;
  if (metaCache.has(key)) return metaCache.get(key);
  const promise = (async () => {
    const ext = extOf(filePath).slice(1).toUpperCase();
    let width = 0;
    let height = 0;
    let type = ext;
    try {
      const dimensions = sizeOf(filePath);
      width = Number(dimensions.width) || 0;
      height = Number(dimensions.height) || 0;
      if (dimensions.type) type = String(dimensions.type).toUpperCase();
    } catch {
      // Some formats need a full decode. Try nativeImage as a fallback.
    }

    let raw = null;
    try {
      raw = await exifr.parse(filePath, { translateValues: false });
    } catch {
      raw = null;
    }

    if ((!width || !height) && !isHeic(filePath)) {
      try {
        const image = nativeImage.createFromPath(filePath);
        if (!image.isEmpty()) {
          const size = image.getSize();
          width = width || size.width;
          height = height || size.height;
        }
      } catch {
        // ignore
      }
    }

    const heic = isHeic(filePath);
    const hdr = await probeHdr(filePath);
    const orientation = heic ? 1 : normalizeOrientation(raw && raw.Orientation);
    const swap = orientation >= 5 && orientation <= 8;
    const displayWidth = swap ? height : width;
    const displayHeight = swap ? width : height;

    let gps = null;
    if (raw && Number.isFinite(raw.latitude) && Number.isFinite(raw.longitude)) {
      gps = { latitude: raw.latitude, longitude: raw.longitude };
    }

    const metadata = {
      path: filePath,
      name: path.basename(filePath),
      ext,
      type,
      kind: heic ? 'heic' : 'image',
      width,
      height,
      displayWidth,
      displayHeight,
      orientation,
      size: stat.size,
      mtimeMs: stat.mtimeMs,
      make: cleanString(raw && raw.Make),
      model: cleanString(raw && raw.Model),
      lens: cleanString(raw && raw.LensModel),
      software: cleanString(raw && raw.Software),
      iso: raw && Number.isFinite(Number(raw.ISO)) ? Number(raw.ISO) : null,
      fNumber: raw && Number.isFinite(Number(raw.FNumber)) ? Number(raw.FNumber) : null,
      exposureTime: raw && Number.isFinite(Number(raw.ExposureTime)) ? Number(raw.ExposureTime) : null,
      focalLength: raw && Number.isFinite(Number(raw.FocalLength)) ? Number(raw.FocalLength) : null,
      focalLength35: raw && Number.isFinite(Number(raw.FocalLengthIn35mmFormat)) ? Number(raw.FocalLengthIn35mmFormat) : null,
      dateTaken: safeDate(raw && (raw.DateTimeOriginal || raw.CreateDate || raw.ModifyDate)),
      gps,
      hdr,
      heic
    };

    remember(metaCache, key, metadata, 800);
    return metadata;  })();

  remember(metaCache, key, promise, 800);
  try {
    return await promise;
  } catch (error) {
    metaCache.delete(key);
    throw error;
  }
}

async function getClipboardImage(filePath) {
  await ensureReady();
  if (isHeic(filePath)) {
    const converted = await getFullImage(filePath);
    const image = nativeImage.createFromPath(fileURLToPath(converted.url));
    if (image.isEmpty()) throw new Error('HEIC 转换后仍无法读取');
    return image;
  }
  const image = nativeImage.createFromPath(filePath);
  if (image.isEmpty()) throw new Error('该格式暂不支持复制到剪贴板');
  return image;
}

async function getDimensions(filePath) {
  await ensureReady();
  const stat = await getStat(filePath);
  const key = `${filePath}|${stat.mtimeMs}|${stat.size}`;
  const cached = dimensionCache.get(key);
  if (cached) return cached;

  let width = 0;
  let height = 0;
  let orientation = 1;
  try {
    const dimensions = sizeOf(filePath);
    width = Number(dimensions.width) || 0;
    height = Number(dimensions.height) || 0;
    orientation = isHeic(filePath) ? 1 : normalizeOrientation(dimensions.orientation);
  } catch {
    // The rendered image will provide its natural dimensions if header parsing fails.
  }

  const swap = orientation >= 5 && orientation <= 8;
  const result = {
    width,
    height,
    displayWidth: swap ? height : width,
    displayHeight: swap ? width : height,
    orientation,
    size: stat.size,
    mtimeMs: stat.mtimeMs
  };

  remember(dimensionCache, key, result, 2000);
  return result;
}

async function liveCandidatesForDirectory(directory) {
  let stat;
  try {
    stat = await fsp.stat(directory);
  } catch {
    return new Map();
  }
  const cached = liveDirCache.get(directory);
  if (cached && cached.mtimeMs === stat.mtimeMs) {
    liveDirCache.delete(directory);
    liveDirCache.set(directory, cached);
    return cached.entries;
  }

  let entries;
  try {
    entries = await fsp.readdir(directory, { withFileTypes: true });
  } catch {
    return new Map();
  }
  const extensions = new Set(['.mov', '.mp4', '.m4v']);
  const byStem = new Map();
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const ext = path.extname(entry.name).toLowerCase();
    if (!extensions.has(ext)) continue;
    const stem = path.parse(entry.name).name.toLowerCase();
    let list = byStem.get(stem);
    if (!list) {
      list = [];
      byStem.set(stem, list);
    }
    list.push({ name: entry.name, ext });
  }
  const record = { mtimeMs: stat.mtimeMs, entries: byStem };
  liveDirCache.set(directory, record);
  while (liveDirCache.size > 200) {
    liveDirCache.delete(liveDirCache.keys().next().value);
  }
  return byStem;
}

async function findLiveVideo(filePath) {
  const stat = await getStat(filePath);
  const directory = path.dirname(filePath);
  const stem = path.parse(filePath).name.toLowerCase();
  const byStem = await liveCandidatesForDirectory(directory);
  const candidates = byStem.get(stem);
  if (!candidates || !candidates.length) return null;

  const priority = { '.mov': 0, '.mp4': 1, '.m4v': 2 };
  const sorted = candidates.slice().sort((a, b) => priority[a.ext] - priority[b.ext]);
  const selected = sorted[0];
  const videoPath = path.join(directory, selected.name);
  try {
    const videoStat = await fsp.stat(videoPath);
    if (!videoStat.isFile() || videoStat.size === 0) return null;
    return {
      path: videoPath,
      url: fileUrl(videoPath),
      name: selected.name,
      ext: selected.ext.slice(1),
      size: videoStat.size,
      mtimeMs: videoStat.mtimeMs,
      image: {
        path: filePath,
        size: stat.size,
        mtimeMs: stat.mtimeMs
      }
    };
  } catch {
    return null;
  }
}

async function scanCacheEntries() {
  const entries = [];
  for (const folder of ['thumbs', 'previews', 'full']) {
    const dir = path.join(cacheRoot, folder);
    const bucket = folder === 'thumbs' ? 'thumbs' : 'media';
    let names;
    try {
      names = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of names) {
      if (!entry.isFile()) continue;
      const full = path.join(dir, entry.name);
      try {
        const stat = await fsp.stat(full);
        entries.push({ path: full, name: entry.name, bucket, size: stat.size, mtimeMs: stat.mtimeMs });
      } catch {
        // File disappeared while scanning.
      }
    }
  }
  return entries;
}

async function refreshCacheUsage() {
  const entries = await scanCacheEntries();
  thumbsBytes = 0;
  thumbsFiles = 0;
  mediaBytes = 0;
  mediaFiles = 0;
  for (const entry of entries) {
    if (entry.name.endsWith('.tmp')) continue;
    if (entry.bucket === 'thumbs') {
      thumbsBytes += entry.size;
      thumbsFiles += 1;
    } else {
      mediaBytes += entry.size;
      mediaFiles += 1;
    }
  }
  return {
    bytes: thumbsBytes + mediaBytes,
    files: thumbsFiles + mediaFiles,
    buckets: {
      thumbs: { bytes: thumbsBytes, files: thumbsFiles, limitBytes: THUMBS_MAX_BYTES, limitFiles: THUMBS_MAX_FILES },
      media: { bytes: mediaBytes, files: mediaFiles, limitBytes: MEDIA_MAX_BYTES, limitFiles: MEDIA_MAX_FILES }
    }
  };
}

function scheduleCacheSweep(delay = 8000) {
  if (cacheSweepTimer) return;
  cacheSweepTimer = setTimeout(() => {
    cacheSweepTimer = null;
    sweepCacheIfNeeded().catch((error) => {
      console.warn('[cache] 清理失败', error.message);
    });
  }, delay);
  if (cacheSweepTimer.unref) cacheSweepTimer.unref();
}

async function trimBucket(candidates, maxBytes, maxFiles, now) {
  let bytes = 0;
  let files = 0;
  for (const entry of candidates) {
    bytes += entry.size;
    files += 1;
  }
  if (bytes <= maxBytes && files <= maxFiles) return { bytes, files };

  const targetBytes = Math.floor(maxBytes * CACHE_TRIM_RATIO);
  const targetFiles = Math.floor(maxFiles * CACHE_TRIM_RATIO);
  candidates.sort((a, b) => a.mtimeMs - b.mtimeMs);

  for (const entry of candidates) {
    if (bytes <= targetBytes && files <= targetFiles) break;
    if (now - entry.mtimeMs < CACHE_RECENT_GRACE_MS) continue;
    try {
      await fsp.rm(entry.path, { force: true });
      bytes -= entry.size;
      files -= 1;
    } catch {
      // The file may still be mapped by Chromium; try again next sweep.
    }
  }
  return { bytes: Math.max(0, bytes), files: Math.max(0, files) };
}

async function sweepCacheIfNeeded(force = false) {
  if (!cacheRoot || cacheSweepRunning) return;
  if (!force && !bucketExceedsLimit()) return;
  cacheSweepRunning = true;
  try {
    const entries = await scanCacheEntries();
    const now = Date.now();
    const thumbCandidates = [];
    const mediaCandidates = [];

    for (const entry of entries) {
      if (entry.name.endsWith('.tmp')) {
        if (now - entry.mtimeMs > 60 * 60 * 1000) {
          await fsp.rm(entry.path, { force: true }).catch(() => {});
        }
        continue;
      }
      if (entry.bucket === 'thumbs') thumbCandidates.push(entry);
      else mediaCandidates.push(entry);
    }

    const thumbUsage = await trimBucket(thumbCandidates, THUMBS_MAX_BYTES, THUMBS_MAX_FILES, now);
    const mediaUsage = await trimBucket(mediaCandidates, MEDIA_MAX_BYTES, MEDIA_MAX_FILES, now);

    thumbsBytes = thumbUsage.bytes;
    thumbsFiles = thumbUsage.files;
    mediaBytes = mediaUsage.bytes;
    mediaFiles = mediaUsage.files;

    if (bucketExceedsLimit()) {
      scheduleCacheSweep(60000);
    }
  } finally {
    cacheSweepRunning = false;
  }
}

async function getCacheStats() {
  await ensureReady();
  const usage = await refreshCacheUsage();
  return {
    ...usage,
    limitBytes: CACHE_MAX_BYTES,
    limitFiles: CACHE_MAX_FILES
  };
}

async function clearCache() {
  await ensureReady();
  clearTimeout(cacheSweepTimer);
  cacheSweepTimer = null;
  pool && pool.close && pool.close();
  pool = new HeicPool(2);
  heicInflight.clear();
  cacheInflight.clear();
  let removed = true;
  try {
    await fsp.rm(cacheRoot, { recursive: true, force: true, maxRetries: 2, retryDelay: 120 });
  } catch (error) {
    removed = false;
    console.warn('[cache] 部分缓存文件正在使用，稍后重试', error.message);
  }
  thumbsBytes = 0;
  thumbsFiles = 0;
  mediaBytes = 0;
  mediaFiles = 0;
  cacheReady = (async () => {
    for (const folder of ['thumbs', 'previews', 'full']) {
      await fsp.mkdir(path.join(cacheRoot, folder), { recursive: true });
    }
  })();
  await cacheReady;
  return { removed };
}

module.exports = {
  init,
  close,
  getThumbnail,
  getPreview,
  getFullImage,
  getMetadata,
  getDimensions,
  findLiveVideo,
  getClipboardImage,
  getCacheStats,
  clearCache
};
