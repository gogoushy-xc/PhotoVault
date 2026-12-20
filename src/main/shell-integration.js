'use strict';

const { app, shell } = require('electron');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const execFileAsync = promisify(execFile);
const CLASSES = 'HKCU\\Software\\Classes';
const PROGID = 'Liubai.Image';
const APP_ID = 'Liubai';
const APP_KEY = `${CLASSES}\\Applications\\Liubai.exe`;
const LEGACY_MENU_KEY = `${CLASSES}\\SystemFileAssociations\\image\\shell\\Liubai`;
const CAPABILITIES = 'HKCU\\Software\\Liubai\\Capabilities';
const REGISTERED_APPS = 'HKCU\\Software\\RegisteredApplications';
const FILE_EXTS = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts';
const IMAGE_EXTENSIONS = [
  'jpg', 'jpeg', 'jfif', 'png', 'webp', 'avif', 'gif', 'bmp', 'svg', 'ico',
  'heic', 'heif', 'hif'
];

function executablePath() {
  return process.execPath;
}

function menuKey(extension) {
  return `${CLASSES}\\SystemFileAssociations\\.${extension}\\shell\\Liubai`;
}

async function reg(args) {
  return execFileAsync('reg.exe', args, {
    windowsHide: true,
    encoding: 'utf8',
    maxBuffer: 1024 * 1024 * 4
  });
}

async function addValue(key, name, data, type = 'REG_SZ') {
  await reg(['add', key, '/v', name, '/t', type, '/d', String(data), '/f']);
}

async function addEmptyValue(key, name, type = 'REG_NONE') {
  await reg(['add', key, '/v', name, '/t', type, '/f']);
}

async function addDefault(key, data, type = 'REG_SZ') {
  await reg(['add', key, '/ve', '/t', type, '/d', String(data), '/f']);
}

async function deleteKey(key) {
  try {
    await reg(['delete', key, '/f']);
  } catch {
    // Not installed or already removed.
  }
}

async function deleteValue(key, name) {
  try {
    await reg(['delete', key, '/v', name, '/f']);
  } catch {
    // Value absent.
  }
}

async function query(key, ...args) {
  try {
    const result = await reg(['query', key, ...args]);
    return String(result.stdout || '');
  } catch {
    return null;
  }
}

function commandMatches(result, executable) {
  if (!result) return false;
  return result.toLowerCase().includes(executable.toLowerCase());
}

function assertPackaged() {
  if (!app.isPackaged) {
    throw new Error('请先运行打包后的 Liubai.exe，再写入 Windows 集成');
  }
}

/**
 * Tell Explorer that file associations changed, so "Open with" and the
 * context menu pick up new entries without a reboot. Best effort only.
 */
async function notifyShell() {
  if (process.platform !== 'win32') return;
  const scriptPath = path.join(os.tmpdir(), `liubai-assoc-${process.pid}-${Date.now()}.ps1`);
  const script = [
    'Add-Type -TypeDefinition @"',
    'using System;',
    'using System.Runtime.InteropServices;',
    'public static class LiubaiShellNotify {',
    '  [DllImport("shell32.dll")]',
    '  public static extern void SHChangeNotify(int eventId, uint flags, IntPtr item1, IntPtr item2);',
    '}',
    '"@',
    '[LiubaiShellNotify]::SHChangeNotify(0x08000000, 0, [IntPtr]::Zero, [IntPtr]::Zero)',
    ''
  ].join('\r\n');
  try {
    await fs.writeFile(scriptPath, script, 'utf8');
    await execFileAsync('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath
    ], { windowsHide: true, timeout: 8000 });
  } catch {
    // The registry is already correct; Explorer will refresh on its own eventually.
  } finally {
    await fs.unlink(scriptPath).catch(() => {});
  }
}

async function status() {
  const executable = executablePath();
  const result = {
    supported: app.isPackaged,
    installed: false,
    menuInstalled: false,
    openWithInstalled: false,
    defaultRegistered: false,
    pathMatches: false,
    executable,
    defaultAppId: APP_ID
  };
  if (!app.isPackaged) return result;

  const menuChecks = await Promise.all(['jpg', 'png', 'heic'].map((extension) => (
    query(`${menuKey(extension)}\\command`, '/ve')
  )));
  const [appCommand, progIdCommand, supportedJpg, supportedHeic, registeredApp,
    capabilityName, capabilityJpg, capabilityHeic] = await Promise.all([
    query(`${APP_KEY}\\shell\\open\\command`, '/ve'),
    query(`${CLASSES}\\${PROGID}\\shell\\open\\command`, '/ve'),
    query(`${APP_KEY}\\SupportedTypes`, '/v', '.jpg'),
    query(`${APP_KEY}\\SupportedTypes`, '/v', '.heic'),
    query(REGISTERED_APPS, '/v', APP_ID),
    query(CAPABILITIES, '/v', 'ApplicationName'),
    query(`${CAPABILITIES}\\FileAssociations`, '/v', '.jpg'),
    query(`${CAPABILITIES}\\FileAssociations`, '/v', '.heic')
  ]);

  const menuReady = menuChecks.every(Boolean);
  result.menuInstalled = menuReady;
  result.openWithInstalled = Boolean(appCommand && supportedJpg && supportedHeic);
  result.defaultRegistered = Boolean(
    registeredApp
      && registeredApp.toLowerCase().includes('software\\liubai\\capabilities')
      && capabilityName
      && capabilityJpg
      && capabilityHeic
  );
  result.installed = Boolean(
    result.menuInstalled && result.openWithInstalled && result.defaultRegistered
  );
  const linkedCommands = [...menuChecks, appCommand, progIdCommand].filter(Boolean);
  result.pathMatches = linkedCommands.length > 0
    && linkedCommands.every((output) => commandMatches(output, executable));
  return result;
}

async function installExtension(extension, command, icon) {
  const key = menuKey(extension);
  await addValue(key, 'MUIVerb', '用「留白」打开');
  await addValue(key, 'Icon', icon);
  await addValue(key, 'MultiSelectModel', 'Single');
  await addDefault(`${key}\\command`, command);
}

/**
 * Make sure Explorer's per-extension "Open with" MRU knows this executable.
 * Applications + SupportedTypes is the primary registration; this is the
 * user-side picker data that Windows 11 consults as well.
 */
async function ensureOpenWithMru(extension, executableName) {
  const key = `${FILE_EXTS}\\.${extension}\\OpenWithList`;
  const listing = await query(key);
  let letter = null;
  let mru = '';
  const used = new Set();
  if (listing) {
    for (const line of listing.split(/\r?\n/)) {
      const match = /^\s{4}(\S+)\s+REG_[A-Z_]+\s+(.+)$/.exec(line);
      if (!match) continue;
      if (match[1] === 'MRUList') {
        mru = match[2].trim();
        continue;
      }
      used.add(match[1]);
      if (/liubai\.exe/i.test(match[2])) letter = match[1];
    }
  }
  if (!letter) {
    letter = 'abcdefghijklmnopqrstuvwxyz'.split('').find((candidate) => !used.has(candidate)) || null;
    if (letter) await addValue(key, letter, executableName);
  }
  if (letter && !mru.includes(letter)) {
    const nextMru = mru.length >= 26 ? `${mru.slice(1)}${letter}` : `${mru}${letter}`;
    await addValue(key, 'MRUList', nextMru);
  }
  await addEmptyValue(`${FILE_EXTS}\\.${extension}\\OpenWithProgids`, PROGID);
}

async function install() {
  assertPackaged();
  const executable = executablePath();
  const command = `"${executable}" "%1"`;
  const icon = `"${executable}",0`;

  // Older builds used one perceived-type menu. Remove it so the menu is not
  // duplicated now that every supported extension is registered explicitly.
  await deleteKey(LEGACY_MENU_KEY);

  await addDefault(APP_KEY, '留白');
  await addValue(APP_KEY, 'FriendlyAppName', '留白');
  await addValue(APP_KEY, 'ApplicationCompany', 'Personal');
  await addValue(APP_KEY, 'ApplicationIcon', icon);
  await addDefault(`${APP_KEY}\\DefaultIcon`, icon);
  await addDefault(`${APP_KEY}\\shell\\open\\command`, command);
  for (const extension of IMAGE_EXTENSIONS) {
    await addEmptyValue(`${APP_KEY}\\SupportedTypes`, `.${extension}`);
  }

  await addDefault(`${CLASSES}\\${PROGID}`, '留白 图片');
  await addValue(`${CLASSES}\\${PROGID}`, 'FriendlyTypeName', '留白 图片');
  await addDefault(`${CLASSES}\\${PROGID}\\DefaultIcon`, icon);
  await addDefault(`${CLASSES}\\${PROGID}\\shell\\open\\command`, command);

  await Promise.all(IMAGE_EXTENSIONS.map((extension) => (
    installExtension(extension, command, icon)
  )));

  await Promise.all(IMAGE_EXTENSIONS.map((extension) => (
    addEmptyValue(`${CLASSES}\\.${extension}\\OpenWithProgids`, PROGID)
  )));
  const executableName = path.basename(executable);
  await Promise.all(IMAGE_EXTENSIONS.map((extension) => (
    ensureOpenWithMru(extension, executableName)
  )));

  await addValue(CAPABILITIES, 'ApplicationName', '留白');
  await addValue(CAPABILITIES, 'ApplicationDescription', '本地图片浏览器，支持 HEIC、实况照片与连续阅读');
  await addValue(CAPABILITIES, 'ApplicationIcon', icon);
  for (const extension of IMAGE_EXTENSIONS) {
    await addValue(`${CAPABILITIES}\\FileAssociations`, `.${extension}`, PROGID);
  }
  await addValue(REGISTERED_APPS, APP_ID, 'Software\\Liubai\\Capabilities');

  await notifyShell();
  return status();
}

/**
 * Windows remembers apps picked in "Open with" under the per-extension
 * FileExts MRU. Remove our entries on uninstall so a removed portable app
 * does not linger in the picker. UserChoice itself is never touched.
 */
async function cleanupOpenWithMru(extension) {
  const key = `${FILE_EXTS}\\.${extension}\\OpenWithList`;
  const listing = await query(key);
  if (listing) {
    const removed = [];
    for (const line of listing.split(/\r?\n/)) {
      const match = /^\s{4}(\S+)\s+REG_[A-Z_]+\s+(.+)$/.exec(line);
      if (!match || !/liubai\.exe/i.test(match[2])) continue;
      removed.push(match[1]);
      await deleteValue(key, match[1]);
    }
    if (removed.length) {
      const mru = await query(key, '/v', 'MRUList');
      const mruMatch = mru && /^\s{4}MRUList\s+REG_SZ\s*(.*)$/m.exec(mru);
      if (mruMatch) {
        let letters = mruMatch[1].trim();
        for (const name of removed) letters = letters.split(name).join('');
        if (letters) await addValue(key, 'MRUList', letters);
        else await deleteValue(key, 'MRUList');
      }
    }
  }
  await deleteValue(`${FILE_EXTS}\\.${extension}\\OpenWithProgids`, PROGID);
}

async function remove() {
  assertPackaged();
  await deleteKey(LEGACY_MENU_KEY);
  await Promise.all(IMAGE_EXTENSIONS.map(cleanupOpenWithMru));
  for (const extension of IMAGE_EXTENSIONS) {
    await deleteKey(menuKey(extension));
    await deleteValue(`${CLASSES}\\.${extension}\\OpenWithProgids`, PROGID);
  }
  await deleteKey(APP_KEY);
  await deleteKey(`${CLASSES}\\${PROGID}`);
  await deleteValue(REGISTERED_APPS, APP_ID);
  await deleteKey(CAPABILITIES);

  await notifyShell();
  return status();
}

async function openDefaultApps() {
  assertPackaged();
  const deepLink = `ms-settings:defaultapps?registeredAppUser=${encodeURIComponent(APP_ID)}`;
  try {
    await shell.openExternal(deepLink);
    return { opened: true, uri: deepLink };
  } catch {
    await shell.openExternal('ms-settings:defaultapps');
    return { opened: true, uri: 'ms-settings:defaultapps' };
  }
}

module.exports = {
  status,
  install,
  remove,
  openDefaultApps,
  PROGID,
  APP_ID
};
