'use strict';

/**
 * Platform Bridge — 统一屏蔽 Electron IPC 与 Tauri 2 Rust 后端差异。
 * 前端业务模块只依赖 window.honey 契约，不直接耦合底层运行时。
 */
(function () {
  const HV = window.HV = window.HV || {};

  if (window.honey) {
    HV.platform = { runtime: 'electron', isTauri: false };
    return;
  }

  const tauri = window.__TAURI__;
  if (!tauri || !tauri.core || typeof tauri.core.invoke !== 'function') {
    HV.platform = { runtime: 'unknown', isTauri: false };
    return;
  }

  const invoke = tauri.core.invoke;
  const convertFileSrc = typeof tauri.core.convertFileSrc === 'function'
    ? tauri.core.convertFileSrc
    : (p) => p;
  const listen = tauri.event && typeof tauri.event.listen === 'function'
    ? tauri.event.listen
    : null;
  const getCurrentWindow = tauri.window && typeof tauri.window.getCurrentWindow === 'function'
    ? tauri.window.getCurrentWindow
    : null;

  function toAssetUrl(rawPath) {
    if (!rawPath || typeof rawPath !== 'string') return '';
    if (/^(?:https?:|asset:|stream:|blob:|data:|file:)/i.test(rawPath)) return rawPath;
    try {
      return convertFileSrc(rawPath);
    } catch {
      return rawPath;
    }
  }

  function toStreamUrl(rawPath) {
    if (!rawPath || typeof rawPath !== 'string') return '';
    if (/^(?:https?:|stream:|asset:|blob:|data:|file:)/i.test(rawPath)) return rawPath;
    try {
      return convertFileSrc(rawPath, 'stream');
    } catch {
      return toAssetUrl(rawPath);
    }
  }

  function mapFileList(files) {
    if (!Array.isArray(files)) return [];
    return files.map((file) => {
      if (!file || !file.path) return file;
      const raw = file.url || file.path;
      const mapped = file.kind === 'video' ? toStreamUrl(raw) : toAssetUrl(raw);
      return { ...file, url: mapped };
    });
  }

  function mapMediaResult(res) {
    if (!res || typeof res !== 'object') return res;
    if (res.url) return { ...res, url: toAssetUrl(res.url) };
    return res;
  }

  function subscribeEvent(eventName, callback) {
    if (!listen || typeof callback !== 'function') return () => {};
    let unlistenFn = null;
    let disposed = false;
    listen(eventName, (event) => {
      if (!disposed) callback(event && event.payload !== undefined ? event.payload : event);
    }).then((fn) => {
      if (disposed) fn();
      else unlistenFn = fn;
    }).catch(() => {});
    return () => {
      disposed = true;
      if (unlistenFn) unlistenFn();
    };
  }

  const honey = {
    runtime: 'tauri',
    platform: navigator.userAgent.includes('Windows') ? 'win32' : 'other',
    e2e: false,

    initial: () => invoke('app_initial'),
    resolvePath: (target) => invoke('app_resolve_path', { target }),
    openFolderDialog: () => invoke('dialog_open_folder'),
    openFilesDialog: () => invoke('dialog_open_files'),

    scanFolder: async (folder, options = {}) => {
      const res = await invoke('library_scan_folder', {
        folder,
        recursive: Boolean(options.recursive),
        scanId: options.scanId || null
      });
      return res ? { ...res, files: mapFileList(res.files) } : res;
    },

    loadPaths: async (paths, options = {}) => {
      const res = await invoke('library_load_paths', {
        paths,
        recursive: Boolean(options.recursive),
        scanId: options.scanId || null
      });
      return res ? { ...res, files: mapFileList(res.files) } : res;
    },

    cancelScan: (scanId) => invoke('library_cancel_scan', { scanId: String(scanId || '') }),
    watchFolder: (folder) => invoke('library_watch_folder', { folder: folder || null }),

    listRoots: () => invoke('fs_list_roots'),
    listSubdirs: (dirPath) => invoke('fs_list_subdirs', { dirPath }),
    browseDir: async (dirPath) => {
      const res = await invoke('fs_browse_dir', { dirPath });
      return res ? { ...res, images: mapFileList(res.images) } : res;
    },
    folderCover: async (dirPath) => {
      const res = await invoke('fs_folder_cover', { dirPath });
      return mapMediaResult(res);
    },

    thumb: async (filePath, max) => mapMediaResult(await invoke('media_thumb', { filePath, max: max || 360 })),
    preview: async (filePath, max) => mapMediaResult(await invoke('media_preview', { filePath, max: max || 1600 })),
    fullImage: async (filePath) => mapMediaResult(await invoke('media_full', { filePath })),
    meta: (filePath) => invoke('media_meta', { filePath }),
    dimensions: (filePath) => invoke('media_dimensions', { filePath }),
    liveVideo: async (filePath) => {
      const res = await invoke('media_live_video', { filePath });
      return res && res.url ? { ...res, url: toStreamUrl(res.url) } : res;
    },
    prepareVideoPlayback: async (filePath) => {
      const res = await invoke('video_prepare_playback', { filePath });
      if (res && res.playablePath) {
        return { ...res, url: toStreamUrl(res.playablePath) };
      }
      return res;
    },
    videoSubtitleVtt: (filePath) => invoke('video_subtitle_vtt', { filePath }),
    openMiniWindow: (payload) => invoke('mini_window_open', { payload }),
    getMiniWindowState: () => invoke('mini_window_get_state'),
    closeMiniWindow: () => invoke('mini_window_close'),
    focusMainFromMini: (filePath, currentTime) => invoke('mini_window_focus_main', {
      filePath: filePath || null,
      currentTime: Number.isFinite(Number(currentTime)) ? Number(currentTime) : 0
    }),
    toStreamUrl,
    onMiniReturn: (callback) => subscribeEvent('mini:return', callback),
    transcodeVideoFallback: async (filePath) => {
      const res = await invoke('video_transcode_fallback', { filePath });
      if (res && res.playablePath) {
        return { ...res, url: toStreamUrl(res.playablePath) };
      }
      return res;
    },
    stepMiniWindow: (delta) => invoke('mini_window_step', { delta: Number(delta) || 0 }),
    setMiniWindowSize: (width, height) => invoke('mini_window_set_size', {
      width: Number(width) || 420,
      height: Number(height) || 260
    }),
    onMiniClosed: (callback) => subscribeEvent('mini:closed', callback),
    onMiniStep: (callback) => subscribeEvent('mini:step', callback),

    // v3.0: Native embedded libmpv-2.dll video engine & live RTX VSR telemetry
    mpvStatus: (slot = 'main') => invoke('mpv_status', { slot }),
    mpvLoad: (opts = {}) => invoke('mpv_load', {
      slot: opts.slot || 'main',
      windowLabel: opts.windowLabel || 'main',
      filePath: opts.filePath || '',
      startTime: Number.isFinite(Number(opts.startTime)) ? Number(opts.startTime) : 0,
      muted: opts.muted !== undefined ? Boolean(opts.muted) : true,
      volume: Number.isFinite(Number(opts.volume)) ? Number(opts.volume) : 0.85,
      playbackRate: Number.isFinite(Number(opts.playbackRate)) ? Number(opts.playbackRate) : 1,
      rtxVsr: opts.rtxVsr !== undefined ? Boolean(opts.rtxVsr) : true,
      displayHeight: Number.isFinite(Number(opts.displayHeight)) ? Math.round(Number(opts.displayHeight)) : 1440
    }),
    mpvSetBounds: (slot, rect, visible = true) => invoke('mpv_set_bounds', {
      slot: slot || 'main',
      x: Math.round(rect.x || 0),
      y: Math.round(rect.y || 0),
      width: Math.max(0, Math.round(rect.width || 0)),
      height: Math.max(0, Math.round(rect.height || 0)),
      visible: Boolean(visible)
    }),
    mpvHide: (slot = 'main', pause = true) => invoke('mpv_hide', { slot, pause: Boolean(pause) }),
    mpvCommand: (slot = 'main', args = []) => invoke('mpv_command', { slot, args }),
    mpvSetProperty: (slot = 'main', name, value) => invoke('mpv_set_property', { slot, name, value }),
    mpvSetRtxVsr: (slot = 'main', enabled, displayHeight = 1440) => invoke('mpv_set_rtx_vsr', {
      slot,
      enabled: Boolean(enabled),
      displayHeight: Math.round(Number(displayHeight) || 1440)
    }),
    mpvSetScaleQuality: (slot = 'main', quality = 'balanced') => invoke('mpv_set_scale_quality', {
      slot,
      quality: quality === 'sharp' ? 'sharp' : 'balanced'
    }),
    mpvSetHdrConfig: (slot = 'main', hdrPassthrough = true, rtxHdr = false) => invoke('mpv_set_hdr_config', {
      slot,
      hdrPassthrough: Boolean(hdrPassthrough),
      rtxHdr: Boolean(rtxHdr)
    }),
    mpvDetails: (slot = 'main') => invoke('mpv_get_details', { slot }),
    mpvScreenshot: (slot = 'main') => invoke('mpv_screenshot', { slot }),
    mpvSetZoomMode: (slot = 'main', enabled = false) => invoke('mpv_set_zoom_mode', { slot, enabled: Boolean(enabled) }),
    mpvResetZoom: (slot = 'main') => invoke('mpv_reset_zoom', { slot }),
    openSubtitleDialog: () => invoke('dialog_open_subtitle'),
    onMpvWheel: (callback) => subscribeEvent('mpv:wheel', callback),
    onMpvClick: (callback) => subscribeEvent('mpv:click', callback),
    onMpvDblClick: (callback) => subscribeEvent('mpv:dblclick', callback),
    onMpvContextMenu: (callback) => subscribeEvent('mpv:contextmenu', callback),
    onMpvActivity: (callback) => subscribeEvent('mpv:activity', callback),
    onMpvZoom: (callback) => subscribeEvent('mpv:zoom', callback),

    trash: (filePath) => invoke('file_trash', { filePath }),
    trashMany: (paths) => invoke('file_trash_many', { paths }),
    showInFolder: (filePath) => invoke('file_show', { filePath }),
    copyPath: (filePath) => invoke('file_copy_path', { filePath }),
    copyImage: (filePath) => invoke('file_copy_image', { filePath }),
    openFileExternal: (filePath) => invoke('file_open_external', { filePath }),
    openExternal: (url) => invoke('app_open_external', { url }),

    setTheme: async (theme) => ({ dark: theme === 'dark' }),
    setTitlebarTone: async (tone) => tone,
    setUiZoom: (value) => invoke('app_set_ui_zoom', { value }),
    getUiZoom: () => invoke('app_get_ui_zoom'),

    shellStatus: () => invoke('shell_status'),
    installShellMenu: () => invoke('shell_install'),
    removeShellMenu: () => invoke('shell_remove'),
    openDefaultApps: () => invoke('shell_default_apps'),

    toggleFullscreen: () => invoke('app_toggle_fullscreen'),
    exitFullscreen: () => invoke('app_exit_fullscreen'),
    setAlwaysOnTop: (value) => invoke('app_set_always_on_top', { value: Boolean(value) }),
    getAlwaysOnTop: () => invoke('app_get_always_on_top'),
    logClientError: (source, message) => invoke('app_log_client_error', {
      source: String(source || ''),
      message: String(message || '')
    }),

    cacheStats: () => invoke('cache_stats'),
    clearCache: () => invoke('cache_clear'),

    getPathForFile: (file) => (file && typeof file.path === 'string' ? file.path : ''),
    onOpenTarget: (callback) => subscribeEvent('app:open-target', callback),
    onFullscreen: (callback) => subscribeEvent('app:fullscreen', callback),
    onFolderChanged: (callback) => subscribeEvent('library:folder-changed', callback),
    onScanProgress: (callback) => subscribeEvent('library:scan-progress', callback),
    onNativeTheme: () => () => {},
    onDragDrop: (callback) => subscribeEvent('tauri://drag-drop', (payload) => {
      const paths = payload && Array.isArray(payload.paths) ? payload.paths : [];
      if (paths.length) callback(paths);
    }),

    windowMinimize: () => {
      const win = getCurrentWindow && getCurrentWindow();
      return win ? win.minimize() : Promise.resolve();
    },
    windowToggleMaximize: () => {
      const win = getCurrentWindow && getCurrentWindow();
      return win ? win.toggleMaximize() : Promise.resolve();
    },
    windowClose: () => {
      const win = getCurrentWindow && getCurrentWindow();
      return win ? win.close() : Promise.resolve();
    },
    windowStartDragging: () => {
      const win = getCurrentWindow && getCurrentWindow();
      return win ? win.startDragging() : Promise.resolve();
    },
    ready: () => {}
  };

  window.honey = honey;
  HV.platform = { runtime: 'tauri', isTauri: true };
})();
