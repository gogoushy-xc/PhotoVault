'use strict';

(function () {
  const U = HV.utils;
  const honey = window.honey;
  const { qs, qsa } = U;

  // 渲染层脚本出错时给一条可关闭的可见提示，避免白屏或无害异步取消卡住标题栏
  function showFatalHint(message) {
    if (document.getElementById('fatalHint')) return;
    const el = document.createElement('div');
    el.id = 'fatalHint';
    el.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:99999;padding:8px 16px;background:rgba(156,59,42,0.95);color:#f7f8f8;font:500 13px/1.5 sans-serif;display:flex;align-items:center;justify-content:center;gap:12px;backdrop-filter:blur(10px)';
    const txt = document.createElement('span');
    txt.textContent = `${message} · 按 Ctrl+R 重新载入`;
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.textContent = '关闭';
    closeBtn.style.cssText = 'padding:2px 10px;border:1px solid rgba(255,255,255,.35);border-radius:5px;background:rgba(0,0,0,.22);color:#fff;font:500 12px/1.4 sans-serif;cursor:pointer';
    closeBtn.addEventListener('click', () => el.remove());
    el.append(txt, closeBtn);
    document.body.appendChild(el);
  }
  window.addEventListener('error', (event) => {
    if (event && event.message) showFatalHint('界面遇到问题');
  });
  window.addEventListener('unhandledrejection', (event) => {
    const r = event && event.reason ? String(event.reason.message || event.reason) : '';
    if (/abort|cancel|canceled|cancelled/i.test(r)) return;
    showFatalHint('有一项操作未能完成');
  });

  const SETTINGS_KEY = 'liubai.settings.v1';
  const PALETTE_LABELS = {
    olive: '暗橄榄荧光',
    cobalt: '瑞士钴蓝',
    pine: '森林松青',
    indigo: '皇家靛青',
    leica: '徕卡朱砂红',
    titanium: '建筑钛灰'
  };

  const RECENTS_KEY = 'liubai.recents.v1';
  const PAGE_DIRECTIONS_KEY = 'liubai.pageDirections.v1';
  const RAIL_ITEM_HEIGHT = 74;
  const RAIL_PADDING = 14;
  const FOLDER_ROW_BATCH = 400;
  const UI_ZOOM_STEPS = [1, 1.1, 1.25, 1.5];

  const els = {
    titlebarTitle: qs('#titlebarTitle'),
    searchBox: qs('#searchBox'),
    searchInput: qs('#searchInput'),
    searchClearBtn: qs('#searchClearBtn'),
    searchBtn: qs('#searchBtn'),
    sortBtn: qs('#sortBtn'),
    settingsBtn: qs('#settingsBtn'),
    pinBtn: qs('#pinBtn'),
    modeSwitch: qs('#modeSwitch'),
    openFolderBtn: qs('#openFolderBtn'),
    openFilesBtn: qs('#openFilesBtn'),
    folderTreeBtn: qs('#folderTreeBtn'),
    brandHomeBtn: qs('#brandHomeBtn'),
    backToBrowserBtn: qs('#backToBrowserBtn'),
    welcomeMenuBtn: qs('#welcomeMenuBtn'),
    toolsBtn: qs('#toolsBtn'),
    toolsDrawer: qs('#toolsDrawer'),
    immersiveBar: qs('#immersiveBar'),
    immersiveToolsBtn: qs('#immersiveToolsBtn'),
    immersiveHomeBtn: qs('#immersiveHomeBtn'),
    titleMenuBtn: qs('#titleMenuBtn'),
    titleMenu: qs('#titleMenu'),
    shortcutsMenuBtn: qs('#shortcutsMenuBtn'),
    pinMenuState: qs('#pinMenuState'),
    fullscreenBtn: qs('#fullscreenBtn'),
    moreBtn: qs('#moreBtn'),
    viewerImage: qs('#viewerImage'),
    livePlayer: qs('#livePlayer'),
    immersiveExitBtn: qs('#immersiveExitBtn'),

    workspace: qs('#workspace'),
    folderPanel: qs('#folderPanel'),
    folderPanelClose: qs('#folderPanelClose'),
    folderPanelTitle: qs('#folderPanelTitle'),
    folderPanelSummary: qs('#folderPanelSummary'),
    folderScope: qs('#folderScope'),
    folderScopeName: qs('#folderScopeName'),
    folderScopeNext: qs('#folderScopeNext'),
    folderPanelScroll: qs('#folderPanelScroll'),
    folderTree: qs('#folderTree'),
    folderRecursiveToggle: qs('#folderRecursiveToggle'),
    folderRescanBtn: qs('#folderRescanBtn'),
    folderExpandAll: qs('#folderExpandAll'),
    folderCollapseAll: qs('#folderCollapseAll'),
    viewer: qs('#viewer'),
    welcome: qs('#welcome'),
    feed: qs('#feed'),
    pager: qs('#pager'),
    pagerStage: qs('#pagerStage'),
    feedScroll: qs('#feedScroll'),
    feedList: qs('#feedList'),
    feedEmpty: qs('#feedEmpty'),
    feedEnd: qs('#feedEnd'),
    feedEndCount: qs('#feedEndCount'),
    feedTitle: qs('#feedTitle'),
    feedSub: qs('#feedSub'),
    feedSortLabel: qs('#feedSortLabel'),
    feedSortBtn: qs('#feedSortBtn'),
    feedHud: qs('.feed-hud'),
    feedCurrent: qs('#feedCurrent'),
    feedTotal: qs('#feedTotal'),
    feedNowBtn: qs('#feedNowBtn'),
    feedNowIndex: qs('#feedNowIndex'),
    feedNowName: qs('#feedNowName'),
    feedMoreBtn: qs('#feedMoreBtn'),
    feedProgress: qs('#feedProgress'),
    feedTopBtn: qs('#feedTopBtn'),
    feedBackTop: qs('#feedBackTop'),
    feedRulerTicks: qs('#feedRulerTicks'),
    feedRulerMark: qs('#feedRulerMark'),
    feedCoach: qs('#feedCoach'),
    dockTrack: qs('#dockTrack'),
    dockTrackDot: qs('#dockTrackDot'),
    dockTrackTip: qs('#dockTrackTip'),
    feedNextChapter: qs('#feedNextChapter'),
    feedNextName: qs('#feedNextName'),
    feedNextBtn: qs('#feedNextBtn'),
    feedClearSearch: qs('#feedClearSearch'),
    feedEmptyAllBtn: qs('#feedEmptyAllBtn'),
    feedEmptyIncludeBtn: qs('#feedEmptyIncludeBtn'),
    feedEmptyActions: qs('#feedEmptyActions'),

    rail: qs('#rail'),
    railScroll: qs('#railScroll'),
    railInner: qs('#railInner'),
    railWindow: qs('#railWindow'),
    railHandle: qs('#railHandle'),

    viewerEmptyActions: qs('#viewerEmptyActions'),
    emptyShowAllBtn: qs('#emptyShowAllBtn'),
    emptyIncludeBtn: qs('#emptyIncludeBtn'),
    emptyClearSearchBtn: qs('#emptyClearSearchBtn'),

    infoPanel: qs('#infoPanel'),
    infoCloseBtn: qs('#infoCloseBtn'),
    infoPreview: qs('#infoPreview'),
    infoPreviewFallback: qs('#infoPreviewFallback'),
    infoFormatBadge: qs('#infoFormatBadge'),
    infoBody: qs('#infoBody'),

    welcomeOpenFolder: qs('#welcomeOpenFolder'),
    welcomeOpenFiles: qs('#welcomeOpenFiles'),
    welcomeBrowseBtn: qs('#welcomeBrowseBtn'),
    browser: qs('#browser'),
    quickThemeBtn: qs('#quickThemeBtn'),
    quickThemeLabel: qs('#quickThemeLabel'),
    welcomeDemoBtn: qs('#welcomeDemoBtn'),
    recentsSection: qs('#recentsSection'),
    recentsList: qs('#recentsList'),
    clearRecentsBtn: qs('#clearRecentsBtn'),
    shortcutsBtn: qs('#shortcutsBtn'),

    sortPopover: qs('#sortPopover'),
    sortDirLabel: qs('#sortDirLabel'),
    contextMenu: qs('#contextMenu'),

    settingsModal: qs('#settingsModal'),
    shortcutsModal: qs('#shortcutsModal'),
    confirmModal: qs('#confirmModal'),
    confirmText: qs('#confirmText'),
    confirmTrashBtn: qs('#confirmTrashBtn'),

    settingsRecursiveToggle: qs('#settingsRecursiveToggle'),
    slideshowRange: qs('#slideshowRange'),
    slideshowRangeOut: qs('#slideshowRangeOut'),
    uiZoomOut: qs('#uiZoomOut'),
    uiZoomIn: qs('#uiZoomIn'),
    uiZoomValue: qs('#uiZoomValue'),
    displayCapability: qs('#displayCapability'),
    shellToggleBtn: qs('#shellToggleBtn'),
    shellDefaultBtn: qs('#shellDefaultBtn'),
    shellStatusText: qs('#shellStatusText'),
    shellState: qs('#shellState'),
    shellCheckMenu: qs('#shellCheckMenu'),
    shellCheckOpen: qs('#shellCheckOpen'),
    shellCheckDefault: qs('#shellCheckDefault'),
    shellMenuState: qs('#shellMenuState'),
    shellOpenState: qs('#shellOpenState'),
    shellDefaultState: qs('#shellDefaultState'),
    cacheSize: qs('#cacheSize'),
    cacheCount: qs('#cacheCount'),
    clearCacheBtn: qs('#clearCacheBtn'),
    aboutVersion: qs('#aboutVersion'),

    scanOverlay: qs('#scanOverlay'),
    scanTitle: qs('#scanTitle'),
    scanText: qs('#scanText'),
    scanStats: qs('#scanStats'),
    scanPath: qs('#scanPath'),
    scanCancelBtn: qs('#scanCancelBtn'),
    dropOverlay: qs('#dropOverlay'),
    toastHost: qs('#toastHost'),
    trackSwitch: qs('#trackSwitch'),
    modeBtnViewer: qs('#modeBtnViewer'),
    modeBtnFeed: qs('#modeBtnFeed'),
    modeBtnPager: qs('#modeBtnPager'),
    folderPanelBackdrop: qs('#folderPanelBackdrop'),
    folderTreeVideos: qs('#folderTreeVideos'),
    folderImageColCount: qs('#folderImageColCount'),
    folderVideoColCount: qs('#folderVideoColCount'),
    settingsAutoNextFolderToggle: qs('#settingsAutoNextFolderToggle'),
    settingsRtxVsrToggle: qs('#settingsRtxVsrToggle'),
    settingsRtxThresholdRow: qs('#settingsRtxThresholdRow'),
    settingsHdrPassthroughToggle: qs('#settingsHdrPassthroughToggle'),
    settingsRtxHdrToggle: qs('#settingsRtxHdrToggle'),
    homeAddPinBtn: qs('#homeAddPinBtn'),
    homeAddPinCardBtn: qs('#homeAddPinCardBtn'),
    homeSidebarPinned: qs('#homeSidebarPinned'),
    homeSidebarDrives: qs('#homeSidebarDrives'),
    homePathForm: qs('#homePathForm'),
    homePathInput: qs('#homePathInput'),
    homePinnedGrid: qs('#homePinnedGrid'),
    homeDrivesGrid: qs('#homeDrivesGrid')
  };

  const savedSettings = normalizeSettings(U.readStorage(SETTINGS_KEY, {}));

  const state = {
    demoDir: '',
    version: '2.0.0',
    isPackaged: false,
    executable: '',
    files: [],
    filtered: [],
    folderLabel: '',
    folderPath: null,
    folderTrees: [],
    folderFilter: null,
    folderPanelOpen: savedSettings.folderPanelOpen,
    folderExpanded: new Set(),
    folderLimits: new Map(),
    folderNodeMap: new Map(),
    compact: window.innerWidth <= 1200,
    compactInfoOpen: false,
    compactFolderOpen: false,
    compactRailOpen: false,
    toolsDrawerOpen: false,
    titleMenuOpen: false,
    coachShown: false,
    libraryOpen: false,
    mode: 'viewer',
    index: 0,
    currentPath: null,
    currentMeta: null,
    search: '',
    sortKey: savedSettings.sortKey,
    sortDir: savedSettings.sortDir,
    recursive: savedSettings.recursive,
    theme: savedSettings.theme,
    palette: savedSettings.palette,
    infoOpen: savedSettings.infoOpen,
    slideshowInterval: savedSettings.slideshowInterval,
    wheelMode: savedSettings.wheelMode,
    autoNextFolder: savedSettings.autoNextFolder,
    rtxVsrPassthrough: savedSettings.rtxVsrPassthrough,
    rtxThreshold: savedSettings.rtxThreshold,
    hdrPassthrough: savedSettings.hdrPassthrough,
    rtxHdr: savedSettings.rtxHdr,
    videoScaleQuality: savedSettings.videoScaleQuality === 'sharp' ? 'sharp' : 'balanced',
    mediaTrack: 'image',
    uiZoom: savedSettings.uiZoom,
    alwaysOnTop: false,
    recents: loadRecents(),
    pageDirection: 'ltr',
    pageDirections: loadPageDirections(),
    activeModal: null,
    trashTarget: null,
    trashTargets: null,
    enteredViewerFromBrowser: false,
    menuFile: null,
    searchOpen: false,
    feedDirty: true,
    railDirty: true,
    chromeHover: false,
    e2e: false,
    booted: false
  };

  let miniPlayer = null;
  let viewer = null;
  let feed = null;
  let pager = null;
  let browser = null;
  let railStart = -1;
  let railEnd = -1;
  let railTick = null;
  let scanTimer = null;
  let scanToken = 0;
  let idleTimer = null;
  let dragDepth = 0;
  let infoToken = 0;
  let railBuildTimer = null;
  let railJobs = [];
  let railJobsActive = 0;
  let activeScan = null;
  let scanSeq = 0;
  let modalReturnFocus = null;
  let occlusionFlushQueued = false;
  let commandPalette = null;
  let videoTrackMenuEl = null;
  let spaceHoldTimer = null;
  let spaceTempFast = false;
  let trackCountCacheFiles = null;
  let trackCountCacheMap = null;
  const railThumbCache = new Map();
  const searchDebounced = U.debounce(() => refreshListView({ reason: 'search' }), 180);

  function clampSafePos(value, min, max) {
    if (max < min) return Math.max(8, min);
    return U.clamp(value, min, max);
  }

  boot();

  window.addEventListener('error', (event) => {
    const msg = event && event.message ? event.message : '未知界面错误';
    console.error('[ui]', msg);
    if (honey && typeof honey.logClientError === 'function') {
      honey.logClientError('window.error', `${msg} (${event.filename || ''}:${event.lineno || 0})`).catch(() => {});
    }
  });
  window.addEventListener('unhandledrejection', (event) => {
    const reason = event && event.reason ? (event.reason.message || String(event.reason)) : 'unhandledrejection';
    console.error('[ui:promise]', reason);
    if (honey && typeof honey.logClientError === 'function') {
      honey.logClientError('unhandledrejection', reason).catch(() => {});
    }
  });

  async function boot() {
    document.body.classList.add(`platform-${honey.platform || 'unknown'}`);
    if (honey.platform === 'win32') document.body.classList.add('platform-win');
    document.body.classList.add('no-library');

    applyTheme({ persist: false });
    applyPalette({ persist: false, silent: true });
    syncTitlebarTone();
    honey.setUiZoom(state.uiZoom).catch(() => {});

    if (HV.MiniPlayer) {
      miniPlayer = new HV.MiniPlayer({
        store: HV.store,
        callbacks: {
          onReturnToVideo: (file) => returnToVideoFromMini(file),
          onStateChange: () => {
            if (viewer) viewer.syncVideoControls();
          },
          onDblClick: () => toggleFullscreen(),
          onError: (_err, file) => {
            if (viewer) viewer.handleVideoError(file);
          },
          onEnded: (file) => {
            if (state.libraryOpen && state.mode === 'viewer' && state.mediaTrack === 'video' && file) {
              stepImage(1, { auto: true });
            }
          },
          onStageStepVideo: (delta) => {
            if (viewer && state.mode === 'viewer') viewer.step(delta);
          },
          onStepVideo: (delta) => stepVideoFromMini(delta),
          onContextMenu: (payload) => {
            const file = currentFile();
            if (!file) return;
            const dpr = window.devicePixelRatio || 1;
            openContextMenu(
              Math.round((payload && payload.x ? payload.x : 0) / dpr),
              Math.round((payload && payload.y ? payload.y : 0) / dpr),
              file
            );
          },
          onActivity: () => resetIdleTimer()
        }
      });
      miniPlayer.setRtxVsr(state.rtxVsrPassthrough);
      if (typeof miniPlayer.setRtxThreshold === 'function') {
        miniPlayer.setRtxThreshold(state.rtxThreshold);
      }
      if (typeof miniPlayer.setHdrConfig === 'function') miniPlayer.setHdrConfig(state.hdrPassthrough, state.rtxHdr);
      if (typeof miniPlayer.setScaleQuality === 'function') miniPlayer.setScaleQuality(state.videoScaleQuality);
    }

    if (typeof honey.onMiniReturn === 'function') {
      honey.onMiniReturn((payload) => {
        if (!payload || !payload.filePath) return;
        const startTime = Number.isFinite(Number(payload.currentTime)) ? Number(payload.currentTime) : 0;
        const found = state.files.find((f) => U.samePath(f.path, payload.filePath));
        if (found) {
          returnToVideoFromMini(found, { startTime, fromGlobalMini: true });
        } else {
          if (miniPlayer) miniPlayer.globalWindowOpen = false;
          const dir = U.dirname(payload.filePath);
          if (dir) {
            openSingleImage(dir, payload.filePath, {
              targetMode: 'viewer',
              keepBrowserReturn: true,
              dockFromMini: true,
              startTime,
              skipCloseMiniWindow: true
            });
          }
        }
      });
    }
    if (typeof honey.onMiniClosed === 'function') {
      honey.onMiniClosed(() => {
        const closedFile = miniPlayer ? miniPlayer.handleGlobalClosed() : null;
        if (!closedFile) return;
        if (state.libraryOpen && state.mode === 'viewer' && state.mediaTrack === 'video' && viewer) {
          const target = state.filtered.find((f) => U.samePath(f.path, closedFile.path))
            || currentFile();
          if (target && U.isVideoFile(target)) {
            const idx = state.filtered.findIndex((f) => U.samePath(f.path, target.path));
            if (idx >= 0) {
              state.index = idx;
              state.currentPath = target.path;
              viewer.setFiles(state.filtered, currentScopeLabel());
              viewer.showIndex(idx, {
                force: true,
                dockFromMini: true,
                autoplay: false,
                skipCloseMiniWindow: true
              });
              ensureRailIndexVisible(idx);
              updateTitlebarTitle();
              updateDocumentTitle();
              return;
            }
          }
        }
        if (viewer) viewer.syncVideoStagePresentation();
      });
    }
    if (typeof honey.onMiniStep === 'function') {
      honey.onMiniStep((delta) => {
        stepVideoFromMini(Number(delta) || 0);
      });
    }

    viewer = new HV.Viewer({
      root: els.viewer,
      honey,
      miniPlayer,
      getSlideInterval: () => state.slideshowInterval,
      getWheelMode: () => state.wheelMode,
      callbacks: {
        onNavigate: (delta, options = {}) => {
          if (Math.abs(delta) === 1) stepImage(delta, { auto: Boolean(options.auto) });
          else selectIndex(state.index + delta, { source: 'viewer', auto: Boolean(options.auto) });
        },
        onMeta: (meta, file) => {
          if (!file) {
            state.currentMeta = null;
            if (state.infoOpen) renderInfo(null, null);
            return;
          }
          const current = currentFile();
          if (!current || current.path !== file.path) return;
          state.currentMeta = meta;
          if (state.infoOpen && state.mode === 'viewer') renderInfo(meta, file);
          updateDocumentTitle();
        },
        onImageSettled: () => {
          if (!state.libraryOpen || state.mode !== 'viewer') return;
          if (state.railDirty || !els.railWindow.children.length) scheduleRailBuild(70);
        },
        onContextMenu: ({ x, y, file }) => openContextMenu(x, y, file),
        onInfoToggle: () => toggleInfo(),
        onFeedRequest: () => setMode('feed'),
        onMore: (anchor) => openContextMenuAtElement(anchor),
        onPopOutVideo: (file) => popOutVideoToMini(file),
        onReturnFromMini: (file) => returnFromMainStageButton(file),
        onToggleRtxVsr: (enabled) => setRtxVsrPassthrough(enabled),
        onToggleRtxHdr: () => setRtxHdr(!state.rtxHdr),
        onFullscreenToggle: () => toggleFullscreen(),
        onOpenVideoTracks: (anchor) => openVideoTrackMenu(anchor),
        onVideoScreenshot: () => runVideoScreenshot(),
        onError: (error) => {
          if (!error) return;
          toast(friendlyError(error), { type: 'error', duration: 3600 });
        }
      }
    });

    if (HV.CommandPalette) {
      commandPalette = new HV.CommandPalette({
        getCommands: () => buildCommandPaletteItems(),
        onOpenChange: () => syncSurfaceOcclusion()
      });
    }

    if (viewer && typeof viewer.applyRtxVsr === 'function') {
      viewer.applyRtxVsr(state.rtxVsrPassthrough);
    }

    feed = new HV.Feed({
      honey,
      scrollEl: els.feedScroll,
      listEl: els.feedList,
      emptyEl: els.feedEmpty,
      endEl: els.feedEnd,
      endCountEl: els.feedEndCount,
      titleEl: els.feedTitle,
      subEl: els.feedSub,
      sortLabelEl: els.feedSortLabel,
      sortBtn: els.feedSortBtn,
      hudEl: els.feedHud,
      hudCurrentEl: els.feedCurrent,
      hudTotalEl: els.feedTotal,
      nowBtn: els.feedNowBtn,
      nowIndexEl: els.feedNowIndex,
      nowNameEl: els.feedNowName,
      moreBtn: els.feedMoreBtn,
      progressEl: els.feedProgress,
      topBtn: els.feedTopBtn,
      backTopBtn: els.feedBackTop,
      rulerTicksEl: els.feedRulerTicks,
      rulerMarkEl: els.feedRulerMark,
      coachEl: els.feedCoach,
      nextChapterEl: els.feedNextChapter,
      nextNameEl: els.feedNextName,
      nextBtnEl: els.feedNextBtn,
      callbacks: {
        onOpen: (index) => openViewerAt(index),
        onActive: (index) => {
          if (!state.libraryOpen) return;
          const file = state.filtered[index];
          if (!file) return;
          state.index = index;
          state.currentPath = file.path;
          updateTitlebarTitle();
          updateDocumentTitle();
        },
        onReveal: (file) => revealFile(file),
        onTrash: (file) => requestTrash(file),
        onBoundary: (direction) => {
          if (!state.libraryOpen) return false;
          if (!state.folderFilter && !hasFolderStructure()) return false;
          return navigateFolder(direction, { auto: true });
        },
        onSort: (anchor) => openSortPopover(anchor),
        onContext: (file, x, y) => openContextMenu(x, y, file),
        onMore: (anchor, file) => openContextMenuAtElement(anchor, file),
        onPopOutVideo: (file) => popOutVideoToMini(file),
        onActivity: () => resetIdleTimer()
      }
    });

    pager = new HV.Pager({
      root: els.pager,
      honey,
      callbacks: {
        onActive: (index) => {
          if (!state.libraryOpen) return;
          const file = state.filtered[index];
          if (!file) return;
          state.index = index;
          state.currentPath = file.path;
          state.currentMeta = null;
          updateTitlebarTitle();
          updateDocumentTitle();
        },
        onBoundary: (direction) => {
          if (!state.libraryOpen) return false;
          if (!state.folderFilter && !hasFolderStructure()) return false;
          return navigateFolder(direction, { auto: true });
        },
        onDirection: (direction) => applyPageDirection(direction),
        onContext: (file, x, y) => openContextMenu(x, y, file),
        onViewer: () => setMode('viewer'),
        onOpenVideoInViewer: (file) => {
          const idx = file ? state.filtered.findIndex((item) => item.path === file.path) : -1;
          openViewerAt(idx >= 0 ? idx : state.index);
        },
        onPopOutVideo: (file) => popOutVideoToMini(file)
      }
    });

    if (HV.Browser && els.browser) {
      browser = new HV.Browser({
        root: els.browser,
        honey,
        callbacks: {
          onPinnedChanged: () => renderHomeExplorer(),
          onFolderChange: (data) => {
            if (!data || !data.folder) return;
            state.folderPath = data.folder;
            state.folderLabel = U.basename(data.folder) || data.folder;
            if (Array.isArray(data.images) && data.images.length) {
              state.files = data.images;
              state.filtered = computeFiltered();
              state.index = 0;
              state.currentPath = state.filtered[0] ? state.filtered[0].path : null;
              state.feedDirty = true;
              state.railDirty = true;
            } else {
              state.files = [];
              state.filtered = [];
              state.index = 0;
              state.currentPath = null;
            }
            updateLibraryChrome();
            updateTitlebarTitle();
            updateDocumentTitle();
          },
          onOpenImage: (folder, filePath, _images, opts = {}) => {
            state.enteredViewerFromBrowser = Boolean(opts && opts.fromBrowser);
            openSingleImage(folder, filePath, { targetMode: 'viewer', keepBrowserReturn: true });
          },
          onOpenFolderMode: (folder, targetMode) => {
            state.enteredViewerFromBrowser = false;
            loadFolder(folder, { targetMode });
          },
          onRequestTrash: (files) => {
            if (Array.isArray(files) && files.length > 1) requestTrashMany(files);
            else if (Array.isArray(files) && files.length === 1) requestTrash(files[0]);
          },
          onOpenSort: (anchor) => openSortPopover(anchor),
          onSortChange: (key, dir) => {
            state.sortKey = key;
            state.sortDir = dir;
            saveSettings();
            updateSortUi();
          },
          onClearSearch: () => {
            clearSearch();
            setSearchOpen(false, { clearFilter: true });
          },
          onContext: (file, x, y) => openContextMenu(x, y, file),
          onPopOutVideo: (file) => popOutVideoToMini(file),
          onError: (error) => toast(friendlyError(error), { type: 'error', duration: 3600 })
        }
      });
    }

    if (HV.windowControls) HV.windowControls.init();
    bindUi();
    renderRecents();
    syncSettingsControls();
    updateLibraryChrome();

    honey.onOpenTarget((target) => {
      openTargetPath(target).catch((error) => toast(friendlyError(error), { type: 'error' }));
    });
    honey.onFullscreen((flag) => setFullscreen(Boolean(flag)));
    if (honey.onScanProgress) honey.onScanProgress(onScanProgress);
    if (honey.onFolderChanged) honey.onFolderChanged(onFolderChanged);
    if (honey.onDragDrop) {
      honey.onDragDrop((paths) => {
        if (!Array.isArray(paths) || !paths.length) return;
        if (paths.length === 1) {
          openTargetPath(paths[0]).catch((error) => toast(friendlyError(error), { type: 'error' }));
        } else {
          loadPaths(paths).catch((error) => toast(friendlyError(error), { type: 'error' }));
        }
      });
    }

    try {
      const initial = await honey.initial();
      state.demoDir = initial.demoDir || '';
      state.version = initial.version || '1.0.0';
      state.isPackaged = Boolean(initial.isPackaged);
      state.executable = initial.executable || '';
      state.e2e = Boolean(initial.e2e && honey.e2e);
      els.aboutVersion.textContent = state.version;
      await refreshPinState();
      refreshShellStatus();
      updateDisplayCapability();
      for (const query of ['(dynamic-range: high)', '(color-gamut: p3)']) {
        try {
          window.matchMedia(query).addEventListener('change', updateDisplayCapability);
        } catch {
          // Older Chromium without media query listeners.
        }
      }
      if (initial.startupTarget) {
        await openTargetPath(initial.startupTarget, { fromStartup: true });
      } else {
        showWelcome();
      }
    } catch (error) {
      console.error(error);
      showWelcome();
      toast(friendlyError(error), { type: 'error', duration: 4200 });
    } finally {
      state.booted = true;
      setupTestApi();
      honey.ready();
    }
  }

  function normalizeSettings(raw) {
    const settings = raw && typeof raw === 'object' ? raw : {};
    const treePrefsKnown = Number(settings.treeRev) === 1;
    const hasSavedZoom = settings.uiZoom !== undefined && settings.uiZoom !== null && Number.isFinite(Number(settings.uiZoom));
    const screenWidth = Number(window.screen && window.screen.width) || 0;
    const autoZoom = screenWidth >= 2560 ? 1.2 : screenWidth >= 1920 ? 1.1 : 1;
    return {
      theme: ['dark', 'light', 'system'].includes(settings.theme) ? settings.theme : 'dark',
      palette: ['olive', 'cobalt', 'pine', 'indigo', 'leica', 'titanium'].includes(settings.palette) ? settings.palette : 'olive',
      sortKey: ['name', 'date', 'size'].includes(settings.sortKey) ? settings.sortKey : 'name',
      sortDir: Number(settings.sortDir) < 0 ? -1 : 1,
      recursive: treePrefsKnown ? Boolean(settings.recursive) : true,
      folderPanelOpen: settings.folderPanelOpen === true,
      infoOpen: Boolean(settings.infoOpen),
      slideshowInterval: U.clamp(Number(settings.slideshowInterval) || 4, 2, 10),
      wheelMode: settings.wheelMode === 'zoom' ? 'zoom' : 'nav',
      autoNextFolder: settings.autoNextFolder !== false,
      rtxVsrPassthrough: settings.rtxVsrPassthrough !== false,
      rtxThreshold: ['720', '1080', '1440', 'all'].includes(String(settings.rtxThreshold))
        ? String(settings.rtxThreshold)
        : '1080',
      hdrPassthrough: settings.hdrPassthrough !== false,
      rtxHdr: Boolean(settings.rtxHdr),
      videoScaleQuality: settings.videoScaleQuality === 'sharp' ? 'sharp' : 'balanced',
      uiZoom: hasSavedZoom ? U.clamp(Number(settings.uiZoom), 1, 1.5) : autoZoom
    };
  }

  function loadRecents() {
    const raw = U.readStorage(RECENTS_KEY, []);
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((item) => item && typeof item.path === 'string' && item.path)
      .slice(0, 6)
      .map((item) => ({
        path: item.path,
        label: typeof item.label === 'string' && item.label ? item.label : U.basename(item.path),
        ts: Number(item.ts) || Date.now()
      }));
  }

  function loadPageDirections() {
    const raw = U.readStorage(PAGE_DIRECTIONS_KEY, {});
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const result = {};
    for (const [key, value] of Object.entries(raw)) {
      if (!key || (value !== 'ltr' && value !== 'rtl')) continue;
      if (value === 'rtl') result[key] = 'rtl';
    }
    return result;
  }

  function savePageDirections() {
    U.writeStorage(PAGE_DIRECTIONS_KEY, state.pageDirections);
  }

  function pageDirectionKey() {
    const file = currentFile();
    const folder = state.folderFilter
      || state.folderPath
      || (file ? U.dirname(file.path) : '')
      || '';
    return folder ? U.pathKey(folder) : '';
  }

  function resolvePageDirection() {
    const key = pageDirectionKey();
    const direction = (key && state.pageDirections[key] === 'rtl') ? 'rtl' : 'ltr';
    state.pageDirection = direction;
    return direction;
  }

  function applyPageDirection(direction, options = {}) {
    const next = direction === 'rtl' ? 'rtl' : 'ltr';
    state.pageDirection = next;
    const key = pageDirectionKey();
    if (key) {
      if (next === 'rtl') state.pageDirections[key] = 'rtl';
      else delete state.pageDirections[key];
      savePageDirections();
    }
    if (pager) pager.setDirection(next);
    if (!options.silent) {
      toast(next === 'rtl' ? '翻页方向 · 右 → 左' : '翻页方向 · 左 → 右', { duration: 1500 });
    }
  }

  function saveSettings() {
    U.writeStorage(SETTINGS_KEY, {
      treeRev: 1,
      theme: state.theme,
      palette: state.palette,
      sortKey: state.sortKey,
      sortDir: state.sortDir,
      recursive: state.recursive,
      folderPanelOpen: state.folderPanelOpen,
      infoOpen: state.infoOpen,
      slideshowInterval: state.slideshowInterval,
      wheelMode: state.wheelMode,
      autoNextFolder: state.autoNextFolder !== false,
      rtxVsrPassthrough: state.rtxVsrPassthrough !== false,
      rtxThreshold: state.rtxThreshold,
      hdrPassthrough: state.hdrPassthrough !== false,
      rtxHdr: Boolean(state.rtxHdr),
      videoScaleQuality: state.videoScaleQuality === 'sharp' ? 'sharp' : 'balanced',
      uiZoom: state.uiZoom
    });
  }

  function saveRecents() {
    U.writeStorage(RECENTS_KEY, state.recents);
  }

  /* ——— Theme / window chrome ——— */

  function resolvedTheme() {
    if (state.theme === 'system') {
      return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
    return state.theme;
  }

  function syncTitlebarTone() {
    const darkStageFullscreen = document.body.classList.contains('fullscreen')
      && (state.mode === 'viewer' || state.mode === 'pager');
    const tone = (darkStageFullscreen || resolvedTheme() === 'dark') ? 'dark' : 'light';
    if (honey && typeof honey.setTitlebarTone === 'function') {
      honey.setTitlebarTone(tone).catch(() => {});
    }
  }

  function applyTheme(options = {}) {
    const theme = resolvedTheme();
    document.documentElement.dataset.theme = theme;
    if (honey && honey.setTheme) honey.setTheme(state.theme).catch(() => {});
    if (options.persist !== false) saveSettings();
    syncThemeControls();
    syncTitlebarTone();
  }

  function setTheme(theme) {
    if (!['dark', 'light', 'system'].includes(theme)) return;
    state.theme = theme;
    applyTheme();
  }

  function syncThemeControls() {
    qsa('[data-theme-option]').forEach((button) => {
      button.classList.toggle('is-active', button.dataset.themeOption === state.theme);
    });
    if (els.quickThemeLabel) {
      const dark = resolvedTheme() === 'dark';
      els.quickThemeLabel.textContent = dark ? '切换为画廊浅白' : '切换为深空暗房';
    }
  }

  function syncPaletteControls() {
    qsa('[data-palette-option]').forEach((button) => {
      const active = button.dataset.paletteOption === state.palette;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }

  function applyPalette(options = {}) {
    const palette = Object.prototype.hasOwnProperty.call(PALETTE_LABELS, state.palette)
      ? state.palette
      : 'olive';
    state.palette = palette;
    document.documentElement.dataset.palette = palette;
    if (options.persist !== false) saveSettings();
    syncPaletteControls();
    if (!options.silent) {
      if (els.toastHost) {
        els.toastHost.querySelectorAll('.toast[data-kind="palette"]').forEach((n) => n.remove());
      }
      toast(`配色 · ${PALETTE_LABELS[palette]}`, { duration: 1300 });
      if (els.toastHost && els.toastHost.lastElementChild) {
        els.toastHost.lastElementChild.dataset.kind = 'palette';
      }
    }
  }

  function setPalette(palette, options = {}) {
    if (!Object.prototype.hasOwnProperty.call(PALETTE_LABELS, palette)) return;
    if (state.palette === palette && !options.force) return;
    state.palette = palette;
    applyPalette({ persist: options.persist !== false, silent: Boolean(options.silent) });
  }

  async function refreshPinState() {
    try {
      state.alwaysOnTop = await honey.getAlwaysOnTop();
    } catch {
      state.alwaysOnTop = false;
    }
    updatePinUi();
  }

  function updatePinUi() {
    els.pinBtn.classList.toggle('is-active', state.alwaysOnTop);
    els.pinBtn.title = state.alwaysOnTop ? '取消窗口置顶' : '窗口置顶';
    els.pinBtn.setAttribute('aria-pressed', state.alwaysOnTop ? 'true' : 'false');
    if (els.pinMenuState) els.pinMenuState.textContent = state.alwaysOnTop ? '开' : '关';
  }

  async function togglePin(force) {
    const next = typeof force === 'boolean' ? force : !state.alwaysOnTop;
    try {
      state.alwaysOnTop = await honey.setAlwaysOnTop(next);
      updatePinUi();
      toast(state.alwaysOnTop ? '窗口已置顶' : '已取消置顶', { duration: 1600 });
    } catch (error) {
      toast(friendlyError(error), { type: 'error' });
    }
  }

  function updateFullscreenUi(flag) {
    if (els.fullscreenBtn) {
      els.fullscreenBtn.setAttribute('aria-pressed', flag ? 'true' : 'false');
      els.fullscreenBtn.setAttribute('aria-label', flag ? '退出全屏' : '进入全屏');
      els.fullscreenBtn.title = flag ? '退出全屏 (Esc)' : '全屏 (F)';
    }
    if (els.immersiveExitBtn) {
      els.immersiveExitBtn.setAttribute('aria-hidden', flag ? 'false' : 'true');
    }
  }

  function setFullscreen(flag) {
    const next = Boolean(flag) && state.libraryOpen;
    closeTopLayers();
    document.body.classList.toggle('fullscreen', next);
    updateFullscreenUi(next);
    if (!next && document.activeElement && document.activeElement.closest && document.activeElement.closest('.immersive-bar')) {
      document.activeElement.blur();
    }
    state.chromeHover = false;
    if (next) {
      // Immersion means the photograph, not the surrounding furniture. The
      // panels return when full screen is left; their state is not destroyed.
      setCompactRail(false);
      if (state.compact && state.compactFolderOpen) toggleFolderPanel(false);
      if (state.infoOpen && state.mode === 'viewer') toggleInfo(false);
      resetIdleTimer();
    } else {
      document.body.classList.remove('is-idle');
      clearTimeout(idleTimer);
    }
    updateFolderPanel();
    updateRailHandle();
    syncTitlebarTone();
    syncSurfaceOcclusion();
    requestAnimationFrame(() => {
      if (viewer) viewer.handleResize();
      if (feed) feed.handleResize();
      if (pager) pager.handleResize();
      syncMpvBoundsAll();
    });
  }

  async function toggleFullscreen() {
    if (!state.libraryOpen && !document.body.classList.contains('fullscreen')) return;
    closeToolsDrawer();
    try {
      const next = await honey.toggleFullscreen();
      setFullscreen(Boolean(next));
    } catch (error) {
      toast(friendlyError(error), { type: 'error' });
    }
  }

  async function exitFullscreen() {
    closeToolsDrawer();
    setFullscreen(false);
    try {
      await honey.exitFullscreen();
    } catch (error) {
      toast(friendlyError(error), { type: 'error' });
    }
  }

  function updateUiZoomUi() {
    const value = document.getElementById('uiZoomValue');
    if (value) value.textContent = `${Math.round(state.uiZoom * 100)}%`;
    const out = document.getElementById('uiZoomOut');
    const inc = document.getElementById('uiZoomIn');
    if (out) out.disabled = state.uiZoom <= 1 + 0.001;
    if (inc) inc.disabled = state.uiZoom >= 1.5 - 0.001;
  }

  function updateDisplayCapability() {
    if (!els.displayCapability) return;
    const hdr = window.matchMedia('(dynamic-range: high)').matches;
    const p3 = window.matchMedia('(color-gamut: p3)').matches;
    els.displayCapability.textContent = `${hdr ? 'HDR' : 'SDR'} · ${p3 ? 'P3' : 'sRGB'}`;
    els.displayCapability.title = '由显示器、Windows HDR 开关和 Chromium 共同决定';
  }

  function setUiZoom(value, options = {}) {
    const next = U.clamp(Number(value) || 1, 1, 1.5);
    state.uiZoom = Math.round(next * 100) / 100;
    honey.setUiZoom(state.uiZoom).catch(() => {});
    saveSettings();
    updateUiZoomUi();
    if (feed) setTimeout(() => feed.handleResize(), 180);
    if (pager) setTimeout(() => pager.handleResize(), 180);
    setTimeout(() => syncMpvBoundsAll(), 180);
    if (!options.silent) toast(`界面缩放 ${Math.round(state.uiZoom * 100)}%`, { duration: 1400 });
  }

  function stepUiZoom(direction) {
    const current = state.uiZoom;
    let target = current;
    if (direction > 0) target = UI_ZOOM_STEPS.find((step) => step > current + 0.001) || UI_ZOOM_STEPS[UI_ZOOM_STEPS.length - 1];
    else target = [...UI_ZOOM_STEPS].reverse().find((step) => step < current - 0.001) || UI_ZOOM_STEPS[0];
    setUiZoom(target);
  }

  let lastIdleMouseX = -1;
  let lastIdleMouseY = -1;
  function onIdleMouseMove(event) {
    if (event.clientX === lastIdleMouseX && event.clientY === lastIdleMouseY) return;
    lastIdleMouseX = event.clientX;
    lastIdleMouseY = event.clientY;
    resetIdleTimer();
  }

  function syncMpvBoundsAll() {
    if (miniPlayer && typeof miniPlayer.syncMpvBounds === 'function') {
      miniPlayer.syncMpvBounds();
    }
    if (feed && typeof feed.syncFeedMpvBounds === 'function') {
      feed.syncFeedMpvBounds();
    }
  }

  function isPointerOverChrome() {
    try {
      return Boolean(document.querySelector(
        '#immersiveBar:hover, #toolsDrawer:hover, .pager-controls:hover, .pager-hud:hover, .viewer-bottombar:hover, #viewerVideoControls:hover, .feed-hud:hover, #railHandle:hover'
      ));
    } catch {
      return false;
    }
  }

  function resetIdleTimer() {
    const wasIdle = document.body.classList.contains('is-idle');
    document.body.classList.remove('is-idle');
    if (wasIdle) syncMpvBoundsAll();
    clearTimeout(idleTimer);
    if (!document.body.classList.contains('fullscreen')) return;
    if (state.mode === 'browser') return;
    const arm = () => {
      idleTimer = setTimeout(() => {
        if (!document.body.classList.contains('fullscreen') || state.mode === 'browser'
          || state.activeModal || state.toolsDrawerOpen) return;
        const focused = document.activeElement;
        const isTypingFocus = focused && (focused.tagName === 'INPUT' || focused.tagName === 'TEXTAREA' || focused.isContentEditable);
        const hasKeyboardFocus = focused && focused.matches && focused.matches(':focus-visible')
          && focused.closest && focused.closest('.immersive-bar, .tools-drawer, .rail-handle');
        if (isPointerOverChrome() || isTypingFocus || hasKeyboardFocus) {
          arm();
          return;
        }
        document.body.classList.add('is-idle');
        syncMpvBoundsAll();
      }, 2200);
    };
    arm();
  }

  /* ——— Library / files ——— */

  function syncTrackUi() {
    const isVideo = state.mediaTrack === 'video';
    document.body.dataset.mediaTrack = state.mediaTrack;
    if (els.trackSwitch) {
      els.trackSwitch.hidden = !state.libraryOpen || state.mode === 'browser';
      qsa('button[data-track]', els.trackSwitch).forEach((btn) => {
        const active = btn.dataset.track === state.mediaTrack;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
    }
    if (els.modeBtnViewer) {
      els.modeBtnViewer.textContent = isVideo ? '单视频' : '单图';
    }
    if (els.modeBtnPager) {
      els.modeBtnPager.hidden = isVideo && state.mode !== 'browser';
    }

    // Sync fullscreen immersive bar modes (hide unused pager in video track & match labels)
    const immViewer = qs('#immersiveModes button[data-mode="viewer"]');
    if (immViewer) {
      immViewer.textContent = isVideo ? '单视频' : '单图';
      immViewer.title = isVideo ? '单视频模式 (Tab)' : '单图模式 (Tab)';
    }
    const immFeed = qs('#immersiveModes button[data-mode="feed"]');
    if (immFeed) {
      immFeed.textContent = 'Feed 流';
      immFeed.title = isVideo ? '视频 Feed 流 (Tab)' : '连续阅读 Feed 流 (Tab)';
    }
    const immPager = qs('#immersiveModes button[data-mode="pager"]');
    if (immPager) {
      immPager.hidden = isVideo;
    }
    if (els.immersiveToolsBtn) {
      const toolLabel = isVideo ? '视频工具' : '图片工具';
      els.immersiveToolsBtn.title = toolLabel;
      els.immersiveToolsBtn.setAttribute('aria-label', toolLabel);
    }

    // Sync rail handle & rail aria-label ("播放列表" for videos vs "缩略图" for photos)
    if (els.railHandle) {
      const label = isVideo ? '播放列表' : '缩略图';
      els.railHandle.title = label;
      els.railHandle.setAttribute('aria-label', `显示${label}`);
      const span = els.railHandle.querySelector('span');
      if (span) span.textContent = label;
      const useEl = els.railHandle.querySelector('use');
      if (useEl) useEl.setAttribute('href', isVideo ? '#i-list' : '#i-image');
    }
    if (els.rail) {
      els.rail.setAttribute('aria-label', isVideo ? '播放列表' : '图片缩略图');
    }

    // Sync stage prev/next navigation tooltips (video arrows seek ±5s; switching uses PgUp/PgDn)
    const prevBtn = qs('#stagePrevBtn');
    const nextBtn = qs('#stageNextBtn');
    if (prevBtn) {
      prevBtn.title = isVideo ? '上一个视频 (PgUp)' : '上一张 (←)';
      prevBtn.setAttribute('aria-label', isVideo ? '上一个视频' : '上一张');
    }
    if (nextBtn) {
      nextBtn.title = isVideo ? '下一个视频 (PgDn)' : '下一张 (→)';
      nextBtn.setAttribute('aria-label', isVideo ? '下一个视频' : '下一张');
    }

    // Sync toolbar & empty state & feed hints
    const infoBtn = qs('#infoBtn');
    if (infoBtn) infoBtn.title = isVideo ? '视频信息 (I)' : '图片信息 (I)';
    if (els.moreBtn) {
      els.moreBtn.title = isVideo ? '当前视频更多操作' : '当前图片更多操作';
      const lbl = els.moreBtn.querySelector('.tool-label');
      if (lbl) lbl.textContent = isVideo ? '当前视频操作' : '当前图操作';
    }
    const stageEmptyText = qs('#stageEmpty > p');
    if (stageEmptyText) stageEmptyText.textContent = isVideo ? '这一组里没有可播放的视频' : '这一组里没有可显示的图片';
    if (els.emptyShowAllBtn) els.emptyShowAllBtn.textContent = isVideo ? '显示全部视频' : '显示全部图片';
    const feedEmptyTitle = qs('#feedEmpty > b');
    if (feedEmptyTitle) feedEmptyTitle.textContent = isVideo ? '这一组里没有可播放的视频' : '这一组里没有可显示的图片';
    if (els.feedEmptyAllBtn) els.feedEmptyAllBtn.textContent = isVideo ? '显示全部视频' : '显示全部图片';
    if (els.feedNowBtn) els.feedNowBtn.title = isVideo ? '查看当前视频' : '查看当前图片';
    if (els.feedMoreBtn) {
      const mLabel = isVideo ? '当前视频操作' : '当前图片操作';
      els.feedMoreBtn.title = mLabel;
      els.feedMoreBtn.setAttribute('aria-label', mLabel);
    }
    if (els.feedCoach) {
      const spans = els.feedCoach.querySelectorAll('span');
      if (spans.length >= 2) {
        spans[0].textContent = isVideo ? '滚轮 / ↑↓ 切换视频' : '滚轮 / J K 向下';
        spans[1].textContent = isVideo ? '双击进入单视频播放' : '双击图片原位放大';
      }
    }
  }

  function setMediaTrack(track, options = {}) {
    const next = track === 'video' ? 'video' : 'image';
    const changed = state.mediaTrack !== next;
    state.mediaTrack = next;
    if (next === 'video' && state.mode === 'pager') {
      applyModeUi('viewer');
    }
    syncTrackUi();
    if (!changed && !options.force) return;
    if (miniPlayer && next === 'image') miniPlayer.pauseIfOnStage();
    state.filtered = computeFiltered();
    updateEmptyStateActions();
    let targetIdx = 0;
    if (options.focusPath) {
      const idx = state.filtered.findIndex((f) => U.samePath(f.path, options.focusPath));
      if (idx >= 0) targetIdx = idx;
    }
    state.index = targetIdx;
    state.currentPath = state.filtered[targetIdx] ? state.filtered[targetIdx].path : null;
    state.feedDirty = true;
    state.railDirty = true;
    if (state.mode === 'viewer') {
      viewer.setFiles(state.filtered); viewer.showIndex(targetIdx, { force: true });
      scheduleRailBuild(40);
    } else if (state.mode === 'feed') {
      ensureFeedData();
      if (state.filtered.length) feed.show(targetIdx);
    } else if (state.mode === 'pager') {
      pager.setData(state.filtered, { index: targetIdx, direction: state.pageDirection });
    }
    updateFolderPanel();
    updateTitlebarTitle();
    updateDocumentTitle();
  }

  function setAutoNextFolder(enabled) {
    state.autoNextFolder = Boolean(enabled);
    saveSettings();
    setToggleState(els.settingsAutoNextFolderToggle, state.autoNextFolder);
  }

  function setRtxVsrPassthrough(enabled) {
    state.rtxVsrPassthrough = Boolean(enabled);
    saveSettings();
    setToggleState(els.settingsRtxVsrToggle, state.rtxVsrPassthrough);
    syncRtxThresholdControls();
    if (viewer && typeof viewer.applyRtxVsr === 'function') {
      viewer.applyRtxVsr(state.rtxVsrPassthrough);
    }
    if (miniPlayer && typeof miniPlayer.setRtxVsr === 'function') {
      miniPlayer.setRtxVsr(state.rtxVsrPassthrough);
    }
  }

  function setRtxThreshold(tier) {
    const next = ['720', '1080', '1440', 'all'].includes(String(tier)) ? String(tier) : '1080';
    state.rtxThreshold = next;
    saveSettings();
    syncRtxThresholdControls();
    if (miniPlayer && typeof miniPlayer.setRtxThreshold === 'function') {
      miniPlayer.setRtxThreshold(next);
    }
  }

  function syncRtxThresholdControls() {
    if (els.settingsRtxThresholdRow) {
      els.settingsRtxThresholdRow.classList.toggle('is-disabled', !state.rtxVsrPassthrough);
    }
    qsa('[data-rtx-threshold]').forEach((button) => {
      const active = button.dataset.rtxThreshold === state.rtxThreshold;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }

  function setHdrPassthrough(enabled, options = {}) {
    state.hdrPassthrough = Boolean(enabled);
    if (options.persist !== false) saveSettings();
    setToggleState(els.settingsHdrPassthroughToggle, state.hdrPassthrough);
    if (miniPlayer && typeof miniPlayer.setHdrConfig === 'function') {
      miniPlayer.setHdrConfig(state.hdrPassthrough, state.rtxHdr);
    }
    if (viewer && typeof viewer.syncVideoControls === 'function') viewer.syncVideoControls();
    if (!options.silent) {
      toast(state.hdrPassthrough ? '原生 HDR 直通 · 已开启（需系统开启 HDR）' : '原生 HDR 直通 · 已关闭', { duration: 1800 });
    }
  }

  function syncScaleQualityControls() {
    qsa('[data-scale-quality]').forEach((button) => {
      const active = button.dataset.scaleQuality === state.videoScaleQuality;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    });
  }

  function setVideoScaleQuality(quality, options = {}) {
    state.videoScaleQuality = quality === 'sharp' ? 'sharp' : 'balanced';
    if (options.persist !== false) saveSettings();
    syncScaleQualityControls();
    if (miniPlayer && typeof miniPlayer.setScaleQuality === 'function') {
      miniPlayer.setScaleQuality(state.videoScaleQuality);
    }
    if (!options.silent) {
      toast(state.videoScaleQuality === 'sharp' ? '画质缩放 · 极致锐利 (ewa_lanczossharp)' : '画质缩放 · 均衡模式 (spline36)', { duration: 1800 });
    }
  }

  function setRtxHdr(enabled, options = {}) {
    state.rtxHdr = Boolean(enabled);
    if (options.persist !== false) saveSettings();
    setToggleState(els.settingsRtxHdrToggle, state.rtxHdr);
    if (miniPlayer && typeof miniPlayer.setHdrConfig === 'function') {
      miniPlayer.setHdrConfig(state.hdrPassthrough, state.rtxHdr);
    }
    if (viewer && typeof viewer.syncVideoControls === 'function') viewer.syncVideoControls();
    if (!options.silent) {
      toast(state.rtxHdr ? 'NVIDIA RTX Video HDR · 已开启（需系统与 NVIDIA App 开启 HDR）' : 'NVIDIA RTX Video HDR · 已关闭', { duration: 2000 });
    }
  }

  function ensureTrackCountMap() {
    if (trackCountCacheFiles === state.files && trackCountCacheMap) {
      return trackCountCacheMap;
    }
    const map = new Map();
    const bump = (key, isVideo, isDirect) => {
      let entry = map.get(key);
      if (!entry) {
        entry = { imgDirect: 0, imgTotal: 0, vidDirect: 0, vidTotal: 0 };
        map.set(key, entry);
      }
      if (isVideo) {
        entry.vidTotal += 1;
        if (isDirect) entry.vidDirect += 1;
      } else {
        entry.imgTotal += 1;
        if (isDirect) entry.imgDirect += 1;
      }
    };
    for (const file of state.files) {
      const isVideo = U.isVideoFile(file);
      let dir = U.dirname(file.path);
      let direct = true;
      let guard = 0;
      while (dir && guard < 32) {
        guard += 1;
        bump(folderKey(dir), isVideo, direct);
        direct = false;
        const parent = U.dirname(dir);
        if (!parent || parent === dir) break;
        dir = parent;
      }
    }
    trackCountCacheFiles = state.files;
    trackCountCacheMap = map;
    return map;
  }

  function computeTrackCountsForNode(node, track) {
    if (!node) return { direct: 0, total: 0 };
    const entry = ensureTrackCountMap().get(folderKey(node.path));
    if (!entry) return { direct: 0, total: 0 };
    return track === 'video'
      ? { direct: entry.vidDirect, total: entry.vidTotal }
      : { direct: entry.imgDirect, total: entry.imgTotal };
  }

  function computeFiltered(files = state.files) {
    let list = files.filter((file) => (state.mediaTrack === 'video' ? U.isVideoFile(file) : !U.isVideoFile(file)));
    if (state.folderFilter) {
      list = state.recursive
        ? list.filter((file) => U.isPathWithin(state.folderFilter, file.path))
        : list.filter((file) => U.samePath(U.dirname(file.path), state.folderFilter));
    } else if (!state.recursive && state.folderTrees.length) {
      list = list.filter((file) => {
        const directInRoot = state.folderTrees.some((root) => U.samePath(U.dirname(file.path), root.path));
        if (directInRoot) return true;
        return !state.folderTrees.some((root) => U.isPathWithin(root.path, file.path));
      });
    }
    const query = state.search.trim().toLowerCase();
    if (query) {
      list = list.filter((file) => file.name.toLowerCase().includes(query) || file.ext.toLowerCase() === query.replace(/^\./, ''));
    }
    return U.sortFiles(list, state.sortKey, state.sortDir);
  }

  function currentFile() {
    return state.filtered[state.index] || null;
  }

  function currentScopeLabel() {
    if (!state.folderFilter) return state.folderLabel;
    for (const root of state.folderTrees) {
      if (!U.isPathWithin(root.path, state.folderFilter)) continue;
      const base = state.folderTrees.length === 1 ? (state.folderLabel || root.name) : root.name;
      if (U.samePath(root.path, state.folderFilter)) return base;
      const relative = U.relativePath(root.path, state.folderFilter);
      return relative ? `${base} / ${relative}` : base;
    }
    return U.basename(state.folderFilter) || state.folderLabel;
  }

  function updateEmptyStateActions() {
    const hasSearch = Boolean(state.search.trim());
    const hasFilter = Boolean(state.folderFilter);
    const canInclude = !state.recursive && state.folderTrees.length > 0;
    const hasActions = hasSearch || hasFilter || canInclude;
    const setHidden = (button, hidden) => {
      if (button) button.hidden = Boolean(hidden);
    };
    setHidden(els.emptyShowAllBtn, !hasFilter);
    setHidden(els.feedEmptyAllBtn, !hasFilter);
    setHidden(els.emptyIncludeBtn, !canInclude);
    setHidden(els.feedEmptyIncludeBtn, !canInclude);
    setHidden(els.emptyClearSearchBtn, !hasSearch);
    setHidden(els.feedClearSearch, !hasSearch);
    if (els.viewerEmptyActions) els.viewerEmptyActions.hidden = !hasActions;
    if (els.feedEmptyActions) els.feedEmptyActions.hidden = !hasActions;
  }

  function showAllImages() {
    state.search = '';
    els.searchInput.value = '';
    els.searchClearBtn.hidden = true;
    searchDebounced.cancel();
    setSearchOpen(false, { clearFilter: false, silent: true });
    selectFolderScope(null);
  }

  function feedOptions() {
    let nextChapter = '';
    const hasChapters = hasFolderStructure();
    if (hasChapters) {
      const reference = referenceFolderNode();
      const target = reference ? adjacentFolder(reference, 1) : null;
      nextChapter = target ? target.name : '';
    }
    return {
      folderLabel: currentScopeLabel(),
      sortLabel: U.sortLabel(state.sortKey, state.sortDir),
      searchTerm: state.search.trim(),
      chaptered: hasChapters,
      nextChapter
    };
  }

  function ensurePagerData() {
    if (!pager) return;
    const direction = resolvePageDirection();
    pager.setData(state.filtered, {
      folderLabel: currentScopeLabel(),
      direction
    });
  }

  async function openFolderDialog() {
    try {
      const folder = await honey.openFolderDialog();
      if (folder) await loadFolder(folder);
    } catch (error) {
      toast(friendlyError(error), { type: 'error' });
    }
  }

  async function openFilesDialog() {
    try {
      const paths = await honey.openFilesDialog();
      if (paths && paths.length) await loadPaths(paths);
    } catch (error) {
      toast(friendlyError(error), { type: 'error' });
    }
  }

  async function openTargetPath(target, options = {}) {
    try {
      const resolved = await honey.resolvePath(target);
      if (resolved.kind === 'folder') {
        const isDemo = resolved.path === state.demoDir;
        return await loadFolder(resolved.path, {
          label: isDemo ? '演示图库' : undefined,
          addRecent: !isDemo
        });
      }
      const isDemoFolder = resolved.folder === state.demoDir;
      return await openSingleImage(resolved.folder, resolved.path, {
        label: isDemoFolder ? '演示图库' : undefined,
        addRecent: !isDemoFolder
      });
    } catch (error) {
      if (!options.fromStartup) toast(friendlyError(error), { type: 'error', duration: 4000 });
      return false;
    }
  }

  function beginScan(title, text) {
    const token = ++scanToken;
    if (activeScan) honey.cancelScan(activeScan.id).catch(() => {});
    const scanId = `scan-${Date.now().toString(36)}-${++scanSeq}`;
    activeScan = { id: scanId, token, canceled: false, folders: 0, images: 0 };
    clearTimeout(scanTimer);
    els.scanTitle.textContent = title;
    els.scanText.textContent = text;
    els.scanStats.textContent = '正在枚举目录…';
    els.scanPath.textContent = '';
    els.scanPath.title = '';
    els.scanCancelBtn.disabled = false;
    els.scanCancelBtn.textContent = '取消扫描';
    scanTimer = setTimeout(() => {
      if (token !== scanToken) return;
      els.scanOverlay.hidden = false;
      syncSurfaceOcclusion();
    }, 170);
    return token;
  }

  function endScan(token) {
    if (token !== scanToken) return;
    clearTimeout(scanTimer);
    els.scanOverlay.hidden = true;
    syncSurfaceOcclusion();
    if (activeScan && activeScan.token === token) activeScan = null;
  }

  function cancelActiveScan() {
    if (!activeScan || activeScan.canceled) return;
    activeScan.canceled = true;
    els.scanCancelBtn.disabled = true;
    els.scanCancelBtn.textContent = '正在取消…';
    els.scanStats.textContent = '已请求取消，正在停下当前扫描…';
    honey.cancelScan(activeScan.id).catch(() => {});
  }

  function onScanProgress(payload) {
    if (!activeScan || !payload || payload.scanId !== activeScan.id) return;
    if (activeScan.canceled) return;
    const folders = Math.max(0, Number(payload.folders) || 0);
    const images = Math.max(0, Number(payload.images) || 0);
    activeScan.folders = folders;
    activeScan.images = images;
    els.scanStats.textContent = `已扫描 ${folders} 个目录 · 找到 ${images} 张图片`;
    els.scanPath.textContent = payload.current || '';
    els.scanPath.title = payload.current || '';
  }

  function scanWasCanceled(token, result) {
    if (token !== scanToken) return true;
    return Boolean(result && result.canceled) || Boolean(activeScan && activeScan.token === token && activeScan.canceled);
  }

  async function loadFolder(folder, options = {}) {
    const label = options.label || U.basename(folder) || '图片库';
    const token = beginScan('正在嗅探文件夹', `读取「${label}」的目录结构与图片…`);
    const scanId = activeScan && activeScan.token === token ? activeScan.id : undefined;
    closeTopLayers();
    try {
      const result = await honey.scanFolder(folder, {
        ...(options.scanOptions || {}),
        recursive: true,
        scanId
      });
      if (token !== scanToken) return false;
      if (scanWasCanceled(token, result)) {
        toast('已取消扫描', { duration: 1800 });
        return false;
      }
      if (result.errors && result.errors.length) {
        toast(`有 ${result.errors.length} 个目录或文件未能读取`, { type: 'error', duration: 3800 });
      }
      if (!result.files.length) {
        const probe = await honey.browseDir(folder).catch(() => null);
        if (probe && Array.isArray(probe.dirs) && probe.dirs.length) {
          await openLocalBrowser(folder);
          toast('该目录仅含子文件夹，已切换至浏览模式', { duration: 2400 });
          return true;
        }
        toast('这个文件夹里没有找到支持的图片', { type: 'error' });
        return false;
      }
      setLibrary(result.files, {
        label,
        folderPath: folder,
        focusPath: options.focusPath,
        folderFilter: options.folderFilter,
        targetMode: options.targetMode,
        trees: result.tree ? [result.tree] : [],
        addRecent: options.addRecent !== false,
        truncated: result.truncated
      });
      if (honey.watchFolder) honey.watchFolder(folder).catch(() => {});
      return true;
    } catch (error) {
      if (token !== scanToken) return false;
      toast(friendlyError(error), { type: 'error', duration: 4200 });
      return false;
    } finally {
      endScan(token);
    }
  }

  // 双击/关联打开单张图：只读同层目录立刻出图，不弹遮罩
  let folderChangeTimer = null;
  let suppressFolderChangeUntil = 0;
  function onFolderChanged(payload) {
    if (!state.libraryOpen || !state.folderPath) return;
    if (Date.now() < suppressFolderChangeUntil) return;
    if (payload && payload.folder && !U.samePath(payload.folder, state.folderPath)) return;
    clearTimeout(folderChangeTimer);
    folderChangeTimer = setTimeout(() => {
      if (!state.libraryOpen || !state.folderPath) return;
      if (Date.now() < suppressFolderChangeUntil) return;
      const keep = state.currentPath;
      if (viewer) viewer.clearLiveCache();
      loadFolder(state.folderPath, {
        label: state.folderLabel,
        focusPath: keep,
        folderFilter: state.folderFilter,
        addRecent: false,
        scanOptions: { bypassCache: true }
      }).catch(() => {});
    }, 900);
  }

  async function openSingleImage(folder, focusPath, options = {}) {
    try {
      const result = await honey.scanFolder(folder, { recursive: false });
      let files = Array.isArray(result.files) ? [...result.files] : [];
      // If user explicitly opened a Live Photo paired video (filtered out during folder scan),
      // include it directly so playback opens instead of falling into an empty video track.
      if (focusPath && !files.some((f) => U.samePath(f.path, focusPath)) && typeof honey.loadPaths === 'function') {
        const direct = await honey.loadPaths([focusPath], { recursive: false }).catch(() => null);
        if (direct && Array.isArray(direct.files) && direct.files.length) {
          files = [...direct.files, ...files];
        }
      }
      if (!files.length) {
        toast('这个文件夹里没有找到支持的图片', { type: 'error' });
        return false;
      }
      if (!options.keepBrowserReturn) state.enteredViewerFromBrowser = false;
      setLibrary(files, {
        label: options.label || U.basename(folder) || '图片库',
        folderPath: folder,
        focusPath,
        targetMode: options.targetMode,
        dockFromMini: Boolean(options.dockFromMini),
        startTime: Number.isFinite(Number(options.startTime)) ? Number(options.startTime) : 0,
        skipCloseMiniWindow: Boolean(options.skipCloseMiniWindow),
        trees: result.tree ? [result.tree] : [],
        addRecent: options.addRecent !== false
      });
      indexFolderInBackground(folder);
      if (honey.watchFolder) honey.watchFolder(folder).catch(() => {});
      return true;
    } catch (error) {
      toast(friendlyError(error), { type: 'error', duration: 4000 });
      return false;
    }
  }

  // 递归索引在后台跑，完成后只补数据不重建视图，当前那张图不跳位
  let indexToken = 0;
  async function indexFolderInBackground(folder) {
    const token = ++indexToken;
    try {
      const result = await honey.scanFolder(folder, { recursive: true });
      if (token !== indexToken || !state.libraryOpen || state.folderPath !== folder) return;
      if (result.canceled || !result.files.length) return;
      const current = state.currentPath;
      const currentEntry = current ? state.files.find((file) => U.samePath(file.path, current)) : null;
      let nextFiles = result.files;
      if (currentEntry && !nextFiles.some((file) => U.samePath(file.path, currentEntry.path))) {
        nextFiles = [currentEntry, ...nextFiles];
      }
      state.files = nextFiles;
      applyFolderTrees(result.tree ? [result.tree] : []);
      state.filtered = computeFiltered();
      const found = state.filtered.findIndex((file) => file.path === current);
      if (found >= 0) state.index = found;
      viewer.setFiles(state.filtered, currentScopeLabel());
      viewer.syncIndex(state.index);
      if (state.mode === 'pager' && pager) pager.syncFiles(state.filtered, state.index);
      state.feedDirty = true;
      state.railDirty = true;
      updateFolderPanel();
      updateLibraryChrome();
    } catch {
      // 后台索引失败不影响已经打开的图
    }
  }

  async function loadPaths(paths, options = {}) {
    const token = beginScan('正在读取图片', '嗅探目录并整理拖入的图片…');
    const scanId = activeScan && activeScan.token === token ? activeScan.id : undefined;
    closeTopLayers();
    try {
      const result = await honey.loadPaths(paths, { recursive: true, scanId });
      if (token !== scanToken) return false;
      if (scanWasCanceled(token, result)) {
        toast('已取消扫描', { duration: 1800 });
        return false;
      }
      if (result.errors && result.errors.length) {
        toast(`有 ${result.errors.length} 个目录或文件未能读取`, { type: 'error', duration: 3600 });
      }
      if (!result.files.length) {
        toast('没有找到可以打开的图片', { type: 'error' });
        return false;
      }
      const folder = result.folder;
      const multipleFolders = Array.isArray(result.folders) && result.folders.length > 1;
      const label = options.label || (multipleFolders ? '多个文件夹' : (folder ? U.basename(folder) : '所选图片'));
      const isDemo = folder && folder === state.demoDir;
      setLibrary(result.files, {
        label: isDemo ? '演示图库' : label,
        folderPath: folder,
        trees: result.trees || [],
        addRecent: options.addRecent !== false && Boolean(folder) && !isDemo
      });
      if (folder && honey.watchFolder) honey.watchFolder(folder).catch(() => {});
      return true;
    } catch (error) {
      if (token !== scanToken) return false;
      toast(friendlyError(error), { type: 'error', duration: 4200 });
      return false;
    } finally {
      endScan(token);
    }
  }

  function setLibrary(files, options = {}) {
    const wasOpen = state.libraryOpen;
    const previousMode = state.mode;
    state.files = Array.isArray(files) ? [...files] : [];
    state.folderLabel = options.label || (options.folderPath ? U.basename(options.folderPath) : '所选图片');
    state.folderPath = options.folderPath || null;
    state.currentMeta = null;
    state.search = '';
    els.searchInput.value = '';
    setSearchOpen(false, { clearFilter: false, silent: true });

    if (!state.files.length) {
      closeLibrary();
      return;
    }

    applyFolderTrees(options.trees || (options.tree ? [options.tree] : []));
    if (options.folderFilter && state.folderNodeMap.has(U.pathKey(options.folderFilter))) {
      state.folderFilter = options.folderFilter;
      expandFolderPath(options.folderFilter);
    }
    if (options.track === 'video' || options.track === 'image') {
      state.mediaTrack = options.track;
    } else if (options.focusPath) {
      state.mediaTrack = U.isVideoPath(options.focusPath) ? 'video' : 'image';
    } else {
      const hasImg = state.files.some((f) => !U.isVideoFile(f));
      const hasVid = state.files.some((f) => U.isVideoFile(f));
      if (!hasImg && hasVid) state.mediaTrack = 'video';
      else if (hasImg && !hasVid) state.mediaTrack = 'image';
    }
    syncTrackUi();

    if (options.focusPath) revealFolderPath(U.dirname(options.focusPath));

    state.filtered = computeFiltered();
    updateEmptyStateActions();
    let nextIndex = 0;
    if (options.focusPath) {
      const found = state.filtered.findIndex((file) => file.path === options.focusPath);
      if (found >= 0) nextIndex = found;
    }
    state.index = U.clamp(nextIndex, 0, state.filtered.length - 1);
    state.currentPath = state.filtered[state.index] ? state.filtered[state.index].path : null;
    state.libraryOpen = true;
    state.mode = options.targetMode || (wasOpen && previousMode !== 'browser' ? previousMode : 'viewer');

    els.workspace.hidden = false;
    els.welcome.hidden = true;
    document.body.classList.remove('no-library');
    syncTitlebarTone();

    updateLibraryChrome();
    updateFolderPanel();
    viewer.setFiles(state.filtered, currentScopeLabel());
    applyModeUi(state.mode, { deferFeedActivate: state.mode === 'feed' });
    updateTitlebarTitle();
    updateDocumentTitle();
    updateSortUi();
    state.feedDirty = true;
    state.railDirty = true;

    if (state.mode === 'browser') {
      if (browser && state.folderPath) browser.openFolder(state.folderPath, { notify: false });
    } else if (state.mode === 'viewer') {
      applyInfoVisibility();
      resetRailDom();
      scheduleRailBuild(1500);
      viewer.showIndex(state.index, options.dockFromMini
        ? {
            force: true,
            dockFromMini: true,
            startTime: Number.isFinite(Number(options.startTime)) ? Number(options.startTime) : 0,
            skipCloseMiniWindow: Boolean(options.skipCloseMiniWindow)
          }
        : undefined);
      if (state.infoOpen) renderInfo(null, currentFile());
    } else if (state.mode === 'pager') {
      ensurePagerData();
      pager.showIndex(state.index, { notify: false });
    } else {
      ensureFeedData();
      feed.show(state.index);
    }

    if (options.addRecent && state.folderPath) {
      addRecent(state.folderPath, state.folderLabel);
    }

    if (options.truncated) {
      toast('图片数量很多，已显示前 50,000 张', { type: 'error', duration: 3800 });
    }
  }

  function closeLibrary() {
    clearTimeout(folderChangeTimer);
    if (honey.watchFolder) honey.watchFolder('').catch(() => {});
    if (viewer) {
      viewer.stopSlideshow();
      viewer.clearLiveCache();
    }
    if (miniPlayer) miniPlayer.pauseIfOnStage();
    if (honey && typeof honey.mpvHide === 'function') {
      honey.mpvHide('main', true).catch(() => {});
    }
    state.libraryOpen = false;
    state.files = [];
    state.filtered = [];
    state.folderLabel = '';
    state.folderPath = null;
    state.folderTrees = [];
    state.folderFilter = null;
    state.folderExpanded.clear();
    state.folderLimits.clear();
    state.folderNodeMap.clear();
    state.currentPath = null;
    state.currentMeta = null;
    state.index = 0;
    state.mode = 'viewer';
    state.compactInfoOpen = false;
    state.compactFolderOpen = false;
    state.search = '';
    els.searchInput.value = '';
    setSearchOpen(false, { clearFilter: false, silent: true });
    els.workspace.hidden = true;
    els.workspace.classList.remove('mode-browser', 'mode-feed', 'mode-pager', 'info-open');
    if (els.browser) els.browser.hidden = true;
    els.feed.hidden = true;
    els.pager.hidden = true;
    els.welcome.hidden = false;
    document.body.classList.add('no-library');
    syncTitlebarTone();
    if (feed) {
      feed.setEnabled(false);
      feed.setData([], feedOptions());
    }
    if (pager) {
      pager.setEnabled(false);
      pager.setData([], {});
    }
    viewer.setFiles([], '');
    state.feedDirty = true;
    state.railDirty = true;
    els.railWindow.replaceChildren();
    els.railInner.style.height = '0px';
    els.folderTree.replaceChildren();
    railStart = -1;
    railEnd = -1;
    railJobs = [];
    clearTimeout(railBuildTimer);
    updateLibraryChrome();
    updateFolderPanel();
    updateTitlebarTitle();
    updateDocumentTitle();
    renderRecents();
  }

  async function returnHome() {
    closeTopLayers();
    if (document.body.classList.contains('fullscreen')) {
      await exitFullscreen();
    }
    if (state.libraryOpen) closeLibrary();
    else showWelcome();
  }

  async function returnToOverview() {
    if (!state.libraryOpen) return;
    closeTopLayers();
    if (document.body.classList.contains('fullscreen')) {
      await exitFullscreen();
    }
    if (state.mode !== 'browser') {
      setMode('browser');
    }
  }

  function showWelcome() {
    closeTopLayers();
    if (viewer) {
      viewer.stopSlideshow();
      viewer.closeLiveIfOpen();
    }
    if (miniPlayer) miniPlayer.pauseIfOnStage();
    if (feed) {
      if (typeof feed.deactivate === 'function') feed.deactivate();
      else feed.setEnabled(false);
    }
    if (pager) pager.setEnabled(false);
    if (honey && typeof honey.mpvHide === 'function') {
      honey.mpvHide('main', true).catch(() => {});
    }
    if (document.body.classList.contains('fullscreen')) {
      document.body.classList.remove('fullscreen', 'is-idle');
      clearTimeout(idleTimer);
      honey.exitFullscreen().catch(() => {});
    }
    state.libraryOpen = false;
    els.workspace.hidden = true;
    els.workspace.classList.remove('mode-browser', 'mode-feed', 'mode-pager', 'info-open');
    if (els.browser) els.browser.hidden = true;
    els.feed.hidden = true;
    els.pager.hidden = true;
    els.welcome.hidden = false;
    document.body.classList.add('no-library');
    syncTitlebarTone();
    updateLibraryChrome();
    updateFolderPanel();
    updateTitlebarTitle();
    updateDocumentTitle();
  }

  function refreshListView(options = {}) {
    if (state.mode === 'browser' && browser) {
      browser.setSearchFilter(state.search);
      browser.setSort(state.sortKey, state.sortDir, { notify: false });
      return;
    }
    if (!state.libraryOpen && !state.files.length) return;
    const anchorPath = state.currentPath;
    state.filtered = computeFiltered();
    updateEmptyStateActions();
    let nextIndex = -1;
    if (anchorPath) nextIndex = state.filtered.findIndex((file) => file.path === anchorPath);
    if (nextIndex < 0 && state.filtered.length) {
      nextIndex = U.clamp(state.index, 0, state.filtered.length - 1);
    }
    if (state.filtered.length) {
      state.index = Math.max(0, nextIndex);
      state.currentPath = state.filtered[state.index].path;
    } else {
      state.index = 0;
    }
    state.currentMeta = null;

    viewer.setFiles(state.filtered, currentScopeLabel());
    applyModeUi(state.mode, { deferFeedActivate: state.mode === 'feed' });
    updateTitlebarTitle();
    updateDocumentTitle();
    updateSortUi();
    applyInfoVisibility();
    state.feedDirty = true;
    state.railDirty = true;

    if (state.mode === 'viewer') {
      if (state.filtered.length) {
        viewer.showIndex(state.index);
        scheduleRailBuild(100);
        if (state.infoOpen) renderInfo(null, currentFile());
      }
    } else if (state.mode === 'pager') {
      ensurePagerData();
      if (state.filtered.length) pager.showIndex(state.index, { notify: false });
    } else {
      ensureFeedData();
      if (state.filtered.length) feed.show(state.index);
    }
  }

  function selectIndex(index, options = {}) {
    if (!state.filtered.length) return;
    const length = state.filtered.length;
    const target = ((Number(index) % length) + length) % length;
    const file = state.filtered[target];
    if (!file) return;
    if (!options.auto && viewer.isSlideshowRunning()) viewer.stopSlideshow();
    state.index = target;
    state.currentPath = file.path;
    state.currentMeta = null;

    if (state.mode === 'viewer') {
      if (state.infoOpen) renderInfo(null, file);
      viewer.setFiles(state.filtered, currentScopeLabel());
      if (state.railDirty) resetRailDom();
      if (state.railDirty || !els.railWindow.children.length) scheduleRailBuild(1200);
      viewer.showIndex(target);
      if (!state.railDirty) ensureRailIndexVisible(target);
    } else if (state.mode === 'pager') {
      if (pager) pager.showIndex(target, { notify: false });
    } else {
      feed.scrollToIndex(target, false);
    }
    updateTitlebarTitle();
    updateDocumentTitle();
  }

  function openViewerAt(index) {
    if (!state.filtered.length) return;
    const target = U.clamp(Number(index) || 0, 0, state.filtered.length - 1);
    const file = state.filtered[target];
    if (!file) return;
    state.index = target;
    state.currentPath = file.path;
    viewer.stopSlideshow();
    viewer.closeLiveIfOpen();
    applyModeUi('viewer');
    viewer.setFiles(state.filtered, currentScopeLabel());
    if (state.infoOpen) renderInfo(null, file);
    if (state.railDirty) resetRailDom();
    if (state.railDirty || !els.railWindow.children.length) scheduleRailBuild(1200);
    viewer.showIndex(target);
    if (!state.railDirty) ensureRailIndexVisible(target);
    applyInfoVisibility();
    updateTitlebarTitle();
    updateDocumentTitle();
  }

  async function openLocalBrowser(startFolder) {
    closeTopLayers();
    state.libraryOpen = true;
    els.workspace.hidden = false;
    els.welcome.hidden = true;
    document.body.classList.remove('no-library');
    applyModeUi('browser');
    updateLibraryChrome();
    if (browser) {
      if (startFolder) await browser.openFolder(startFolder);
      else await browser.openInitial();
    }
    updateTitlebarTitle();
    updateDocumentTitle();
  }

  function setMode(mode) {
    if (!['browser', 'viewer', 'feed', 'pager'].includes(mode)) return;
    if (mode === 'pager' && state.mediaTrack === 'video') {
      if (state.mode === 'browser' && state.files.some((f) => !U.isVideoFile(f))) {
        setMediaTrack('image');
      } else {
        mode = 'viewer';
      }
    }
    if (!state.libraryOpen) {
      if (mode === 'browser') openLocalBrowser();
      return;
    }
    closeTopLayers();
    if (mode === state.mode) {
      if (mode === 'feed') feed.refresh();
      return;
    }
    if (mode !== 'viewer') {
      viewer.stopSlideshow();
      viewer.closeLiveIfOpen();
      if (miniPlayer) miniPlayer.pauseIfOnStage();
    }
    if (mode === 'browser') {
      const highlightPath = currentFile() ? currentFile().path : state.currentPath;
      applyModeUi('browser');
      if (browser) {
        browser.setSort(state.sortKey, state.sortDir, { notify: false });
        browser.setSearchFilter(state.search);
        const target = state.folderPath || (highlightPath ? U.dirname(highlightPath) : null);
        if (target && browser.currentFolder && U.samePath(browser.currentFolder, target)) {
          if (highlightPath) browser.highlightImage(highlightPath);
        } else if (target) {
          browser.openFolder(target, { notify: false, highlightPath, restoreScroll: !highlightPath })
            .then((ok) => {
              if (ok && state.mode === 'browser') updateLibraryChrome();
            })
            .catch(() => {});
        } else {
          browser.openInitial();
        }
      }
      updateLibraryChrome();
      updateTitlebarTitle();
      updateDocumentTitle();
      resetIdleTimer();
      return;
    }
    if (!state.filtered.length && browser && browser.currentFolder) {
      if (browser.images && browser.images.length) {
        setLibrary(browser.images, {
          label: U.basename(browser.currentFolder) || browser.currentFolder,
          folderPath: browser.currentFolder,
          targetMode: mode,
          addRecent: false
        });
        return;
      }
      toast('当前目录没有直接图片，请先进入含图片的文件夹', { duration: 2200 });
      return;
    }
    applyModeUi(mode, { deferFeedActivate: mode === 'feed' });
    if (mode === 'feed') {
      ensureFeedData();
      feed.show(state.index);
      viewer.setInfoActive(false);
    } else if (mode === 'pager') {
      ensurePagerData();
      pager.showIndex(state.index, { notify: false });
      viewer.setInfoActive(false);
    } else {
      if (state.infoOpen) renderInfo(null, currentFile());
      viewer.setFiles(state.filtered, currentScopeLabel());
      if (state.railDirty) resetRailDom();
      if (state.railDirty || !els.railWindow.children.length) scheduleRailBuild(1200);
      viewer.showIndex(state.index);
      if (!state.railDirty) ensureRailIndexVisible(state.index);
      applyInfoVisibility();
    }
    updateTitlebarTitle();
    updateDocumentTitle();
    resetIdleTimer();
  }

  function applyModeUi(mode, options = {}) {
    const changed = state.mode !== mode;
    state.mode = mode;
    els.workspace.classList.toggle('mode-browser', mode === 'browser');
    els.workspace.classList.toggle('mode-feed', mode === 'feed');
    els.workspace.classList.toggle('mode-pager', mode === 'pager');
    // 顶栏在 workspace 之外，需要把模式同步到 body 才能按模式切换配色
    document.body.classList.toggle('mode-browser', mode === 'browser');
    document.body.classList.toggle('mode-feed', mode === 'feed');
    document.body.classList.toggle('mode-pager', mode === 'pager');
    document.body.classList.toggle('mode-viewer', mode === 'viewer');
    if (els.toolsDrawer) {
      els.toolsDrawer.classList.toggle('mode-browser', mode === 'browser');
      els.toolsDrawer.classList.toggle('mode-feed', mode === 'feed');
      els.toolsDrawer.classList.toggle('mode-pager', mode === 'pager');
      els.toolsDrawer.classList.toggle('mode-viewer', mode === 'viewer');
    }
    if (els.browser) els.browser.hidden = mode !== 'browser';
    els.feed.hidden = mode !== 'feed';
    els.pager.hidden = mode !== 'pager';
    if (feed) feed.setEnabled(mode === 'feed', { deferActivate: Boolean(options.deferFeedActivate) });
    if (pager) pager.setEnabled(mode === 'pager');
    qsa('#modeSwitch button, #immersiveModes button').forEach((button) => {
      const active = button.dataset.mode === mode;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    if (mode === 'feed' || mode === 'pager') setCompactRail(false);
    syncTrackUi();
    applyInfoVisibility();
    updateRailHandle();
    if (changed) {
      updateFolderPanel();
      updateLibraryChrome();
    }
    syncTitlebarTone();
    updateDockTrack();
  }

  function applyInfoVisibility() {
    const wantsInfo = state.infoOpen && (!state.compact || state.compactInfoOpen);
    const visible = Boolean(state.libraryOpen && state.mode === 'viewer' && wantsInfo && state.filtered.length);
    els.workspace.classList.toggle('info-open', visible);
    viewer.setInfoActive(visible);
    syncSurfaceOcclusion();
  }

  function toggleInfo(force) {
    if (!state.libraryOpen) return;
    if (state.mode !== 'viewer') return;
    const currentlyVisible = state.infoOpen && (!state.compact || state.compactInfoOpen);
    const next = typeof force === 'boolean' ? force : !currentlyVisible;
    state.infoOpen = next;
    if (state.compact) {
      state.compactInfoOpen = next;
      if (next) {
        state.compactFolderOpen = false;
        setCompactRail(false);
        if (els.folderPanel && !els.folderPanel.hidden) updateFolderPanel();
      }
    }
    saveSettings();
    applyInfoVisibility();
    if (next) renderInfo(state.currentMeta, currentFile());
    resetIdleTimer();
  }

  function updateCompactLayout() {
    const compact = window.innerWidth <= 1200;
    const changed = compact !== state.compact;
    if (changed) {
      state.compact = compact;
      state.compactInfoOpen = false;
      state.compactFolderOpen = false;
      setCompactRail(false);
    }
    applyInfoVisibility();
    updateRailHandle();
    if (changed) updateFolderPanel();
  }

  function usesDrawerRail() {
    return state.compact || document.body.classList.contains('fullscreen');
  }

  function setCompactRail(open) {
    state.compactRailOpen = Boolean(open && usesDrawerRail());
    els.workspace.classList.toggle('rail-open', state.compactRailOpen);
    updateRailHandle();
    syncSurfaceOcclusion();
  }

  function updateRailHandle() {
    if (!els.railHandle) return;
    const show = usesDrawerRail() && state.libraryOpen && state.mode === 'viewer' && state.filtered.length > 0;
    els.railHandle.hidden = !show || state.compactRailOpen;
    els.railHandle.setAttribute('aria-expanded', state.compactRailOpen ? 'true' : 'false');
  }

  function toggleCompactRail(force) {
    if (!usesDrawerRail() || !state.libraryOpen) return;
    const next = typeof force === 'boolean' ? force : !state.compactRailOpen;
    if (next) {
      state.compactInfoOpen = false;
      applyInfoVisibility();
      if (els.folderPanel && !els.folderPanel.hidden) {
        state.compactFolderOpen = false;
        updateFolderPanel();
      }
      renderRailWindow(true);
    }
    setCompactRail(next);
    syncSurfaceOcclusion();
  }

  function updateLibraryChrome() {
    const enabled = state.libraryOpen;
    const inBrowser = state.mode === 'browser';
    const hasReadableImages = inBrowser
      ? Boolean(browser && browser.images && browser.images.length)
      : Boolean(state.filtered.length || state.files.length);

    els.searchBtn.disabled = !enabled;
    els.sortBtn.disabled = !enabled || inBrowser;
    if (els.toolsBtn) els.toolsBtn.disabled = !enabled || inBrowser;
    if (els.backToBrowserBtn) {
      els.backToBrowserBtn.hidden = !enabled || inBrowser;
    }
    if (els.welcomeMenuBtn) {
      els.welcomeMenuBtn.hidden = !enabled;
    }
    if (els.brandHomeBtn) {
      if (enabled) {
        els.brandHomeBtn.setAttribute('role', 'button');
        els.brandHomeBtn.setAttribute('tabindex', '0');
        els.brandHomeBtn.setAttribute('title', '返回首页');
        els.brandHomeBtn.setAttribute('aria-label', '返回首页');
      } else {
        els.brandHomeBtn.removeAttribute('role');
        els.brandHomeBtn.setAttribute('tabindex', '-1');
        els.brandHomeBtn.removeAttribute('title');
        els.brandHomeBtn.setAttribute('aria-label', '留白');
      }
    }
    els.folderTreeBtn.disabled = !enabled || state.mode !== 'viewer' || !hasFolderStructure();
    const modeTitles = {
      viewer: '单图模式（Tab 循环切换）',
      feed: '连续阅读（Tab 循环切换）',
      pager: '翻页阅读（Tab 循环切换）'
    };
    qsa('#modeSwitch button, #immersiveModes button').forEach((button) => {
      const canRead = enabled && (!inBrowser || hasReadableImages);
      button.disabled = !canRead;
      if (enabled && inBrowser && !hasReadableImages) {
        button.title = '当前目录没有直接图片，请先进入含图片的文件夹';
      } else if (modeTitles[button.dataset.mode]) {
        button.title = modeTitles[button.dataset.mode];
      }
    });
    if (!enabled) {
      closeToolsDrawer();
      if (els.browser) els.browser.hidden = true;
      els.feed.hidden = true;
      els.pager.hidden = true;
      els.workspace.classList.remove('mode-browser', 'mode-feed', 'mode-pager');
      if (pager) pager.setEnabled(false);
      qsa('#modeSwitch button, #immersiveModes button').forEach((button) => {
        const active = button.dataset.mode === 'viewer';
        button.classList.toggle('active', active);
        button.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
      setCompactRail(false);
    }
    updateRailHandle();
  }

  function updateDockTrack() {
    const track = els.dockTrack;
    if (!track) return;
    const total = state.filtered.length;
    const current = state.filtered[state.index] || null;
    const isVideoContext = state.mediaTrack === 'video' || (current && U.isVideoFile(current));
    const visible = Boolean(state.libraryOpen && state.mode === 'viewer' && !isVideoContext && total > 1);
    track.hidden = !visible;
    if (!visible) return;
    const ratio = total > 1 ? state.index / (total - 1) : 0;
    els.dockTrackDot.style.left = (ratio * 100) + '%';
    els.dockTrackTip.textContent = `${state.index + 1} / ${total}`;
    els.dockTrackTip.style.left = (ratio * 100) + '%';
  }

  function seekDockTrack(event) {
    if (!state.filtered.length || !els.dockTrack) return;
    const rect = els.dockTrack.getBoundingClientRect();
    const ratio = U.clamp((event.clientX - rect.left) / rect.width, 0, 1);
    const target = Math.round(ratio * (state.filtered.length - 1));
    if (target !== state.index) openViewerAt(target);
  }

  function updateTitlebarTitle() {
    updateDockTrack();
    if (!state.libraryOpen) {
      els.titlebarTitle.textContent = '本地图片浏览器';
      els.titlebarTitle.title = '留白';
      return;
    }
    const label = currentScopeLabel();
    let text;
    if (state.search.trim()) {
      text = state.filtered.length
        ? `${state.filtered.length} 个结果 · ${label}`
        : `没有结果 · ${label}`;
    } else if (!state.filtered.length) {
      text = `${label} · 没有可显示的图片`;
    } else if (state.mode === 'feed') {
      text = `${label} · ${state.filtered.length} 张`;
    } else {
      text = `${label} · ${state.index + 1} / ${state.filtered.length}`;
    }
    els.titlebarTitle.textContent = text;
    els.titlebarTitle.title = text;
    updateFolderScope();
  }

  function updateDocumentTitle() {
    if (!state.libraryOpen) {
      document.title = '留白';
      return;
    }
    const label = currentScopeLabel();
    if (state.mode === 'viewer' || state.mode === 'pager') {
      const file = currentFile();
      document.title = file ? `${file.name} — 留白` : `留白 — ${label}`;
    } else {
      document.title = `${label} — 留白`;
    }
  }

  /* ——— Folder tree ——— */

  function folderKey(folderPath) {
    return U.pathKey(folderPath);
  }

  function applyFolderTrees(trees) {
    state.folderTrees = Array.isArray(trees) ? trees.filter(Boolean) : [];
    state.folderFilter = null;
    state.folderExpanded.clear();
    state.folderLimits.clear();
    state.folderNodeMap.clear();
    const walk = (node) => {
      if (!node || !node.path) return;
      node.children = Array.isArray(node.children) ? node.children : [];
      state.folderNodeMap.set(folderKey(node.path), node);
      node.children.forEach(walk);
    };
    for (const root of state.folderTrees) {
      walk(root);
      state.folderExpanded.add(folderKey(root.path));
    }
  }

  function hasFolderStructure() {
    if (!state.folderTrees.length) return false;
    if (state.folderTrees.length > 1) return true;
    const root = state.folderTrees[0];
    return Boolean(root && root.children && root.children.length);
  }

  function expandFolderPath(folderPath) {
    if (!folderPath) return;
    let node = state.folderNodeMap.get(folderKey(folderPath));
    while (node) {
      if (node.children && node.children.length) state.folderExpanded.add(folderKey(node.path));
      node = node.parentPath ? state.folderNodeMap.get(folderKey(node.parentPath)) : null;
    }
  }

  function revealFolderPath(folderPath) {
    expandFolderPath(folderPath);
  }

  function toggleFolderExpanded(folderPath) {
    const key = folderKey(folderPath);
    const node = state.folderNodeMap.get(key);
    if (!node || !node.children.length) return;
    if (state.folderExpanded.has(key)) state.folderExpanded.delete(key);
    else state.folderExpanded.add(key);
    renderFolderTree();
  }

  function toggleFolderPanel(force) {
    if (!state.libraryOpen || state.mode === 'browser' || !hasFolderStructure()) return;
    const visible = state.compact ? state.compactFolderOpen : state.folderPanelOpen;
    const next = typeof force === 'boolean' ? force : !visible;
    if (state.compact) {
      // The drawer is a temporary layer; it must not overwrite the wide-layout
      // preference just because it was dismissed once in a narrow window.
      state.compactFolderOpen = next;
      if (next) {
        state.compactInfoOpen = false;
        setCompactRail(false);
        applyInfoVisibility();
      }
    } else {
      state.folderPanelOpen = next;
      saveSettings();
    }
    updateFolderPanel();
  }

  function folderCountOf(trees) {
    let count = 0;
    const walk = (node) => {
      count += 1;
      node.children.forEach(walk);
    };
    trees.forEach(walk);
    return count;
  }

  function updateFolderPanel() {
    const structure = Boolean(state.libraryOpen && hasFolderStructure());
    const wantsPanel = state.compact ? state.compactFolderOpen : state.folderPanelOpen;
    const isFullscreen = document.body.classList.contains('fullscreen');
    const visible = Boolean(structure && wantsPanel && state.mode !== 'browser' && !isFullscreen);
    els.folderPanel.hidden = !visible;
    if (els.folderPanelBackdrop) els.folderPanelBackdrop.hidden = !visible;
    els.workspace.classList.toggle('drawer-open', visible);
    els.folderTreeBtn.disabled = !structure || state.mode === 'browser';
    els.folderTreeBtn.classList.toggle('is-active', visible);
    els.folderTreeBtn.setAttribute('aria-pressed', visible ? 'true' : 'false');
    els.folderTreeBtn.title = !structure
      ? '当前文件夹没有子目录'
      : '双列文件夹抽屉 (Ctrl+Shift+E)';
    els.folderRescanBtn.disabled = !state.folderPath;
    els.folderRescanBtn.title = state.folderPath ? '重新扫描当前文件夹' : '多个位置请分别重新打开';
    syncSurfaceOcclusion();
    if (!structure) {
      els.folderTree.replaceChildren();
      return;
    }
    if (!visible) return;

    const roots = state.folderTrees;
    els.folderPanelTitle.textContent = roots.length === 1 ? roots[0].name : '多个文件夹';
    els.folderPanelTitle.title = roots.map((root) => root.path).join('\n');
    els.folderPanelSummary.textContent = `${folderCountOf(roots)} 个目录 · 含子目录 ${state.files.length} 张`;
    setToggleState(els.folderRecursiveToggle, state.recursive);
    updateFolderScope();
    renderFolderTree();
  }

  function updateFolderScope() {
    if (!els.folderScope) return;
    // The relay line only earns its place when a folder is actually the scope.
    const structure = Boolean(state.libraryOpen && hasFolderStructure() && state.folderFilter);
    els.folderScope.hidden = !structure;
    if (!structure) return;
    const reference = referenceFolderNode();
    const scopeName = currentScopeLabel();
    els.folderScopeName.textContent = scopeName;
    els.folderScopeName.title = scopeName;
    if (!reference) {
      els.folderScopeNext.textContent = '';
      return;
    }
    const next = adjacentFolder(reference, 1);
    if (next) {
      els.folderScopeNext.textContent = `读完接「${next.name}」`;
      els.folderScopeNext.title = `读到本目录最后一张后，自动进入 ${next.path}`;
      els.folderScopeNext.classList.remove('is-last');
    } else {
      els.folderScopeNext.textContent = '本层目录已到末尾';
      els.folderScopeNext.title = '同一层目录没有更多；可在目录树中直接选择子目录';
      els.folderScopeNext.classList.add('is-last');
    }
  }

  function createFolderAllRow() {
    const row = document.createElement('div');
    const active = !state.folderFilter;
    row.className = `folder-row folder-all${active ? ' active' : ''}`;
    row.dataset.all = 'true';
    row.style.setProperty('--depth', '0');
    row.setAttribute('role', 'treeitem');
    row.setAttribute('aria-selected', active ? 'true' : 'false');

    const spacer = document.createElement('span');
    spacer.className = 'folder-caret empty';

    const label = document.createElement('button');
    label.type = 'button';
    label.className = 'folder-label';
    label.dataset.all = 'true';
    label.innerHTML = '<svg class="icon folder-icon"><use href="#i-image"></use></svg>';

    const name = document.createElement('span');
    name.className = 'folder-name';
    name.textContent = '全部图片';

    const count = document.createElement('span');
    count.className = 'folder-count';
    count.dataset.total = String(state.files.length);
    count.textContent = String(state.files.length);

    label.title = state.recursive
      ? `全部图片 · ${state.files.length} 张`
      : `全部图片 · ${state.files.length} 张（当前仅显示根目录层级）`;
    label.append(name, count);
    row.append(spacer, label);
    return row;
  }

  function createFolderNodeRow(node, depth, track = 'image') {
    const key = folderKey(node.path);
    const expanded = state.folderExpanded.has(key) && node.children.length > 0;
    const singleRoot = state.folderTrees.length === 1 && U.samePath(node.path, state.folderTrees[0].path);
    const pathMatches = state.folderFilter
      ? U.samePath(node.path, state.folderFilter)
      : singleRoot;
    const active = pathMatches && state.mediaTrack === track;
    const counts = computeTrackCountsForNode(node, track);
    const count = state.recursive ? counts.total : counts.direct;

    const row = document.createElement('div');
    row.className = `folder-row${active ? ' active' : ''}${count ? '' : ' is-empty'}`;
    row.dataset.path = node.path;
    row.style.setProperty('--depth', String(depth));
    row.setAttribute('role', 'treeitem');
    row.setAttribute('aria-expanded', expanded ? 'true' : 'false');
    row.setAttribute('aria-selected', active ? 'true' : 'false');

    const caret = document.createElement('button');
    caret.type = 'button';
    caret.className = `folder-caret${expanded ? ' expanded' : ''}${node.children.length ? '' : ' empty'}`;
    caret.dataset.path = node.path;
    caret.disabled = node.children.length === 0;
    caret.setAttribute('aria-label', expanded ? '折叠文件夹' : '展开文件夹');
    caret.innerHTML = '<svg class="icon"><use href="#i-chevron-right"></use></svg>';

    const label = document.createElement('button');
    label.type = 'button';
    label.className = 'folder-label';
    label.dataset.path = node.path;
    label.innerHTML = '<svg class="icon folder-icon"><use href="#i-folder"></use></svg>';

    const name = document.createElement('span');
    name.className = 'folder-name';
    name.textContent = node.name;

    const countEl = document.createElement('span');
    countEl.className = 'folder-count';
    countEl.dataset.total = String(counts.total);
    countEl.dataset.direct = String(counts.direct);
    countEl.textContent = String(count);
    countEl.classList.toggle('has-nested', counts.direct !== counts.total);

    const unit = track === 'video' ? '个' : '张';
    label.title = `${node.path}\n本层 ${counts.direct} ${unit} · 含子目录 ${counts.total} ${unit}`;
    label.append(name, countEl);
    row.append(caret, label);
    row.setAttribute('aria-level', String(depth + 1));

    const fragment = document.createDocumentFragment();
    fragment.appendChild(row);
    if (expanded) {
      const children = document.createElement('div');
      children.className = 'folder-children';
      children.setAttribute('role', 'group');
      const limit = state.folderLimits.get(key) || FOLDER_ROW_BATCH;
      for (const child of node.children.slice(0, limit)) {
        children.appendChild(createFolderNodeRow(child, depth + 1, track));
      }
      if (node.children.length > limit) {
        const more = document.createElement('button');
        more.type = 'button';
        more.className = 'folder-more';
        more.dataset.path = node.path;
        more.style.setProperty('--depth', String(depth + 1));
        more.textContent = `还有 ${node.children.length - limit} 个文件夹`;
        children.appendChild(more);
      }
      fragment.appendChild(children);
    }
    return fragment;
  }

  function renderFolderTree(options = {}) {
    if (els.folderPanel.hidden) return;
    const scrollTop = els.folderPanelScroll.scrollTop;
    const imgFrag = document.createDocumentFragment();
    if (state.folderTrees.length > 1) imgFrag.appendChild(createFolderAllRow());
    for (const root of state.folderTrees) imgFrag.appendChild(createFolderNodeRow(root, 0, 'image'));
    els.folderTree.replaceChildren(imgFrag);

    if (els.folderTreeVideos) {
      const vidFrag = document.createDocumentFragment();
      if (state.folderTrees.length > 1) {
        const allVidRow = createFolderAllRow();
        const nameEl = allVidRow.querySelector('.folder-name');
        const cntEl = allVidRow.querySelector('.folder-count');
        const vidCount = state.files.reduce((acc, f) => acc + (U.isVideoFile(f) ? 1 : 0), 0);
        if (nameEl) nameEl.textContent = '全部视频';
        if (cntEl) cntEl.textContent = String(vidCount);
        vidFrag.appendChild(allVidRow);
      }
      for (const root of state.folderTrees) vidFrag.appendChild(createFolderNodeRow(root, 0, 'video'));
      els.folderTreeVideos.replaceChildren(vidFrag);
    }

    const totalImgs = state.files.filter((f) => !U.isVideoFile(f)).length;
    const totalVids = state.files.length - totalImgs;
    if (els.folderImageColCount) els.folderImageColCount.textContent = String(totalImgs);
    if (els.folderVideoColCount) els.folderVideoColCount.textContent = String(totalVids);

    els.folderPanelScroll.scrollTop = scrollTop;
    if (!options.scrollActive) return;
    requestAnimationFrame(() => {
      const activeTree = state.mediaTrack === 'video' && els.folderTreeVideos ? els.folderTreeVideos : els.folderTree;
      const active = activeTree.querySelector('.folder-row.active');
      if (active) active.scrollIntoView({ block: 'nearest' });
    });
  }

  function expandAllFolders() {
    const walk = (node) => {
      if (node.children.length) state.folderExpanded.add(folderKey(node.path));
      node.children.forEach(walk);
    };
    state.folderTrees.forEach(walk);
    renderFolderTree();
  }

  function collapseAllFolders() {
    state.folderExpanded.clear();
    if (state.folderFilter) expandFolderPath(state.folderFilter);
    renderFolderTree({ scrollActive: Boolean(state.folderFilter) });
  }

  function folderAvailableCount(node) {
    if (!node) return 0;
    const c = computeTrackCountsForNode(node, state.mediaTrack);
    return state.recursive ? c.total : c.direct;
  }

  function folderSiblings(node) {
    if (!node) return state.folderTrees;
    if (node.parentPath) {
      const parent = state.folderNodeMap.get(folderKey(node.parentPath));
      if (parent) return parent.children;
    }
    return state.folderTrees;
  }

  function adjacentFolder(node, direction) {
    if (!node || !direction) return null;
    let current = node;
    while (current) {
      const siblings = folderSiblings(current);
      const index = siblings.findIndex((item) => U.samePath(item.path, current.path));
      if (index >= 0) {
        for (let cursor = index + direction; cursor >= 0 && cursor < siblings.length; cursor += direction) {
          const candidate = siblings[cursor];
          if (folderAvailableCount(candidate) > 0) return candidate;
        }
      }
      current = current.parentPath ? state.folderNodeMap.get(folderKey(current.parentPath)) : null;
    }
    return null;
  }

  function referenceFolderNode() {
    if (state.folderFilter) {
      return state.folderNodeMap.get(folderKey(state.folderFilter)) || null;
    }
    const file = currentFile();
    if (!file) return null;
    return state.folderNodeMap.get(folderKey(U.dirname(file.path))) || null;
  }

  function navigateFolder(direction, options = {}) {
    if (!state.libraryOpen || !direction) return false;
    if (options.auto && !state.autoNextFolder) return false;
    if (!options.auto && state.mode === 'viewer' && viewer.isSlideshowRunning()) viewer.stopSlideshow();
    if (state.search.trim()) {
      if (options.auto) return false;
      state.search = '';
      els.searchInput.value = '';
      els.searchClearBtn.hidden = true;
      setSearchOpen(false, { clearFilter: false, silent: true });
    }
    const reference = referenceFolderNode();
    if (!reference) {
      if (!options.silent) toast('当前图库没有可切换的目录', { duration: 1600 });
      return false;
    }
    const target = adjacentFolder(reference, direction);
    if (!target) {
      if (!options.silent) {
        toast(direction > 0 ? '本层目录已经读到末尾' : '本层目录已经回到开头', { duration: 1600 });
      }
      return false;
    }
    selectFolderScope(target.path, { atEnd: direction < 0, auto: Boolean(options.auto) });
    toast(direction > 0 ? `下一章 · ${target.name}` : `上一章 · ${target.name}`, { duration: 1500 });
    return true;
  }

  function jumpImages(delta) {
    if (!state.filtered.length) return;
    const target = U.clamp(state.index + delta, 0, state.filtered.length - 1);
    selectIndex(target, { source: 'keyboard' });
  }

  function stepImage(delta, options = {}) {
    if (!state.filtered.length) return;
    if (!options.auto && state.mode === 'viewer' && viewer.isSlideshowRunning()) viewer.stopSlideshow();
    const next = state.index + delta;
    if (next < 0) {
      if (state.folderFilter && !state.search.trim()) {
        if (navigateFolder(-1, { auto: Boolean(options.auto) })) return;
        if (options.auto && viewer.isSlideshowRunning()) viewer.stopSlideshow();
        return;
      }
      selectIndex(state.filtered.length - 1, { source: 'viewer', auto: Boolean(options.auto) });
      return;
    }
    if (next >= state.filtered.length) {
      if (state.folderFilter && !state.search.trim()) {
        if (navigateFolder(1, { auto: Boolean(options.auto) })) return;
        if (options.auto && viewer.isSlideshowRunning()) viewer.stopSlideshow();
        return;
      }
      selectIndex(0, { source: 'viewer', auto: Boolean(options.auto) });
      return;
    }
    selectIndex(next, { source: 'viewer', auto: Boolean(options.auto) });
  }

  function selectFolderScope(folderPath, options = {}) {
    const next = folderPath || null;
    if (next && !state.folderNodeMap.has(folderKey(next))) return;
    if (!options.auto && state.mode === 'viewer' && viewer.isSlideshowRunning()) viewer.stopSlideshow();
    state.folderFilter = next;
    state.currentPath = null;
    state.index = options.atEnd ? Number.MAX_SAFE_INTEGER : 0;
    if (next) expandFolderPath(next);
    refreshListView({ reason: 'folder' });
    renderFolderTree({ scrollActive: true });
    if (!state.filtered.length && !state.search.trim()) {
      toast(
        state.recursive
          ? '这个目录里没有可显示的图片'
          : '这个目录没有直接图片；打开「列表含子文件夹」查看子目录',
        { duration: 3000 }
      );
    }
  }

  function pruneFolderTree(node, filePath, fileDir) {
    if (!U.isPathWithin(node.path, filePath)) return true;
    if (U.samePath(node.path, fileDir)) node.directCount = Math.max(0, node.directCount - 1);
    node.children = node.children.filter((child) => pruneFolderTree(child, filePath, fileDir));
    node.totalCount = node.directCount + node.children.reduce((sum, child) => sum + child.totalCount, 0);
    return node.totalCount > 0;
  }

  function removeFileFromFolderTrees(filePath) {
    if (!state.folderTrees.length) return;
    const fileDir = U.dirname(filePath);
    state.folderTrees = state.folderTrees.filter((root) => pruneFolderTree(root, filePath, fileDir));
    state.folderNodeMap.clear();
    const walk = (node) => {
      state.folderNodeMap.set(folderKey(node.path), node);
      node.children.forEach(walk);
    };
    state.folderTrees.forEach(walk);
    for (const key of state.folderExpanded) {
      if (!state.folderNodeMap.has(key)) state.folderExpanded.delete(key);
    }
    for (const key of state.folderLimits.keys()) {
      if (!state.folderNodeMap.has(key)) state.folderLimits.delete(key);
    }
    if (state.folderFilter && !state.folderNodeMap.has(folderKey(state.folderFilter))) {
      state.folderFilter = null;
    }
  }

  /* ——— Feed / rail scheduling ——— */

  function ensureFeedData() {
    if (!state.libraryOpen) return;
    if (!state.feedDirty) return;
    feed.setData(state.filtered, feedOptions());
    state.feedDirty = false;
  }

  function scheduleRailBuild(delay = 90) {
    state.railDirty = true;
    if (!state.libraryOpen || state.mode !== 'viewer') return;
    clearTimeout(railBuildTimer);
    railBuildTimer = setTimeout(() => {
      if (!state.libraryOpen || state.mode !== 'viewer' || !state.railDirty) return;
      buildRail(true);
      ensureRailIndexVisible(state.index);
    }, Math.max(0, delay));
  }

  /* ——— Rail ——— */

  function resetRailDom() {
    clearTimeout(railBuildTimer);
    railBuildTimer = null;
    els.railWindow.replaceChildren();
    els.railInner.style.height = '0px';
    railStart = -1;
    railEnd = -1;
    railJobs = [];
  }

  function railKey(file) {
    return `${file.path}|${file.mtimeMs || 0}|${file.size || 0}|220`;
  }

  function capMap(map, max) {
    while (map.size > max) {
      map.delete(map.keys().next().value);
    }
  }

  function getRailThumb(file) {
    const key = railKey(file);
    const cached = railThumbCache.get(key);
    if (cached) return Promise.resolve(cached);
    const promise = honey.thumb(file.path, 220).then((result) => {
      railThumbCache.delete(key);
      railThumbCache.set(key, result.url);
      capMap(railThumbCache, 800);
      return result.url;
    }).catch((error) => {
      railThumbCache.delete(key);
      throw error;
    });
    railThumbCache.set(key, promise);
    capMap(railThumbCache, 800);
    return promise;
  }

  function applyRailThumb(task, url) {
    if (!task.image.isConnected) return;
    task.image.onload = () => task.image.classList.add('loaded');
    task.image.src = url;
    task.skeleton.remove();
  }

  function pumpRailJobs() {
    while (railJobsActive < 3 && railJobs.length) {
      const task = railJobs.shift();
      if (!task.image.isConnected) continue;
      const cached = railThumbCache.get(railKey(task.file));
      if (typeof cached === 'string') {
        applyRailThumb(task, cached);
        continue;
      }
      railJobsActive += 1;
      getRailThumb(task.file).then((url) => {
        applyRailThumb(task, url);
      }).catch(() => {
        if (task.skeleton.isConnected) task.skeleton.style.opacity = '.38';
      }).finally(() => {
        railJobsActive -= 1;
        pumpRailJobs();
      });
    }
  }

  function buildRail(resetScroll = false) {
    state.railDirty = false;
    const count = state.filtered.length;
    els.railInner.style.height = `${RAIL_PADDING * 2 + Math.max(0, count * RAIL_ITEM_HEIGHT - 8)}px`;
    if (resetScroll) els.railScroll.scrollTop = 0;
    railStart = -1;
    railEnd = -1;
    renderRailWindow();
    syncRailSelection();
  }

  function renderRailWindow(force = false) {
    const count = state.filtered.length;
    if (!count) {
      els.railWindow.replaceChildren();
      railStart = -1;
      railEnd = -1;
      return;
    }
    const scrollTop = els.railScroll.scrollTop;
    const viewport = els.railScroll.clientHeight || 720;
    const start = Math.max(0, Math.floor((scrollTop - RAIL_PADDING) / RAIL_ITEM_HEIGHT) - 3);
    const end = Math.min(count, Math.ceil((scrollTop + viewport - RAIL_PADDING) / RAIL_ITEM_HEIGHT) + 3);
    if (!force && start === railStart && end === railEnd) {
      syncRailSelection();
      return;
    }
    railStart = start;
    railEnd = end;
    els.railWindow.style.transform = `translateY(${RAIL_PADDING + start * RAIL_ITEM_HEIGHT}px)`;

    // Reuse existing DOM nodes by path+index so scrolling & stepping never flashes thumbnails
    const reusable = new Map();
    if (!force) {
      for (const node of Array.from(els.railWindow.children)) {
        const idx = Number(node.dataset.index);
        const pathKey = node.dataset.pathKey || '';
        if (idx >= start && idx < end && pathKey) {
          reusable.set(`${idx}|${pathKey}`, node);
        }
      }
    }

    const fragment = document.createDocumentFragment();
    const tasks = [];
    for (let index = start; index < end; index += 1) {
      const file = state.filtered[index];
      if (!file) continue;
      const pKey = railKey(file);
      const existing = reusable.get(`${index}|${pKey}`);
      if (existing) {
        fragment.appendChild(existing);
        continue;
      }
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'rail-item';
      button.dataset.index = String(index);
      button.dataset.pathKey = pKey;
      button.title = file.name;
      button.setAttribute('aria-label', `第 ${index + 1} 项，${file.name}`);
      const skeleton = U.createEl('span', 'rail-skeleton');
      const image = document.createElement('img');
      image.alt = '';
      image.decoding = 'async';
      image.draggable = false;
      const indexTag = U.createEl('span', 'rail-index', U.pad(index + 1));
      button.append(skeleton, image, indexTag);
      fragment.appendChild(button);
      tasks.push({ index, file, image, skeleton, button });
    }
    els.railWindow.replaceChildren(fragment);
    railJobs = railJobs.filter((task) => task.image.isConnected);
    tasks.sort((a, b) => Math.abs(a.index - state.index) - Math.abs(b.index - state.index));
    for (const task of tasks) {
      const cached = railThumbCache.get(railKey(task.file));
      if (typeof cached === 'string') applyRailThumb(task, cached);
      else railJobs.push(task);
    }
    pumpRailJobs();
    syncRailSelection();
  }

  function syncRailSelection() {
    qsa('.rail-item', els.railWindow).forEach((item) => {
      item.classList.toggle('active', Number(item.dataset.index) === state.index);
    });
  }

  function ensureRailIndexVisible(index) {
    if (!state.filtered.length) return;
    const viewport = els.railScroll.clientHeight;
    if (!viewport) return;
    const top = RAIL_PADDING + index * RAIL_ITEM_HEIGHT;
    const bottom = top + 66;
    const scrollTop = els.railScroll.scrollTop;
    if (top < scrollTop + 10 || bottom > scrollTop + viewport - 10) {
      els.railScroll.scrollTop = Math.max(0, top - viewport / 2 + 33);
      renderRailWindow(false);
    } else {
      renderRailWindow();
      syncRailSelection();
    }
  }

  /* ——— Search ——— */

  function setSearchOpen(open, options = {}) {
    state.searchOpen = open;
    els.searchBox.hidden = !open;
    els.titlebarTitle.hidden = open;
    els.searchBtn.classList.toggle('is-active', open);
    if (open) {
      els.searchInput.value = state.search;
      els.searchClearBtn.hidden = !state.search;
      requestAnimationFrame(() => {
        els.searchInput.focus();
        els.searchInput.select();
      });
    }
    if (!open && options.clearFilter !== false) {
      const hadFilter = Boolean(state.search);
      state.search = '';
      els.searchInput.value = '';
      els.searchClearBtn.hidden = true;
      if (hadFilter && !options.silent) refreshListView({ reason: 'search-close' });
    }
  }

  function openSearch() {
    if (!state.libraryOpen) return;
    closeTopLayers();
    setSearchOpen(true);
  }

  function onSearchInput() {
    state.search = els.searchInput.value.trim();
    els.searchClearBtn.hidden = !els.searchInput.value;
    if (!state.libraryOpen) return;
    searchDebounced();
  }

  function flushSearch() {
    searchDebounced.cancel();
    if (state.libraryOpen) refreshListView({ reason: 'search-enter' });
  }

  function clearSearch() {
    state.search = '';
    els.searchInput.value = '';
    els.searchClearBtn.hidden = true;
    searchDebounced.cancel();
    if (state.libraryOpen) refreshListView({ reason: 'search-clear' });
    if (state.searchOpen) els.searchInput.focus();
  }

  /* ——— Sorting & sort popover ——— */

  function openSortPopover(anchor) {
    if (!state.libraryOpen) return;
    closeContextMenu();
    closeTitleMenu();
    closeToolsDrawer();
    updateSortUi();
    els.sortPopover.hidden = false;
    const rect = anchor.getBoundingClientRect();
    const popRect = els.sortPopover.getBoundingClientRect();
    const left = clampSafePos(rect.right - popRect.width, 12, window.innerWidth - popRect.width - 12);
    const top = clampSafePos(rect.bottom + 7, 52, window.innerHeight - popRect.height - 12);
    els.sortPopover.style.left = `${left}px`;
    els.sortPopover.style.top = `${top}px`;
    syncSurfaceOcclusion();
  }

  function closeSortPopover() {
    els.sortPopover.hidden = true;
    syncSurfaceOcclusion();
  }

  function updateSortUi() {
    qsa('[data-sort]', els.sortPopover).forEach((item) => {
      item.classList.toggle('active', item.dataset.sort === state.sortKey);
    });
    els.sortDirLabel.textContent = state.sortDir < 0 ? '降序' : '升序';
    setToggleState(els.settingsRecursiveToggle, state.recursive);
    setToggleState(els.folderRecursiveToggle, state.recursive);
    els.feedSortLabel.textContent = U.sortLabel(state.sortKey, state.sortDir);
  }

  function setToggleState(button, value) {
    if (!button) return;
    button.classList.toggle('active', Boolean(value));
    button.setAttribute('aria-checked', value ? 'true' : 'false');
  }

  function applySortChange() {
    saveSettings();
    if (browser) browser.setSort(state.sortKey, state.sortDir, { notify: false });
    refreshListView({ reason: 'sort' });
    updateSortUi();
  }

  function setRecursive(value) {
    const next = Boolean(value);
    if (next === state.recursive) {
      updateSortUi();
      return;
    }
    state.recursive = next;
    saveSettings();
    state.currentPath = null;
    state.index = 0;
    if (state.libraryOpen) refreshListView({ reason: 'recursive' });
    updateSortUi();
    updateFolderPanel();
    const empty = state.libraryOpen && !state.filtered.length && !state.search.trim();
    toast(
      empty
        ? '当前目录没有直接图片；展开子目录，或重新打开「列表含子文件夹」'
        : (next ? '图片列表已包含子文件夹中的图片' : '图片列表只显示当前层级，目录树仍可继续向下浏览'),
      { duration: 2800 }
    );
  }

  async function rescanCurrentFolder() {
    if (!state.folderPath) {
      toast('当前图库不是来自文件夹，无法重新扫描', { type: 'error' });
      return;
    }
    closeTopLayers();
    if (viewer) viewer.clearLiveCache();
    await loadFolder(state.folderPath, {
      label: state.folderLabel,
      focusPath: state.currentPath,
      folderFilter: state.folderFilter,
      addRecent: false,
      scanOptions: { bypassCache: true }
    });
  }

  /* ——— Menus ——— */

  function openContextMenuAtElement(anchor, file) {
    const target = file || currentFile();
    if (!target) return;
    const rect = anchor.getBoundingClientRect();
    els.contextMenu.hidden = false;
    const menuRect = els.contextMenu.getBoundingClientRect();
    const left = U.clamp(rect.right - menuRect.width, 12, window.innerWidth - menuRect.width - 12);
    let top = rect.top - menuRect.height - 9;
    if (top < 52) top = rect.bottom + 9;
    openContextMenu(left, top, target);
  }

  function openContextMenu(x, y, file) {
    if (!file) return;
    closeSortPopover();
    closeContextMenu();
    closeTitleMenu();
    closeToolsDrawer();
    state.menuFile = file;
    els.contextMenu.classList.toggle('from-feed', state.mode !== 'viewer');
    els.contextMenu.classList.toggle('has-live', state.mode === 'viewer' && Boolean(viewer && viewer.hasLive()));
    const isVidFile = U.isVideoFile(file);
    els.contextMenu.classList.toggle('is-video', isVidFile);
    const openViewerSpan = els.contextMenu.querySelector('[data-action="open-viewer"] span');
    if (openViewerSpan) openViewerSpan.textContent = isVidFile ? '在单视频中播放' : '在单图中查看';
    const infoSpan = els.contextMenu.querySelector('[data-action="info"] span');
    if (infoSpan) infoSpan.textContent = isVidFile ? '视频信息' : '图片信息';
    const rescanItem = els.contextMenu.querySelector('[data-action="rescan"]');
    if (rescanItem) rescanItem.hidden = !state.folderPath;
    els.contextMenu.hidden = false;
    const rect = els.contextMenu.getBoundingClientRect();
    const left = clampSafePos(x, 12, window.innerWidth - rect.width - 12);
    const top = clampSafePos(y, 52, window.innerHeight - rect.height - 12);
    els.contextMenu.style.left = `${left}px`;
    els.contextMenu.style.top = `${top}px`;
    const items = visibleContextMenuItems();
    items.forEach((item) => item.setAttribute('role', 'menuitem'));
    requestAnimationFrame(() => {
      if (!els.contextMenu.hidden) items[0]?.focus({ preventScroll: true });
    });
    syncSurfaceOcclusion();
  }

  function visibleContextMenuItems() {
    return [...els.contextMenu.querySelectorAll('.menu-item')]
      .filter((item) => !item.disabled && item.getClientRects().length > 0);
  }

  function closeContextMenu() {
    const hadFocus = els.contextMenu.contains(document.activeElement);
    els.contextMenu.hidden = true;
    state.menuFile = null;
    syncSurfaceOcclusion();
    if (hadFocus) {
      const target = state.mode === 'feed'
        ? els.feedMoreBtn
        : (state.mode === 'pager' ? document.querySelector('#pagerDirectionBtn') : els.moreBtn);
      if (target) target.focus({ preventScroll: true });
    }
  }

  function closeTopLayers() {
    closeSortPopover();
    closeContextMenu();
    closeTitleMenu();
    closeToolsDrawer();
    closeVideoTrackMenu();
  }

  function closeVideoTrackMenu() {
    if (videoTrackMenuEl && !videoTrackMenuEl.hidden) {
      videoTrackMenuEl.hidden = true;
      syncSurfaceOcclusion();
      if (miniPlayer && typeof miniPlayer.syncMpvBounds === 'function') {
        miniPlayer.syncMpvBounds();
      }
    }
  }

  async function openVideoTrackMenu(anchor) {
    const wasOpen = Boolean(videoTrackMenuEl && !videoTrackMenuEl.hidden);
    closeTopLayers();
    if (wasOpen) return;
    if (!miniPlayer || typeof miniPlayer.getDetails !== 'function') return;
    if (!videoTrackMenuEl) {
      videoTrackMenuEl = document.createElement('div');
      videoTrackMenuEl.className = 'popover video-track-popover';
      videoTrackMenuEl.hidden = true;
      document.body.appendChild(videoTrackMenuEl);
      document.addEventListener('pointerdown', (ev) => {
        if (videoTrackMenuEl && !videoTrackMenuEl.hidden
          && !videoTrackMenuEl.contains(ev.target)
          && !ev.target.closest('#vcTracksBtn')) {
          closeVideoTrackMenu();
        }
      });
    }
    const det = await miniPlayer.getDetails();
    const tracks = det && Array.isArray(det.tracks) ? det.tracks : [];
    const audioTracks = tracks.filter((t) => t.trackType === 'audio');
    const subTracks = tracks.filter((t) => t.trackType === 'sub');

    videoTrackMenuEl.replaceChildren();
    const addSection = (title, items, emptyText) => {
      const h = U.createEl('div', 'vtp-title', title);
      videoTrackMenuEl.appendChild(h);
      if (!items.length && emptyText) {
        videoTrackMenuEl.appendChild(U.createEl('div', 'vtp-empty', emptyText));
        return;
      }
      for (const item of items) {
        const btn = U.createEl('button', `menu-item vtp-item${item.active ? ' is-active' : ''}`);
        btn.type = 'button';
        btn.textContent = item.label;
        btn.addEventListener('click', () => {
          closeVideoTrackMenu();
          item.onSelect();
        });
        videoTrackMenuEl.appendChild(btn);
      }
    };

    addSection(
      '音轨',
      audioTracks.map((t, idx) => ({
        label: `${t.title || t.lang || `音轨 ${idx + 1}`}${t.codec ? ` · ${t.codec.toUpperCase()}` : ''}`,
        active: Boolean(t.selected),
        onSelect: () => miniPlayer.selectTrack('audio', t.id)
      })),
      '仅单音轨或未检测到多音轨'
    );

    const subItems = [
      {
        label: '关闭字幕',
        active: !subTracks.some((t) => t.selected),
        onSelect: () => miniPlayer.selectTrack('sub', 'no')
      },
      ...subTracks.map((t, idx) => ({
        label: `${t.title || t.lang || `字幕 ${idx + 1}`}${t.external ? ' (外挂)' : ''}`,
        active: Boolean(t.selected),
        onSelect: () => miniPlayer.selectTrack('sub', t.id)
      })),
      {
        label: '＋ 加载外挂字幕 (.srt / .ass / .vtt)…',
        active: false,
        onSelect: () => {
          miniPlayer.addExternalSubtitle().catch((err) => toast(friendlyError(err), { type: 'error' }));
        }
      }
    ];
    addSection('字幕', subItems, '');

    videoTrackMenuEl.hidden = false;
    const rect = anchor ? anchor.getBoundingClientRect() : { left: window.innerWidth / 2, top: window.innerHeight - 120, right: window.innerWidth / 2 };
    const mRect = videoTrackMenuEl.getBoundingClientRect();
    const left = clampSafePos(rect.right - mRect.width, 12, window.innerWidth - mRect.width - 12);
    const top = clampSafePos(rect.top - mRect.height - 10, 52, window.innerHeight - mRect.height - 12);
    videoTrackMenuEl.style.left = `${left}px`;
    videoTrackMenuEl.style.top = `${top}px`;
    syncSurfaceOcclusion();
    if (miniPlayer && typeof miniPlayer.syncMpvBounds === 'function') {
      miniPlayer.syncMpvBounds();
    }
  }

  async function runVideoScreenshot() {
    if (!miniPlayer || typeof miniPlayer.takeScreenshot !== 'function') return;
    try {
      const saved = await miniPlayer.takeScreenshot();
      if (saved) toast(`已保存原画截帧：${U.basename(saved)}`, { type: 'success', duration: 2400 });
    } catch (err) {
      toast(friendlyError(err), { type: 'error', duration: 3000 });
    }
  }

  function onKeyUp(event) {
    if (event.key !== ' ') return;
    if (spaceHoldTimer) {
      clearTimeout(spaceHoldTimer);
      spaceHoldTimer = null;
      if (!spaceTempFast && state.mode === 'viewer' && viewer && viewer.isStageVideoActive && viewer.isStageVideoActive()) {
        viewer.toggleStageVideoPlay();
      }
    }
    if (spaceTempFast) {
      spaceTempFast = false;
      if (miniPlayer && typeof miniPlayer.setTempSpeed === 'function') {
        miniPlayer.setTempSpeed(false);
      }
    }
  }

  function buildCommandPaletteItems() {
    const isVid = Boolean(state.mode === 'viewer' && viewer && viewer.isStageVideoActive && viewer.isStageVideoActive());
    const hasLib = Boolean(state.libraryOpen);
    const items = [
      { group: '文件', label: '打开文件夹', shortcut: 'Ctrl+O', keywords: 'open folder dakai', run: () => openFolderDialog() },
      { group: '文件', label: '选择媒体文件', shortcut: 'Ctrl+Shift+O', keywords: 'open files xuanze', run: () => openFilesDialog() },
      { group: '外观', label: '切换画廊浅白主题', keywords: 'light theme qianse hualang', run: () => setTheme('light') },
      { group: '外观', label: '切换深空暗房主题', keywords: 'dark theme shense anfang', run: () => setTheme('dark') },
      { group: '外观', label: '跟随系统主题', keywords: 'system theme xitong', run: () => setTheme('system') },
      { group: '外观', label: '配色 · 暗橄榄荧光（默认）', keywords: 'palette olive lando neon lime ganlan', run: () => setPalette('olive') },
      { group: '外观', label: '配色 · 瑞士钴蓝', keywords: 'palette cobalt gulancibai ruishi blue', run: () => setPalette('cobalt') },
      { group: '外观', label: '配色 · 森林松青', keywords: 'palette pine senlin songqing green teal', run: () => setPalette('pine') },
      { group: '外观', label: '配色 · 皇家靛青', keywords: 'palette indigo huangjia dianqing purple', run: () => setPalette('indigo') },
      { group: '外观', label: '配色 · 徕卡朱砂红', keywords: 'palette leica zhusha red camera', run: () => setPalette('leica') },
      { group: '外观', label: '配色 · 建筑钛灰', keywords: 'palette titanium jianzhu taihui gray mono', run: () => setPalette('titanium') },
      { group: '视图', label: '切换全屏模式', shortcut: 'F / F11', keywords: 'fullscreen quanping', run: () => toggleFullscreen() },
      { group: '设置', label: '打开设置抽屉', keywords: 'settings shezhi', run: () => openSettings() },
      { group: '帮助', label: '查看快捷键速查表', shortcut: '?', keywords: 'shortcuts kuaijiejian help', run: () => openShortcuts() }
    ];
    if (hasLib) {
      const isVideoTrack = state.mediaTrack === 'video';
      items.push(
        { group: '视图', label: '切换到总览网格', shortcut: 'Esc', keywords: 'browser grid liulan', run: () => setMode('browser') },
        { group: '视图', label: isVideoTrack ? '切换到单视频舞台' : '切换到单图舞台', shortcut: 'Tab', keywords: 'viewer dantu danshipin', run: () => setMode('viewer') },
        { group: '视图', label: isVideoTrack ? '切换到视频 Feed 流' : '切换到连续 Feed 流', shortcut: 'Tab', keywords: 'feed lianxu', run: () => setMode('feed') }
      );
      if (!isVideoTrack) {
        items.push({ group: '视图', label: '切换到漫画双页翻页', shortcut: 'Tab', keywords: 'pager fanye manhua', run: () => setMode('pager') });
      }
      items.push(
        { group: '视图', label: '切换图片 / 视频轨', keywords: 'track tupian shipin', run: () => setMediaTrack(isVideoTrack ? 'image' : 'video') },
        { group: '视图', label: isVideoTrack ? '开关视频参数信息面板' : '开关图片信息与直方图面板', shortcut: 'I', keywords: 'info exif zhifangtu', run: () => toggleInfo() },
        { group: '视图', label: '搜索当前媒体库', shortcut: 'Ctrl+F', keywords: 'search sousuo', run: () => openSearch() },
        { group: '文件', label: '重新扫描当前目录', keywords: 'rescan refresh shuaxin', run: () => rescanCurrentFolder() }
      );
      if (isVid && miniPlayer) {
        items.push(
          { group: '视频', label: '画框局部放大（拖选放大，左键拖动平移）', shortcut: 'Z', keywords: 'zoom box kuangxuan fangda', run: () => { miniPlayer.toggleBoxZoomMode(); viewer.syncVideoControls(); } },
          { group: '视频', label: '重置视频缩放至 1.0x', shortcut: '0', keywords: 'reset zoom fuwei', run: () => { miniPlayer.resetVideoZoom(false); viewer.syncVideoControls(); } },
          { group: '视频', label: '切换循环模式（连播 / 单曲 / 暂停）', shortcut: 'L', keywords: 'loop xunhuan', run: () => { miniPlayer.cycleLoopMode(); viewer.syncVideoControls(); } },
          { group: '视频', label: '原画截帧保存 (PNG)', shortcut: 'Shift+S', keywords: 'screenshot jietu zhen', run: () => runVideoScreenshot() },
          { group: '视频', label: 'A-B 区间循环标记', shortcut: 'B', keywords: 'ab loop qujian', run: () => miniPlayer.toggleAbLoop() },
          { group: '视频', label: '打开音轨与字幕设置', keywords: 'audio sub track zimu yingui', run: () => openVideoTrackMenu(document.getElementById('vcTracksBtn')) },
          { group: '视频', label: state.hdrPassthrough ? '关闭原生 HDR 直通' : '开启原生 HDR 直通', keywords: 'hdr passthrough zhitong', run: () => setHdrPassthrough(!state.hdrPassthrough) },
          { group: '视频', label: state.rtxHdr ? '关闭 NVIDIA RTX Video HDR' : '开启 NVIDIA RTX Video HDR', keywords: 'rtx hdr nvidia sdr', run: () => setRtxHdr(!state.rtxHdr) },
          { group: '视频', label: state.videoScaleQuality === 'sharp' ? '画质缩放切换为均衡模式' : '画质缩放切换为极致锐利 (ewa_lanczossharp)', keywords: 'scale quality sharp lanczos 锐利 缩放 画质', run: () => setVideoScaleQuality(state.videoScaleQuality === 'sharp' ? 'balanced' : 'sharp') },
          { group: '视频', label: '加载外挂字幕 (.srt / .ass)', keywords: 'subtitle waigua zimu', run: () => miniPlayer.addExternalSubtitle() },
          { group: '视频', label: '视频顺时针旋转 90°', shortcut: 'R', keywords: 'rotate xuanzhuan', run: () => viewer.rotate(90) },
          { group: '视频', label: '弹出全局桌面悬浮小窗', keywords: 'mini window pip xiaochuang', run: () => popOutVideoToMini(currentFile()) }
        );
      } else if (state.mode === 'viewer' && viewer) {
        items.push(
          { group: '看图', label: '切换缩放锁定（连拍对比锐度）', shortcut: 'K', keywords: 'zoom lock suoding', run: () => viewer.toggleZoomLock() },
          { group: '看图', label: '顺时针旋转 90°', shortcut: 'R', keywords: 'rotate xuanzhuan', run: () => viewer.rotate(90) },
          { group: '看图', label: '水平翻转', shortcut: 'H', keywords: 'flip horizontal shuiping', run: () => viewer.flipHorizontal() },
          { group: '看图', label: '垂直翻转', shortcut: 'V', keywords: 'flip vertical chuizhi', run: () => viewer.flipVertical() },
          { group: '看图', label: '开始 / 暂停幻灯片', shortcut: 'S', keywords: 'slideshow huandengpian', run: () => viewer.toggleSlideshow() }
        );
      }
    }
    return items;
  }

  /* ——— Top collapsible tools drawer ——— */

  function activeToolsTrigger(anchor) {
    if (anchor) return anchor;
    if (document.body.classList.contains('fullscreen') && els.immersiveToolsBtn) {
      return els.immersiveToolsBtn;
    }
    return els.toolsBtn;
  }

  function openToolsDrawer(anchor) {
    const trigger = activeToolsTrigger(anchor);
    if (!state.libraryOpen || !els.toolsDrawer || !trigger) return;
    closeSortPopover();
    closeContextMenu();
    closeTitleMenu();
    state.toolsDrawerOpen = true;
    els.toolsDrawer.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    trigger.classList.add('is-active');
    const rect = trigger.getBoundingClientRect();
    const drawerRect = els.toolsDrawer.getBoundingClientRect();
    let left = clampSafePos(rect.right - drawerRect.width, 12, window.innerWidth - drawerRect.width - 12);
    let top = clampSafePos(rect.bottom + 6, 52, window.innerHeight - drawerRect.height - 12);
    if (trigger === els.immersiveToolsBtn && els.immersiveBar) {
      const barRect = els.immersiveBar.getBoundingClientRect();
      left = clampSafePos(
        barRect.left + (barRect.width - drawerRect.width) / 2,
        12,
        window.innerWidth - drawerRect.width - 12
      );
      top = clampSafePos(barRect.bottom + 8, 52, window.innerHeight - drawerRect.height - 12);
    }
    els.toolsDrawer.style.left = `${left}px`;
    els.toolsDrawer.style.top = `${top}px`;
    syncSurfaceOcclusion();
  }

  function closeToolsDrawer(options = {}) {
    if (!els.toolsDrawer || (!state.toolsDrawerOpen && els.toolsDrawer.hidden)) return;
    const hadFocus = els.toolsDrawer.contains(document.activeElement);
    state.toolsDrawerOpen = false;
    els.toolsDrawer.hidden = true;
    syncSurfaceOcclusion();
    for (const trigger of [els.toolsBtn, els.immersiveToolsBtn]) {
      if (!trigger) continue;
      trigger.setAttribute('aria-expanded', 'false');
      trigger.classList.remove('is-active');
    }
    if (hadFocus && options.restoreFocus) {
      const target = activeToolsTrigger();
      if (target) target.focus({ preventScroll: true });
    }
  }

  function toggleToolsDrawer(anchor) {
    if (state.toolsDrawerOpen) closeToolsDrawer();
    else openToolsDrawer(anchor);
  }

  /* ——— Titlebar overflow menu ——— */

  function openTitleMenu() {
    closeSortPopover();
    closeContextMenu();
    closeToolsDrawer();
    state.titleMenuOpen = true;
    els.titleMenu.hidden = false;
    els.titleMenuBtn.setAttribute('aria-expanded', 'true');
    els.titleMenuBtn.classList.add('is-active');
    const rect = els.titleMenuBtn.getBoundingClientRect();
    const menuRect = els.titleMenu.getBoundingClientRect();
    const left = clampSafePos(rect.right - menuRect.width, 12, window.innerWidth - menuRect.width - 12);
    const top = clampSafePos(rect.bottom + 7, 52, window.innerHeight - menuRect.height - 12);
    els.titleMenu.style.left = `${left}px`;
    els.titleMenu.style.top = `${top}px`;
    updatePinUi();
    requestAnimationFrame(() => {
      if (!els.titleMenu.hidden) els.titleMenu.querySelector('.menu-item')?.focus({ preventScroll: true });
    });
    syncSurfaceOcclusion();
  }

  function closeTitleMenu(options = {}) {
    if (!state.titleMenuOpen && els.titleMenu.hidden) return;
    const hadFocus = els.titleMenu.contains(document.activeElement);
    state.titleMenuOpen = false;
    els.titleMenu.hidden = true;
    syncSurfaceOcclusion();
    els.titleMenuBtn.setAttribute('aria-expanded', 'false');
    els.titleMenuBtn.classList.remove('is-active');
    if (options.restoreFocus !== false && hadFocus) {
      els.titleMenuBtn.focus({ preventScroll: true });
    }
  }

  function titleMenuItems() {
    return [...els.titleMenu.querySelectorAll('.menu-item')].filter((item) => item.getClientRects().length > 0);
  }

  /* ——— Info panel ——— */

  function renderInfo(meta, file) {
    const token = ++infoToken;
    if (!file) {
      els.infoBody.replaceChildren();
      els.infoPreview.hidden = true;
      els.infoPreview.removeAttribute('src');
      els.infoPreviewFallback.hidden = false;
      els.infoFormatBadge.textContent = '—';
      return;
    }

    els.infoFormatBadge.textContent = U.formatFileType(file);
    els.infoPreview.hidden = true;
    els.infoPreviewFallback.hidden = false;
    els.infoPreview.removeAttribute('src');
    const body = els.infoBody;
    body.replaceChildren();
    const isVid = U.isVideoFile(file);
    let histCanvas = null;
    if (!isVid && HV.osd && typeof HV.osd.renderHistogram === 'function') {
      const histWrap = U.createEl('section', 'info-section info-histogram-section');
      histWrap.appendChild(U.createEl('h3', '', '直方图'));
      histCanvas = document.createElement('canvas');
      histCanvas.className = 'info-histogram-canvas';
      histWrap.appendChild(histCanvas);
      body.appendChild(histWrap);
    }

    honey.thumb(file.path, 640).then((result) => {
      if (token !== infoToken) return;
      const image = els.infoPreview;
      image.onload = () => {
        if (token !== infoToken) return;
        image.hidden = false;
        els.infoPreviewFallback.hidden = true;
        if (histCanvas && HV.osd) {
          requestAnimationFrame(() => HV.osd.renderHistogram(histCanvas, image));
        }
      };
      image.onerror = () => {
        image.hidden = true;
        els.infoPreviewFallback.hidden = false;
      };
      image.src = result.url;
    }).catch(() => {});

    const fileSection = infoSection('文件');
    fileSection.appendChild(infoRow('文件名', file.name));
    fileSection.appendChild(infoRow('格式', U.formatFileType(file)));
    const dimRow = infoRow('尺寸', meta && (meta.displayWidth || meta.width) ? U.formatDimensions(meta.displayWidth || meta.width, meta.displayHeight || meta.height) : '—');
    fileSection.appendChild(dimRow);
    fileSection.appendChild(infoRow('大小', U.formatBytes(file.size)));
    fileSection.appendChild(infoRow('修改时间', U.formatDateTime(file.mtimeMs)));
    fileSection.appendChild(infoRow('路径', file.path, { path: true }));
    body.appendChild(fileSection);

    if (isVid) {
      const techSection = infoSection('视频技术规格');
      const loadingRow = U.createEl('p', 'info-empty', '正在读取流媒体规格…');
      techSection.appendChild(loadingRow);
      body.appendChild(techSection);
      if (miniPlayer && typeof miniPlayer.getDetails === 'function') {
        miniPlayer.getDetails().then((det) => {
          if (token !== infoToken) return;
          loadingRow.remove();
          if (!det || (!det.videoWidth && !det.videoCodec)) {
            techSection.appendChild(U.createEl('p', 'info-empty', '播放视频后可读取编码、帧率、HDR 与音轨信息。'));
            return;
          }
          if (det.videoWidth > 0 && det.videoHeight > 0) {
            const spans = dimRow.querySelectorAll('span');
            if (spans[1]) spans[1].textContent = `${det.videoWidth} × ${det.videoHeight}`;
          }
          if (det.videoCodec) techSection.appendChild(infoRow('视频编码', det.videoCodec.toUpperCase(), { mono: true }));
          if (det.fps > 0) techSection.appendChild(infoRow('帧率', `${det.fps.toFixed(det.fps % 1 ? 2 : 0)} fps`, { mono: true }));
          if (det.videoBitrate > 0) techSection.appendChild(infoRow('视频码率', `${(det.videoBitrate / 1000000).toFixed(2)} Mbps`, { mono: true }));
          if (det.hdrType) techSection.appendChild(infoRow('色彩 / HDR', det.hdrType));
          if (det.pixelformat) techSection.appendChild(infoRow('像素格式', det.pixelformat, { mono: true }));
          if (det.hwdecCurrent) techSection.appendChild(infoRow('硬件解码', det.hwdecCurrent, { mono: true }));
          if (det.audioCodec) {
            const ch = det.audioChannels ? ` · ${det.audioChannels}ch` : '';
            const sr = det.audioSamplerate ? ` · ${(det.audioSamplerate / 1000).toFixed(1)}kHz` : '';
            techSection.appendChild(infoRow('音频流', `${det.audioCodec.toUpperCase()}${ch}${sr}`, { mono: true }));
          }
        }).catch(() => {});
      }
    } else {
      const cameraRows = [];
      if (meta) {
        const camera = U.formatCamera(meta.make, meta.model);
        if (camera) cameraRows.push(infoRow('相机', camera));
        if (meta.lens) cameraRows.push(infoRow('镜头', meta.lens));
        if (meta.fNumber) cameraRows.push(infoRow('光圈', U.formatAperture(meta.fNumber)));
        if (meta.exposureTime) cameraRows.push(infoRow('快门', U.formatExposure(meta.exposureTime)));
        if (meta.iso) cameraRows.push(infoRow('ISO', String(meta.iso)));
        if (meta.focalLength) cameraRows.push(infoRow('焦距', U.formatFocalLength(meta.focalLength, meta.focalLength35)));
        if (meta.dateTaken) cameraRows.push(infoRow('拍摄时间', U.formatDateTime(meta.dateTaken)));
      }
      const cameraSection = infoSection('拍摄参数');
      if (cameraRows.length) cameraRows.forEach((row) => cameraSection.appendChild(row));
      else cameraSection.appendChild(U.createEl('p', 'info-empty', '这张图片没有可读取的拍摄信息。'));
      body.appendChild(cameraSection);
    }

    if (meta && meta.gps) {
      const gpsSection = infoSection('位置');
      const row = U.createEl('div', 'info-row');
      row.appendChild(U.createEl('span', '', '坐标'));
      const value = U.createEl('span', 'info-gps', `${meta.gps.latitude.toFixed(5)}, ${meta.gps.longitude.toFixed(5)}`);
      value.title = '在地图应用中打开';
      value.addEventListener('click', () => {
        const url = `https://www.google.com/maps?q=${meta.gps.latitude},${meta.gps.longitude}`;
        honey.openExternal(url).catch((error) => toast(friendlyError(error), { type: 'error' }));
      });
      row.appendChild(value);
      gpsSection.appendChild(row);
      body.appendChild(gpsSection);
    }

    if (meta && meta.hdr && (meta.hdr.hdrSource || meta.hdr.wideGamut || file.kind === 'heic')) {
      const colorSection = infoSection('色彩');
      const colorBits = meta.hdr.bitDepth ? `${meta.hdr.colorSpace} · ${meta.hdr.bitDepth}-bit` : meta.hdr.colorSpace;
      colorSection.appendChild(infoRow('色域', colorBits));
      colorSection.appendChild(infoRow('HDR', meta.hdr.hdrSource ? (meta.hdr.gainMap ? 'HDR 源 · 增益图' : 'HDR 源') : 'SDR'));
      colorSection.appendChild(infoRow('显示', meta.hdr.displayMode || (file.kind === 'heic' ? 'SDR（HEIC 基准层）' : 'SDR')));
      body.appendChild(colorSection);
    }

    const actions = U.createEl('div', 'info-actions');
    const copyButton = U.createEl('button', 'btn subtle small', '复制路径');
    copyButton.type = 'button';
    copyButton.addEventListener('click', () => {
      honey.copyPath(file.path).then(() => toast('路径已复制', { duration: 1500 })).catch((error) => toast(friendlyError(error), { type: 'error' }));
    });
    const showButton = U.createEl('button', 'btn subtle small', '在资源管理器中显示');
    showButton.type = 'button';
    showButton.addEventListener('click', () => revealFile(file));
    actions.append(copyButton, showButton);
    body.appendChild(actions);
  }

  function infoSection(title) {
    const section = U.createEl('section', 'info-section');
    section.appendChild(U.createEl('h3', '', title));
    return section;
  }

  function infoRow(label, value, options = {}) {
    const row = U.createEl('div', `info-row${options.mono ? ' mono' : ''}${options.path ? ' path' : ''}`);
    row.appendChild(U.createEl('span', '', label));
    const valueEl = U.createEl('span', '', value || '—');
    if (options.path && value) {
      valueEl.title = `${value}\n点击复制路径`;
      valueEl.tabIndex = 0;
      valueEl.setAttribute('role', 'button');
      valueEl.setAttribute('aria-label', '复制路径');
      const copy = () => {
        honey.copyPath(value)
          .then(() => toast('路径已复制', { duration: 1500 }))
          .catch((error) => toast(friendlyError(error), { type: 'error' }));
      };
      valueEl.addEventListener('click', copy);
      valueEl.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          copy();
        }
      });
    }
    row.appendChild(valueEl);
    return row;
  }

  /* ——— File actions ——— */

  async function revealFile(file) {
    if (!file) return;
    try {
      await honey.showInFolder(file.path);
    } catch (error) {
      toast(friendlyError(error), { type: 'error' });
    }
  }

  function popOutVideoToMini(file) {
    if (!miniPlayer || !file || !U.isVideoFile(file)) return;
    miniPlayer.popOut(file);
    if (viewer && viewer.currentFile && viewer.currentFile.path === file.path) {
      viewer.syncVideoStagePresentation(file);
    }
  }

  async function returnFromMainStageButton(fallbackFile) {
    let targetFile = (miniPlayer && miniPlayer.getActiveFile()) || fallbackFile || currentFile();
    let startTime = 0;
    if (miniPlayer && miniPlayer.isGlobalOpen() && honey && typeof honey.mpvStatus === 'function') {
      try {
        const st = await honey.mpvStatus('mini');
        if (st && Number.isFinite(Number(st.timePos)) && Number(st.timePos) > 0) {
          startTime = Number(st.timePos);
        }
        if (st && st.path) {
          const matched = state.files.find((f) => U.samePath(f.path, st.path));
          if (matched) targetFile = matched;
        }
      } catch {
        // ignore live status probe failure
      }
    }
    if (targetFile) {
      returnToVideoFromMini(targetFile, { startTime, fromGlobalMini: false });
    }
  }

  function returnToVideoFromMini(file, options = {}) {
    if (!file) return;
    closeTopLayers();
    if (viewer) {
      viewer.stopSlideshow();
      viewer.closeLiveIfOpen();
    }
    if (feed && typeof feed.deactivate === 'function') {
      feed.deactivate();
    } else if (feed) {
      feed.setEnabled(false);
    }
    if (pager) pager.setEnabled(false);

    const startTime = Number.isFinite(Number(options.startTime)) ? Number(options.startTime) : 0;
    const skipCloseMiniWindow = Boolean(options.fromGlobalMini);
    if (miniPlayer && skipCloseMiniWindow) {
      miniPlayer.globalWindowOpen = false;
    }

    const trackChanged = state.mediaTrack !== 'video';
    if (trackChanged) {
      state.mediaTrack = 'video';
      syncTrackUi();
    }
    state.filtered = computeFiltered();
    let idx = state.filtered.findIndex((item) => U.samePath(item.path, file.path));

    // If search or folderFilter hid the returning video, clear transient filters first
    if (idx < 0 && state.files.some((item) => U.samePath(item.path, file.path))) {
      state.search = '';
      if (els.searchInput) els.searchInput.value = '';
      setSearchOpen(false, { clearFilter: false, silent: true });
      state.folderFilter = null;
      state.filtered = computeFiltered();
      idx = state.filtered.findIndex((item) => U.samePath(item.path, file.path));
    }

    if (idx >= 0) {
      // Ensure welcome overlay is closed and workspace is visible (prevents welcome/viewer overlap)
      state.libraryOpen = true;
      els.workspace.hidden = false;
      els.welcome.hidden = true;
      document.body.classList.remove('no-library');

      state.index = idx;
      state.currentPath = state.filtered[idx].path;
      applyModeUi('viewer');
      updateEmptyStateActions();

      if (viewer) {
        viewer.setFiles(state.filtered, currentScopeLabel());
        if (trackChanged || state.railDirty) {
          state.railDirty = true;
          resetRailDom();
        }
        viewer.showIndex(idx, {
          force: true,
          dockFromMini: true,
          startTime,
          skipCloseMiniWindow
        });
        if (state.railDirty || !els.railWindow.children.length) {
          scheduleRailBuild(40);
        } else {
          ensureRailIndexVisible(idx);
        }
      }
      if (state.infoOpen) renderInfo(null, state.filtered[idx]);
      applyInfoVisibility();
      updateFolderPanel();
      updateLibraryChrome();
      updateTitlebarTitle();
      updateDocumentTitle();
      syncSurfaceOcclusion();
      resetIdleTimer();
      return;
    }

    const dir = U.dirname(file.path);
    if (dir) {
      openSingleImage(dir, file.path, {
        targetMode: 'viewer',
        keepBrowserReturn: true,
        dockFromMini: true,
        startTime,
        skipCloseMiniWindow
      });
    }
  }

  function releaseDomMediaForPaths(paths) {
    const rawSet = new Set(paths || []);
    const set = new Set((paths || []).map((item) => U.pathKey(item)));
    if (!set.size) return;
    if (browser) browser.releaseMediaRefs(paths);
    if (miniPlayer) miniPlayer.releaseIfPathMatches(rawSet);
    const cur = currentFile();
    if (cur && set.has(U.pathKey(cur.path))) {
      const vImg = qs('#viewerImage');
      const vBuf = qs('#viewerImageBuffer');
      if (vImg) vImg.removeAttribute('src');
      if (vBuf) vBuf.removeAttribute('src');
      if (els.infoPreview) els.infoPreview.removeAttribute('src');
      if (els.livePlayer) {
        try { els.livePlayer.pause(); } catch {}
        els.livePlayer.removeAttribute('src');
        try { els.livePlayer.load(); } catch {}
      }
    }
    const p1 = qs('#pagerImage');
    const p2 = qs('#pagerImageSecond');
    if (p1 && state.mode === 'pager') p1.removeAttribute('src');
    if (p2 && state.mode === 'pager') p2.removeAttribute('src');
  }

  function requestTrash(file) {
    if (!file) return;
    viewer.stopSlideshow();
    closeTopLayers();
    state.trashTarget = file;
    state.trashTargets = null;
    els.confirmText.textContent = `“${file.name}”将从磁盘移动到系统回收站。`;
    openModal('confirm');
  }

  function requestTrashMany(files) {
    if (!Array.isArray(files) || !files.length) return;
    if (files.length === 1) {
      requestTrash(files[0]);
      return;
    }
    viewer.stopSlideshow();
    closeTopLayers();
    state.trashTarget = null;
    state.trashTargets = files.slice();
    const unit = state.mediaTrack === 'video' ? '个视频' : '项媒体';
    els.confirmText.textContent = `选中的 ${files.length} ${unit}将从磁盘移动到系统回收站。`;
    openModal('confirm');
  }

  async function confirmTrash() {
    if (Array.isArray(state.trashTargets) && state.trashTargets.length) {
      const targets = state.trashTargets.slice();
      els.confirmTrashBtn.disabled = true;
      try {
        suppressFolderChangeUntil = Date.now() + 3000;
        const paths = targets.map((f) => f.path);
        releaseDomMediaForPaths(paths);
        await U.nextFrame();
        const result = honey.trashMany
          ? await honey.trashMany(paths)
          : { trashed: [], failed: [] };
        const removed = Array.isArray(result.trashed) ? result.trashed : [];
        const failed = Array.isArray(result.failed) ? result.failed : [];
        const removedSet = new Set(removed.map((item) => U.pathKey(item)));
        state.files = state.files.filter((item) => !removedSet.has(U.pathKey(item.path)));
        for (const p of removed) removeFileFromFolderTrees(p);
        if (browser) browser.removeImagesByPaths(removed);
        state.trashTargets = null;
        closeModal('confirm');
        const allVideo = targets.every((f) => U.isVideoFile(f));
        const allImage = targets.every((f) => !U.isVideoFile(f));
        const trashUnit = allVideo ? '个视频' : (allImage ? '张图片' : '项媒体');
        if (failed.length) {
          toast(`已移入回收站 ${removed.length} 项，${failed.length} 项失败`, { type: 'error', duration: 3200 });
        } else {
          toast(`已将 ${removed.length} ${trashUnit}移入回收站`, { type: 'success', duration: 2200 });
        }
        state.filtered = computeFiltered();
        state.feedDirty = true;
        state.railDirty = true;
        if (viewer) viewer.setFiles(state.filtered, currentScopeLabel());
        updateEmptyStateActions();
        updateFolderPanel();
        updateTitlebarTitle();
        updateDocumentTitle();
      } catch (error) {
        toast(friendlyError(error), { type: 'error', duration: 3600 });
      } finally {
        els.confirmTrashBtn.disabled = false;
      }
      return;
    }

    const file = state.trashTarget;
    if (!file) return;
    els.confirmTrashBtn.disabled = true;
    try {
      suppressFolderChangeUntil = Date.now() + 2500;
      releaseDomMediaForPaths([file.path]);
      await U.nextFrame();
      await honey.trash(file.path);
      if (browser) browser.removeImagesByPaths([file.path]);
      const previousMode = state.mode;
      const filteredIndex = state.filtered.findIndex((item) => item.path === file.path);
      const activePath = state.currentPath;
      let replacementPath = null;
      if (activePath && activePath !== file.path) {
        replacementPath = activePath;
      } else {
        const next = state.filtered[filteredIndex + 1] || state.filtered[filteredIndex - 1] || null;
        replacementPath = next ? next.path : null;
      }

      state.files = state.files.filter((item) => item.path !== file.path);
      removeFileFromFolderTrees(file.path);
      state.trashTarget = null;
      closeModal('confirm');
      toast('已移入回收站', { type: 'success', duration: 2000 });

      if (!state.files.length) {
        closeLibrary();
        return;
      }

      state.filtered = computeFiltered();
      updateEmptyStateActions();
      let nextIndex = replacementPath
        ? state.filtered.findIndex((item) => item.path === replacementPath)
        : -1;
      if (nextIndex < 0 && state.filtered.length) {
        nextIndex = U.clamp(filteredIndex, 0, state.filtered.length - 1);
      }
      if (state.filtered.length) {
        state.index = Math.max(0, nextIndex);
        state.currentPath = state.filtered[state.index].path;
      } else {
        state.index = 0;
        state.currentPath = null;
      }
      state.currentMeta = null;
      viewer.setFiles(state.filtered, currentScopeLabel());
      applyModeUi(previousMode);
      updateFolderPanel();
      state.feedDirty = true;
      state.railDirty = true;
      updateTitlebarTitle();
      updateDocumentTitle();
      applyInfoVisibility();
      if (previousMode === 'viewer') {
        if (state.filtered.length) {
          resetRailDom();
          scheduleRailBuild(1200);
          viewer.showIndex(state.index);
          if (state.infoOpen) renderInfo(null, currentFile());
        }
      } else if (previousMode === 'pager') {
        ensurePagerData();
        if (state.filtered.length) pager.showIndex(state.index, { notify: false });
      } else {
        ensureFeedData();
        if (state.filtered.length) feed.show(state.index);
      }
    } catch (error) {
      toast(friendlyError(error), { type: 'error', duration: 4000 });
      if (state.mode === 'viewer' && viewer && state.filtered.length) {
        viewer.showIndex(state.index, { force: true });
      }
    } finally {
      els.confirmTrashBtn.disabled = false;
    }
  }

  async function copyImage(file) {
    if (!file) return;
    try {
      await honey.copyImage(file.path);
      toast('图片已复制到剪贴板', { type: 'success', duration: 1800 });
    } catch (error) {
      toast(friendlyError(error), { type: 'error' });
    }
  }

  /* ——— Modals ——— */

  function modalElement(name) {
    return name === 'settings' ? els.settingsModal
      : name === 'shortcuts' ? els.shortcutsModal
        : name === 'confirm' ? els.confirmModal
          : null;
  }

  function hasBlockingOverlay() {
    const contextOpen = Boolean(els.contextMenu && !els.contextMenu.hidden);
    const folderMenuEl = browser && browser.folderMenuEl ? browser.folderMenuEl : document.getElementById('folderContextMenu');
    const folderContextOpen = Boolean(folderMenuEl && !folderMenuEl.hidden);
    const sortOpen = Boolean(els.sortPopover && !els.sortPopover.hidden);
    const folderOpen = Boolean(els.folderPanel && !els.folderPanel.hidden && !document.body.classList.contains('fullscreen'));
    const scanOpen = Boolean(els.scanOverlay && !els.scanOverlay.hidden);
    const dropOpen = Boolean(els.dropOverlay && !els.dropOverlay.hidden);
    const liveOpen = Boolean(viewer && typeof viewer.isLiveOpen === 'function' && viewer.isLiveOpen());
    const paletteOpen = Boolean(commandPalette && commandPalette.isOpen);
    const compactInfoOverlay = Boolean(
      state.compact
      && state.infoOpen
      && state.compactInfoOpen
      && els.workspace
      && els.workspace.classList.contains('info-open')
    );
    const railDrawerOpen = Boolean(typeof usesDrawerRail === 'function' && usesDrawerRail() && state.compactRailOpen);
    const blockingModal = Boolean(state.activeModal && state.activeModal !== 'settings');
    return Boolean(
      blockingModal
      || contextOpen
      || folderContextOpen
      || sortOpen
      || state.toolsDrawerOpen
      || folderOpen
      || state.titleMenuOpen
      || railDrawerOpen
      || scanOpen
      || dropOpen
      || liveOpen
      || paletteOpen
      || compactInfoOverlay
    );
  }

  function syncSurfaceOcclusion() {
    if (occlusionFlushQueued) return;
    occlusionFlushQueued = true;
    queueMicrotask(() => {
      occlusionFlushQueued = false;
      const occluded = hasBlockingOverlay();
      if (miniPlayer && typeof miniPlayer.setSurfaceOccluded === 'function') {
        miniPlayer.setSurfaceOccluded(occluded);
      }
      if (feed && typeof feed.setSurfaceOccluded === 'function') {
        feed.setSurfaceOccluded(occluded);
      }
    });
  }

  function openModal(name) {
    const layer = modalElement(name);
    if (!layer) return;
    modalReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeTopLayers();
    viewer.stopSlideshow();
    viewer.closeLiveIfOpen();
    state.activeModal = name;
    syncSurfaceOcclusion();
    layer.hidden = false;
    if (miniPlayer && typeof miniPlayer.syncMpvBounds === 'function') {
      miniPlayer.syncMpvBounds();
    }
    document.body.classList.remove('is-idle');
    const modal = layer.querySelector('.modal');
    if (modal) {
      modal.tabIndex = -1;
      setTimeout(() => modal.focus({ preventScroll: true }), 30);
    }
  }

  function closeModal(name) {
    const layer = modalElement(name || state.activeModal);
    if (!layer) return;
    layer.hidden = true;
    if (!name || state.activeModal === name) state.activeModal = null;
    syncSurfaceOcclusion();
    if (miniPlayer && typeof miniPlayer.syncMpvBounds === 'function') {
      miniPlayer.syncMpvBounds();
    }
    if (name === 'confirm') { state.trashTarget = null; state.trashTargets = null; }
    const target = modalReturnFocus;
    modalReturnFocus = null;
    if (target && target.isConnected && !target.closest('[hidden]')) {
      target.focus({ preventScroll: true });
    } else if (els.moreBtn && state.libraryOpen) {
      els.moreBtn.focus({ preventScroll: true });
    } else if (els.titleMenuBtn) {
      els.titleMenuBtn.focus({ preventScroll: true });
    } else if (els.openFolderBtn) {
      els.openFolderBtn.focus({ preventScroll: true });
    }
    resetIdleTimer();
  }

  function modalFocusables(layer) {
    if (!layer) return [];
    return [...layer.querySelectorAll(
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )].filter((element) => element.getClientRects().length > 0 && !element.closest('svg'));
  }

  function trapModalFocus(event) {
    const layer = modalElement(state.activeModal);
    const modal = layer && layer.querySelector('.modal');
    if (!layer || !modal) return;
    const focusables = modalFocusables(layer);
    if (!focusables.length) {
      event.preventDefault();
      modal.focus({ preventScroll: true });
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement;
    if (!layer.contains(active) || active === modal) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus({ preventScroll: true });
      return;
    }
    if (event.shiftKey && active === first) {
      event.preventDefault();
      last.focus({ preventScroll: true });
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus({ preventScroll: true });
    }
  }

  function openSettings() {
    closeTopLayers();
    syncSettingsControls();
    updateSortUi();
    refreshCacheStats();
    refreshShellStatus();
    openModal('settings');
  }

  function setShellState(stateName, label) {
    if (!els.shellState) return;
    els.shellState.textContent = label;
    els.shellState.dataset.state = stateName;
  }

  function setShellRow(row, stateEl, active, stale, onLabel = '已启用') {
    if (!row || !stateEl) return;
    row.classList.toggle('is-on', Boolean(active && !stale));
    row.classList.toggle('is-stale', Boolean(active && stale));
    row.classList.toggle('is-off', !active);
    stateEl.textContent = active ? (stale ? '需更新' : onLabel) : '未写入';
  }

  function clearShellChecks() {
    setShellRow(els.shellCheckMenu, els.shellMenuState, false, false);
    setShellRow(els.shellCheckOpen, els.shellOpenState, false, false);
    setShellRow(els.shellCheckDefault, els.shellDefaultState, false, false, '已登记');
    if (els.shellDefaultBtn) {
      els.shellDefaultBtn.disabled = true;
      els.shellDefaultBtn.className = 'btn subtle small';
    }
  }

  async function refreshShellStatus() {
    if (!els.shellToggleBtn || !els.shellStatusText) return;
    if (!state.isPackaged) {
      els.shellStatusText.textContent = '使用打包后的 Liubai.exe 运行后可写入注册表';
      setShellState('unavailable', '仅打包版');
      clearShellChecks();
      els.shellToggleBtn.textContent = '不可用';
      els.shellToggleBtn.title = '使用打包后的 Liubai.exe 运行后可写入注册表';
      els.shellToggleBtn.disabled = true;
      els.shellToggleBtn.dataset.mode = 'none';
      return;
    }

    els.shellStatusText.textContent = '检查当前用户注册表…';
    setShellState('busy', '检查中');
    clearShellChecks();
    els.shellToggleBtn.disabled = true;
    els.shellToggleBtn.textContent = '检查中…';
    try {
      const result = await honey.shellStatus();
      const any = Boolean(result.menuInstalled || result.openWithInstalled || result.defaultRegistered);
      const complete = Boolean(result.installed && result.pathMatches);
      const stale = Boolean(any && !result.pathMatches);
      const perItemStale = Boolean(any && !result.pathMatches);

      setShellRow(els.shellCheckMenu, els.shellMenuState, result.menuInstalled, perItemStale);
      setShellRow(els.shellCheckOpen, els.shellOpenState, result.openWithInstalled, perItemStale);
      setShellRow(els.shellCheckDefault, els.shellDefaultState, result.defaultRegistered, perItemStale, '已登记');

      if (complete) {
        setShellState('on', '已写入');
        els.shellStatusText.textContent = '已写入。打开方式里会直接出现留白；自定义的「用『留白』打开」在 Windows 11 的「显示更多选项」里。';
        els.shellToggleBtn.textContent = '移除 Windows 集成';
        els.shellToggleBtn.className = 'btn subtle small';
        els.shellDefaultBtn.className = 'btn primary small';
        els.shellToggleBtn.dataset.mode = 'remove';
      } else if (stale) {
        setShellState('stale', '需更新');
        els.shellStatusText.textContent = '注册表里仍是旧路径；点击「更新写入」即可修复。';
        els.shellToggleBtn.textContent = '更新写入';
        els.shellToggleBtn.className = 'btn primary small';
        els.shellToggleBtn.dataset.mode = 'install';
      } else if (any) {
        setShellState('partial', '部分写入');
        els.shellStatusText.textContent = '已写入一部分；补齐后，右键菜单、打开方式和默认应用候选才会齐全。';
        els.shellToggleBtn.textContent = '完成写入';
        els.shellToggleBtn.className = 'btn primary small';
        els.shellToggleBtn.dataset.mode = 'install';
      } else {
        setShellState('off', '未写入');
        els.shellStatusText.textContent = '尚未写入。一次写入即可让资源管理器认识留白。';
        els.shellToggleBtn.textContent = '写入 Windows 集成';
        els.shellToggleBtn.className = 'btn primary small';
        els.shellToggleBtn.dataset.mode = 'install';
      }
      els.shellToggleBtn.title = els.shellToggleBtn.dataset.mode === 'remove'
        ? '移除右键菜单、打开方式与默认应用登记；若已设为默认，请先在系统设置改回其他应用'
        : '写入当前用户注册表，让资源管理器识别留白';
      els.shellToggleBtn.disabled = false;
      const defaultReady = Boolean(result.openWithInstalled && result.defaultRegistered && result.pathMatches);
      els.shellDefaultBtn.disabled = !defaultReady;
      els.shellDefaultBtn.title = defaultReady
        ? '打开 Windows 设置的「留白」默认应用页'
        : '请先写入 Windows 集成';
    } catch (error) {
      setShellState('error', '检查失败');
      clearShellChecks();
      els.shellStatusText.textContent = friendlyError(error);
      els.shellToggleBtn.textContent = '重试';
      els.shellToggleBtn.className = 'btn primary small';
      els.shellToggleBtn.dataset.mode = 'install';
      els.shellToggleBtn.disabled = false;
    }
  }

  async function toggleShellMenu() {
    if (!state.isPackaged) {
      toast('请使用打包后的 Liubai.exe', { type: 'error' });
      return;
    }
    const mode = els.shellToggleBtn.dataset.mode;
    if (mode !== 'install' && mode !== 'remove') return;
    els.shellToggleBtn.disabled = true;
    els.shellDefaultBtn.disabled = true;
    els.shellToggleBtn.textContent = mode === 'remove' ? '正在移除…' : '正在写入…';
    els.shellStatusText.textContent = mode === 'remove'
      ? '正在清理当前用户注册表…'
      : '正在写入 13 个图片格式的右键菜单、打开方式与默认应用候选…';
    setShellState('busy', mode === 'remove' ? '正在移除' : '正在写入');
    try {
      if (mode === 'remove') {
        const result = await honey.removeShellMenu();
        if (result.installed) throw new Error('还有注册项没有清理，请重试');
        toast('已移除右键菜单、打开方式与默认应用登记', { duration: 2600 });
      } else {
        const result = await honey.installShellMenu();
        if (!result.installed || !result.pathMatches) {
          throw new Error('注册表写入没有完整生效，请重试');
        }
        toast('已写入 Windows 集成；可在右键「打开方式」或「显示更多选项」里找到留白', { duration: 3600 });
      }
    } catch (error) {
      toast(friendlyError(error), { type: 'error', duration: 3800 });
    } finally {
      await refreshShellStatus();
    }
  }

  async function openDefaultAppSettings() {
    if (!state.isPackaged || els.shellDefaultBtn.disabled) return;
    els.shellDefaultBtn.disabled = true;
    const label = els.shellDefaultBtn.textContent;
    els.shellDefaultBtn.textContent = '正在打开…';
    try {
      const result = await honey.openDefaultApps();
      const appPage = Boolean(result && String(result.uri).includes('registeredAppUser'));
      toast(appPage
        ? '已打开「留白」的默认应用页；把图片格式交给留白即可'
        : '已打开 Windows 默认应用设置；在列表里找到「留白」', { duration: 4200 });
    } catch (error) {
      toast(friendlyError(error), { type: 'error', duration: 3600 });
    } finally {
      els.shellDefaultBtn.textContent = label;
      await refreshShellStatus();
    }
  }

  function openShortcuts() {
    closeTopLayers();
    openModal('shortcuts');
  }

  function syncWheelModeControls() {
    qsa('[data-scale-quality]').forEach((button) => {
      button.addEventListener('click', () => setVideoScaleQuality(button.dataset.scaleQuality));
    });

    qsa('[data-wheel-option]').forEach((button) => {
      const active = button.dataset.wheelOption === state.wheelMode;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }

  function syncSettingsControls() {
    syncThemeControls();
    syncWheelModeControls();
    syncScaleQualityControls();
    setToggleState(els.settingsRecursiveToggle, state.recursive);
    setToggleState(els.settingsAutoNextFolderToggle, state.autoNextFolder);
    setToggleState(els.settingsRtxVsrToggle, state.rtxVsrPassthrough);
    syncRtxThresholdControls();
    setToggleState(els.settingsHdrPassthroughToggle, state.hdrPassthrough);
    setToggleState(els.settingsRtxHdrToggle, state.rtxHdr);
    els.slideshowRange.value = String(state.slideshowInterval);
    els.slideshowRangeOut.value = `${state.slideshowInterval} 秒`;
    els.slideshowRangeOut.textContent = `${state.slideshowInterval} 秒`;
    updateUiZoomUi();
    updateDisplayCapability();
  }

  async function refreshCacheStats() {
    els.cacheSize.textContent = '计算中…';
    els.cacheCount.textContent = '—';
    try {
      const stats = await honey.cacheStats();
      els.cacheSize.textContent = U.formatBytes(stats.bytes);
      const limit = stats.limitBytes ? ` · 上限 ${U.formatBytes(stats.limitBytes)}` : '';
      els.cacheCount.textContent = `${stats.files ? `${stats.files} 个缓存文件` : '暂无缓存'}${limit}`;
    } catch {
      els.cacheSize.textContent = '不可用';
      els.cacheCount.textContent = '—';
    }
  }

  async function clearCache() {
    els.clearCacheBtn.disabled = true;
    els.clearCacheBtn.textContent = '正在清理…';
    try {
      const result = await honey.clearCache();
      railThumbCache.clear();
      if (viewer) viewer.clearLiveCache();
      if (feed) feed.clearPreviewCache();
      if (pager) pager.clearSourceCache();
      if (browser) browser.clearCaches();
      state.railDirty = true;
      state.feedDirty = true;
      await refreshCacheStats();
      toast(result.removed ? '本地缓存已清空' : '缓存正在使用中，部分文件未能删除', {
        type: result.removed ? 'success' : 'error',
        duration: 2600
      });
    } catch (error) {
      toast(friendlyError(error), { type: 'error' });
    } finally {
      els.clearCacheBtn.disabled = false;
      els.clearCacheBtn.textContent = '清空缓存';
    }
  }

  /* ——— Recents / showcase ——— */

  function addRecent(folderPath, label) {
    const normalized = folderPath.toLowerCase();
    state.recents = state.recents.filter((item) => item.path.toLowerCase() !== normalized);
    state.recents.unshift({ path: folderPath, label: label || U.basename(folderPath), ts: Date.now() });
    state.recents = state.recents.slice(0, 6);
    saveRecents();
    renderRecents();
  }

  function stepVideoFromMini(delta) {
    if (!miniPlayer || !miniPlayer.isOpen()) return;
    if (!delta) return;
    const videoFiles = state.files.filter((f) => U.isVideoFile(f));
    if (!videoFiles.length) return;
    const active = miniPlayer.getActiveFile();
    const curIdx = active ? videoFiles.findIndex((f) => U.samePath(f.path, active.path)) : -1;
    let nextIdx = curIdx + (delta > 0 ? 1 : -1);
    if (nextIdx < 0) nextIdx = videoFiles.length - 1;
    else if (nextIdx >= videoFiles.length) nextIdx = 0;
    const nextFile = videoFiles[nextIdx];
    if (!nextFile) return;
    let fIdx = -1;
    if (state.mediaTrack === 'video') {
      fIdx = state.filtered.findIndex((f) => U.samePath(f.path, nextFile.path));
      if (fIdx >= 0) {
        state.index = fIdx;
        state.currentPath = nextFile.path;
      }
    }
    miniPlayer.popOut(nextFile, { autoplay: true, force: true });
    if (viewer && state.mode === 'viewer' && state.mediaTrack === 'video') {
      if (fIdx >= 0) {
        viewer.syncIndex(fIdx);
        viewer.currentFile = nextFile;
        viewer.updateHeader(nextFile, null);
        viewer.updateBadges(nextFile, null);
        ensureRailIndexVisible(fIdx);
      }
      viewer.syncVideoStagePresentation(nextFile);
      updateTitlebarTitle();
      updateDocumentTitle();
    }
  }

  async function renderHomeExplorer() {
    if (!els.homePinnedGrid || !els.homeDrivesGrid) return;
    const pinned = browser && typeof browser.getPinned === 'function' ? browser.getPinned() : [];

    if (els.homeSidebarPinned) {
      els.homeSidebarPinned.replaceChildren();
      if (!pinned.length) {
        const empty = U.createEl('div', 'home-nav-empty', '点击右上角添加常用文件夹');
        els.homeSidebarPinned.appendChild(empty);
      } else {
        for (const item of pinned) {
          const btn = U.createEl('button', 'home-nav-item');
          btn.type = 'button';
          btn.title = item.path;
          btn.innerHTML = `${U.icon('folder')}<span>${U.escapeHtml(item.name || U.basename(item.path))}</span>`;
          btn.addEventListener('click', () => openLocalBrowser(item.path));
          els.homeSidebarPinned.appendChild(btn);
        }
      }
    }

    els.homePinnedGrid.replaceChildren();
    for (const item of pinned) {
      const card = document.createElement('div');
      card.className = 'home-card';
      card.tabIndex = 0;
      card.title = `${item.path}
双击进入目录`;
      card.innerHTML = `
        <span class="home-card-icon">${U.icon('folder')}</span>
        <span class="home-card-meta">
          <b>${U.escapeHtml(item.name || U.basename(item.path))}</b>
          <small>${U.escapeHtml(item.path)}</small>
        </span>
      `;
      const unpinBtn = document.createElement('button');
      unpinBtn.type = 'button';
      unpinBtn.className = 'home-card-action';
      unpinBtn.title = '移出常用位置';
      unpinBtn.innerHTML = U.icon('x');
      unpinBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (browser) browser.togglePin(item.path, item.name);
      });
      card.appendChild(unpinBtn);
      card.addEventListener('dblclick', () => openLocalBrowser(item.path));
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') openLocalBrowser(item.path);
      });
      els.homePinnedGrid.appendChild(card);
    }

    const addCard = document.createElement('button');
    addCard.type = 'button';
    addCard.className = 'home-card home-card-add';
    addCard.innerHTML = `<span class="home-card-icon">${U.icon('plus')}</span><span class="home-card-meta"><b>添加常用文件夹</b><small>支持本地磁盘或 NAS 共享目录</small></span>`;
    addCard.addEventListener('click', () => {
      if (browser) browser.addCustomPin().catch(() => {});
    });
    els.homePinnedGrid.appendChild(addCard);

    try {
      const roots = await honey.listRoots();
      const drives = roots && Array.isArray(roots.drives) ? roots.drives : [];
      els.homeDrivesGrid.replaceChildren();
      if (els.homeSidebarDrives) els.homeSidebarDrives.replaceChildren();
      for (const drv of drives) {
        const card = document.createElement('div');
        card.className = 'home-drive-card';
        card.tabIndex = 0;
        card.title = `${drv.path}
双击浏览此磁盘`;
        card.innerHTML = `
          <span class="home-drive-icon">${U.icon('hard-drive')}</span>
          <span class="home-card-meta">
            <b>${U.escapeHtml(drv.name || drv.path)}</b>
            <small>${U.escapeHtml(drv.path)}</small>
          </span>
        `;
        card.addEventListener('dblclick', () => openLocalBrowser(drv.path));
        card.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') openLocalBrowser(drv.path);
        });
        els.homeDrivesGrid.appendChild(card);

        if (els.homeSidebarDrives) {
          const sBtn = U.createEl('button', 'home-nav-item');
          sBtn.type = 'button';
          sBtn.title = drv.path;
          sBtn.innerHTML = `${U.icon('hard-drive')}<span>${U.escapeHtml(drv.name || drv.path)}</span>`;
          sBtn.addEventListener('click', () => openLocalBrowser(drv.path));
          els.homeSidebarDrives.appendChild(sBtn);
        }
      }
    } catch {
      // ignore if roots unavailable
    }
  }

  function renderRecents() {
    els.recentsSection.hidden = !state.recents.length;
    els.recentsList.replaceChildren();
    if (!state.recents.length) return;

    for (const item of state.recents) {
      const wrapper = document.createElement('div');
      wrapper.className = 'recent-item';
      wrapper.title = item.path;
      wrapper.tabIndex = 0;
      wrapper.setAttribute('role', 'button');
      wrapper.setAttribute('aria-label', `打开 ${item.label}`);
      const icon = U.createEl('span', 'recent-icon');
      icon.innerHTML = U.icon('folder');
      const text = U.createEl('span', 'recent-text');
      text.appendChild(U.createEl('b', '', item.label));
      text.appendChild(U.createEl('small', '', item.path));
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'recent-remove';
      remove.title = '从最近打开中移除';
      remove.setAttribute('aria-label', `移除 ${item.label}`);
      remove.innerHTML = U.icon('x');
      remove.addEventListener('click', (event) => {
        event.stopPropagation();
        state.recents = state.recents.filter((recent) => recent.path !== item.path);
        saveRecents();
        renderRecents();
      });
      wrapper.append(icon, text, remove);
      wrapper.addEventListener('click', () => {
        loadFolder(item.path, { label: item.label, addRecent: true });
      });
      wrapper.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          loadFolder(item.path, { label: item.label, addRecent: true });
        }
      });
      els.recentsList.appendChild(wrapper);
    }
  }

  async function loadDemo() {
    if (!state.demoDir) {
      toast('演示图库不可用', { type: 'error' });
      return false;
    }
    return loadFolder(state.demoDir, { label: '演示图库', addRecent: false });
  }

  /* ——— UI events ——— */

  function bindUi() {
    els.openFolderBtn.addEventListener('click', openFolderDialog);
    els.welcomeOpenFolder.addEventListener('click', openFolderDialog);
    els.openFilesBtn.addEventListener('click', openFilesDialog);
    els.welcomeOpenFiles.addEventListener('click', openFilesDialog);
    if (els.welcomeBrowseBtn) {
      els.welcomeBrowseBtn.addEventListener('click', () => openLocalBrowser());
    }
    if (els.quickThemeBtn) {
      els.quickThemeBtn.addEventListener('click', () => {
        closeTitleMenu();
        setTheme(resolvedTheme() === 'dark' ? 'light' : 'dark');
      });
    }
    els.welcomeDemoBtn.addEventListener('click', () => loadDemo());
    els.folderTreeBtn.addEventListener('click', () => toggleFolderPanel());
    els.folderPanelClose.addEventListener('click', () => toggleFolderPanel(false));
    if (els.dockTrack) {
      els.dockTrack.addEventListener('pointerdown', (event) => {
        try { els.dockTrack.setPointerCapture(event.pointerId); } catch { /* 合成事件可能没有有效指针 */ }
        seekDockTrack(event);
      });
      els.dockTrack.addEventListener('pointermove', (event) => {
        if (els.dockTrack.hasPointerCapture(event.pointerId)) seekDockTrack(event);
      });
    }
    if (els.fullscreenBtn) els.fullscreenBtn.addEventListener('click', toggleFullscreen);
    els.immersiveExitBtn.addEventListener('click', exitFullscreen);
    els.folderTree.addEventListener('click', (event) => {
      const more = event.target.closest('.folder-more');
      if (more) {
        const key = folderKey(more.dataset.path);
        const limit = state.folderLimits.get(key) || FOLDER_ROW_BATCH;
        state.folderLimits.set(key, limit + FOLDER_ROW_BATCH);
        renderFolderTree();
        return;
      }
      const caret = event.target.closest('.folder-caret');
      if (caret && caret.dataset.path) {
        toggleFolderExpanded(caret.dataset.path);
        return;
      }
      const label = event.target.closest('.folder-label');
      if (!label) return;
      if (state.mediaTrack !== 'image') setMediaTrack('image', { force: true });
      if (label.dataset.all === 'true') selectFolderScope(null);
      else if (label.dataset.path) selectFolderScope(label.dataset.path);
    });

    if (els.folderTreeVideos) {
      els.folderTreeVideos.addEventListener('click', (event) => {
        const more = event.target.closest('.folder-more');
        if (more) {
          const key = folderKey(more.dataset.path);
          const limit = state.folderLimits.get(key) || FOLDER_ROW_BATCH;
          state.folderLimits.set(key, limit + FOLDER_ROW_BATCH);
          renderFolderTree();
          return;
        }
        const caret = event.target.closest('.folder-caret');
        if (caret && caret.dataset.path) {
          toggleFolderExpanded(caret.dataset.path);
          return;
        }
        const label = event.target.closest('.folder-label');
        if (!label) return;
        if (state.mediaTrack !== 'video') setMediaTrack('video', { force: true });
        if (label.dataset.all === 'true') selectFolderScope(null);
        else if (label.dataset.path) selectFolderScope(label.dataset.path);
      });
    }

    if (els.folderPanelBackdrop) {
      els.folderPanelBackdrop.addEventListener('click', () => toggleFolderPanel(false));
    }

    if (els.trackSwitch) {
      els.trackSwitch.addEventListener('click', (event) => {
        const btn = event.target.closest('button[data-track]');
        if (!btn) return;
        setMediaTrack(btn.dataset.track);
      });
    }
    els.folderRecursiveToggle.addEventListener('click', () => setRecursive(!state.recursive));
    els.settingsBtn.addEventListener('click', openSettings);
    els.shortcutsMenuBtn.addEventListener('click', () => {
      openShortcuts();
    });
    els.shortcutsBtn.addEventListener('click', openShortcuts);
    els.railHandle.addEventListener('click', () => toggleCompactRail(true));
    if (els.brandHomeBtn) {
      const goHome = () => {
        if (!state.libraryOpen) return;
        closeTopLayers();
        if (viewer) {
          viewer.stopSlideshow();
          viewer.closeLiveIfOpen();
        }
        if (miniPlayer) miniPlayer.pauseIfOnStage();
        if (feed && typeof feed.deactivate === 'function') feed.deactivate();
        else if (feed) feed.setEnabled(false);
        showWelcome();
      };
      els.brandHomeBtn.addEventListener('click', goHome);
      els.brandHomeBtn.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          goHome();
        }
      });
    }
    if (els.backToBrowserBtn) {
      els.backToBrowserBtn.addEventListener('click', () => returnToOverview());
    }
    if (els.welcomeMenuBtn) {
      els.welcomeMenuBtn.addEventListener('click', () => {
        closeTitleMenu({ restoreFocus: false });
        returnHome();
      });
    }
    if (els.immersiveToolsBtn) {
      els.immersiveToolsBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        toggleToolsDrawer(els.immersiveToolsBtn);
      });
    }
    if (els.immersiveHomeBtn) {
      els.immersiveHomeBtn.addEventListener('click', () => returnToOverview());
    }
    if (els.toolsBtn) {
      els.toolsBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        toggleToolsDrawer(els.toolsBtn);
      });
    }
    if (els.toolsDrawer) {
      els.toolsDrawer.addEventListener('click', (event) => {
        const button = event.target.closest('[data-action]');
        if (!button || button.disabled) return;
        const action = button.dataset.action;
        if (action === 'feed-top') {
          event.stopPropagation();
          if (feed) feed.scrollToTop();
          closeToolsDrawer();
          return;
        }
        if (state.mode !== 'pager' || !pager) return;
        if (action === 'zoom-in') {
          event.stopPropagation();
          pager.zoomBy(1.18);
        } else if (action === 'zoom-out') {
          event.stopPropagation();
          pager.zoomBy(0.85);
        } else if (action === 'fit') {
          event.stopPropagation();
          pager.setZoomMode('fit');
        } else if (action === 'actual') {
          event.stopPropagation();
          pager.setZoomMode('actual');
        }
      }, true);
    }
    els.titleMenuBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      if (state.titleMenuOpen) closeTitleMenu();
      else openTitleMenu();
    });
    els.titleMenuBtn.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        openTitleMenu();
      }
    });
    els.titleMenu.addEventListener('keydown', (event) => {
      const items = titleMenuItems();
      if (!items.length) return;
      const focused = document.activeElement && document.activeElement.closest
        ? items.indexOf(document.activeElement.closest('.menu-item'))
        : -1;
      const focusAt = (index) => items[(index + items.length) % items.length].focus({ preventScroll: true });
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        focusAt(focused < 0 ? 0 : focused + 1);
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        focusAt(focused < 0 ? items.length - 1 : focused - 1);
      } else if (event.key === 'Home') {
        event.preventDefault();
        focusAt(0);
      } else if (event.key === 'End') {
        event.preventDefault();
        focusAt(items.length - 1);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeTitleMenu();
      }
    });
    els.feedClearSearch.addEventListener('click', clearSearch);
    els.emptyShowAllBtn.addEventListener('click', showAllImages);
    els.feedEmptyAllBtn.addEventListener('click', showAllImages);
    els.emptyIncludeBtn.addEventListener('click', () => setRecursive(true));
    els.feedEmptyIncludeBtn.addEventListener('click', () => setRecursive(true));
    els.emptyClearSearchBtn.addEventListener('click', clearSearch);
    els.scanCancelBtn.addEventListener('click', cancelActiveScan);
    els.pinBtn.addEventListener('click', () => togglePin());

    els.searchBtn.addEventListener('click', () => {
      if (!state.libraryOpen) return;
      if (state.searchOpen) setSearchOpen(false);
      else openSearch();
    });
    els.searchInput.addEventListener('input', onSearchInput);
    els.searchInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        flushSearch();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setSearchOpen(false, { clearFilter: true });
      }
    });
    els.searchClearBtn.addEventListener('click', clearSearch);

    qsa('#modeSwitch button, #immersiveModes button').forEach((button) => {
      button.addEventListener('click', (event) => {
        if (event.detail > 0) button.blur();
        setMode(button.dataset.mode);
      });
    });

    els.sortBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      if (els.sortPopover.hidden) openSortPopover(els.sortBtn);
      else closeSortPopover();
    });

    els.sortPopover.addEventListener('click', (event) => {
      const sortItem = event.target.closest('[data-sort]');
      if (sortItem) {
        const key = sortItem.dataset.sort;
        if (['name', 'date', 'size'].includes(key)) {
          state.sortKey = key;
          state.sortDir = key === 'name' ? 1 : -1;
          closeSortPopover();
          applySortChange();
        }
        return;
      }
      if (event.target.closest('[data-sortdir]')) {
        state.sortDir *= -1;
        closeSortPopover();
        applySortChange();
      }
    });

    els.settingsRecursiveToggle.addEventListener('click', () => setRecursive(!state.recursive));
    if (els.settingsAutoNextFolderToggle) {
      els.settingsAutoNextFolderToggle.addEventListener('click', () => setAutoNextFolder(!state.autoNextFolder));
    }
    if (els.settingsRtxVsrToggle) {
      els.settingsRtxVsrToggle.addEventListener('click', () => setRtxVsrPassthrough(!state.rtxVsrPassthrough));
    }
    qsa('[data-rtx-threshold]').forEach((button) => {
      button.addEventListener('click', () => setRtxThreshold(button.dataset.rtxThreshold));
    });
    if (els.settingsHdrPassthroughToggle) {
      els.settingsHdrPassthroughToggle.addEventListener('click', () => setHdrPassthrough(!state.hdrPassthrough));
    }
    if (els.settingsRtxHdrToggle) {
      els.settingsRtxHdrToggle.addEventListener('click', () => setRtxHdr(!state.rtxHdr));
    }
    els.folderRescanBtn.addEventListener('click', rescanCurrentFolder);
    els.folderExpandAll.addEventListener('click', expandAllFolders);
    els.folderCollapseAll.addEventListener('click', collapseAllFolders);

    els.infoCloseBtn.addEventListener('click', () => toggleInfo(false));

    els.contextMenu.addEventListener('click', (event) => {
      const item = event.target.closest('[data-action]');
      if (!item) return;
      const action = item.dataset.action;
      const file = state.menuFile || currentFile();
      closeContextMenu();
      if (!file) return;
      switch (action) {
        case 'open-viewer': {
          const index = state.filtered.findIndex((item) => item.path === file.path);
          if (state.mode !== 'viewer') openViewerAt(index >= 0 ? index : state.index);
          break;
        }
        case 'live':
          viewer.playLive();
          break;
        case 'video-mini':
          popOutVideoToMini(file);
          break;
        case 'video-box-zoom':
          if (miniPlayer && typeof miniPlayer.setBoxZoomMode === 'function') {
            miniPlayer.setBoxZoomMode(true);
            viewer.syncVideoControls();
          }
          break;
        case 'video-screenshot':
          runVideoScreenshot();
          break;
        case 'video-tracks':
          openVideoTrackMenu(document.getElementById('vcTracksBtn'));
          break;
        case 'open-system-player':
          if (honey && typeof honey.openFileExternal === 'function') {
            honey.openFileExternal(file.path).catch((err) => toast(friendlyError(err), { type: 'error' }));
          }
          break;
        case 'fit':
          viewer.setZoomMode('fit');
          break;
        case 'actual':
          viewer.setZoomMode('actual');
          break;
        case 'fit-width':
          viewer.setZoomMode('fit-width');
          break;
        case 'rotate-right':
          viewer.rotate(90);
          break;
        case 'rotate-left':
          viewer.rotate(-90);
          break;
        case 'flip-h':
          viewer.flipHorizontal();
          break;
        case 'copy-image':
          copyImage(file);
          break;
        case 'copy-path':
          honey.copyPath(file.path)
            .then(() => toast('路径已复制', { duration: 1500 }))
            .catch((error) => toast(friendlyError(error), { type: 'error' }));
          break;
        case 'show':
          revealFile(file);
          break;
        case 'rescan':
          rescanCurrentFolder();
          break;
        case 'info': {
          const index = state.filtered.findIndex((item) => item.path === file.path);
          if (state.mode !== 'viewer') openViewerAt(index >= 0 ? index : state.index);
          toggleInfo(true);
          break;
        }
        case 'fullscreen':
          toggleFullscreen();
          break;
        case 'pin':
          togglePin();
          break;
        case 'trash':
          requestTrash(file);
          break;
        default:
          break;
      }
    });

    els.contextMenu.addEventListener('keydown', (event) => {
      const items = visibleContextMenuItems();
      if (!items.length) return;
      const focused = document.activeElement && document.activeElement.closest
        ? document.activeElement.closest('.menu-item')
        : null;
      const current = items.indexOf(focused);
      const focusAt = (index) => items[(index + items.length) % items.length].focus({ preventScroll: true });
      switch (event.key) {
        case 'ArrowDown':
          event.preventDefault();
          event.stopPropagation();
          focusAt(current < 0 ? 0 : current + 1);
          break;
        case 'ArrowUp':
          event.preventDefault();
          event.stopPropagation();
          focusAt(current < 0 ? items.length - 1 : current - 1);
          break;
        case 'Home':
          event.preventDefault();
          event.stopPropagation();
          focusAt(0);
          break;
        case 'End':
          event.preventDefault();
          event.stopPropagation();
          focusAt(items.length - 1);
          break;
        case 'Enter':
        case ' ':
          if (focused) {
            event.preventDefault();
            event.stopPropagation();
            focused.click();
          }
          break;
        default:
          break;
      }
    });

    els.railScroll.addEventListener('scroll', () => {
      if (railTick) return;
      railTick = requestAnimationFrame(() => {
        railTick = null;
        renderRailWindow();
      });
    }, { passive: true });

    els.railWindow.addEventListener('click', (event) => {
      const item = event.target.closest('.rail-item');
      if (!item) return;
      selectIndex(Number(item.dataset.index), { source: 'rail' });
      if (usesDrawerRail()) setCompactRail(false);
    });

    els.workspace.addEventListener('contextmenu', (event) => {
      if (state.mode === 'feed') return;
      if (event.target.closest('.feed') || event.target.closest('.info-panel')) return;
    });

    els.themeOptions = qsa('[data-theme-option]');
    qsa('[data-theme-option]').forEach((button) => {
      button.addEventListener('click', () => setTheme(button.dataset.themeOption));
    });

    qsa('[data-palette-option]').forEach((button) => {
      button.addEventListener('click', () => setPalette(button.dataset.paletteOption));
    });

    qsa('[data-wheel-option]').forEach((button) => {
      button.addEventListener('click', () => {
        state.wheelMode = button.dataset.wheelOption === 'zoom' ? 'zoom' : 'nav';
        syncWheelModeControls();
        saveSettings();
      });
    });

    els.slideshowRange.addEventListener('input', () => {
      state.slideshowInterval = U.clamp(Number(els.slideshowRange.value) || 4, 2, 10);
      els.slideshowRangeOut.textContent = `${state.slideshowInterval} 秒`;
      saveSettings();
      if (viewer) viewer.restartSlideshowTimer();
    });

    els.uiZoomOut.addEventListener('click', () => stepUiZoom(-1));
    els.uiZoomIn.addEventListener('click', () => stepUiZoom(1));
    els.shellToggleBtn.addEventListener('click', toggleShellMenu);
    els.shellDefaultBtn.addEventListener('click', openDefaultAppSettings);

    els.clearCacheBtn.addEventListener('click', clearCache);
    els.confirmTrashBtn.addEventListener('click', confirmTrash);
    if (els.homeAddPinBtn) {
      els.homeAddPinBtn.addEventListener('click', () => {
        if (browser) browser.addCustomPin().catch(() => {});
      });
    }
    if (els.homeAddPinCardBtn) {
      els.homeAddPinCardBtn.addEventListener('click', () => {
        if (browser) browser.addCustomPin().catch(() => {});
      });
    }
    if (els.homePathForm && els.homePathInput) {
      els.homePathForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const raw = els.homePathInput.value.trim().replace(/^"+|"+$/g, '');
        if (!raw) return;
        openLocalBrowser(raw);
      });
    }
    renderHomeExplorer();

    els.clearRecentsBtn.addEventListener('click', () => {
      state.recents = [];
      saveRecents();
      renderRecents();
    });

    els.settingsModal.addEventListener('click', (event) => {
      if (event.target.closest('[data-close="settings"]')) closeModal('settings');
    });
    els.shortcutsModal.addEventListener('click', (event) => {
      if (event.target.closest('[data-close="shortcuts"]')) closeModal('shortcuts');
    });
    els.confirmModal.addEventListener('click', (event) => {
      if (event.target.closest('[data-close="confirm"]')) closeModal('confirm');
    });

    document.addEventListener('pointerdown', (event) => {
      if (!els.sortPopover.hidden
        && !els.sortPopover.contains(event.target)
        && !event.target.closest('#sortBtn')
        && !event.target.closest('#feedSortBtn')) {
        closeSortPopover();
      }
      if (!els.contextMenu.hidden && !els.contextMenu.contains(event.target)) {
        closeContextMenu();
      }
      if (state.titleMenuOpen
        && !els.titleMenu.contains(event.target)
        && !event.target.closest('#titleMenuBtn')) {
        closeTitleMenu();
      }
      if (state.toolsDrawerOpen
        && els.toolsDrawer
        && !els.toolsDrawer.contains(event.target)
        && !event.target.closest('#toolsBtn')
        && !event.target.closest('#immersiveToolsBtn')) {
        closeToolsDrawer();
      }
      if (state.compact && !els.folderPanel.hidden
        && !els.folderPanel.contains(event.target)
        && !event.target.closest('#folderTreeBtn')) {
        toggleFolderPanel(false);
      }
      if (usesDrawerRail() && state.compactRailOpen
        && !els.rail.contains(event.target)
        && !event.target.closest('#railHandle')) {
        setCompactRail(false);
      }
    });

    window.addEventListener('resize', U.rafThrottle(() => {
      closeSortPopover();
      closeContextMenu();
      closeVideoTrackMenu();
      updateCompactLayout();
      renderRailWindow(false);
    }));

    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('keyup', onKeyUp);
    document.addEventListener('keydown', resetIdleTimer);
    document.addEventListener('mousemove', onIdleMouseMove);
    document.addEventListener('pointerdown', resetIdleTimer);
    document.addEventListener('wheel', resetIdleTimer, { passive: true });
    document.addEventListener('touchstart', resetIdleTimer, { passive: true });

    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const onSystemThemeChange = () => {
      if (state.theme === 'system') applyTheme({ persist: false });
    };
    if (mediaQuery.addEventListener) mediaQuery.addEventListener('change', onSystemThemeChange);
    else mediaQuery.addListener(onSystemThemeChange);

    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    window.addEventListener('blur', () => {
      dragDepth = 0;
      els.dropOverlay.hidden = true;
      syncSurfaceOcclusion();
    });
  }

  /* ——— Drag & drop ——— */

  function onDragEnter(event) {
    if (!event.dataTransfer || !Array.from(event.dataTransfer.types || []).includes('Files')) return;
    event.preventDefault();
    dragDepth += 1;
    els.dropOverlay.hidden = false;
    syncSurfaceOcclusion();
  }

  function onDragOver(event) {
    if (!event.dataTransfer || !Array.from(event.dataTransfer.types || []).includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  }

  function onDragLeave(event) {
    if (!event.dataTransfer) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) {
      els.dropOverlay.hidden = true;
      syncSurfaceOcclusion();
    }
  }

  async function onDrop(event) {
    if (!event.dataTransfer) return;
    event.preventDefault();
    dragDepth = 0;
    els.dropOverlay.hidden = true;
    syncSurfaceOcclusion();
    const files = Array.from(event.dataTransfer.files || []);
    const paths = files.map((file) => honey.getPathForFile(file)).filter(Boolean);
    if (!paths.length) {
      toast('没有读取到可打开的文件', { type: 'error' });
      return;
    }
    if (paths.length === 1) {
      await openTargetPath(paths[0]);
      return;
    }
    await loadPaths(paths);
  }

  /* ——— Keyboard ——— */

  function onKeyDown(event) {
    resetIdleTimer();
    const target = event.target;
    const typing = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);

    if (event.key === 'Escape') {
      if (commandPalette && commandPalette.isOpen) {
        event.preventDefault();
        commandPalette.close();
        return;
      }
      if (videoTrackMenuEl && !videoTrackMenuEl.hidden) {
        event.preventDefault();
        closeVideoTrackMenu();
        return;
      }
      if (activeScan) {
        event.preventDefault();
        cancelActiveScan();
        return;
      }
      if (state.activeModal) {
        event.preventDefault();
        closeModal(state.activeModal);
        return;
      }
      if (!els.sortPopover.hidden || !els.contextMenu.hidden || state.titleMenuOpen || state.toolsDrawerOpen
        || (browser && browser.folderMenuEl && !browser.folderMenuEl.hidden)) {
        event.preventDefault();
        const restoreTools = state.toolsDrawerOpen;
        closeTopLayers();
        if (browser && typeof browser.closeFolderContextMenu === 'function') browser.closeFolderContextMenu();
        if (restoreTools && els.toolsBtn) els.toolsBtn.focus({ preventScroll: true });
        return;
      }
      if (state.searchOpen) {
        event.preventDefault();
        setSearchOpen(false, { clearFilter: true });
        return;
      }
      if (usesDrawerRail() && state.compactRailOpen) {
        event.preventDefault();
        setCompactRail(false);
        return;
      }
      if (state.compact && state.infoOpen && state.compactInfoOpen) {
        event.preventDefault();
        toggleInfo(false);
        return;
      }
      if (state.compact && !els.folderPanel.hidden) {
        event.preventDefault();
        toggleFolderPanel(false);
        return;
      }
      if (state.mode === 'viewer' && miniPlayer && typeof miniPlayer.getVideoZoomState === 'function') {
        const zs = miniPlayer.getVideoZoomState();
        if (zs && zs.boxZoomMode) {
          event.preventDefault();
          miniPlayer.setBoxZoomMode(false);
          viewer.syncVideoControls();
          return;
        }
      }
      if (state.mode === 'viewer' && viewer.isLiveOpen()) {
        event.preventDefault();
        viewer.closeLive();
        return;
      }
      if (document.body.classList.contains('fullscreen')) {
        event.preventDefault();
        exitFullscreen();
        return;
      }
      if (state.libraryOpen && state.mode === 'browser' && browser) {
        if (browser.handleKeyDown(event)) return;
        return;
      }
      if (state.libraryOpen && state.mode === 'viewer' && browser) {
        const targetFolder = state.folderPath || (currentFile() ? U.dirname(currentFile().path) : null);
        if (targetFolder) {
          event.preventDefault();
          setMode('browser');
          return;
        }
      }
      if (state.libraryOpen && state.mode !== 'viewer') {
        event.preventDefault();
        setMode('viewer');
        return;
      }
      return;
    }

    if (state.activeModal) {
      if (event.key === 'Tab') trapModalFocus(event);
      return;
    }
    if (!els.contextMenu.hidden || !els.sortPopover.hidden || state.toolsDrawerOpen || state.titleMenuOpen
      || (browser && browser.folderMenuEl && !browser.folderMenuEl.hidden)) {
      return;
    }
    if (typing) return;

    const command = event.ctrlKey || event.metaKey;
    if (command && !event.altKey) {
      const key = event.key.toLowerCase();
      if (key === 'o' && event.shiftKey) {
        event.preventDefault();
        openFilesDialog();
        return;
      }
      if (key === 'o') {
        event.preventDefault();
        openFolderDialog();
        return;
      }
      if (key === 'e' && event.shiftKey) {
        event.preventDefault();
        if (state.mode === 'browser' && browser) browser.toggleSidebar();
        else toggleFolderPanel();
        return;
      }
      if (key === 'l' && state.mode === 'browser' && browser) {
        event.preventDefault();
        browser.openPathEditor();
        return;
      }
      if (key === 'a' && state.mode === 'browser' && browser) {
        event.preventDefault();
        browser.selectAllImages();
        return;
      }
      if (key === 'k') {
        event.preventDefault();
        if (commandPalette) commandPalette.toggle();
        return;
      }
      if (key === 'f') {
        event.preventDefault();
        openSearch();
        return;
      }
      if (key === 'c') {
        const file = (state.mode === 'browser' && browser)
          ? browser.getPrimarySelectedFile()
          : currentFile();
        if (!file) return;
        event.preventDefault();
        if (event.shiftKey) {
          honey.copyPath(file.path)
            .then(() => toast('路径已复制', { duration: 1500 }))
            .catch((error) => toast(friendlyError(error), { type: 'error' }));
        } else {
          copyImage(file);
        }
        return;
      }
      if (key === 'enter') {
        const file = currentFile();
        if (!file) return;
        event.preventDefault();
        revealFile(file);
        return;
      }
      if (event.key === '=' || event.key === '+') {
        event.preventDefault();
        stepUiZoom(1);
        return;
      }
      if (event.key === '-') {
        event.preventDefault();
        stepUiZoom(-1);
        return;
      }
      if (event.key === '0') {
        event.preventDefault();
        setUiZoom(1);
        return;
      }
      if (event.key === ',') {
        event.preventDefault();
        openSettings();
        return;
      }
    }

    if (event.altKey && !event.ctrlKey && !event.metaKey && event.key === 'Enter') {
      event.preventDefault();
      toggleFullscreen();
      return;
    }
    if (event.altKey && !event.ctrlKey && !event.metaKey && state.mode === 'browser' && browser) {
      if (browser.handleKeyDown(event)) return;
    }
    if (event.altKey || event.metaKey) return;

    if (state.mode === 'viewer' && viewer.isLiveOpen()) return;

    if (event.key === '?' || (event.key === '/' && event.shiftKey)) {
      event.preventDefault();
      openShortcuts();
      return;
    }

    if (event.key === 'F11') {
      event.preventDefault();
      toggleFullscreen();
      return;
    }

    if (!state.libraryOpen) return;
    if (state.activeModal) return;

    if (event.key === 'Tab') {
      const active = document.activeElement;
      const onControl = active && active !== document.body && active.closest
        && active.closest('button, a, input, select, textarea, [tabindex]:not([tabindex="-1"])');
      if (!onControl) {
        event.preventDefault();
        const modes = ['viewer', 'feed', 'pager'];
        const current = modes.indexOf(state.mode);
        const step = event.shiftKey ? -1 : 1;
        setMode(modes[(current + step + modes.length) % modes.length]);
        return;
      }
    }

    if (state.mode === 'browser') {
      if (browser && browser.handleKeyDown(event)) return;
      if ((event.key === 'f' || event.key === 'F') && !event.ctrlKey) {
        event.preventDefault();
        toggleFullscreen();
      }
      return;
    }

    if (state.mode === 'pager') {
      const active = document.activeElement;
      const onControl = active && active !== document.body && active.closest
        && active.closest('button, a, input, select, textarea, [tabindex]:not([tabindex="-1"])');
      if (onControl && (event.key === ' ' || event.key === 'Enter')) return;
      switch (event.key) {
        case 'ArrowLeft':
          event.preventDefault();
          pager.arrow('left');
          break;
        case 'ArrowRight':
          event.preventDefault();
          pager.arrow('right');
          break;
        case 'ArrowUp':
        case 'PageUp':
        case 'Backspace':
        case 'k':
        case 'K':
          event.preventDefault();
          pager.prev();
          break;
        case 'ArrowDown':
        case 'PageDown':
        case ' ':
        case 'j':
        case 'J':
          event.preventDefault();
          pager.next();
          break;
        case 'Home':
          event.preventDefault();
          pager.goto(0);
          break;
        case 'End':
          event.preventDefault();
          pager.goto(state.filtered.length - 1);
          break;
        case '[':
          event.preventDefault();
          navigateFolder(-1);
          break;
        case ']':
          event.preventDefault();
          navigateFolder(1);
          break;
        case 'p':
        case 'P':
          event.preventDefault();
          pager.toggleLayout();
          break;
        case 'c':
        case 'C':
          event.preventDefault();
          pager.toggleCoverSingle();
          break;
        case 'd':
        case 'D':
          event.preventDefault();
          pager.toggleDirection();
          break;
        case '+':
        case '=':
          event.preventDefault();
          pager.zoomBy(1.18);
          break;
        case '-':
          event.preventDefault();
          pager.zoomBy(0.85);
          break;
        case '0':
          event.preventDefault();
          pager.setZoomMode('fit');
          break;
        case '1':
          event.preventDefault();
          pager.setZoomMode('actual');
          break;
        case 'f':
        case 'F':
          event.preventDefault();
          toggleFullscreen();
          break;
        case 'i':
        case 'I':
          event.preventDefault();
          openViewerAt(state.index);
          toggleInfo(true);
          break;
        case 'Enter':
          event.preventDefault();
          openViewerAt(state.index);
          break;
        case 'Delete':
          event.preventDefault();
          requestTrash(currentFile());
          break;
        default:
          break;
      }
      return;
    }

    if (state.mode === 'viewer') {
      const active = document.activeElement;
      const onControl = active && active !== document.body && active.closest
        && active.closest('button, a, input, select, textarea, [tabindex]:not([tabindex="-1"])');
      if (onControl && (event.key === ' ' || event.key === 'Enter')) return;
      const isVidActive = Boolean(viewer && viewer.isStageVideoActive && viewer.isStageVideoActive());
      switch (event.key) {
        case 'ArrowLeft':
          event.preventDefault();
          if (isVidActive && !event.altKey) {
            miniPlayer.seekRelative(event.shiftKey ? -30 : -5);
          } else {
            stepImage(-1, { source: 'keyboard' });
          }
          break;
        case 'ArrowRight':
          event.preventDefault();
          if (isVidActive && !event.altKey) {
            miniPlayer.seekRelative(event.shiftKey ? 30 : 5);
          } else {
            stepImage(1, { source: 'keyboard' });
          }
          break;
        case 'ArrowUp':
          event.preventDefault();
          if (isVidActive) miniPlayer.adjustVolume(0.05);
          else stepImage(-1, { source: 'keyboard' });
          break;
        case 'ArrowDown':
          event.preventDefault();
          if (isVidActive) miniPlayer.adjustVolume(-0.05);
          else stepImage(1, { source: 'keyboard' });
          break;
        case '.':
        case '>':
          if (isVidActive) {
            event.preventDefault();
            miniPlayer.frameStep(1);
          }
          break;
        case ',':
        case '<':
          if (isVidActive) {
            event.preventDefault();
            miniPlayer.frameStep(-1);
          }
          break;
        case 'PageUp':
        case 'Backspace':
          event.preventDefault();
          if (event.ctrlKey) jumpImages(-10);
          else stepImage(-1, { source: 'keyboard' });
          break;
        case 'PageDown':
          event.preventDefault();
          if (event.ctrlKey) jumpImages(10);
          else stepImage(1, { source: 'keyboard' });
          break;
        case '[':
          event.preventDefault();
          navigateFolder(-1);
          break;
        case ']':
          event.preventDefault();
          navigateFolder(1);
          break;
        case 'Home':
          event.preventDefault();
          selectIndex(0, { source: 'keyboard' });
          break;
        case 'End':
          event.preventDefault();
          selectIndex(state.filtered.length - 1, { source: 'keyboard' });
          break;
        case '+':
        case '=':
          event.preventDefault();
          viewer.zoomBy(1.25);
          break;
        case '-':
          event.preventDefault();
          viewer.zoomBy(1 / 1.25);
          break;
        case '0':
          event.preventDefault();
          if (isVidActive && miniPlayer && typeof miniPlayer.resetVideoZoom === 'function') {
            miniPlayer.resetVideoZoom(false);
            viewer.syncVideoControls();
          } else {
            viewer.setZoomMode('fit');
          }
          break;
        case 'z':
        case 'Z':
          if (isVidActive && miniPlayer && typeof miniPlayer.toggleBoxZoomMode === 'function') {
            event.preventDefault();
            miniPlayer.toggleBoxZoomMode();
            viewer.syncVideoControls();
          }
          break;
        case '1':
          event.preventDefault();
          viewer.setZoomMode('actual');
          break;
        case '2':
          event.preventDefault();
          viewer.setZoomMode('fit-width');
          break;
        case 'r':
        case 'R':
          event.preventDefault();
          viewer.rotate(event.shiftKey ? -90 : 90);
          break;
        case 'h':
        case 'H':
          event.preventDefault();
          viewer.flipHorizontal();
          break;
        case 'v':
        case 'V':
          event.preventDefault();
          viewer.flipVertical();
          break;
        case 'k':
        case 'K':
          if (!isVidActive) {
            event.preventDefault();
            viewer.toggleZoomLock();
          }
          break;
        case 'b':
        case 'B':
          if (isVidActive && miniPlayer) {
            event.preventDefault();
            miniPlayer.toggleAbLoop();
          }
          break;
        case 's':
        case 'S':
          event.preventDefault();
          if (isVidActive && event.shiftKey) {
            runVideoScreenshot();
          } else if (!isVidActive) {
            viewer.toggleSlideshow();
          }
          break;
        case ' ':
          event.preventDefault();
          if (isVidActive) {
            if (!event.repeat && !spaceHoldTimer) {
              spaceTempFast = false;
              spaceHoldTimer = setTimeout(() => {
                spaceHoldTimer = null;
                spaceTempFast = true;
                if (miniPlayer) miniPlayer.setTempSpeed(true);
              }, 260);
            }
          } else {
            viewer.toggleSlideshow();
          }
          break;
        case 'm':
        case 'M':
          if (isVidActive) {
            event.preventDefault();
            viewer.toggleStageVideoMute();
          }
          break;
        case 'i':
        case 'I':
          event.preventDefault();
          toggleInfo();
          break;
        case 'l':
        case 'L':
          event.preventDefault();
          if (isVidActive && miniPlayer) {
            miniPlayer.cycleLoopMode();
            viewer.syncVideoControls();
          } else {
            viewer.playLive();
          }
          break;
        case 'f':
        case 'F':
          event.preventDefault();
          toggleFullscreen();
          break;
        case 'Delete':
          event.preventDefault();
          requestTrash(currentFile());
          break;
        default:
          break;
      }
      return;
    }

    const feedActive = document.activeElement;
    const feedOnControl = feedActive && feedActive !== document.body && feedActive.closest
      && feedActive.closest('button, a, input, select, textarea, [tabindex]:not([tabindex="-1"])');
    if (feedOnControl && (event.key === ' ' || event.key === 'Enter')) return;

    switch (event.key) {
      case 'j':
      case 'J':
        event.preventDefault();
        feed.move(1);
        break;
      case 'k':
      case 'K':
        event.preventDefault();
        feed.move(-1);
        break;
      case 'ArrowDown':
      case 'PageDown':
        event.preventDefault();
        if (event.ctrlKey && event.key === 'PageDown') {
          feed.scrollToIndex(feed.activeIndex + 10, true);
        } else if (state.mediaTrack === 'video') {
          feed.move(1);
        } else if (feed.isAtBottom() && feed.requestBoundary(1)) {
          // The next folder was opened by the boundary callback.
        } else {
          els.feedScroll.scrollBy({ top: Math.round(window.innerHeight * 0.82), behavior: 'smooth' });
        }
        break;
      case ' ':
        event.preventDefault();
        if (state.mediaTrack === 'video') {
          feed.toggleActiveVideoPlay();
        } else if (feed.isAtBottom() && feed.requestBoundary(1)) {
          // The next folder was opened by the boundary callback.
        } else {
          els.feedScroll.scrollBy({ top: Math.round(window.innerHeight * 0.82), behavior: 'smooth' });
        }
        break;
      case 'm':
      case 'M':
        if (state.mediaTrack === 'video') {
          event.preventDefault();
          feed.toggleFeedMute();
        }
        break;
      case 'ArrowUp':
      case 'PageUp':
        event.preventDefault();
        if (event.ctrlKey) {
          feed.scrollToIndex(feed.activeIndex - 10, true);
        } else if (state.mediaTrack === 'video') {
          feed.move(-1);
        } else if (feed.isAtTop() && feed.requestBoundary(-1)) {
          // The previous folder was opened by the boundary callback.
        } else {
          els.feedScroll.scrollBy({ top: -Math.round(window.innerHeight * 0.82), behavior: 'smooth' });
        }
        break;
      case 'Enter':
        event.preventDefault();
        feed.openActive();
        break;
      case 'Home':
        event.preventDefault();
        feed.scrollToTop();
        break;
      case 'End':
        event.preventDefault();
        feed.scrollToIndex(state.filtered.length - 1);
        break;
      case 'Backspace':
        event.preventDefault();
        feed.move(-1);
        break;
      case '[':
        event.preventDefault();
        navigateFolder(-1);
        break;
      case ']':
        event.preventDefault();
        navigateFolder(1);
        break;
      case 'i':
      case 'I':
        event.preventDefault();
        openViewerAt(state.index);
        toggleInfo(true);
        break;
      case 'f':
      case 'F':
        event.preventDefault();
        toggleFullscreen();
        break;
      case 'Delete':
        event.preventDefault();
        requestTrash(currentFile());
        break;
      default:
        break;
    }
  }

  /* ——— Toasts / helpers ——— */

  function friendlyError(error) {
    if (!error) return '发生了一个未知错误';
    let message = error.message || String(error);
    message = message.replace(/^Error invoking remote method '[^']+':\s*/, '');
    return message;
  }

  function toast(message, options = {}) {
    if (!message) return;
    const node = U.createEl('div', `toast${options.type ? ` ${options.type}` : ''}`);
    node.textContent = message;
    els.toastHost.appendChild(node);
    while (els.toastHost.children.length > 3) els.toastHost.firstElementChild.remove();
    const duration = options.duration || 2600;
    setTimeout(() => {
      node.classList.add('out');
      setTimeout(() => node.remove(), 240);
    }, duration);
  }

  /* ——— E2E hooks ——— */

  function setupTestApi() {
    if (!state.e2e) return;
    window.__honeyTest = {
      loadDemo: () => loadDemo(),
      openTarget: (target) => openTargetPath(target),
      loadFolder: (folder, options = {}) => loadFolder(folder, {
        label: U.basename(folder),
        addRecent: false,
        scanOptions: options
      }),
      selectFolder: (folderPath) => {
        selectFolderScope(folderPath);
        return true;
      },
      toggleFolderPanel: (value) => {
        toggleFolderPanel(typeof value === 'boolean' ? value : undefined);
        return true;
      },
      setRecursive: (value) => {
        setRecursive(Boolean(value));
        return true;
      },
      openIndex: (index) => {
        if (!state.libraryOpen) return false;
        openViewerAt(U.clamp(Number(index) || 0, 0, state.filtered.length - 1));
        return true;
      },
      openByName: (name) => {
        const index = state.filtered.findIndex((file) => file.name === name);
        if (index < 0) return false;
        openViewerAt(index);
        return true;
      },
      openLocalBrowser: (folder) => openLocalBrowser(folder),
      setMode: (mode) => {
        setMode(mode);
        return true;
      },
      scrollFeed: (top) => {
        els.feedScroll.scrollTo({ top: Number(top) || 0, behavior: 'auto' });
        return true;
      },
      toggleInfo: (value) => {
        toggleInfo(typeof value === 'boolean' ? value : undefined);
        return true;
      },
      setTheme: (theme) => {
        setTheme(theme);
        return true;
      },
      setPalette: (palette) => {
        setPalette(palette, { silent: true });
        return true;
      },
      setZoomTo: (value) => {
        viewer.setZoomMode(Number(value) >= 1 ? 'actual' : 'fit');
        return true;
      },
      setUiZoom: (value) => {
        setUiZoom(Number(value) || 1, { silent: true });
        return true;
      },
      cacheStats: () => honey.cacheStats(),
      feedJumpTest: (count = 3000) => {
        const sample = state.files.find((file) => file.kind !== 'heic') || state.files[0];
        if (!sample) return Promise.resolve(null);
        const total = U.clamp(Number(count) || 3000, 1, 12000);
        const files = Array.from({ length: total }, (_, index) => ({
          ...sample,
          name: `jump-${String(index).padStart(5, '0')}.jpg`,
          ext: 'jpg',
          kind: 'image'
        }));
        setMode('feed');
        feed.setData(files, { folderLabel: 'jump test', sortLabel: '名称 A → Z', searchTerm: '' });
        feed.show(total - 1);
        return new Promise((resolve) => {
          setTimeout(() => {
            const targetCard = feed.cards[total - 1];
            const view = els.feedScroll.getBoundingClientRect();
            const targetRect = targetCard ? targetCard.getBoundingClientRect() : null;
            resolve({
              rendered: feed.rendered,
              cards: feed.cards.length,
              active: feed.activeIndex,
              scrollTop: Math.round(els.feedScroll.scrollTop),
              targetVisible: Boolean(targetRect && targetRect.bottom > view.top && targetRect.top < view.bottom)
            });
          }, 900);
        });
      },
      getBrowserState: () => (browser ? browser.getStateSummary() : null),
      setBrowserView: (view) => { if (browser) browser.setViewMode(view); },
      setBrowserSort: (key, dir) => { if (browser) browser.setSort(key, dir); },
      browserBack: () => (browser ? browser.goBack() : false),
      browserForward: () => (browser ? browser.goForward() : false),
      openSettings: () => {
        openSettings();
        return true;
      },
      closeModal: () => {
        if (state.activeModal) closeModal(state.activeModal);
        return true;
      },
      forceIdleForTest: (idle) => {
        document.body.classList.toggle('is-idle', Boolean(idle));
        return document.body.classList.contains('is-idle');
      },
      returnHome: () => returnHome(),
      getState: () => ({
        mode: state.mode,
        index: state.index,
        total: state.filtered.length,
        libraryOpen: state.libraryOpen,
        folderFilter: state.folderFilter,
        scopeLabel: currentScopeLabel(),
        folderPanelOpen: !els.folderPanel.hidden,
        folderPanelConfigured: state.folderPanelOpen,
        folderRows: els.folderTree.querySelectorAll('.folder-row').length,
        folderNames: [...state.folderNodeMap.values()].map((node) => node.name),
        compact: state.compact,
        infoOpen: state.infoOpen,
        infoVisible: els.workspace.classList.contains('info-open'),
        activeModal: state.activeModal,
        files: state.filtered.map((file) => file.name)
      })
    };
  }
})();
