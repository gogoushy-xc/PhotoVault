'use strict';

const path = require('node:path');
const fsp = require('node:fs').promises;
const { pathToFileURL } = require('node:url');

const SUPPORTED_EXTENSIONS = new Set([
  '.jpg', '.jpeg', '.jfif',
  '.png', '.webp', '.avif', '.gif', '.bmp', '.svg', '.ico',
  '.heic', '.heif', '.hif'
]);

const HEIC_EXTENSIONS = new Set(['.heic', '.heif', '.hif']);

const collator = new Intl.Collator('zh-Hans-CN', {
  numeric: true,
  sensitivity: 'base'
});

function extOf(filePath) {
  return path.extname(filePath).toLowerCase();
}

function isSupportedImage(filePath) {
  return SUPPORTED_EXTENSIONS.has(extOf(filePath));
}

function isHeic(filePath) {
  return HEIC_EXTENSIONS.has(extOf(filePath));
}

function toFileInfo(fullPath, stat) {
  const ext = extOf(fullPath);
  const name = path.basename(fullPath);
  return {
    path: fullPath,
    url: pathToFileURL(fullPath).href,
    name,
    ext: ext.slice(1),
    kind: HEIC_EXTENSIONS.has(ext) ? 'heic' : 'image',
    size: stat.size,
    mtimeMs: stat.mtimeMs
  };
}

async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  async function run() {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await worker(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return results;
}

async function readImageStat(fullPath, errors) {
  try {
    const stat = await fsp.stat(fullPath);
    if (!stat.isFile()) return null;
    return toFileInfo(fullPath, stat);
  } catch (error) {
    if (Array.isArray(errors)) errors.push({ path: fullPath, message: error.message });
    return null;
  }
}

function createProgressReporter(options = {}) {
  const callback = typeof options.onProgress === 'function' ? options.onProgress : null;
  if (!callback) return () => {};
  const every = Math.max(1, Number(options.progressEvery) || 8);
  const interval = Math.max(50, Number(options.progressMs) || 140);
  let lastAt = 0;
  return (folders, images, current, force = false) => {
    const now = Date.now();
    if (!force && folders % every !== 0 && now - lastAt < interval) return;
    lastAt = now;
    try {
      callback({ folders, images, current: current || '' });
    } catch {
      // Progress reporting must never break a scan.
    }
  };
}

async function scanFolder(dir, options = {}) {
  const recursive = Boolean(options.recursive);
  const maxFiles = Math.min(Number(options.maxFiles) || 50000, 100000);
  const isCanceled = typeof options.isCanceled === 'function' ? options.isCanceled : () => false;
  const stepDelayMs = Math.max(0, Math.min(Number(options.stepDelayMs) || 0, 500));
  const progress = createProgressReporter(options);
  const errors = [];
  const files = [];
  const queue = [path.resolve(dir)];
  let dirsScanned = 0;
  let truncated = false;
  let canceled = false;

  progress(0, 0, queue[0], true);

  while (queue.length > 0 && files.length < maxFiles) {
    if (isCanceled()) {
      canceled = true;
      break;
    }
    const current = queue.shift();
    let entries;
    try {
      entries = await fsp.readdir(current, { withFileTypes: true });
    } catch (error) {
      errors.push({ path: current, message: error.message });
      continue;
    }
    dirsScanned += 1;
    entries.sort((a, b) => collator.compare(a.name, b.name));

    const imagePaths = [];
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (recursive) queue.push(fullPath);
      } else if (entry.isFile() && isSupportedImage(fullPath)) {
        imagePaths.push(fullPath);
      }
    }

    const infos = await mapLimit(imagePaths, 24, (imagePath) => readImageStat(imagePath, errors));
    for (const info of infos) {
      if (!info) continue;
      files.push(info);
      if (files.length >= maxFiles) {
        truncated = true;
        break;
      }
    }
    progress(dirsScanned, files.length, current);
    if (isCanceled()) {
      canceled = true;
      break;
    }
    if (stepDelayMs) {
      await new Promise((resolve) => setTimeout(resolve, stepDelayMs));
    }
  }

  progress(dirsScanned, files.length, '', true);
  files.sort((a, b) => collator.compare(a.name, b.name) || a.path.localeCompare(b.path, 'zh-Hans-CN'));
  const folder = path.resolve(dir);
  return { files, errors, dirsScanned, truncated, canceled, folder, tree: buildFolderTree(folder, files) };
}

function createFolderNode(fullPath, name, relPath, parentPath) {
  return {
    path: fullPath,
    name,
    relPath,
    parentPath,
    directCount: 0,
    totalCount: 0,
    children: [],
    childMap: new Map()
  };
}

function buildFolderTree(root, files) {
  const resolvedRoot = path.resolve(root);
  const rootName = path.basename(resolvedRoot) || path.parse(resolvedRoot).root || resolvedRoot;
  const tree = createFolderNode(resolvedRoot, rootName, '', null);

  for (const file of files) {
    if (!file || typeof file.path !== 'string') continue;
    const relative = path.relative(resolvedRoot, file.path);
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) continue;
    const segments = relative.split(path.sep);
    segments.pop();
    let node = tree;
    let currentPath = resolvedRoot;
    let relPath = '';
    for (const segment of segments) {
      currentPath = path.join(currentPath, segment);
      relPath = relPath ? `${relPath}/${segment}` : segment;
      let child = node.childMap.get(segment);
      if (!child) {
        child = createFolderNode(currentPath, segment, relPath, node.path);
        node.childMap.set(segment, child);
        node.children.push(child);
      }
      node = child;
    }
    node.directCount += 1;
  }

  const finalize = (node) => {
    node.children.sort((a, b) => collator.compare(a.name, b.name));
    node.totalCount = node.directCount + node.children.reduce((sum, child) => sum + finalize(child), 0);
    delete node.childMap;
    return node.totalCount;
  };
  finalize(tree);
  return tree;
}

async function loadPaths(inputPaths, options = {}) {
  const recursive = Boolean(options.recursive);
  const maxFiles = Math.min(Number(options.maxFiles) || 50000, 100000);
  const isCanceled = typeof options.isCanceled === 'function' ? options.isCanceled : () => false;
  const errors = [];
  const files = [];
  const folders = [];
  const seen = new Set();
  let truncated = false;
  let canceled = false;
  let scannedFolders = 0;
  let scannedImages = 0;

  const report = (progress) => {
    if (typeof options.onProgress !== 'function') return;
    try {
      options.onProgress({
        folders: scannedFolders + (Number(progress.folders) || 0),
        images: scannedImages + (Number(progress.images) || 0),
        current: progress.current || ''
      });
    } catch {
      // Progress reporting must never break loading.
    }
  };

  for (const input of inputPaths) {
    if (typeof input !== 'string' || !input.trim()) continue;
    if (isCanceled()) {
      canceled = true;
      break;
    }
    const resolved = path.resolve(input);
    let stat;
    try {
      stat = await fsp.stat(resolved);
    } catch (error) {
      errors.push({ path: resolved, message: error.message });
      continue;
    }

    if (stat.isDirectory()) {
      folders.push(resolved);
      const result = await scanFolder(resolved, {
        recursive,
        maxFiles,
        isCanceled,
        progressEvery: options.progressEvery,
        progressMs: options.progressMs,
        stepDelayMs: options.stepDelayMs,
        onProgress: report
      });
      scannedFolders += result.dirsScanned;
      scannedImages += result.files.length;
      errors.push(...result.errors);
      truncated = truncated || result.truncated;
      for (const file of result.files) {
        if (seen.has(file.path)) continue;
        seen.add(file.path);
        files.push(file);
      }
      if (result.canceled) {
        canceled = true;
        break;
      }
    } else if (stat.isFile() && isSupportedImage(resolved)) {
      const info = toFileInfo(resolved, stat);
      if (!seen.has(info.path)) {
        seen.add(info.path);
        files.push(info);
        scannedImages += 1;
        report({ folders: 0, images: 0, current: resolved });
      }
    } else {
      errors.push({ path: resolved, message: '不是支持的图片格式' });
    }
    if (files.length >= maxFiles) {
      truncated = true;
      break;
    }
  }

  files.sort((a, b) => collator.compare(a.name, b.name) || a.path.localeCompare(b.path, 'zh-Hans-CN'));
  const folder = folders.length === 1 ? folders[0] : null;
  const trees = folders
    .map((root) => buildFolderTree(root, files))
    .filter((tree) => tree.totalCount > 0);
  return {
    files,
    errors,
    folder,
    folders,
    trees,
    tree: trees.length === 1 ? trees[0] : null,
    truncated,
    canceled
  };
}

const SKIP_SYSTEM_DIRS = new Set([
  '$recycle.bin',
  'system volume information',
  'config.msi',
  'recovery'
]);

function isVisibleSubdir(name) {
  if (!name || name.startsWith('.')) return false;
  return !SKIP_SYSTEM_DIRS.has(name.toLowerCase());
}

function accessWithTimeout(targetPath, timeoutMs = 400) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (ok) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(ok);
    };
    const timer = setTimeout(() => done(false), Math.max(50, Number(timeoutMs) || 400));
    if (timer.unref) timer.unref();
    fsp.access(targetPath).then(() => done(true), () => done(false));
  });
}

async function listSystemRoots(appRef) {
  const quick = [];
  if (appRef && typeof appRef.getPath === 'function') {
    const candidates = [
      ['pictures', '图片'],
      ['desktop', '桌面'],
      ['downloads', '下载']
    ];
    for (const [key, label] of candidates) {
      try {
        const dirPath = appRef.getPath(key);
        if (!dirPath) continue;
        const stat = await fsp.stat(dirPath);
        if (stat.isDirectory()) quick.push({ name: label, path: path.resolve(dirPath), kind: key });
      } catch {
        // ignore missing user folder
      }
    }
  }

  const drives = [];
  if (process.platform === 'win32') {
    const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
    const checks = await Promise.all(letters.map(async (letter) => {
      const root = `${letter}:\\`;
      const ok = await accessWithTimeout(root, 400);
      return ok ? { name: `本地磁盘 (${letter}:)`, path: root, kind: 'drive' } : null;
    }));
    for (const item of checks) {
      if (item) drives.push(item);
    }
  } else {
    const home = process.env.HOME;
    if (home) drives.push({ name: path.basename(home) || '主目录', path: path.resolve(home), kind: 'drive' });
    drives.push({ name: '根目录 (/)', path: '/', kind: 'drive' });
  }
  return { quick, drives };
}

async function listSubdirectories(dirPath) {
  const resolved = path.resolve(dirPath);
  const entries = await fsp.readdir(resolved, { withFileTypes: true });
  const dirs = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !isVisibleSubdir(entry.name)) continue;
    dirs.push({ name: entry.name, path: path.join(resolved, entry.name) });
  }
  dirs.sort((a, b) => collator.compare(a.name, b.name));
  return dirs;
}

function buildBreadcrumbs(dirPath) {
  const resolved = path.resolve(dirPath);
  const parsed = path.parse(resolved);
  const root = parsed.root;
  const crumbs = [{ name: root.replace(/[\\/]+$/, '') || root, path: root }];
  const rel = path.relative(root, resolved);
  if (rel) {
    const parts = rel.split(path.sep).filter(Boolean);
    let current = root;
    for (const part of parts) {
      current = path.join(current, part);
      crumbs.push({ name: part, path: current });
    }
  }
  return crumbs;
}

async function readDirStat(item) {
  try {
    const stat = await fsp.stat(item.path);
    return { ...item, mtimeMs: stat.mtimeMs };
  } catch {
    return { ...item, mtimeMs: 0 };
  }
}

async function browseDirectory(dirPath) {
  const resolved = path.resolve(dirPath);
  const entries = await fsp.readdir(resolved, { withFileTypes: true });
  const rawDirs = [];
  const imagePaths = [];
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (!isVisibleSubdir(entry.name)) continue;
      rawDirs.push({ name: entry.name, path: path.join(resolved, entry.name) });
    } else if (entry.isFile() && !entry.name.startsWith('.')) {
      const fullPath = path.join(resolved, entry.name);
      if (isSupportedImage(fullPath)) imagePaths.push(fullPath);
    }
  }
  const dirs = (await mapLimit(rawDirs, 24, readDirStat))
    .sort((a, b) => collator.compare(a.name, b.name));
  const infos = (await mapLimit(imagePaths, 24, (imagePath) => readImageStat(imagePath)))
    .filter(Boolean)
    .sort((a, b) => collator.compare(a.name, b.name));
  const parentCandidate = path.dirname(resolved);
  const parent = parentCandidate && parentCandidate !== resolved ? parentCandidate : null;
  return {
    folder: resolved,
    parent,
    breadcrumbs: buildBreadcrumbs(resolved),
    dirs,
    images: infos
  };
}

async function findFolderCover(dirPath) {
  const resolved = path.resolve(dirPath);
  let dirMtimeMs = 0;
  try {
    const stat = await fsp.stat(resolved);
    dirMtimeMs = stat.mtimeMs || 0;
  } catch {
    return null;
  }
  let entries;
  try {
    entries = await fsp.readdir(resolved, { withFileTypes: true });
  } catch {
    return null;
  }
  entries.sort((a, b) => collator.compare(a.name, b.name));
  const directImages = [];
  const subdirs = [];
  for (const entry of entries) {
    if (entry.isFile() && !entry.name.startsWith('.')) {
      const full = path.join(resolved, entry.name);
      if (isSupportedImage(full)) directImages.push(full);
    } else if (entry.isDirectory() && isVisibleSubdir(entry.name)) {
      subdirs.push(path.join(resolved, entry.name));
    }
  }
  if (directImages.length) {
    return { imagePath: directImages[0], directCount: directImages.length, dirMtimeMs };
  }
  for (const sub of subdirs.slice(0, 4)) {
    try {
      const subEntries = await fsp.readdir(sub, { withFileTypes: true });
      subEntries.sort((a, b) => collator.compare(a.name, b.name));
      for (const entry of subEntries) {
        if (entry.isFile() && !entry.name.startsWith('.')) {
          const full = path.join(sub, entry.name);
          if (isSupportedImage(full)) {
            return { imagePath: full, directCount: 0, dirMtimeMs };
          }
        }
      }
    } catch {
      // ignore unreadable subdir
    }
  }
  return null;
}

module.exports = {
  SUPPORTED_EXTENSIONS,
  HEIC_EXTENSIONS,
  collator,
  isSupportedImage,
  isHeic,
  extOf,
  scanFolder,
  loadPaths,
  buildFolderTree,
  accessWithTimeout,
  listSystemRoots,
  listSubdirectories,
  browseDirectory,
  findFolderCover
};
