'use strict';

// 目录扫描缓存：用目录树的 mtime 签名做失效判断，避免每次打开都 stat 全部图片。
// 签名只列目录不读图片，比完整扫描快一个数量级。

const fsp = require('node:fs/promises');
const path = require('node:path');

const MAX_ENTRIES = 24;
const MAX_ENTRY_BYTES = 24 * 1024 * 1024;

function createScanCache(storePath, enabled = true) {
  let map = null;
  let loadPromise = null;
  let writeSeq = 0;
  let writeChain = Promise.resolve();

  async function ensureLoaded() {
    if (map) return;
    if (!loadPromise) {
      loadPromise = (async () => {
        try {
          const raw = await fsp.readFile(storePath, 'utf8');
          const data = JSON.parse(raw);
          map = data && Array.isArray(data.entries) ? new Map(data.entries) : new Map();
        } catch {
          map = new Map();
        }
      })();
    }
    await loadPromise;
  }

  async function signature(dir, recursive) {
    const root = path.resolve(dir);
    const queue = [root];
    const parts = [];
    while (queue.length) {
      const current = queue.shift();
      let entries;
      let stat;
      try {
        entries = await fsp.readdir(current, { withFileTypes: true });
        stat = await fsp.stat(current);
      } catch {
        return null;
      }
      parts.push(`${current}|${Math.round(stat.mtimeMs)}|${entries.length}`);
      if (recursive) {
        for (const entry of entries) {
          if (entry.isDirectory() && !entry.name.startsWith('.')) queue.push(path.join(current, entry.name));
        }
      }
    }
    return parts.sort().join('\n');
  }

  async function get(dir, recursive) {
    if (!enabled) return null;
    await ensureLoaded();
    const key = `${path.resolve(dir)}|${recursive ? 'r' : 's'}`;
    const entry = map.get(key);
    if (!entry) return null;
    const sig = await signature(dir, recursive);
    if (!sig || sig !== entry.sig) {
      map.delete(key);
      return null;
    }
    return entry.result;
  }

  async function set(dir, recursive, result) {
    if (!enabled || !result || !Array.isArray(result.files)) return;
    const payload = JSON.stringify(result);
    if (payload.length > MAX_ENTRY_BYTES) return;
    await ensureLoaded();
    const sig = await signature(dir, recursive);
    if (!sig) return;
    const key = `${path.resolve(dir)}|${recursive ? 'r' : 's'}`;
    map.delete(key);
    map.set(key, { sig, result });
    while (map.size > MAX_ENTRIES) map.delete(map.keys().next().value);
    const snapshot = JSON.stringify({ entries: [...map] });
    const persist = writeChain.then(async () => {
      await fsp.mkdir(path.dirname(storePath), { recursive: true });
      const temp = `${storePath}.${process.pid}.${++writeSeq}.tmp`;
      await fsp.writeFile(temp, snapshot, 'utf8');
      try {
        await fsp.rename(temp, storePath);
      } catch (error) {
        await fsp.rm(temp, { force: true }).catch(() => {});
        throw error;
      }
    }).catch(() => {
      // 缓存写失败不影响扫描结果
    });
    writeChain = persist;
    await persist;
  }

  return { get, set };
}

module.exports = { createScanCache };
