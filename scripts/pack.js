'use strict';

/*
 * 留白 / Liubai 绿色版打包（Filmix 同款方式）
 * 输出：dist/Liubai/Liubai.exe，免安装，双击即用。
 * 不生成 NSIS 单文件，直接复用本机 Electron 运行时。
 */

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist', 'Liubai');
const APP = path.join(DIST, 'resources', 'app');
const ELECTRON_DIST = path.join(ROOT, 'node_modules', 'electron', 'dist');
const EXE = path.join(DIST, 'Liubai.exe');

function rmrf(target) {
  if (fs.existsSync(target)) fs.rmSync(target, { recursive: true, force: true, maxRetries: 3, retryDelay: 120 });
}

function copyDir(src, dest, filter) {
  fs.mkdirSync(dest, { recursive: true });
  for (const name of fs.readdirSync(src)) {
    const source = path.join(src, name);
    const target = path.join(dest, name);
    if (filter && !filter(source, name)) continue;
    const stat = fs.lstatSync(source);
    if (stat.isSymbolicLink()) continue;
    if (stat.isDirectory()) copyDir(source, target, filter);
    else copyFile(source, target);
  }
}

function copyFile(source, target) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(source, target);
}

function resolvePackageDir(name, fromDir) {
  try {
    return path.dirname(require.resolve(`${name}/package.json`, { paths: [fromDir] }));
  } catch {
    const fallback = path.join(ROOT, 'node_modules', name);
    return fs.existsSync(path.join(fallback, 'package.json')) ? fallback : null;
  }
}

function collectProductionDependencies(pkg) {
  const packages = new Set();
  const visited = new Set();
  function visit(name, fromDir) {
    if (!name) return;
    const dir = resolvePackageDir(name, fromDir);
    if (!dir || visited.has(dir)) return;
    visited.add(dir);
    packages.add(dir);
    let meta = {};
    try {
      meta = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    } catch {
      return;
    }
    for (const dependency of Object.keys({ ...(meta.dependencies || {}), ...(meta.optionalDependencies || {}) })) {
      visit(dependency, dir);
    }
  }
  for (const dependency of Object.keys(pkg.dependencies || {})) visit(dependency, ROOT);
  return Array.from(packages);
}

function writeText(file, text) {
  fs.writeFileSync(file, text.replace(/\r?\n/g, '\r\n'), 'utf8');
}

async function main() {
  if (!fs.existsSync(path.join(ELECTRON_DIST, 'electron.exe'))) {
    throw new Error('未找到 node_modules/electron/dist，请先执行 npm install');
  }

  console.log('[1/6] 清理 dist/Liubai');
  rmrf(DIST);
  fs.mkdirSync(DIST, { recursive: true });

  console.log('[2/6] 复制 Electron 运行时');
  copyDir(ELECTRON_DIST, DIST, (_source, name) => name !== 'default_app.asar');
  fs.renameSync(path.join(DIST, 'electron.exe'), EXE);

  console.log('[3/6] 复制应用代码');
  fs.mkdirSync(APP, { recursive: true });
  // E2E 驱动只在开发时动态加载，不进生产包
  copyDir(path.join(ROOT, 'src'), path.join(APP, 'src'), (_source, name) => name !== 'e2e-runner.js');
  copyDir(path.join(ROOT, 'assets'), path.join(APP, 'assets'));
  copyDir(path.join(ROOT, 'demo'), path.join(DIST, 'resources', 'demo'));

  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const appPkg = {
    name: pkg.name,
    productName: 'Liubai',
    version: pkg.version,
    description: pkg.description,
    main: 'src/main/main.js',
    author: pkg.author,
    license: pkg.license,
    private: true,
    dependencies: pkg.dependencies
  };
  fs.writeFileSync(path.join(APP, 'package.json'), `${JSON.stringify(appPkg, null, 2)}\n`, 'utf8');

  console.log('[4/6] 复制生产依赖');
  const modules = collectProductionDependencies(pkg);
  const moduleRoot = path.join(ROOT, 'node_modules');
  let copied = 0;
  for (const moduleDir of modules) {
    const relative = path.relative(moduleRoot, moduleDir);
    if (!relative || relative.startsWith('..')) continue;
    copyDir(moduleDir, path.join(APP, 'node_modules', relative), (_source, name) => name !== 'node_modules');
    copied += 1;
  }
  console.log(`      ${copied} 个依赖：${modules.map((dir) => path.basename(dir)).join(', ')}`);

  console.log('[5/6] 写入图标与版本信息');
  try {
    const { rcedit } = require('rcedit');
    await rcedit(EXE, {
      icon: path.join(ROOT, 'assets', 'icon.ico'),
      'version-string': {
        ProductName: '留白',
        FileDescription: '留白 · 本地图片浏览器',
        CompanyName: 'Personal',
        LegalCopyright: '个人自用',
        OriginalFilename: 'Liubai.exe'
      },
      'file-version': pkg.version,
      'product-version': pkg.version
    });
    console.log('      图标与版本信息已写入');
  } catch (error) {
    console.log(`      跳过图标写入：${error.message}`);
  }

  console.log('[6/6] 写入使用说明');
  const notices = path.join(ROOT, 'THIRD-PARTY-NOTICES.md');
  if (fs.existsSync(notices)) copyFile(notices, path.join(DIST, 'THIRD-PARTY-NOTICES.md'));
  writeText(path.join(DIST, '使用说明.txt'), [
    `留白 Liubai ${pkg.version} · Windows 绿色版`,
    '',
    '1. 双击 Liubai.exe 运行，免安装、不写注册表。',
    '2. 点击「打开文件夹」或直接把图片/文件夹拖进窗口；',
    '   含有子目录的文件夹会在左侧自动嗅探目录树。',
    '3. 「连续阅读」：图片无缝上下排列，滚轮一路向下。',
    '   双击图片按点击位置放大，再双击还原；放大后可拖拽查看。单击进入单图。',
    '4. 文件夹结构：点击左侧目录筛选图片；顶栏树形按钮或 Ctrl+Shift+E 收起/展开。',
    '   浏览完当前目录最后一张继续下一张，会自动进入下个目录（单图/连续阅读都生效）；[ / ] 手动切换目录。',
    '   大目录扫描会显示目录数、图片数和当前路径，可随时取消；取消不会破坏当前图库。',
    '   窗口宽度 ≤1200px 时，目录树变成抽屉，信息面板默认收起。',
    '5. 常用快捷键：',
    '   单图滚轮上/下切换图片，Ctrl+滚轮缩放；←/→、PgUp/PgDn、Backspace 切换；',
    '   0 适应窗口；1 实际大小；2 适应宽度；R 旋转；S 幻灯片；I 图片信息；L 实况照片；',
    '   F/F11/Alt+Enter 全屏；Ctrl+C 复制图片；Ctrl+Shift+C 复制路径；Ctrl+Enter 定位文件；',
    '   Tab 切换单图/连续阅读；J/K 连续阅读逐图跳转；? 全部快捷键。',
    '6. HEIC 首次打开需要本地解码，之后会使用缓存；缓存上限 256 MB，自动清理。',
    '7. HDR 源图可以打开并标注；HEIC 增益图当前按 SDR 基准层显示。',
    `8. 缓存目录：%APPDATA%\\Liubai\\media-cache，可在设置中清空。`,
    '',
    '支持：JPEG、PNG、WebP、AVIF、GIF、BMP、SVG、ICO、HEIC/HEIF。',
    '所有图片仅在本机处理，不联网。'
  ].join('\n'));

  let bytes = 0;
  (function size(dir) {
    for (const entry of fs.readdirSync(dir)) {
      const full = path.join(dir, entry);
      const stat = fs.statSync(full);
      bytes += stat.isDirectory() ? size(full) : stat.size;
    }
    return 0;
  })(DIST);

  console.log(`\n完成：${EXE}`);
  console.log(`体积：${(bytes / 1024 / 1024).toFixed(1)} MB`);
}

main().catch((error) => {
  console.error('\n打包失败：', error.message);
  process.exit(1);
});
