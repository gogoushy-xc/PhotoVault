'use strict';

/**
 * Store — 集中管理应用偏好、最近记录的持久化读写，避免散落在 app.js 中。
 */
(function () {
  const HV = window.HV = window.HV || {};
  const U = HV.utils;

  const SETTINGS_KEY = 'honeyview.settings.v1';
  const RECENTS_KEY = 'honeyview.recents.v1';
  const MINI_PLAYER_KEY = 'honeyview.miniPlayer.v1';

  const DEFAULT_MINI_PLAYER = {
    corner: 'bottom-right',
    width: 360,
    volume: 1,
    muted: false,
    playbackRate: 1,
    collapsed: false
  };

  const DEFAULT_SETTINGS = {
    theme: 'dark',
    sortKey: 'name',
    sortDir: 1,
    recursive: true,
    infoOpen: false,
    folderPanelOpen: true,
    slideshowMs: 4000,
    uiZoom: 1,
    pageDirection: 'ltr',
    wheelMode: 'nav',
    autoNextFolder: true,
    rtxVsrPassthrough: true,
    hdrPassthrough: true,
    rtxHdr: false,
    videoScaleQuality: 'balanced'
  };

  function loadSettings() {
    const saved = U.readStorage(SETTINGS_KEY, {});
    return {
      ...DEFAULT_SETTINGS,
      ...(saved && typeof saved === 'object' ? saved : {})
    };
  }

  function saveSettings(state) {
    U.writeStorage(SETTINGS_KEY, {
      theme: state.theme,
      sortKey: state.sortKey,
      sortDir: state.sortDir,
      recursive: state.recursive,
      infoOpen: state.infoOpen,
      folderPanelOpen: state.folderPanelOpen,
      slideshowMs: state.slideshowMs,
      uiZoom: state.uiZoom,
      pageDirection: state.pageDirection,
      wheelMode: state.wheelMode,
      autoNextFolder: state.autoNextFolder !== false,
      rtxVsrPassthrough: state.rtxVsrPassthrough !== false,
      hdrPassthrough: state.hdrPassthrough !== false,
      rtxHdr: Boolean(state.rtxHdr),
      videoScaleQuality: state.videoScaleQuality === 'sharp' ? 'sharp' : 'balanced'
    });
  }

  function loadRecents() {
    const raw = U.readStorage(RECENTS_KEY, []);
    return Array.isArray(raw) ? raw.filter((item) => item && item.path).slice(0, 12) : [];
  }

  function saveRecents(list) {
    U.writeStorage(RECENTS_KEY, Array.isArray(list) ? list.slice(0, 12) : []);
  }

  function loadMiniPlayer() {
    const raw = U.readStorage(MINI_PLAYER_KEY, {});
    const safe = raw && typeof raw === 'object' ? raw : {};
    const validCorners = ['bottom-right', 'bottom-left', 'top-right', 'top-left'];
    return {
      corner: validCorners.includes(safe.corner) ? safe.corner : DEFAULT_MINI_PLAYER.corner,
      width: U.clamp(Number(safe.width) || DEFAULT_MINI_PLAYER.width, 240, 640),
      volume: U.clamp(Number.isFinite(Number(safe.volume)) ? Number(safe.volume) : 1, 0, 1),
      muted: Boolean(safe.muted),
      playbackRate: [0.5, 0.75, 1, 1.25, 1.5, 2].includes(Number(safe.playbackRate)) ? Number(safe.playbackRate) : 1,
      collapsed: Boolean(safe.collapsed)
    };
  }

  function saveMiniPlayer(data) {
    if (!data || typeof data !== 'object') return;
    U.writeStorage(MINI_PLAYER_KEY, {
      corner: data.corner || DEFAULT_MINI_PLAYER.corner,
      width: U.clamp(Number(data.width) || DEFAULT_MINI_PLAYER.width, 240, 640),
      volume: U.clamp(Number.isFinite(Number(data.volume)) ? Number(data.volume) : 1, 0, 1),
      muted: Boolean(data.muted),
      playbackRate: Number(data.playbackRate) || 1,
      collapsed: Boolean(data.collapsed)
    });
  }

  HV.store = {
    SETTINGS_KEY,
    RECENTS_KEY,
    MINI_PLAYER_KEY,
    DEFAULT_SETTINGS,
    DEFAULT_MINI_PLAYER,
    loadSettings,
    saveSettings,
    loadRecents,
    saveRecents,
    loadMiniPlayer,
    saveMiniPlayer
  };
})();
