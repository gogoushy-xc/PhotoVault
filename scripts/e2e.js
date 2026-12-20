'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const electronPath = path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe');
const fallbackElectron = (() => {
  try {
    return require('electron');
  } catch {
    return 'electron';
  }
})();

const executable = process.platform === 'win32' && fs.existsSync(electronPath)
  ? electronPath
  : fallbackElectron;

const env = { ...process.env, HONEY_E2E: '1' };
delete env.ELECTRON_RUN_AS_NODE;

console.log('启动 Electron 截图回归…');
const child = spawn(executable, ['.'], {
  cwd: root,
  stdio: 'inherit',
  env
});

child.on('error', (error) => {
  console.error('无法启动 Electron：', error.message);
  process.exit(1);
});

child.on('exit', (code, signal) => {
  if (signal) {
    console.error(`Electron 被信号终止：${signal}`);
    process.exit(1);
  }
  console.log(`\n截图输出目录：${path.join(root, 'screenshots')}`);
  process.exit(code || 0);
});
