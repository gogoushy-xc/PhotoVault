'use strict';

/**
 * 留白 Liubai V5 双分支一键发布脚本：
 * 1. 编译 Tauri 2 Rust 发布版二进制 (src-tauri/target/release/Liubai.exe)
 * 2. 组装标准安装包源目录 dist/release-app/ 并调用 Inno Setup 6 生成 dist/installer/Liubai-Setup-<ver>.exe
 * 3. 组装绿色便携分支 dist/portable/Liubai/（含 PORTABLE 标记，数据落在同级 ./data/）并压缩为 dist/Liubai-Portable-<ver>.zip
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const PKG = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const VERSION = PKG.version || '2.0.0';

const TAURI_BIN = path.join(ROOT, 'src-tauri', 'target', 'release', 'Liubai.exe');
const DIST = path.join(ROOT, 'dist');
const RELEASE_APP = path.join(DIST, 'release-app');
const PORTABLE_DIR = path.join(DIST, 'portable', 'Liubai');
const PORTABLE_ZIP = path.join(DIST, `Liubai-Portable-${VERSION}.zip`);
const INSTALLER_OUT = path.join(DIST, 'installer', `Liubai-Setup-${VERSION}.exe`);

function rmrf(target) {
  if (fs.existsSync(target)) {
    fs.rmSync(target, { recursive: true, force: true, maxRetries: 3, retryDelay: 120 });
  }
}

function copyDir(src, dest) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dest, { recursive: true });
  for (const name of fs.readdirSync(src)) {
    const s = path.join(src, name);
    const d = path.join(dest, name);
    const stat = fs.lstatSync(s);
    if (stat.isSymbolicLink()) continue;
    if (stat.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

function dirSize(dir) {
  if (!fs.existsSync(dir)) return 0;
  const stat = fs.statSync(dir);
  if (!stat.isDirectory()) return stat.size;
  let total = 0;
  for (const name of fs.readdirSync(dir)) {
    total += dirSize(path.join(dir, name));
  }
  return total;
}

function mb(bytes) {
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

function run(cmd, args, opts = {}) {
  console.log(`> ${cmd} ${args.join(' ')}`);
  const res = spawnSync(cmd, args, { stdio: 'inherit', cwd: ROOT, shell: false, ...opts });
  if (res.status !== 0) {
    throw new Error(`命令执行失败 (${res.status}): ${cmd} ${args.join(' ')}`);
  }
}

function findIscc() {
  const candidates = [
    'iscc',
    'ISCC.exe',
    'C:\\Program Files (x86)\\Inno Setup 6\\ISCC.exe',
    'C:\\Program Files\\Inno Setup 6\\ISCC.exe'
  ];
  for (const c of candidates) {
    const res = spawnSync(c, ['/?'], { stdio: 'ignore' });
    if (res.error == null) return c;
  }
  return null;
}

function main() {
  console.log(`\n=== 留白 Liubai ${VERSION} · Tauri 2 双分支发布 ===\n`);

  console.log('[0/4] 运行桌面端 UI 质量门禁（静态契约 + Playwright 界面回归）...');
  run(process.execPath, [path.join('scripts', 'ui-gate.js')]);

  console.log('[1/4] 编译 Rust + Tauri 2 原生发布版...');
  run('cargo', ['build', '--release', '--manifest-path', path.join('src-tauri', 'Cargo.toml')]);

  if (!fs.existsSync(TAURI_BIN)) {
    throw new Error(`未找到编译产物：${TAURI_BIN}`);
  }
  console.log(`      Liubai.exe 体积：${mb(fs.statSync(TAURI_BIN).size)}`);

  console.log('[2/4] 组装标准安装源目录与绿色便携目录...');
  rmrf(RELEASE_APP);
  rmrf(PORTABLE_DIR);
  rmrf(PORTABLE_ZIP);
  fs.mkdirSync(RELEASE_APP, { recursive: true });
  fs.mkdirSync(PORTABLE_DIR, { recursive: true });

  // Common payload: Liubai.exe + demo/ + notices
  for (const dir of [RELEASE_APP, PORTABLE_DIR]) {
    fs.copyFileSync(TAURI_BIN, path.join(dir, 'Liubai.exe'));
    copyDir(path.join(ROOT, 'demo'), path.join(dir, 'demo'));
    const notices = path.join(ROOT, 'THIRD-PARTY-NOTICES.md');
    if (fs.existsSync(notices)) fs.copyFileSync(notices, path.join(dir, 'THIRD-PARTY-NOTICES.md'));
  }

  // Portable marker + readme
  fs.writeFileSync(path.join(PORTABLE_DIR, 'PORTABLE'), 'Portable mode enabled: data stored in ./data\r\n', 'utf8');
  fs.writeFileSync(
    path.join(PORTABLE_DIR, '使用说明.txt'),
    [
      `留白 Liubai ${VERSION} · Windows 绿色便携版`,
      '',
      '1. 双击 Liubai.exe 直接运行，免安装、不写注册表。',
      '2. 本目录含 PORTABLE 标记文件，所有设置、收藏目录与缩略图缓存均保存在同级 data\\ 目录内。',
      '3. 可将整个 Liubai 文件夹拷贝至 U 盘或任意 Windows 10/11 电脑直接使用。',
      ''
    ].join('\r\n'),
    'utf8'
  );

  console.log('[3/4] 打包绿色便携版 ZIP...');
  if (process.platform === 'win32') {
    execFileSync('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-Command',
      `Compress-Archive -Path '${PORTABLE_DIR}' -DestinationPath '${PORTABLE_ZIP}' -Force`
    ], { stdio: 'inherit' });
  }

  console.log('[4/4] 编译 Inno Setup 6 标准向导安装包...');
  const iscc = findIscc();
  if (!iscc) {
    throw new Error('未检测到 Inno Setup 6 (ISCC.exe)，无法生成标准安装向导');
  } else {
    run(iscc, [path.join('installer', 'Liubai.iss')]);
  }

  console.log('\n=== 发布完成 ===');
  console.log(`- 单文件 exe：${TAURI_BIN} (${mb(fs.statSync(TAURI_BIN).size)})`);
  console.log(`- 绿色便携目录：${PORTABLE_DIR} (${mb(dirSize(PORTABLE_DIR))})`);
  if (fs.existsSync(PORTABLE_ZIP)) {
    console.log(`- 绿色便携包：${PORTABLE_ZIP} (${mb(fs.statSync(PORTABLE_ZIP).size)})`);
  }
  if (fs.existsSync(INSTALLER_OUT)) {
    console.log(`- 标准向导安装包：${INSTALLER_OUT} (${mb(fs.statSync(INSTALLER_OUT).size)})`);
  }
}

try {
  main();
} catch (error) {
  console.error('\n发布失败：', error.message);
  process.exit(1);
}
