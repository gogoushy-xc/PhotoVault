'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

function subscribe(channel, callback) {
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('honey', {
  initial: () => ipcRenderer.invoke('app:initial'),
  resolvePath: (target) => ipcRenderer.invoke('app:resolve-path', target),
  openFolderDialog: () => ipcRenderer.invoke('dialog:open-folder'),
  openFilesDialog: () => ipcRenderer.invoke('dialog:open-files'),
  scanFolder: (folder, options) => ipcRenderer.invoke('library:scan-folder', folder, options),
  loadPaths: (paths, options) => ipcRenderer.invoke('library:load-paths', paths, options),
  cancelScan: (scanId) => ipcRenderer.invoke('library:cancel-scan', scanId),
  watchFolder: (folder) => ipcRenderer.invoke('library:watch-folder', folder),
  listRoots: () => ipcRenderer.invoke('fs:list-roots'),
  listSubdirs: (dirPath) => ipcRenderer.invoke('fs:list-subdirs', dirPath),
  browseDir: (dirPath) => ipcRenderer.invoke('fs:browse-dir', dirPath),
  folderCover: (dirPath) => ipcRenderer.invoke('fs:folder-cover', dirPath),
  onFolderChanged: (callback) => subscribe('library:folder-changed', callback),
  onScanProgress: (callback) => subscribe('library:scan-progress', callback),
  thumb: (filePath, max) => ipcRenderer.invoke('media:thumb', filePath, max),
  preview: (filePath, max) => ipcRenderer.invoke('media:preview', filePath, max),
  fullImage: (filePath) => ipcRenderer.invoke('media:full', filePath),
  meta: (filePath) => ipcRenderer.invoke('media:meta', filePath),
  dimensions: (filePath) => ipcRenderer.invoke('media:dimensions', filePath),
  liveVideo: (filePath) => ipcRenderer.invoke('media:live-video', filePath),
  trash: (filePath) => ipcRenderer.invoke('file:trash', filePath),
  trashMany: (paths) => ipcRenderer.invoke('file:trash-many', paths),
  showInFolder: (filePath) => ipcRenderer.invoke('file:show', filePath),
  copyPath: (filePath) => ipcRenderer.invoke('file:copy-path', filePath),
  copyImage: (filePath) => ipcRenderer.invoke('file:copy-image', filePath),
  openExternal: (url) => ipcRenderer.invoke('app:open-external', url),
  setTheme: (theme) => ipcRenderer.invoke('app:set-theme', theme),
  setTitlebarTone: (tone) => ipcRenderer.invoke('app:set-titlebar-tone', tone),
  setUiZoom: (factor) => ipcRenderer.invoke('app:set-ui-zoom', factor),
  getUiZoom: () => ipcRenderer.invoke('app:get-ui-zoom'),
  shellStatus: () => ipcRenderer.invoke('shell:status'),
  installShellMenu: () => ipcRenderer.invoke('shell:install'),
  removeShellMenu: () => ipcRenderer.invoke('shell:remove'),
  openDefaultApps: () => ipcRenderer.invoke('shell:default-apps'),
  toggleFullscreen: () => ipcRenderer.invoke('app:toggle-fullscreen'),
  exitFullscreen: () => ipcRenderer.invoke('app:exit-fullscreen'),
  setAlwaysOnTop: (value) => ipcRenderer.invoke('app:set-always-on-top', value),
  getAlwaysOnTop: () => ipcRenderer.invoke('app:get-always-on-top'),
  cacheStats: () => ipcRenderer.invoke('cache:stats'),
  clearCache: () => ipcRenderer.invoke('cache:clear'),
  getPathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return file && typeof file.path === 'string' ? file.path : '';
    }
  },
  onOpenTarget: (callback) => subscribe('app:open-target', callback),
  onFullscreen: (callback) => subscribe('app:fullscreen', callback),
  onNativeTheme: (callback) => subscribe('app:native-theme', callback),
  platform: process.platform,
  e2e: process.env.HONEY_E2E === '1',
  ready: () => ipcRenderer.send('app:renderer-ready')
});
