'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Worker } = require('node:worker_threads');
const sizeOf = require('image-size');
const exifr = require('exifr');
const library = require('../src/main/library');

const root = path.resolve(__dirname, '..');
const demo = path.join(root, 'demo');
const workerPath = path.join(root, 'src', 'main', 'heic-worker.js');

function convertHeic(buffer) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(workerPath);
    worker.once('message', (message) => {
      worker.terminate();
      if (message.error) reject(new Error(message.error));
      else resolve(Buffer.from(message.data));
    });
    worker.once('error', reject);
    worker.postMessage({ id: 1, buffer, quality: 0.9 });
  });
}

(async () => {
  const checks = [];
  const check = (name, fn) => checks.push({ name, fn });

  check('扫描演示文件夹', async () => {
    const result = await library.scanFolder(demo);
    assert.strictEqual(result.files.length, 8, `应有 8 张演示图片，实际 ${result.files.length}`);
    assert.strictEqual(result.files.filter((file) => file.kind === 'heic').length, 2);
    assert.ok(result.files.every((file) => library.isSupportedImage(file.path)));
  });

  check('自然排序', async () => {
    const result = await library.scanFolder(demo);
    const names = result.files.map((file) => file.name);
    assert.deepStrictEqual(names, [
      '01-city-waterfront.heic',
      '02-night-street.heic',
      '03-golden-gate.jpg',
      '04-woodland-caribou.jpg',
      '05-coffee-mug.jpg',
      '06-nyc-taxis.jpg',
      '07-spiral-light.jpg',
      '08-starry-church.jpg'
    ]);
  });

  check('递归嗅探目录结构', async () => {
    const treeRoot = path.join(root, 'test-fixtures', 'tree');
    const result = await library.scanFolder(treeRoot, { recursive: true });
    assert.strictEqual(result.files.length, 6, `应嗅探到 6 张图片，实际 ${result.files.length}`);
    const tree = result.tree;
    assert.strictEqual(tree.directCount, 1);
    assert.strictEqual(tree.totalCount, 6);
    const street = tree.children.find((node) => node.name === 'street');
    const travel = tree.children.find((node) => node.name === 'travel');
    assert.ok(street && travel, '应包含 street 与 travel 子目录');
    assert.strictEqual(street.directCount, 1);
    assert.strictEqual(street.totalCount, 2);
    assert.strictEqual(street.children[0].name, 'night');
    assert.strictEqual(street.children[0].totalCount, 1);
    assert.strictEqual(travel.directCount, 0);
    assert.strictEqual(travel.totalCount, 3);
    assert.deepStrictEqual(travel.children.map((node) => node.name), ['beach', 'mountain']);
    assert.strictEqual(travel.children.find((node) => node.name === 'beach').totalCount, 2);

    const flat = await library.scanFolder(treeRoot, { recursive: false });
    assert.strictEqual(flat.files.length, 1);
    assert.strictEqual(flat.tree.totalCount, 1);
    assert.strictEqual(flat.tree.children.length, 0);

    const multiple = await library.loadPaths([
      path.join(treeRoot, 'street'),
      path.join(treeRoot, 'travel')
    ], { recursive: true });
    assert.strictEqual(multiple.trees.length, 2);
    assert.deepStrictEqual(multiple.trees.map((node) => node.totalCount), [2, 3]);
  });

  check('扫描进度与取消', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'liubai-scan-'));
    try {
      for (let index = 0; index < 12; index += 1) {
        fs.mkdirSync(path.join(dir, `d${index}`, `n${index}`), { recursive: true });
      }
      fs.copyFileSync(path.join(demo, '03-golden-gate.jpg'), path.join(dir, 'd0', 'one.jpg'));

      const progress = [];
      const result = await library.scanFolder(dir, {
        recursive: true,
        progressEvery: 1,
        progressMs: 50,
        onProgress: (item) => progress.push(item)
      });
      assert.strictEqual(result.files.length, 1);
      assert.strictEqual(result.dirsScanned, 25);
      assert.ok(progress.length >= 3, `应收到扫描进度，实际 ${progress.length} 次`);
      assert.strictEqual(progress[progress.length - 1].folders, 25);
      assert.strictEqual(progress[progress.length - 1].images, 1);

      let canceled = false;
      const partial = await library.scanFolder(dir, {
        recursive: true,
        progressEvery: 1,
        progressMs: 50,
        onProgress: (item) => {
          if (item.folders >= 2) canceled = true;
        },
        isCanceled: () => canceled
      });
      assert.strictEqual(partial.canceled, true);
      assert.ok(partial.dirsScanned < 25, '取消后应提前停止');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  check('混合路径读取', async () => {
    const result = await library.loadPaths([
      path.join(demo, '03-golden-gate.jpg'),
      path.join(root, 'not-an-image.txt')
    ]);
    assert.strictEqual(result.files.length, 1);
    assert.strictEqual(result.errors.length, 1);
  });

  check('HEIC 解码为 JPEG', async () => {
    const buffer = fs.readFileSync(path.join(demo, '01-city-waterfront.heic'));
    const output = await convertHeic(buffer);
    assert.ok(output.length > 100000, '解码结果太小');
    assert.strictEqual(output[0], 0xff);
    assert.strictEqual(output[1], 0xd8);
    const dimensions = sizeOf(output);
    assert.strictEqual(dimensions.width, 1280);
    assert.strictEqual(dimensions.height, 854);
  });

  check('EXIF 方向与相机信息', async () => {
    const sample = path.join(root, 'test-fixtures', 'orientation', 'landscape_6.jpg');
    if (!fs.existsSync(sample)) return;
    const data = await exifr.parse(sample, { translateValues: false });
    assert.strictEqual(Number(data.Orientation), 6);
    const camera = path.join(root, 'test-fixtures', 'orientation', 'exif-camera.jpg');
    if (fs.existsSync(camera)) {
      const meta = await exifr.parse(camera, { translateValues: false });
      assert.strictEqual(meta.Make, 'Canon');
      assert.strictEqual(meta.Model, 'Canon EOS 40D');
    }
  });

  check('排序与路径判断', () => {
    const previousWindow = global.window;
    global.window = {};
    try {
      require('../src/renderer/js/utils.js');
      const U = global.window.HV.utils;
      const files = [
        { name: 'b.jpg', size: 10, mtimeMs: 100 },
        { name: 'a.jpg', size: 30, mtimeMs: 200 },
        { name: 'c.jpg', size: 20, mtimeMs: 150 }
      ];
      assert.deepStrictEqual(U.sortFiles(files, 'name', 1).map((f) => f.name), ['a.jpg', 'b.jpg', 'c.jpg']);
      assert.deepStrictEqual(U.sortFiles(files, 'name', -1).map((f) => f.name), ['c.jpg', 'b.jpg', 'a.jpg']);
      assert.deepStrictEqual(U.sortFiles(files, 'size', 1).map((f) => f.name), ['b.jpg', 'c.jpg', 'a.jpg']);
      assert.deepStrictEqual(U.sortFiles(files, 'date', -1).map((f) => f.name), ['a.jpg', 'c.jpg', 'b.jpg']);
      assert.deepStrictEqual(files.map((f) => f.name), ['b.jpg', 'a.jpg', 'c.jpg'], '排序不能改动原数组');

      assert.ok(U.isPathWithin('C:/photos', 'C:/photos/sub/a.jpg'));
      assert.ok(!U.isPathWithin('C:/photo', 'C:/photos/sub/a.jpg'));
      assert.ok(U.samePath('C:\\photos\\a.jpg', 'C:/photos/A.JPG'));
      assert.strictEqual(U.relativePath('C:/photos', 'C:/photos/sub/a.jpg'), 'sub/a.jpg');
    } finally {
      global.window = previousWindow;
    }
  });

  check('目录扫描缓存命中与失效', async () => {
    const { createScanCache } = require('../src/main/scan-cache');
    const tmp = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'liubai-cache-'));
    try {
      const store = path.join(tmp, 'cache.json');
      const folder = path.join(tmp, 'photos');
      await fs.promises.mkdir(folder);
      await fs.promises.writeFile(path.join(folder, 'a.jpg'), 'x');

      const cache = createScanCache(store, true);
      assert.strictEqual(await cache.get(folder, true), null);

      const result = await library.scanFolder(folder, { recursive: true });
      assert.strictEqual(result.files.length, 1);
      await cache.set(folder, true, result);

      const hit = await cache.get(folder, true);
      assert.ok(hit, '缓存应命中');
      assert.strictEqual(hit.files.length, 1);

      await fs.promises.writeFile(path.join(folder, 'b.png'), 'y');
      assert.strictEqual(await cache.get(folder, true), null, '目录变化后缓存应失效');
    } finally {
      await fs.promises.rm(tmp, { recursive: true, force: true });
    }
  });

  check('目录扫描缓存并发读写安全', async () => {
    const { createScanCache } = require('../src/main/scan-cache');
    const tmp = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'liubai-cache-race-'));
    try {
      const store = path.join(tmp, 'cache.json');
      const folder = path.join(tmp, 'photos');
      const sub = path.join(folder, 'sub');
      await fs.promises.mkdir(sub, { recursive: true });
      await fs.promises.writeFile(path.join(folder, 'a.jpg'), 'x');
      await fs.promises.writeFile(path.join(sub, 'b.jpg'), 'y');

      const cache = createScanCache(store, true);
      const [first, second] = await Promise.all([
        cache.get(folder, false),
        cache.get(folder, true)
      ]);
      assert.strictEqual(first, null);
      assert.strictEqual(second, null);

      const shallow = await library.scanFolder(folder, { recursive: false });
      const deep = await library.scanFolder(folder, { recursive: true });
      await Promise.all([
        cache.set(folder, false, shallow),
        cache.set(folder, true, deep)
      ]);

      const reloaded = createScanCache(store, true);
      const [hitShallow, hitDeep] = await Promise.all([
        reloaded.get(folder, false),
        reloaded.get(folder, true)
      ]);
      assert.ok(hitShallow && hitShallow.files.length === 1, '浅层缓存应并发可读');
      assert.ok(hitDeep && hitDeep.files.length === 2, '深层缓存应并发可读');
    } finally {
      await fs.promises.rm(tmp, { recursive: true, force: true });
    }
  });

  check('本机目录浏览与子文件夹封面嗅探', async () => {
    const tmp = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'liubai-browse-'));
    try {
      const subA = path.join(tmp, 'album-a');
      const subB = path.join(tmp, 'album-empty');
      await fs.promises.mkdir(subA);
      await fs.promises.mkdir(subB);
      await fs.promises.writeFile(path.join(tmp, 'root.jpg'), 'x');
      await fs.promises.writeFile(path.join(subA, '01.jpg'), 'y');
      await fs.promises.writeFile(path.join(subA, '02.png'), 'z');

      const subdirs = await library.listSubdirectories(tmp);
      assert.deepStrictEqual(subdirs.map((d) => d.name), ['album-a', 'album-empty']);

      const browsed = await library.browseDirectory(tmp);
      assert.strictEqual(browsed.dirs.length, 2);
      assert.strictEqual(browsed.images.length, 1);
      assert.strictEqual(browsed.images[0].name, 'root.jpg');
      assert.ok(browsed.breadcrumbs.length >= 2);

      const coverA = await library.findFolderCover(subA);
      assert.ok(coverA && coverA.directCount === 2 && coverA.imagePath.endsWith('01.jpg'));
      const coverB = await library.findFolderCover(subB);
      assert.strictEqual(coverB, null);
      assert.ok(typeof browsed.dirs[0].mtimeMs === 'number' && browsed.dirs[0].mtimeMs > 0, '子目录应附带 mtimeMs');
      assert.ok(typeof coverA.dirMtimeMs === 'number' && coverA.dirMtimeMs > 0, '封面嗅探应附带 dirMtimeMs');
    } finally {
      await fs.promises.rm(tmp, { recursive: true, force: true });
    }
  });

  check('盘符访问超时保护与目录指纹返回', async () => {
    const tmp = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'liubai-access-'));
    try {
      const ok = await library.accessWithTimeout(tmp, 400);
      assert.strictEqual(ok, true, '有效目录应在超时内返回 true');
      const missing = await library.accessWithTimeout(path.join(tmp, 'does-not-exist-xyz'), 400);
      assert.strictEqual(missing, false, '不存在路径应返回 false');
    } finally {
      await fs.promises.rm(tmp, { recursive: true, force: true });
    }
  });

  let failed = 0;
  for (const { name, fn } of checks) {
    try {
      await fn();
      console.log(`PASS  ${name}`);
    } catch (error) {
      failed += 1;
      console.error(`FAIL  ${name}`);
      console.error(`      ${error.message}`);
    }
  }

  if (failed > 0) {
    console.error(`\n${failed} 项测试失败`);
    process.exit(1);
  }
  console.log(`\n全部 ${checks.length} 项通过`);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
