'use strict';

const {
  app,
  BrowserWindow,
  Menu,
  clipboard,
  dialog,
  ipcMain,
  nativeImage,
  nativeTheme,
  screen,
  shell
} = require('electron');
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');

const library = require('./library');
const { createScanCache } = require('./scan-cache');
const images = require('./images');
const shellIntegration = require('./shell-integration');

const IS_WINDOWS = process.platform === 'win32';
const IS_E2E = process.env.HONEY_E2E === '1';
const TITLEBAR_HEIGHT = 48;
const OVERLAY_COLORS = {
  dark: { color: '#0c0b09', symbolColor: '#f1ede4' },
  light: { color: '#f3f0e9', symbolColor: '#1e1c18' }
};

let mainWindow = null;
let startupTarget = null;
let pendingOpenTarget = null;
let rendererReady = false;
let rendererReadyResolve;
let currentUiZoom = 1;
// 顶栏色调跟随当前视图：首页纸白，看图并入舞台
let titlebarTone = 'light';
// E2E 用渲染层模拟全屏，避免把测试窗口拉到用户桌面上
let simulatedFullscreen = false;
const scanTokens = new Map();
const rendererReadyPromise = new Promise((resolve) => {
  rendererReadyResolve = resolve;
});

app.setName('Liubai');

function logMainError(kind, error) {
  try {
    const line = `[${new Date().toISOString()}] ${kind}: ${error && error.stack ? error.stack : String(error)}\n`;
    fs.appendFileSync(path.join(app.getPath('userData'), 'error.log'), line);
  } catch {
    // 日志失败不能再次抛错
  }
}

process.on('uncaughtException', (error) => logMainError('uncaughtException', error));
process.on('unhandledRejection', (reason) => logMainError('unhandledRejection', reason));
if (IS_WINDOWS) app.setAppUserModelId('com.liubai.app');
if (IS_E2E) {
  app.setPath('userData', path.join(app.getPath('appData'), 'Liubai E2E'));
}

function demoDirectory() {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'demo')
    : path.join(app.getAppPath(), 'demo');
}

function argumentTarget(argv) {
  const args = argv.slice(app.isPackaged ? 1 : 2);
  for (const raw of args) {
    if (!raw || raw.startsWith('--')) continue;
    const resolved = path.resolve(process.cwd(), raw);
    try {
      if (fs.existsSync(resolved)) {
        const stat = fs.statSync(resolved);
        if (stat.isDirectory() || (stat.isFile() && library.isSupportedImage(resolved))) {
          return resolved;
        }
      }
    } catch {
      // ignore malformed arguments
    }
  }
  return null;
}

function wantsDemo(argv) {
  return argv.includes('--demo');
}

function applyTitlebarOverlay() {
  if (!mainWindow || mainWindow.isDestroyed() || !mainWindow.setTitleBarOverlay) return;
  const colors = OVERLAY_COLORS[titlebarTone] || OVERLAY_COLORS.light;
  try {
    mainWindow.setTitleBarOverlay({ ...colors, height: Math.round(TITLEBAR_HEIGHT * currentUiZoom) });
  } catch {
    // Older platforms without Window Controls Overlay support.
  }
}

function sendToRenderer(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed() && rendererReady) {
    mainWindow.webContents.send(channel, payload);
  }
}

async function resolveOpenTarget(target) {
  const resolved = path.resolve(target);
  const stat = await fsp.stat(resolved);
  if (stat.isDirectory()) return { kind: 'folder', path: resolved, folder: resolved };
  if (stat.isFile() && library.isSupportedImage(resolved)) {
    return { kind: 'image', path: resolved, folder: path.dirname(resolved) };
  }
  throw new Error('仅支持图片文件或文件夹');
}

async function openTargetInRenderer(target) {
  if (!rendererReady) {
    pendingOpenTarget = target;
    return;
  }
  sendToRenderer('app:open-target', target);
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
}

function windowStatePath() {
  return path.join(app.getPath('userData'), 'window-state.json');
}

function readWindowState() {
  if (IS_E2E) return null;
  try {
    const saved = JSON.parse(fs.readFileSync(windowStatePath(), 'utf8'));
    if (!saved || !Number.isFinite(saved.width) || !Number.isFinite(saved.height)) return null;
    if (saved.width < 960 || saved.height < 620) return null;
    const visible = screen.getAllDisplays().some((display) => {
      const area = display.workArea;
      return saved.x + saved.width > area.x + 40 && saved.x < area.x + area.width - 40
        && saved.y + saved.height > area.y + 40 && saved.y < area.y + area.height - 40;
    });
    return visible ? saved : null;
  } catch {
    return null;
  }
}

function saveWindowState() {
  if (IS_E2E || !mainWindow || mainWindow.isDestroyed()) return;
  try {
    const bounds = typeof mainWindow.getNormalBounds === 'function'
      ? mainWindow.getNormalBounds()
      : mainWindow.getBounds();
    fs.writeFileSync(windowStatePath(), JSON.stringify({
      ...bounds,
      maximized: mainWindow.isMaximized()
    }));
  } catch {
    // 窗口状态是便利功能，写失败不影响使用
  }
}

function createWindow() {
  const workArea = screen.getPrimaryDisplay().workAreaSize;
  const saved = readWindowState();
  const width = saved ? saved.width : Math.round(Math.max(960, Math.min(workArea.width - 80, 2560, workArea.width * 0.88)));
  const height = saved ? saved.height : Math.round(Math.max(620, Math.min(workArea.height - 50, 1360, workArea.height * 0.9)));
  mainWindow = new BrowserWindow({
    width,
    height,
    // E2E 需要真实渲染才能截图，但窗口不该出现在用户桌面上
    ...(IS_E2E ? { x: -3200, y: -3200 } : saved && Number.isFinite(saved.x) && Number.isFinite(saved.y) ? { x: saved.x, y: saved.y } : {}),
    minWidth: 960,
    minHeight: 620,
    show: false,
    skipTaskbar: IS_E2E,
    backgroundColor: '#f3f0e9',
    title: '留白',
    autoHideMenuBar: true,
    titleBarStyle: 'hidden',
    titleBarOverlay: IS_WINDOWS
      ? { ...OVERLAY_COLORS.light, height: TITLEBAR_HEIGHT }
      : false,
    trafficLightPosition: IS_WINDOWS ? undefined : { x: 16, y: 16 },
    icon: path.join(app.getAppPath(), 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
      backgroundThrottling: false
    }
  });

  mainWindow.setMenuBarVisibility(false);
  if (IS_E2E) {
    // 保持屏幕外位置，不居中、不最大化
  } else if (saved) {
    if (saved.maximized) mainWindow.maximize();
  } else {
    mainWindow.center();
  }
  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event) => {
    event.preventDefault();
  });

  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F12' || (input.control && input.shift && input.key.toLowerCase() === 'i')) {
      mainWindow.webContents.toggleDevTools();
      event.preventDefault();
    }
  });

  if (IS_E2E) {
    mainWindow.webContents.on('console-message', (...args) => {
      const details = args.find((arg) => arg && typeof arg === 'object' && typeof arg.message === 'string' && 'level' in arg);
      const level = details ? details.level : args[1];
      const message = details ? details.message : args[2];
      const normalized = String(level);
      if (normalized === '2' || normalized === '3' || normalized === 'warning' || normalized === 'error') {
        console.log(`[renderer:${normalized}]`, message);
      }
    });
    mainWindow.webContents.on('render-process-gone', (_event, details) => {
      console.error('[renderer] process gone', JSON.stringify(details));
    });
  }

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    applyTitlebarOverlay();
  });

  const notifyFullscreen = () => {
    sendToRenderer('app:fullscreen', mainWindow.isFullScreen());
  };
  mainWindow.on('enter-full-screen', notifyFullscreen);
  mainWindow.on('leave-full-screen', notifyFullscreen);

  mainWindow.on('close', saveWindowState);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

let folderWatcher = null;
let folderWatchTimer = null;

function closeFolderWatcher() {
  clearTimeout(folderWatchTimer);
  folderWatchTimer = null;
  if (folderWatcher) {
    try {
      folderWatcher.close();
    } catch {
      // 忽略关闭已失效句柄的异常
    }
    folderWatcher = null;
  }
}

function watchFolder(folder) {
  if (IS_E2E) return true;
  closeFolderWatcher();
  if (typeof folder !== 'string' || !folder.trim()) return true;
  try {
    const watcher = fs.watch(folder, { recursive: true }, () => {
      clearTimeout(folderWatchTimer);
      folderWatchTimer = setTimeout(() => {
        sendToRenderer('library:folder-changed', { folder });
      }, 600);
    });
    watcher.on('error', () => {
      if (folderWatcher === watcher) closeFolderWatcher();
    });
    folderWatcher = watcher;
  } catch {
    // 网络盘或特殊文件系统不支持监视时静默降级
  }
  return true;
}

function registerIpc() {
  const scanCache = createScanCache(
    path.join(app.getPath('userData'), 'scan-cache.json'),
    !IS_E2E
  );
  ipcMain.on('app:renderer-ready', () => {
    rendererReady = true;
    rendererReadyResolve();
    if (pendingOpenTarget) {
      const target = pendingOpenTarget;
      pendingOpenTarget = null;
      sendToRenderer('app:open-target', target);
    }
    sendToRenderer('app:fullscreen', mainWindow ? mainWindow.isFullScreen() : false);
  });

  ipcMain.handle('app:initial', async () => ({
    version: app.getVersion(),
    platform: process.platform,
    isPackaged: app.isPackaged,
    executable: process.execPath,
    demoDir: demoDirectory(),
    startupTarget,
    e2e: IS_E2E
  }));

  ipcMain.handle('app:resolve-path', async (_event, target) => {
    if (typeof target !== 'string' || !target.trim()) throw new Error('路径无效');
    return resolveOpenTarget(target);
  });

  ipcMain.handle('dialog:open-folder', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '打开图片文件夹',
      properties: ['openDirectory'],
      buttonLabel: '打开文件夹'
    });
    if (result.canceled || !result.filePaths.length) return null;
    return result.filePaths[0];
  });

  ipcMain.handle('dialog:open-files', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '选择图片',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: '图片文件', extensions: [...library.SUPPORTED_EXTENSIONS].map((ext) => ext.slice(1)) },
        { name: '所有文件', extensions: ['*'] }
      ]
    });
    if (result.canceled || !result.filePaths.length) return null;
    return result.filePaths;
  });

  ipcMain.handle('library:scan-folder', async (event, folder, options = {}) => {
    if (typeof folder !== 'string' || !folder.trim()) throw new Error('文件夹路径无效');
    const scanId = typeof options.scanId === 'string' ? options.scanId : '';
    const token = { canceled: false };
    if (scanId) scanTokens.set(scanId, token);
    const sender = event.sender;
    const onProgress = (progress) => {
      if (sender.isDestroyed()) return;
      sender.send('library:scan-progress', { scanId, ...progress });
    };
    try {
      const recursive = Boolean(options.recursive);
      const bypassCache = Boolean(options.bypassCache);
      const cached = bypassCache ? null : await scanCache.get(folder, recursive);
      if (cached) {
        onProgress({ folders: cached.dirsScanned || 1, images: cached.files.length, current: '', fromCache: true });
        return cached;
      }
      const result = await library.scanFolder(folder, {
        recursive,
        onProgress,
        isCanceled: () => token.canceled,
        stepDelayMs: Number(options.stepDelayMs) || 0,
        progressEvery: 6,
        progressMs: 120
      });
      if (!result.canceled && !result.truncated) await scanCache.set(folder, recursive, result);
      return result;
    } finally {
      if (scanId && scanTokens.get(scanId) === token) scanTokens.delete(scanId);
    }
  });

  ipcMain.handle('library:watch-folder', async (_event, folder) => watchFolder(folder));

  ipcMain.handle('fs:list-roots', async () => library.listSystemRoots(app));

  ipcMain.handle('fs:list-subdirs', async (_event, dirPath) => {
    if (typeof dirPath !== 'string' || !dirPath.trim()) return [];
    return library.listSubdirectories(dirPath);
  });

  ipcMain.handle('fs:browse-dir', async (_event, dirPath) => {
    if (typeof dirPath !== 'string' || !dirPath.trim()) throw new Error('目录路径无效');
    return library.browseDirectory(dirPath);
  });

  ipcMain.handle('fs:folder-cover', async (_event, dirPath) => {
    if (typeof dirPath !== 'string' || !dirPath.trim()) return null;
    const cover = await library.findFolderCover(dirPath);
    if (!cover || !cover.imagePath) return null;
    try {
      const thumb = await images.getThumbnail(cover.imagePath, 360);
      return { url: thumb.url, directCount: cover.directCount, dirMtimeMs: cover.dirMtimeMs || 0 };
    } catch {
      return null;
    }
  });

  ipcMain.handle('library:load-paths', async (event, paths, options = {}) => {
    if (!Array.isArray(paths) || paths.length === 0) throw new Error('没有可打开的文件');
    const scanId = typeof options.scanId === 'string' ? options.scanId : '';
    const token = { canceled: false };
    if (scanId) scanTokens.set(scanId, token);
    const sender = event.sender;
    const onProgress = (progress) => {
      if (sender.isDestroyed()) return;
      sender.send('library:scan-progress', { scanId, ...progress });
    };
    try {
      return await library.loadPaths(paths, {
        recursive: Boolean(options.recursive),
        onProgress,
        isCanceled: () => token.canceled,
        stepDelayMs: Number(options.stepDelayMs) || 0,
        progressEvery: 6,
        progressMs: 120
      });
    } finally {
      if (scanId && scanTokens.get(scanId) === token) scanTokens.delete(scanId);
    }
  });

  ipcMain.handle('library:cancel-scan', (_event, scanId) => {
    const token = scanTokens.get(String(scanId || ''));
    if (!token) return false;
    token.canceled = true;
    return true;
  });

  ipcMain.handle('media:thumb', async (_event, filePath, max) => {
    if (typeof filePath !== 'string') throw new Error('图片路径无效');
    return images.getThumbnail(filePath, max);
  });

  ipcMain.handle('media:preview', async (_event, filePath, max) => {
    if (typeof filePath !== 'string') throw new Error('图片路径无效');
    return images.getPreview(filePath, max);
  });

  ipcMain.handle('media:full', async (_event, filePath) => {
    if (typeof filePath !== 'string') throw new Error('图片路径无效');
    return images.getFullImage(filePath);
  });

  ipcMain.handle('media:meta', async (_event, filePath) => {
    if (typeof filePath !== 'string') throw new Error('图片路径无效');
    return images.getMetadata(filePath);
  });

  ipcMain.handle('media:dimensions', async (_event, filePath) => {
    if (typeof filePath !== 'string') throw new Error('图片路径无效');
    return images.getDimensions(filePath);
  });

  ipcMain.handle('media:live-video', async (_event, filePath) => {
    if (typeof filePath !== 'string') throw new Error('图片路径无效');
    return images.findLiveVideo(filePath);
  });

  ipcMain.handle('shell:status', async () => shellIntegration.status());
  ipcMain.handle('shell:install', async () => shellIntegration.install());
  ipcMain.handle('shell:remove', async () => shellIntegration.remove());
  ipcMain.handle('shell:default-apps', async () => shellIntegration.openDefaultApps());

  ipcMain.handle('file:trash', async (_event, filePath) => {
    if (typeof filePath !== 'string') throw new Error('路径无效');
    await shell.trashItem(filePath);
    return true;
  });

  ipcMain.handle('file:trash-many', async (_event, paths) => {
    if (!Array.isArray(paths) || !paths.length) return { trashed: [], failed: [] };
    const trashed = [];
    const failed = [];
    for (const filePath of paths) {
      if (typeof filePath !== 'string' || !filePath.trim()) continue;
      try {
        await shell.trashItem(filePath);
        trashed.push(filePath);
      } catch (error) {
        failed.push({ path: filePath, message: error && error.message ? error.message : '移入回收站失败' });
      }
    }
    return { trashed, failed };
  });

  ipcMain.handle('file:show', async (_event, filePath) => {
    if (typeof filePath !== 'string') throw new Error('路径无效');
    shell.showItemInFolder(filePath);
    return true;
  });

  ipcMain.handle('file:copy-path', async (_event, filePath) => {
    if (typeof filePath !== 'string') throw new Error('路径无效');
    clipboard.writeText(filePath);
    return true;
  });

  ipcMain.handle('file:copy-image', async (_event, filePath) => {
    if (typeof filePath !== 'string') throw new Error('路径无效');
    const image = await images.getClipboardImage(filePath);
    clipboard.writeImage(image);
    return true;
  });

  ipcMain.handle('app:open-external', async (_event, url) => {
    if (typeof url !== 'string' || !/^https:\/\//i.test(url)) throw new Error('仅支持 HTTPS 链接');
    await shell.openExternal(url);
    return true;
  });

  ipcMain.handle('app:set-theme', async (_event, theme) => {
    const next = ['dark', 'light', 'system'].includes(theme) ? theme : 'dark';
    nativeTheme.themeSource = next;
    applyTitlebarOverlay();
    return { dark: nativeTheme.shouldUseDarkColors };
  });

  // 渲染层切换视图时同步窗口按钮配色：首页浅、看图深
  ipcMain.handle('app:set-titlebar-tone', async (_event, tone) => {
    titlebarTone = tone === 'dark' ? 'dark' : 'light';
    applyTitlebarOverlay();
    return titlebarTone;
  });

  ipcMain.handle('app:toggle-fullscreen', async () => {
    if (!mainWindow) return false;
    if (IS_E2E) {
      simulatedFullscreen = !simulatedFullscreen;
      sendToRenderer('app:fullscreen', simulatedFullscreen);
      return simulatedFullscreen;
    }
    const next = !mainWindow.isFullScreen();
    mainWindow.setFullScreen(next);
    setTimeout(() => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        sendToRenderer('app:fullscreen', mainWindow.isFullScreen());
      }
    }, 260);
    // setFullScreen() can report the previous state until the compositor
    // finishes the transition; return the requested state so the renderer can
    // paint its immersive chrome immediately, then reconcile with OS state.
    return next;
  });

  ipcMain.handle('app:exit-fullscreen', async () => {
    if (!mainWindow) return false;
    if (IS_E2E) {
      simulatedFullscreen = false;
      sendToRenderer('app:fullscreen', false);
      return false;
    }
    if (mainWindow.isFullScreen()) mainWindow.setFullScreen(false);
    sendToRenderer('app:fullscreen', false);
    setTimeout(() => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        sendToRenderer('app:fullscreen', mainWindow.isFullScreen());
      }
    }, 260);
    return false;
  });

  ipcMain.handle('app:set-always-on-top', async (_event, value) => {
    if (!mainWindow) return false;
    mainWindow.setAlwaysOnTop(Boolean(value), 'floating');
    return mainWindow.isAlwaysOnTop();
  });

  ipcMain.handle('app:get-always-on-top', async () => Boolean(mainWindow && mainWindow.isAlwaysOnTop()));

  ipcMain.handle('app:set-ui-zoom', async (_event, value) => {
    const factor = Math.min(1.5, Math.max(1, Number(value) || 1));
    currentUiZoom = factor;
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.setZoomFactor(factor);
      applyTitlebarOverlay();
    }
    return factor;
  });

  ipcMain.handle('app:get-ui-zoom', async () => (
    mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents.getZoomFactor() : 1
  ));

  ipcMain.handle('cache:stats', async () => images.getCacheStats());
  ipcMain.handle('cache:clear', async () => images.clearCache());

  nativeTheme.on('updated', () => {
    applyTitlebarOverlay();
    sendToRenderer('app:native-theme', { dark: nativeTheme.shouldUseDarkColors });
  });
}

const singleInstanceLock = app.requestSingleInstanceLock();
if (!singleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    const target = argumentTarget(argv);
    if (target) openTargetInRenderer(target);
    if (mainWindow && !IS_E2E) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    images.init(path.join(app.getPath('userData'), 'media-cache'));

    const installShell = process.argv.includes('--install-shell');
    const removeShell = process.argv.includes('--remove-shell');
    if (installShell || removeShell) {
      try {
        const result = installShell
          ? await shellIntegration.install()
          : await shellIntegration.remove();
        console.log('[shell]', JSON.stringify(result));
      } catch (error) {
        console.error('[shell]', error.message);
        process.exitCode = 1;
      } finally {
        images.close();
        app.quit();
      }
      return;
    }

    startupTarget = wantsDemo(process.argv) ? demoDirectory() : argumentTarget(process.argv);
    registerIpc();
    createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });

    if (IS_E2E) require('./e2e-runner')({ app, path, fs, fsp, mainWindow, images, rendererReadyPromise, wait }).catch((error) => {
      console.error('[e2e] 失败', error);
      process.exitCode = 1;
      app.quit();
    });
  });

  app.on('window-all-closed', () => {
    closeFolderWatcher();
    images.close();
    if (process.platform !== 'darwin') app.quit();
  });

  app.on('before-quit', () => {
    closeFolderWatcher();
    images.close();
  });
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
