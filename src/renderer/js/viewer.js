'use strict';

(function () {
  const HV = window.HV = window.HV || {};
  const U = HV.utils;
  const { qs } = U;

  const THUMB_FALLBACK_MS = 60;
  const RAPID_SWITCH_MS = 320;

  function normalizeOrientation(value) {
    if (typeof value === 'string') {
      const text = value.toLowerCase();
      if (text.includes('90 cw')) return 6;
      if (text.includes('90 ccw') || text.includes('270 cw')) return 8;
      if (text.includes('180')) return 3;
      if (text.includes('mirror horizontal')) return 2;
      if (text.includes('mirror vertical')) return 4;
      if (text.includes('transpose')) return 5;
      if (text.includes('transverse')) return 7;
    }
    const number = Number(value);
    if (!Number.isFinite(number) || number < 1 || number > 8) return 1;
    return Math.round(number);
  }

  class Viewer {
    constructor(options) {
      this.root = options.root;
      this.honey = options.honey;
      this.miniPlayer = options.miniPlayer || null;
      this.callbacks = options.callbacks || {};
      this.getSlideInterval = options.getSlideInterval || (() => 4);
      this.getWheelMode = options.getWheelMode || (() => 'nav');

      this.stage = qs('#stage', this.root);
      this.stageGlow = qs('#stageGlow', this.root);
      this.imageBox = qs('#imageBox', this.root);
      this.activeImg = qs('#viewerImage', this.root);
      this.bufferImg = qs('#viewerImageBuffer', this.root);
      this.image = this.activeImg;
      this.loadingEl = qs('#viewerLoading', this.root);
      this.loadingTitle = qs('#viewerLoadingTitle', this.root);
      this.loadingText = qs('#viewerLoadingText', this.root);
      this.errorEl = qs('#viewerError', this.root);
      this.errorText = qs('#viewerErrorText', this.root);
      this.emptyEl = qs('#stageEmpty', this.root);
      this.retryBtn = qs('#retryImageBtn', this.root);

      // Main-stage video player elements
      this.videoStage = qs('#viewerVideoStage', this.root);
      this.videoSlot = qs('#viewerVideoSlot', this.root);
      this.videoParked = qs('#viewerVideoParked', this.root);
      this.videoParkedName = qs('#viewerVideoParkedName', this.root);
      this.videoReturnBtn = qs('#viewerVideoReturnBtn', this.root);
      this.videoError = qs('#viewerVideoError', this.root);
      this.videoErrorText = qs('#viewerVideoErrorText', this.root);
      this.videoSystemBtn = qs('#viewerVideoSystemBtn', this.root);
      this.videoRetryBtn = qs('#viewerVideoRetryBtn', this.root);
      this.videoControls = qs('#viewerVideoControls', this.root);
      this.vcPlayBtn = qs('#vcPlayBtn', this.root);
      this.vcTime = qs('#vcTime', this.root);
      this.vcSeek = qs('#vcSeek', this.root);
      this.vcMuteBtn = qs('#vcMuteBtn', this.root);
      this.vcVolume = qs('#vcVolume', this.root);
      this.vcRateBtn = qs('#vcRateBtn', this.root);
      this.vcLoopBtn = qs('#vcLoopBtn', this.root);
      this.vcTracksBtn = qs('#vcTracksBtn', this.root);
      this.vcShotBtn = qs('#vcShotBtn', this.root);
      this.vcBoxZoomBtn = qs('#vcBoxZoomBtn', this.root);
      this.vcZoomResetBtn = qs('#vcZoomResetBtn', this.root);
      this.videoBoxZoomOverlay = qs('#videoBoxZoomOverlay', this.root);
      this.videoBoxZoomRect = qs('#videoBoxZoomRect', this.root);
      this.videoBoxDrag = null;
      this.videoPanDrag = null;
      this.vcRtxBtn = qs('#vcRtxBtn', this.root);
      this.vcHdrBtn = qs('#vcHdrBtn', this.root);
      this.vcResBadge = qs('#vcResBadge', this.root);
      this.vcMiniBtn = qs('#vcMiniBtn', this.root);
      this.rtxVsrEnabled = true;
      this.preloadCache = new Map();
      this.sourceUrlCache = new Map();
      this.vcPipBtn = qs('#vcPipBtn', this.root);
      this.vcFullscreenBtn = qs('#vcFullscreenBtn', this.root);
      this.videoSeeking = false;
      this.seekRaf = 0;
      this.volRaf = 0;
      this.dragRaf = 0;
      this.pendingDragPoint = null;
      this.cachedStageRect = null;

      this.fileIndex = qs('#fileIndex', this.root);
      this.fileName = qs('#fileName', this.root);
      this.fileSub = qs('#fileSub', this.root);
      this.badges = qs('#fileBadges', this.root);

      this.stagePrevBtn = qs('#stagePrevBtn', this.root);
      this.stageNextBtn = qs('#stageNextBtn', this.root);
      // 工具栏在 workspace 层跨模式常驻，不从 viewer 内部查找
      this.toolbar = qs('#viewerToolbar');
      this.zoomLabel = qs('#zoomLabel');
      this.fitBtn = qs('#fitBtn');
      this.actualBtn = qs('#actualBtn');
      this.slideshowBtn = qs('#slideshowBtn');
      this.infoBtn = qs('#infoBtn');
      this.moreBtn = qs('#moreBtn');
      this.slideshowProgress = qs('#slideshowProgress');
      this.viewerCount = qs('#viewerCount');
      this.viewerFormat = qs('#viewerFormat');

      this.liveLayer = qs('#liveOverlay', this.root);
      this.livePlayer = qs('#livePlayer', this.root);
      this.liveError = qs('#liveError', this.root);
      this.liveCloseBtn = qs('#liveCloseBtn', this.root);
      this.liveFileName = qs('#liveFileName', this.root);
      this.liveFab = qs('#liveFab', this.root);

      this.files = [];
      this.folderLabel = '';
      this.index = -1;
      this.currentFile = null;
      this.currentMeta = null;
      this.liveInfo = null;
      this.liveCache = new Map();

      this.rawWidth = 0;
      this.rawHeight = 0;
      this.displayWidth = 0;
      this.displayHeight = 0;
      this.orientation = 1;
      this.userRotation = 0;
      this.flipX = false;
      this.flipY = false;
      this.zoomLocked = false;

      this.zoomMode = 'fit';
      this.scale = 1;
      this.fitScale = 1;
      this.tx = 0;
      this.ty = 0;

      this.loadSeq = 0;
      this.switchSeq = 0;
      this.switchAbortController = null;
      this.lastSwitchAt = 0;
      this.loadingTimer = null;
      this.thumbTimer = null;
      this.preloadTimer = null;
      this.transitionTimer = null;
      this.loadedKey = null;
      this.loadedSrc = null;
      this.showingThumbPlaceholder = false;
      this.wheelNavAccum = 0;
      this.wheelNavAt = 0;
      this.lastWheelEventAt = 0;

      this.drag = null;

      this.slideshowRunning = false;
      this.slideshowTimer = null;

      this.bindEvents();
      this.resizeObserver = new ResizeObserver(U.rafThrottle(() => this.handleResize()));
      this.resizeObserver.observe(this.stage);
      this.updateControls();
    }

    /* ——— Library ——— */

    setFiles(files, folderLabel) {
      this.files = Array.isArray(files) ? files : [];
      this.folderLabel = folderLabel || '';
      if (this.slideshowRunning && this.files.length < 2) this.stopSlideshow();
      if (!this.files.length) {
        this.showEmpty();
      }
      this.updateNavigation();
      this.updateCount();
    }

    abortPendingSwitch() {
      if (this.switchAbortController) {
        try { this.switchAbortController.abort(); } catch { /* ignore */ }
        this.switchAbortController = null;
      }
      clearTimeout(this.loadingTimer);
      clearTimeout(this.thumbTimer);
      clearTimeout(this.preloadTimer);
    }

    showEmpty() {
      this.stopSlideshow();
      this.closeLive();
      if (this.miniPlayer) this.miniPlayer.pauseIfOnStage();
      this.liveInfo = null;
      this.loadSeq = ++this.switchSeq;
      this.abortPendingSwitch();
      this.updateLiveControl();
      for (const pi of this.preloadCache.values()) { try { pi.src = ''; } catch {} }
      this.preloadCache.clear();
      if (HV.osd) HV.osd.hideMinimap();
      this.loadingEl.hidden = true;
      this.errorEl.hidden = true;
      this.imageBox.hidden = true;
      if (this.videoStage) this.videoStage.hidden = true;
      this.emptyEl.hidden = false;
      this.currentFile = null;
      this.currentMeta = null;
      this.loadedKey = null;
      this.loadedSrc = null;
      this.showingThumbPlaceholder = false;
      const isVideoTrack = document.body.dataset.mediaTrack === 'video';
      this.fileIndex.textContent = '—';
      this.fileName.textContent = isVideoTrack ? '没有可播放的视频' : '没有可显示的图片';
      this.fileSub.textContent = '试试清空搜索，或打开另一个文件夹';
      this.badges.replaceChildren();
      this.viewerCount.textContent = '0 / 0';
      this.viewerFormat.textContent = '—';
      this.stage.classList.remove('has-glow', 'is-video-mode');
      if (this.root) this.root.classList.remove('is-video-mode');
      this.stageGlow.style.backgroundImage = '';
      this.updateNavigation();
      this.updateControls();
      if (this.callbacks.onMeta) this.callbacks.onMeta(null, null);
    }

    updateNavigation() {
      const disabled = this.files.length < 2;
      this.stagePrevBtn.hidden = disabled;
      this.stageNextBtn.hidden = disabled;
      this.slideshowBtn.disabled = disabled;
    }

    updateCount() {
      const total = this.files.length;
      const current = this.index >= 0 && total ? this.index + 1 : 0;
      this.viewerCount.textContent = `${U.pad(current)} / ${U.pad(total)}`;
      this.fileIndex.textContent = current ? U.pad(current) : '—';
    }

    syncIndex(index) {
      if (!this.files.length) return;
      this.index = U.clamp(Number(index) || 0, 0, this.files.length - 1);
      this.updateCount();
      this.updateNavigation();
    }

    clearLiveCache() {
      this.liveCache.clear();
    }

    isShowingVideo() {
      return Boolean(this.currentFile && U.isVideoFile(this.currentFile));
    }

    isStageVideoActive() {
      return Boolean(this.isShowingVideo() && this.miniPlayer && this.miniPlayer.isOnStage());
    }

    async showIndex(index, options = {}) {
      if (!this.files.length) {
        this.showEmpty();
        return;
      }
      const safeIndex = U.clamp(Number(index) || 0, 0, this.files.length - 1);
      const file = this.files[safeIndex];
      if (!file) return;

      const sameFile = this.currentFile && this.currentFile.path === file.path;
      this.index = safeIndex;
      this.updateCount();
      this.updateNavigation();

      if (sameFile && !options.force) {
        if (U.isVideoFile(file)) {
          const needsStageRemount = Boolean(
            this.miniPlayer
            && !this.miniPlayer.isOpen()
            && this.miniPlayer.mpvAvailable
            && !this.miniPlayer.mpvActive
          );
          if (needsStageRemount) {
            if (this.videoStage) this.videoStage.hidden = false;
            if (this.videoParked) this.videoParked.hidden = true;
            if (this.videoControls) this.videoControls.hidden = false;
            this.miniPlayer.mountToStage(this.videoSlot, file, {
              autoplay: options.autoplay !== false,
              startTime: options.startTime,
              skipCloseMiniWindow: Boolean(options.skipCloseMiniWindow)
            });
            this.applyRtxVsr(this.rtxVsrEnabled);
          } else {
            this.syncVideoStagePresentation(file);
          }
        }
        this.updateHeader(file, this.currentMeta);
        this.updateBadges(file, this.currentMeta);
        this.updateLiveControl();
        this.updateControls();
        if (this.callbacks.onMeta) this.callbacks.onMeta(this.currentMeta, file);
        if (this.callbacks.onImageSettled) this.callbacks.onImageSettled(file, this.currentMeta);
        return;
      }

      const now = performance.now();
      const isRapidSwitch = (now - this.lastSwitchAt) < RAPID_SWITCH_MS;
      this.lastSwitchAt = now;

      this.abortPendingSwitch();
      const seq = ++this.switchSeq;
      this.loadSeq = seq;
      const controller = new AbortController();
      this.switchAbortController = controller;
      const { signal } = controller;

      const keepZoom = this.zoomLocked && !U.isVideoFile(file) && this.zoomMode !== 'fit';
      const savedScale = keepZoom ? this.scale : 1;
      const savedZoomMode = keepZoom ? this.zoomMode : 'fit';
      const savedTx = keepZoom ? this.tx : 0;
      const savedTy = keepZoom ? this.ty : 0;

      this.closeLive();
      this.liveInfo = null;
      this.updateLiveControl();
      this.currentFile = file;
      this.currentMeta = null;
      this.userRotation = 0;
      this.flipX = false;
      this.flipY = false;
      this.zoomMode = savedZoomMode;
      this.tx = savedTx;
      this.ty = savedTy;
      this.scale = savedScale;
      this.showingThumbPlaceholder = false;
      if (HV.osd && !keepZoom) HV.osd.hideMinimap();

      this.errorEl.hidden = true;
      this.emptyEl.hidden = true;
      this.loadingEl.hidden = true;
      this.updateHeader(file, null);
      this.updateBadges(file, null);

      // Branch A: Video file on main stage
      if (U.isVideoFile(file)) {
        this.showVideoFile(file, seq, options);
        return;
      }

      // Branch B: Image file — pause stage video (leave floating mini-player untouched)
      if (this.miniPlayer) this.miniPlayer.pauseIfOnStage();
      if (this.videoStage) this.videoStage.hidden = true;
      this.stage.classList.remove('is-video-mode');
      if (this.root) this.root.classList.remove('is-video-mode');
      this.updateControls();

      const needsTranscode = U.needsTranscode(file);
      const isHeic = file.kind === 'heic';
      this.loadingTitle.textContent = isHeic ? '正在解码 HEIC' : (U.isRawPath(file.path) ? '正在读取 RAW 预览' : '正在载入图片');
      this.loadingText.textContent = needsTranscode
        ? '首次打开会稍等片刻，之后直接读取本地缓存'
        : '正在从本地读取这张图片';

      // Only show spinner if imageBox is currently hidden (first load) and slow;
      // during rapid switching keep previous image visible until buffer swaps.
      this.loadingTimer = setTimeout(() => {
        if (seq !== this.switchSeq || signal.aborted) return;
        if (this.imageBox.hidden) this.loadingEl.hidden = false;
      }, needsTranscode ? 180 : 280);

      // 60ms thumbnail placeholder fallback for slow-loading images (isolated from bufferImg)
      this.thumbTimer = setTimeout(() => {
        if (seq !== this.switchSeq || signal.aborted || this.loadedKey === file.path) return;
        this.loadThumbFallback(file, seq, signal);
      }, THUMB_FALLBACK_MS);

      // EXIF metadata loads asynchronously and never blocks image presentation.
      const metaPromise = this.honey.meta(file.path).catch(() => null);
      metaPromise.then((meta) => {
        if (seq !== this.switchSeq || signal.aborted) return;
        this.currentMeta = meta;
        this.updateHeader(file, meta);
        this.updateBadges(file, meta);
        if (this.callbacks.onMeta) this.callbacks.onMeta(meta, file);
      });

      try {
        let sourceUrl = file.url;
        if (needsTranscode) {
          const cachedKey = `${file.path}|${file.mtimeMs || 0}|${file.size || 0}`;
          if (this.sourceUrlCache.has(cachedKey)) {
            sourceUrl = this.sourceUrlCache.get(cachedKey);
          } else {
            const fullRes = await this.honey.fullImage(file.path);
            sourceUrl = fullRes && fullRes.url ? fullRes.url : file.url;
            if (sourceUrl) {
              if (this.sourceUrlCache.size >= 256) {
                this.sourceUrlCache.delete(this.sourceUrlCache.keys().next().value);
              }
              this.sourceUrlCache.set(cachedKey, sourceUrl);
            }
          }
        }
        if (seq !== this.switchSeq || signal.aborted) return;

        // Instant zero-flicker hit from decoded LRU preload pool
        const preloaded = this.preloadCache.get(sourceUrl);
        let loaded = null;
        if (preloaded && preloaded.complete && preloaded.naturalWidth > 0) {
          loaded = {
            src: sourceUrl,
            naturalWidth: preloaded.naturalWidth,
            naturalHeight: preloaded.naturalHeight,
            fromPreload: true
          };
          if (this.bufferImg) this.bufferImg.src = sourceUrl;
        } else {
          loaded = await this.decodeIntoBuffer(sourceUrl, seq, signal);
        }
        if (seq !== this.switchSeq || signal.aborted || !loaded || loaded.canceled) return;

        clearTimeout(this.thumbTimer);
        this.commitBufferSwap(file, this.currentMeta, loaded, { instant: isRapidSwitch || Boolean(loaded.fromPreload), keepZoom });
        this.hideLoading();
        this.loadedKey = file.path;
        this.loadedSrc = sourceUrl;
        this.showingThumbPlaceholder = false;
        if (this.callbacks.onImageSettled) this.callbacks.onImageSettled(file, this.currentMeta);
        this.detectLivePhoto(file, seq);
        this.preloadNeighbors(seq);
      } catch (error) {
        if (seq !== this.switchSeq || signal.aborted) return;
        clearTimeout(this.thumbTimer);
        this.hideLoading();
        this.showError(error, file);
        if (this.callbacks.onImageSettled) this.callbacks.onImageSettled(file, null);
      }
    }

    async loadThumbFallback(file, seq, signal) {
      if (!this.honey || typeof this.honey.thumb !== 'function') return;
      try {
        const res = await this.honey.thumb(file.path, 384);
        if (seq !== this.switchSeq || signal.aborted || this.loadedKey === file.path) return;
        if (!res || !res.url || res.fallback) return;
        // CRITICAL: decode into an isolated Image object so we NEVER overwrite this.bufferImg
        // while the full-resolution image is decoding into this.bufferImg!
        const loaded = await this.decodeIntoImage(new Image(), res.url, seq, signal);
        if (seq !== this.switchSeq || signal.aborted || this.loadedKey === file.path || !loaded || loaded.canceled) return;
        this.showingThumbPlaceholder = true;
        this.commitBufferSwap(file, this.currentMeta, loaded, { instant: true, isPlaceholder: true });
        this.hideLoading();
      } catch {
        // ignore thumbnail fallback errors
      }
    }

    decodeIntoBuffer(src, seq, signal) {
      return this.decodeIntoImage(this.bufferImg || new Image(), src, seq, signal);
    }

    decodeIntoImage(buf, src, seq, signal) {
      return new Promise((resolve, reject) => {
        if (signal && signal.aborted) {
          resolve({ src, canceled: true, naturalWidth: 0, naturalHeight: 0 });
          return;
        }
        buf.decoding = 'async';
        let settled = false;

        const cleanup = () => {
          buf.onload = null;
          buf.onerror = null;
          if (signal) signal.removeEventListener('abort', onAbort);
        };
        const finish = (payload) => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve(payload);
        };
        const fail = () => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(new Error('图片渲染失败'));
        };
        const onAbort = () => {
          finish({ src, canceled: true, naturalWidth: 0, naturalHeight: 0 });
        };
        if (signal) signal.addEventListener('abort', onAbort, { once: true });

        const commitLoaded = () => {
          if (seq !== this.switchSeq || (signal && signal.aborted)) {
            finish({ src, canceled: true, naturalWidth: 0, naturalHeight: 0 });
            return;
          }
          finish({
            src,
            naturalWidth: buf.naturalWidth || 0,
            naturalHeight: buf.naturalHeight || 0
          });
        };

        buf.onload = () => {
          if (typeof buf.decode === 'function') {
            buf.decode().then(commitLoaded, commitLoaded);
          } else {
            commitLoaded();
          }
        };
        buf.onerror = () => {
          if (seq !== this.switchSeq || (signal && signal.aborted)) {
            finish({ src, canceled: true, naturalWidth: 0, naturalHeight: 0 });
            return;
          }
          fail();
        };

        if (buf.getAttribute('src') === src && buf.complete && buf.naturalWidth > 0) {
          if (typeof buf.decode === 'function') {
            buf.decode().then(commitLoaded, commitLoaded);
          } else {
            commitLoaded();
          }
          return;
        }
        buf.src = src;
        if (buf.complete && buf.naturalWidth > 0) {
          if (typeof buf.decode === 'function') {
            buf.decode().then(commitLoaded, commitLoaded);
          } else {
            commitLoaded();
          }
        }
      });
    }

    commitBufferSwap(file, meta, loaded, options = {}) {
      const isHeic = file.kind === 'heic';
      const orientation = isHeic ? 1 : normalizeOrientation(meta && meta.orientation);
      const naturalWidth = loaded.naturalWidth || (meta && meta.width) || 1280;
      const naturalHeight = loaded.naturalHeight || (meta && meta.height) || 800;

      let displayWidth = naturalWidth || 1280;
      let displayHeight = naturalHeight || 800;
      if (!options.isPlaceholder && !isHeic && meta && meta.displayWidth && meta.displayHeight) {
        displayWidth = meta.displayWidth;
        displayHeight = meta.displayHeight;
      }

      this.rawWidth = naturalWidth;
      this.rawHeight = naturalHeight;
      this.displayWidth = displayWidth;
      this.displayHeight = displayHeight;
      this.orientation = orientation;

      // Atomic double-buffer swap in a single synchronous frame (zero blank frame)
      if (options.isPlaceholder && this.activeImg) {
        this.activeImg.src = loaded.src;
        this.activeImg.alt = file.name || '';
        this.activeImg.style.width = '100%';
        this.activeImg.style.height = '100%';
        this.activeImg.style.transform = 'none';
        this.image = this.activeImg;
      } else if (this.activeImg && this.bufferImg && !loaded.fromPreload) {
        const incoming = this.bufferImg;
        const outgoing = this.activeImg;

        incoming.alt = file.name || '';
        incoming.style.width = '100%';
        incoming.style.height = '100%';
        incoming.style.transform = 'none';

        incoming.id = 'viewerImage';
        incoming.classList.remove('viewer-image-buffer');
        incoming.removeAttribute('aria-hidden');

        outgoing.id = 'viewerImageBuffer';
        outgoing.classList.add('viewer-image-buffer');
        outgoing.setAttribute('aria-hidden', 'true');

        this.activeImg = incoming;
        this.bufferImg = outgoing;
        this.image = this.activeImg;
      } else if (this.activeImg) {
        this.activeImg.src = loaded.src;
        this.activeImg.alt = file.name || '';
        this.activeImg.style.width = '100%';
        this.activeImg.style.height = '100%';
        this.activeImg.style.transform = 'none';
        this.image = this.activeImg;
      }

      this.imageBox.hidden = false;
      this.imageBox.classList.add('no-anim');
      this.imageBox.style.width = `${displayWidth}px`;
      this.imageBox.style.height = `${displayHeight}px`;
      this.imageBox.style.marginLeft = `${-displayWidth / 2}px`;
      this.imageBox.style.marginTop = `${-displayHeight / 2}px`;

      this.fitScale = this.computeFitScale('fit');
      if (options.keepZoom && this.zoomLocked && !options.isPlaceholder) {
        this.clampPan();
      } else {
        this.zoomMode = 'fit';
        this.scale = this.fitScale;
        this.tx = 0;
        this.ty = 0;
      }
      this.applyTransform(true, false);

      if (!options.instant) {
        requestAnimationFrame(() => this.imageBox.classList.remove('no-anim'));
      }

      this.stage.classList.remove('has-glow');
      this.viewerFormat.textContent = U.formatFileType(file);
      this.updateControls();
    }

    /* ——— Main-stage video player ——— */

    showVideoFile(file, seq, options = {}) {
      this.imageBox.hidden = true;
      this.loadingEl.hidden = true;
      this.errorEl.hidden = true;
      this.emptyEl.hidden = true;
      if (this.miniPlayer && typeof this.miniPlayer.resetVideoZoom === 'function') {
        this.miniPlayer.resetVideoZoom(true);
      }
      if (this.videoBoxZoomOverlay) this.videoBoxZoomOverlay.hidden = true;
      if (this.videoBoxZoomRect) this.videoBoxZoomRect.hidden = true;
      this.stage.classList.remove('has-glow');
      this.stage.classList.add('is-video-mode');
      if (this.root) this.root.classList.add('is-video-mode');
      this.rawWidth = 0;
      this.rawHeight = 0;
      this.displayWidth = 0;
      this.displayHeight = 0;

      if (this.videoStage) this.videoStage.hidden = false;
      if (this.videoError) this.videoError.hidden = true;

      if (this.miniPlayer) {
        const miniOpen = this.miniPlayer.isOpen() && !options.dockFromMini;
        if (miniOpen) {
          if (!this.miniPlayer.isPlayingFile(file.path)) {
            this.miniPlayer.popOut(file, { autoplay: options.autoplay !== false, force: true });
          }
          this.syncVideoStagePresentation(file);
        } else {
          if (this.videoParked) this.videoParked.hidden = true;
          if (this.videoControls) this.videoControls.hidden = false;
          this.miniPlayer.mountToStage(this.videoSlot, file, {
            autoplay: options.autoplay !== false,
            force: Boolean(options.force),
            startTime: options.startTime,
            skipCloseMiniWindow: Boolean(options.skipCloseMiniWindow)
          });
          this.applyRtxVsr(this.rtxVsrEnabled);
        }
      }

      this.loadedKey = file.path;
      this.loadedSrc = file.url;
      this.updateControls();
      this.syncVideoControls();
      if (this.callbacks.onImageSettled) this.callbacks.onImageSettled(file, null);

      this.honey.meta(file.path).then((meta) => {
        if (seq !== this.switchSeq) return;
        this.currentMeta = meta;
        this.updateHeader(file, meta);
        this.updateBadges(file, meta);
        if (this.callbacks.onMeta) this.callbacks.onMeta(meta, file);
      }).catch(() => {});
    }

    syncVideoStagePresentation(file = this.currentFile) {
      if (!file || !U.isVideoFile(file) || !this.videoStage) return;
      const inMini = Boolean(this.miniPlayer && this.miniPlayer.isOpen() && this.miniPlayer.isPlayingFile(file.path));
      if (this.videoParked) {
        this.videoParked.hidden = !inMini;
        if (this.videoParkedName) {
          this.videoParkedName.textContent = `${file.name} 正在悬浮小窗中播放，你可以继续逛图库，或随时接回主舞台。`;
        }
      }
      if (this.videoControls) this.videoControls.hidden = inMini;
      if (inMini && this.videoError) this.videoError.hidden = true;
      this.syncVideoControls();
    }

    syncVideoControls() {
      if (!this.miniPlayer || !this.videoControls) return;
      const t = typeof this.miniPlayer.getTelemetry === 'function'
        ? this.miniPlayer.getTelemetry()
        : null;
      const v = this.miniPlayer.getVideoElement();
      if (!t && !v) return;

      const paused = t ? t.paused : (v.paused || v.ended);
      const playUse = this.vcPlayBtn && this.vcPlayBtn.querySelector('use');
      if (playUse) playUse.setAttribute('href', paused ? '#i-play' : '#i-pause');

      const muted = t ? t.muted : (v.muted || v.volume === 0);
      const muteUse = this.vcMuteBtn && this.vcMuteBtn.querySelector('use');
      if (muteUse) muteUse.setAttribute('href', muted ? '#i-volume-mute' : '#i-volume');

      const vol = t ? t.volume : v.volume;
      const rate = t ? t.playbackRate : (v.playbackRate || 1);
      if (this.vcVolume) {
        const volVal = muted ? 0 : vol;
        this.vcVolume.value = String(volVal);
        this.vcVolume.style.setProperty('--range-pct', `${Math.round(volVal * 100)}%`);
      }
      if (this.vcRateBtn) this.vcRateBtn.textContent = `${rate}x`;
      if (this.vcLoopBtn && typeof this.miniPlayer.getLoopMode === 'function') {
        const lm = this.miniPlayer.getLoopMode();
        this.vcLoopBtn.classList.toggle('is-active', lm !== 'next');
        this.vcLoopBtn.dataset.loopMode = lm;
        this.vcLoopBtn.title = lm === 'repeat-one'
          ? '循环模式：单曲循环 (L 切换)'
          : lm === 'pause'
            ? '循环模式：播完暂停 (L 切换)'
            : '循环模式：顺序连播 (L 切换)';
      }

      const cur = t ? t.currentTime : (v.currentTime || 0);
      const dur = t ? t.duration : (Number.isFinite(v.duration) ? v.duration : 0);
      if (this.vcTime) this.vcTime.textContent = `${U.formatDuration(cur)} / ${U.formatDuration(dur)}`;
      if (this.vcSeek && !this.videoSeeking) {
        const pct = dur > 0 ? Math.max(0, Math.min(100, (cur / dur) * 100)) : 0;
        this.vcSeek.value = String(Math.round(pct * 10));
        this.vcSeek.style.setProperty('--range-pct', `${pct.toFixed(2)}%`);
      }
      if (this.vcPipBtn) {
        const isNativeMpv = Boolean(t && t.engine === 'libmpv');
        this.vcPipBtn.hidden = isNativeMpv || !document.pictureInPictureEnabled;
      }

      const zState = (this.miniPlayer && typeof this.miniPlayer.getVideoZoomState === 'function')
        ? this.miniPlayer.getVideoZoomState()
        : { scale: 1, boxZoomMode: false };
      const zoomScale = (t && Number(t.videoZoomScale)) || zState.scale || 1;
      const boxMode = Boolean((t && t.boxZoomMode) || zState.boxZoomMode);
      const isNativeMpv = Boolean(t && t.engine === 'libmpv');
      if (this.vcBoxZoomBtn) {
        this.vcBoxZoomBtn.classList.toggle('is-active', boxMode);
        this.vcBoxZoomBtn.setAttribute('aria-pressed', String(boxMode));
      }
      if (this.vcZoomResetBtn) {
        const zoomed = zoomScale > 1.02;
        this.vcZoomResetBtn.hidden = !zoomed;
        if (zoomed) this.vcZoomResetBtn.textContent = `${zoomScale.toFixed(1)}x ↺`;
      }
      if (this.videoBoxZoomOverlay) {
        this.videoBoxZoomOverlay.hidden = !(boxMode && !isNativeMpv);
        if (this.videoBoxZoomOverlay.hidden && this.videoBoxZoomRect) {
          this.videoBoxZoomRect.hidden = true;
        }
      }

      // Truthful live RTX Super Resolution indicator (dedicated pill #1)
      if (this.vcRtxBtn && t) {
        const liveVsr = Boolean(t.engine === 'libmpv' && t.rtxVsrActive);
        this.vcRtxBtn.classList.toggle('active', Boolean(this.rtxVsrEnabled));
        this.vcRtxBtn.classList.toggle('is-live', liveVsr);
        this.vcRtxBtn.setAttribute('aria-pressed', String(Boolean(this.rtxVsrEnabled)));
        if (t.engine === 'libmpv') {
          if (!this.rtxVsrEnabled) {
            this.vcRtxBtn.textContent = 'RTX 关';
          } else if (liveVsr) {
            this.vcRtxBtn.textContent = `RTX ${t.rtxVsrScale.toFixed(1)}x`;
          } else {
            this.vcRtxBtn.textContent = 'RTX 待机';
          }
          const codecStr = [t.videoCodec, t.audioCodec, t.hwdec].filter(Boolean).join(' · ');
          this.vcRtxBtn.title = `${t.rtxVsrStatusText || 'RTX 超分'}${codecStr ? ' (' + codecStr + ')' : ''}`;
        } else {
          this.vcRtxBtn.textContent = this.rtxVsrEnabled ? 'RTX 超分' : 'RTX 关';
          this.vcRtxBtn.title = t.rtxVsrStatusText || '放入 libmpv-2.dll 后启用真硬件 RTX 超分';
        }
      }

      // Truthful live HDR indicator (dedicated pill #2: Native HDR Passthrough / NVIDIA RTX Video HDR)
      if (this.vcHdrBtn && t) {
        const liveRtxHdr = Boolean(t.engine === 'libmpv' && t.rtxHdrActive);
        const liveNativeHdr = Boolean(t.engine === 'libmpv' && t.hdrOutputActive);
        const liveHdr = liveRtxHdr || liveNativeHdr;
        const hdrAnyEnabled = Boolean(t.hdrPassthroughEnabled || t.rtxHdrEnabled);
        this.vcHdrBtn.classList.toggle('active', hdrAnyEnabled || liveHdr);
        this.vcHdrBtn.classList.toggle('is-live', liveHdr);
        this.vcHdrBtn.setAttribute('aria-pressed', String(Boolean(t.rtxHdrEnabled || liveNativeHdr)));
        if (t.engine === 'libmpv') {
          if (liveRtxHdr) {
            this.vcHdrBtn.textContent = 'RTX HDR';
          } else if (liveNativeHdr) {
            this.vcHdrBtn.textContent = 'HDR 直通';
          } else if (!hdrAnyEnabled) {
            this.vcHdrBtn.textContent = 'HDR 关';
          } else {
            this.vcHdrBtn.textContent = 'HDR 待机';
          }
          const hdrTip = t.hdrStatusText || '原生 HDR 直通与 RTX Video HDR 状态';
          const hdrAction = t.rtxHdrEnabled ? '点击关闭 RTX Video HDR' : '点击开启 RTX Video HDR（SDR 转 HDR）';
          this.vcHdrBtn.title = (hdrTip.includes('点击') || hdrTip.includes('点底栏')) ? hdrTip : `${hdrTip} · ${hdrAction}`;
        } else {
          this.vcHdrBtn.textContent = hdrAnyEnabled ? 'HDR 待机' : 'HDR 关';
          this.vcHdrBtn.title = '放入 libmpv-2.dll 后启用原生 HDR 直通与 RTX Video HDR';
        }
      }

      if (this.vcResBadge) {
        const vw = t ? t.videoWidth : (v.videoWidth || 0);
        const vh = t ? t.videoHeight : (v.videoHeight || 0);
        if (vw > 0 && vh > 0) {
          const isLiveRtx = Boolean(t && t.engine === 'libmpv' && (t.rtxVsrActive || t.rtxHdrActive || t.hdrOutputActive));
          const rawHw = t && t.hwdec ? String(t.hwdec).trim().toLowerCase() : '';
          let hwLabel = '';
          if (rawHw === 'no' || rawHw === 'none') hwLabel = '软解';
          else if (rawHw.startsWith('d3d11')) hwLabel = 'D3D11';
          else if (rawHw.startsWith('nvdec')) hwLabel = 'NVDEC';
          else if (rawHw.startsWith('dxva')) hwLabel = 'DXVA2';
          else if (rawHw === 'cuda') hwLabel = 'CUDA';
          else if (rawHw) hwLabel = rawHw.toUpperCase();
          const hdrTag = (t && t.engine === 'libmpv' && (t.hdrOutputActive || t.rtxHdrActive)) ? ' · HDR' : '';
          const hw = hwLabel ? ` · ${hwLabel}` : '';
          this.vcResBadge.textContent = `${vw}×${vh}${hdrTag}${hw}`;
          this.vcResBadge.classList.toggle('is-upscaling', isLiveRtx);
          this.vcResBadge.hidden = false;
        } else {
          this.vcResBadge.hidden = true;
        }
      }
    }

    applyRtxVsr(enabled) {
      this.rtxVsrEnabled = Boolean(enabled);
      if (this.vcRtxBtn) {
        this.vcRtxBtn.classList.toggle('active', this.rtxVsrEnabled);
        this.vcRtxBtn.setAttribute('aria-pressed', String(this.rtxVsrEnabled));
      }
      if (this.videoStage) this.videoStage.classList.toggle('rtx-vsr-direct', this.rtxVsrEnabled);
      if (this.videoSlot) this.videoSlot.classList.toggle('rtx-vsr-direct', this.rtxVsrEnabled);
      if (this.miniPlayer && typeof this.miniPlayer.setRtxVsr === 'function') {
        this.miniPlayer.setRtxVsr(this.rtxVsrEnabled);
      }
      this.syncVideoControls();
    }

    async handleVideoError(file) {
      if (!this.isShowingVideo() || !this.currentFile || !file || this.currentFile.path !== file.path) return;
      if (!this.miniPlayer || !this.miniPlayer.isOnStage()) return;
      if (this.videoError) {
        this.videoError.hidden = false;
        if (this.videoErrorText) {
          this.videoErrorText.textContent = `${file.name} 需要原生 libmpv-2.dll 解码（当前为 WebView 回退模式）。请将 libmpv-2.dll 放在程序同级目录，或点击下方用系统播放器打开。`;
        }
      }
    }

    toggleStageVideoPlay() {
      if (!this.isStageVideoActive()) return false;
      this.miniPlayer.togglePlay();
      return true;
    }

    toggleStageVideoMute() {
      if (!this.isStageVideoActive()) return false;
      this.miniPlayer.toggleMute();
      return true;
    }

    hideLoading() {
      clearTimeout(this.loadingTimer);
      clearTimeout(this.preloadTimer);
      this.loadingEl.hidden = true;
    }

    showError(error, file) {
      this.imageBox.hidden = true;
      this.stage.classList.remove('has-glow');
      this.errorEl.hidden = false;
      this.loadingEl.hidden = true;
      const message = error && error.message ? String(error.message) : '';
      const heicHint = file && file.kind === 'heic'
        ? 'HEIC 解码没有成功，文件可能已损坏或使用了不受支持的编码。'
        : '文件可能已损坏、被移动，或格式暂不受支持。';
      this.errorText.textContent = message ? `${heicHint}\n${message}` : heicHint;
      this.viewerFormat.textContent = file ? U.formatFileType(file) : '—';
      this.updateControls();
      if (this.callbacks.onError) this.callbacks.onError(error, file);
    }

    updateHeader(file, meta) {
      if (!file) return;
      this.fileName.textContent = file.name;
      this.fileName.title = file.path;
      const parts = [];
      if (meta && (meta.displayWidth || meta.displayHeight)) {
        parts.push(U.formatDimensions(meta.displayWidth || meta.width, meta.displayHeight || meta.height));
      }
      parts.push(U.formatBytes(file.size));
      parts.push(U.formatDateTime(file.mtimeMs));
      this.fileSub.textContent = parts.join('  ·  ');
      this.updateCount();
      this.viewerFormat.textContent = U.formatFileType(file);
      if (this.image) this.image.alt = file.name || '';
    }

    updateBadges(file, meta) {
      this.badges.replaceChildren();
      if (!file) return;
      const add = (text, variant) => {
        const node = U.createEl('span', `badge${variant ? ` ${variant}` : ''}`, text);
        this.badges.appendChild(node);
      };
      if (U.isVideoFile(file)) {
        add(`视频 · ${U.formatFileType(file)}`, 'video');
        return;
      }
      if (file.kind === 'heic') add('HEIC · 本地解码', 'heic');
      else if (String(file.ext).toLowerCase() === 'gif') add('GIF · 动图');
      if (meta && (meta.make || meta.model)) {
        const infoActive = this.root.dataset.infoActive === 'true';
        const btn = U.createEl('button', `badge badge-exif${infoActive ? ' is-active' : ''}`, 'EXIF');
        btn.type = 'button';
        btn.dataset.badgeAction = 'info';
        btn.title = '点击查看 EXIF 与图片信息 (I)';
        btn.setAttribute('aria-pressed', infoActive ? 'true' : 'false');
        this.badges.appendChild(btn);
      }
      if (!meta && file.kind !== 'heic') add(U.formatFileType(file));
      if (meta && meta.hdr && meta.hdr.hdrSource) {
        add(file.kind === 'heic' ? 'HDR 源 · SDR' : 'HDR 源', 'hdr');
      } else if (meta && meta.hdr && meta.hdr.wideGamut) {
        add(meta.hdr.colorSpace || '广色域', 'wide');
      }
    }

    updateLiveControl() {
      const hasLive = Boolean(this.liveInfo && this.currentFile && !U.isVideoFile(this.currentFile));
      if (this.liveFab) {
        this.liveFab.hidden = !hasLive || !this.liveLayer.hidden;
        this.liveFab.title = '播放实况照片 (L)';
      }
    }

    async detectLivePhoto(file, seq) {
      if (U.isVideoFile(file)) return;
      if (this.liveCache.has(file.path)) {
        this.liveInfo = this.liveCache.get(file.path);
        this.updateLiveControl();
        return;
      }
      try {
        const info = await this.honey.liveVideo(file.path);
        this.liveCache.set(file.path, info || null);
        if (this.liveCache.size > 300) {
          this.liveCache.delete(this.liveCache.keys().next().value);
        }
        if (seq !== this.switchSeq) return;
        if (!this.currentFile || this.currentFile.path !== file.path) return;
        this.liveInfo = info || null;
        this.updateLiveControl();
      } catch {
        if (seq === this.switchSeq && this.currentFile && this.currentFile.path === file.path) {
          this.liveInfo = null;
          this.updateLiveControl();
        }
      }
    }

    hasLive() {
      return Boolean(this.liveInfo);
    }

    playLive() {
      if (!this.liveInfo) return false;
      this.liveError.hidden = true;
      this.liveFileName.textContent = this.liveInfo.name || '实况视频';
      this.livePlayer.src = this.liveInfo.url;
      this.liveLayer.hidden = false;
      this.updateLiveControl();
      const playAttempt = this.livePlayer.play();
      if (playAttempt && typeof playAttempt.catch === 'function') {
        playAttempt.catch(() => {
          this.liveError.hidden = false;
        });
      }
      return true;
    }

    closeLive() {
      if (!this.liveLayer || this.liveLayer.hidden) return false;
      try {
        this.livePlayer.pause();
        this.livePlayer.removeAttribute('src');
        this.livePlayer.load();
      } catch {
        // ignore media teardown errors
      }
      this.liveLayer.hidden = true;
      this.liveError.hidden = true;
      this.updateLiveControl();
      return true;
    }

    closeLiveIfOpen() {
      return this.closeLive();
    }

    isLiveOpen() {
      return Boolean(this.liveLayer && !this.liveLayer.hidden);
    }

    /* ——— Zoom & pan ——— */

    computeFitScale(mode) {
      if (!this.displayWidth || !this.displayHeight) return 1;
      const rect = this.stage.getBoundingClientRect();
      const rotated = this.userRotation % 180 !== 0;
      const imageWidth = rotated ? this.displayHeight : this.displayWidth;
      const imageHeight = rotated ? this.displayWidth : this.displayHeight;
      const availableWidth = Math.max(100, rect.width - 120);
      const availableHeight = Math.max(100, rect.height - 196);
      if (mode === 'fit-width') {
        return Math.min(availableWidth / imageWidth, 8);
      }
      const fit = Math.min(availableWidth / imageWidth, availableHeight / imageHeight);
      return Math.min(fit, 1);
    }

    setZoomMode(mode, options = {}) {
      if (this.isShowingVideo()) return;
      if (!this.loadedKey && (!this.displayWidth || this.imageBox.hidden)) return;
      if (!['fit', 'fit-width', 'actual'].includes(mode)) return;
      this.zoomMode = mode;
      if (mode === 'actual') {
        this.scale = 1;
      } else {
        this.fitScale = this.computeFitScale(mode);
        this.scale = this.fitScale;
      }
      this.tx = 0;
      this.ty = 0;
      this.applyTransform(false, options.animate !== false);
      this.updateControls();
    }

    getStageRect(fresh = false) {
      if (fresh || !this.cachedStageRect || !this.cachedStageRect.width) {
        this.cachedStageRect = this.stage.getBoundingClientRect();
      }
      return this.cachedStageRect;
    }

    zoomBy(factor, anchorPoint = null) {
      if (this.isShowingVideo() || !this.displayWidth || this.imageBox.hidden) return;
      const rect = this.getStageRect(true);
      const anchor = anchorPoint || { x: rect.width / 2, y: rect.height / 2 };
      const oldScale = this.scale;
      const nextScale = U.clamp(oldScale * factor, 0.02, 32);
      if (Math.abs(nextScale - oldScale) < 0.00005) return;

      // Exact anchor math invariant under any rotation, flipX, or flipY
      const centerX = rect.width / 2;
      const centerY = rect.height / 2;
      const ratio = nextScale / oldScale;
      const panX = anchor.x - centerX - (anchor.x - centerX - this.tx) * ratio;
      const panY = anchor.y - centerY - (anchor.y - centerY - this.ty) * ratio;

      this.scale = nextScale;
      this.tx = panX;
      this.ty = panY;
      this.zoomMode = 'free';
      this.clampPan(rect);
      this.applyTransform(true, false);
      this.updateControls();

      clearTimeout(this.transitionTimer);
      this.transitionTimer = setTimeout(() => {
        this.imageBox.classList.remove('no-anim');
      }, 140);
    }

    clampPan(stageRect = null) {
      const rect = stageRect || this.getStageRect();
      const rotated = this.userRotation % 180 !== 0;
      const imageWidth = (rotated ? this.displayHeight : this.displayWidth) * this.scale;
      const imageHeight = (rotated ? this.displayWidth : this.displayHeight) * this.scale;
      const limitX = Math.max(0, (imageWidth - rect.width) / 2);
      const limitY = Math.max(0, (imageHeight - rect.height) / 2);
      this.tx = U.clamp(this.tx, -limitX, limitX);
      this.ty = U.clamp(this.ty, -limitY, limitY);
    }

    applyTransform(disableAnimation = false, animate = true) {
      if (disableAnimation) this.imageBox.classList.add('no-anim');
      if (!animate) this.imageBox.classList.add('no-anim');
      const sx = this.flipX ? -1 : 1;
      const sy = this.flipY ? -1 : 1;
      const flip = (sx !== 1 || sy !== 1) ? ` scale(${sx}, ${sy})` : '';
      this.imageBox.style.transform = `translate3d(${this.tx}px, ${this.ty}px, 0) scale(${this.scale}) rotate(${this.userRotation}deg)${flip}`;
      if (this.image) this.image.style.imageRendering = this.scale >= 2 ? 'pixelated' : '';
      this.syncMinimap();
    }

    syncMinimap() {
      if (!HV.osd || typeof HV.osd.updateMinimap !== 'function') return;
      if (this.isShowingVideo() || !this.displayWidth || this.imageBox.hidden) {
        HV.osd.hideMinimap();
        return;
      }
      const rect = this.getStageRect();
      const rotated = this.userRotation % 180 !== 0;
      const imgW = (rotated ? this.displayHeight : this.displayWidth) * this.scale;
      const imgH = (rotated ? this.displayWidth : this.displayHeight) * this.scale;
      const needsMap = this.scale > this.fitScale * 1.35 && (imgW > rect.width + 24 || imgH > rect.height + 24);
      if (!needsMap) {
        HV.osd.hideMinimap();
        return;
      }
      HV.osd.updateMinimap({
        visible: true,
        src: this.loadedSrc || (this.activeImg && this.activeImg.src) || '',
        imageWidth: imgW,
        imageHeight: imgH,
        stageWidth: rect.width,
        stageHeight: rect.height,
        tx: this.tx,
        ty: this.ty,
        onJump: (nx, ny) => {
          this.tx = (0.5 - nx) * imgW;
          this.ty = (0.5 - ny) * imgH;
          this.zoomMode = 'free';
          this.clampPan(rect);
          this.applyTransform(true, false);
        }
      });
    }

    rotate(degrees) {
      if (this.isShowingVideo()) {
        if (this.miniPlayer && typeof this.miniPlayer.rotateVideo === 'function') {
          this.miniPlayer.rotateVideo(degrees);
        }
        return;
      }
      if (!this.displayWidth || this.imageBox.hidden) return;
      this.userRotation = ((this.userRotation + degrees) % 360 + 360) % 360;
      if (this.zoomMode === 'fit' || this.zoomMode === 'fit-width') {
        this.fitScale = this.computeFitScale(this.zoomMode);
        this.scale = this.fitScale;
      }
      this.tx = 0;
      this.ty = 0;
      this.imageBox.classList.remove('no-anim');
      this.applyTransform(false, true);
      this.updateControls();
      if (HV.osd) HV.osd.show(`旋转 ${this.userRotation}°`);
    }

    flipHorizontal() {
      if (this.isShowingVideo()) {
        if (this.miniPlayer && typeof this.miniPlayer.toggleVideoFlip === 'function') {
          this.miniPlayer.toggleVideoFlip('h');
        }
        return;
      }
      if (!this.displayWidth || this.imageBox.hidden) return;
      this.flipX = !this.flipX;
      this.imageBox.classList.remove('no-anim');
      this.applyTransform(false, true);
      this.updateControls();
      if (HV.osd) HV.osd.show(this.flipX ? '水平翻转' : '还原水平方向');
    }

    flipVertical() {
      if (this.isShowingVideo()) {
        if (this.miniPlayer && typeof this.miniPlayer.toggleVideoFlip === 'function') {
          this.miniPlayer.toggleVideoFlip('v');
        }
        return;
      }
      if (!this.displayWidth || this.imageBox.hidden) return;
      this.flipY = !this.flipY;
      this.imageBox.classList.remove('no-anim');
      this.applyTransform(false, true);
      this.updateControls();
      if (HV.osd) HV.osd.show(this.flipY ? '垂直翻转' : '还原垂直方向');
    }

    toggleZoomLock() {
      this.zoomLocked = !this.zoomLocked;
      if (HV.osd) HV.osd.show(this.zoomLocked ? '缩放锁定已开启' : '缩放锁定已关闭', this.zoomLocked ? '切图保持当前放大倍率' : '');
      return this.zoomLocked;
    }

    toggleFitActual(anchorPoint = null) {
      if (this.isShowingVideo() || !this.displayWidth || this.imageBox.hidden) return;
      const atFit = this.zoomMode === 'fit' || this.zoomMode === 'fit-width';
      if (!atFit) {
        this.setZoomMode('fit');
        return;
      }
      if (anchorPoint && this.scale > 0 && Math.abs(1 - this.scale) > 0.01) {
        const rect = this.getStageRect(true);
        const oldScale = this.scale;
        const nextScale = 1;
        const centerX = rect.width / 2;
        const centerY = rect.height / 2;
        const ratio = nextScale / oldScale;
        this.scale = nextScale;
        this.tx = anchorPoint.x - centerX - (anchorPoint.x - centerX - this.tx) * ratio;
        this.ty = anchorPoint.y - centerY - (anchorPoint.y - centerY - this.ty) * ratio;
        this.zoomMode = 'actual';
        this.clampPan(rect);
        this.applyTransform(false, true);
        this.updateControls();
        return;
      }
      this.setZoomMode('actual');
    }

    handleResize() {
      this.cachedStageRect = null;
      if (this.isShowingVideo() || !this.displayWidth || this.imageBox.hidden) return;
      if (this.zoomMode === 'fit' || this.zoomMode === 'fit-width') {
        this.fitScale = this.computeFitScale(this.zoomMode);
        this.scale = this.fitScale;
        this.tx = 0;
        this.ty = 0;
        this.applyTransform(true, false);
      } else {
        this.clampPan();
        this.applyTransform(true, false);
      }
      this.updateControls();
    }

    updateControls() {
      const hasImage = !this.isShowingVideo() && Boolean(this.displayWidth) && !this.imageBox.hidden;
      const percent = Math.round(this.scale * 100);
      this.zoomLabel.textContent = hasImage ? `${percent < 1 ? '<1' : percent}%` : '—';
      this.zoomLabel.title = hasImage
        ? `当前缩放 ${percent}% · 点击切换适应 / 100%`
        : '缩放';
      this.fitBtn.classList.toggle('is-active', hasImage && this.zoomMode === 'fit');
      this.actualBtn.classList.toggle('is-active', hasImage && this.zoomMode === 'actual');
      this.slideshowBtn.classList.toggle('is-active', this.slideshowRunning);
      const use = this.slideshowBtn.querySelector('use');
      if (use) use.setAttribute('href', this.slideshowRunning ? '#i-pause' : '#i-play');
      this.slideshowBtn.title = this.slideshowRunning ? '暂停幻灯片 (S)' : '幻灯片 (S)';
      this.infoBtn.classList.toggle('is-active', Boolean(this.root.dataset.infoActive === 'true'));
    }

    setInfoActive(active) {
      this.root.dataset.infoActive = active ? 'true' : 'false';
      this.infoBtn.classList.toggle('is-active', Boolean(active));
      this.infoBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
      const exifBadge = this.badges && this.badges.querySelector('[data-badge-action="info"]');
      if (exifBadge) {
        exifBadge.classList.toggle('is-active', Boolean(active));
        exifBadge.setAttribute('aria-pressed', active ? 'true' : 'false');
      }
    }

    /* ——— Slideshow ——— */

    startSlideshow() {
      if (this.slideshowRunning || this.files.length < 2 || !this.currentFile) return;
      this.slideshowRunning = true;
      this.updateControls();
      this.scheduleNextSlide();
    }

    stopSlideshow() {
      if (!this.slideshowRunning) {
        this.slideshowProgress.classList.remove('is-running');
        return;
      }
      this.slideshowRunning = false;
      clearTimeout(this.slideshowTimer);
      this.slideshowTimer = null;
      this.slideshowProgress.classList.remove('is-running');
      this.updateControls();
      if (this.callbacks.onSlideshowChange) this.callbacks.onSlideshowChange(false);
    }

    toggleSlideshow() {
      if (this.slideshowRunning) this.stopSlideshow();
      else this.startSlideshow();
    }

    isSlideshowRunning() {
      return this.slideshowRunning;
    }

    scheduleNextSlide() {
      clearTimeout(this.slideshowTimer);
      if (!this.slideshowRunning) return;
      const seconds = Math.max(2, Math.min(Number(this.getSlideInterval()) || 4, 30));
      this.slideshowProgress.style.setProperty('--slide-duration', `${seconds}s`);
      this.slideshowProgress.classList.remove('is-running');
      void this.slideshowProgress.offsetWidth;
      this.slideshowProgress.classList.add('is-running');
      this.slideshowTimer = setTimeout(() => {
        if (!this.slideshowRunning) return;
        if (this.callbacks.onNavigate) this.callbacks.onNavigate(1, { auto: true });
        this.scheduleNextSlide();
        if (this.callbacks.onSlideshowChange) this.callbacks.onSlideshowChange(true);
      }, seconds * 1000);
    }

    restartSlideshowTimer() {
      if (this.slideshowRunning) this.scheduleNextSlide();
    }

    /* ——— Actions ——— */

    requestNavigate(delta) {
      if (!this.files.length) return;
      if (this.callbacks.onNavigate) this.callbacks.onNavigate(delta, { auto: false });
    }

    step(delta) {
      this.requestNavigate(delta);
    }

    handleToolbarAction(action) {
      switch (action) {
        case 'prev':
          this.requestNavigate(-1);
          break;
        case 'next':
          this.requestNavigate(1);
          break;
        case 'zoom-in':
          this.zoomBy(1.25);
          break;
        case 'zoom-out':
          this.zoomBy(1 / 1.25);
          break;
        case 'toggle-zoom':
          this.toggleFitActual();
          break;
        case 'fit':
          this.setZoomMode('fit');
          break;
        case 'actual':
          this.setZoomMode('actual');
          break;
        case 'fit-width':
          this.setZoomMode('fit-width');
          break;
        case 'rotate-right':
          this.rotate(90);
          break;
        case 'rotate-left':
          this.rotate(-90);
          break;
        case 'flip-h':
          this.flipHorizontal();
          break;
        case 'slideshow':
          this.toggleSlideshow();
          if (this.callbacks.onSlideshowChange) {
            this.callbacks.onSlideshowChange(this.slideshowRunning);
          }
          break;
        case 'info':
          if (this.callbacks.onInfoToggle) this.callbacks.onInfoToggle();
          break;
        case 'feed':
          if (this.callbacks.onFeedRequest) this.callbacks.onFeedRequest();
          break;
        case 'more':
          if (this.callbacks.onMore) this.callbacks.onMore(this.moreBtn);
          break;
        default:
          break;
      }
    }

    preloadNeighbors(seq = this.switchSeq) {
      clearTimeout(this.preloadTimer);
      if (this.files.length < 2 || this.index < 0) return;
      this.preloadTimer = setTimeout(() => {
        if (seq !== this.switchSeq || this.files.length < 2) return;
        const len = this.files.length;
        const seen = new Set();
        const targets = [];
        for (const delta of [1, -1, 2, -2]) {
          const idx = ((this.index + delta) % len + len) % len;
          const neighbor = this.files[idx];
          if (!neighbor || U.isVideoFile(neighbor) || seen.has(neighbor.path)) continue;
          if (this.currentFile && neighbor.path === this.currentFile.path) continue;
          seen.add(neighbor.path);
          targets.push(neighbor);
        }
        const keepCacheSize = 8;
        const warm = (url) => {
          if (!url) return;
          if (this.preloadCache.has(url)) {
            // Refresh LRU order
            const existing = this.preloadCache.get(url);
            this.preloadCache.delete(url);
            this.preloadCache.set(url, existing);
            return;
          }
          const img = new Image();
          img.decoding = 'async';
          img.src = url;
          if (typeof img.decode === 'function') {
            img.decode().catch(() => {});
          }
          this.preloadCache.set(url, img);
          while (this.preloadCache.size > keepCacheSize) {
            const oldestKey = this.preloadCache.keys().next().value;
            const oldestImg = this.preloadCache.get(oldestKey);
            this.preloadCache.delete(oldestKey);
            try { if (oldestImg) oldestImg.src = ''; } catch {}
          }
        };
        for (const target of targets) {
          if (U.needsTranscode(target)) {
            const cKey = `${target.path}|${target.mtimeMs || 0}|${target.size || 0}`;
            if (this.sourceUrlCache.has(cKey)) {
              warm(this.sourceUrlCache.get(cKey));
            } else {
              this.honey.fullImage(target.path)
                .then((result) => {
                  const u = result && result.url;
                  if (u) {
                    if (this.sourceUrlCache.size >= 256) {
                      this.sourceUrlCache.delete(this.sourceUrlCache.keys().next().value);
                    }
                    this.sourceUrlCache.set(cKey, u);
                    warm(u);
                  }
                })
                .catch(() => {});
            }
          } else {
            warm(target.url);
          }
        }
      }, 30);
    }

    /* ——— Events ——— */

    bindEvents() {
      this.stage.addEventListener('wheel', (event) => this.onWheel(event), { passive: false });
      this.stage.addEventListener('pointerdown', (event) => this.onPointerDown(event));
      this.stage.addEventListener('pointermove', (event) => this.onPointerMove(event));
      this.stage.addEventListener('pointerup', (event) => this.onPointerUp(event));
      this.stage.addEventListener('pointercancel', (event) => this.onPointerUp(event));
      this.stage.addEventListener('dblclick', (event) => {
        if (event.target.closest('.viewer-video-stage')) return;
        event.preventDefault();
        const rect = this.stage.getBoundingClientRect();
        this.toggleFitActual({ x: event.clientX - rect.left, y: event.clientY - rect.top });
      });
      this.stage.addEventListener('mouseup', (event) => {
        if (event.button === 3) {
          event.preventDefault();
          this.requestNavigate(-1);
        } else if (event.button === 4) {
          event.preventDefault();
          this.requestNavigate(1);
        }
      });
      this.stage.addEventListener('contextmenu', (event) => {
        event.preventDefault();
        if (this.callbacks.onContextMenu) {
          this.callbacks.onContextMenu({ x: event.clientX, y: event.clientY, file: this.currentFile });
        }
      });

      this.stagePrevBtn.addEventListener('click', () => this.requestNavigate(-1));
      this.stageNextBtn.addEventListener('click', () => this.requestNavigate(1));
      this.retryBtn.addEventListener('click', () => {
        if (this.currentFile) this.showIndex(this.index, { force: true });
      });

      // Video stage controls
      if (this.videoSlot) {
        this.videoSlot.addEventListener('click', () => {
          if (this.isStageVideoActive()) this.miniPlayer.togglePlay();
        });
      }
      if (this.vcPlayBtn) {
        this.vcPlayBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (this.miniPlayer) this.miniPlayer.togglePlay();
        });
      }
      if (this.vcMuteBtn) {
        this.vcMuteBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (this.miniPlayer) this.miniPlayer.toggleMute();
        });
      }
      if (this.vcVolume) {
        this.vcVolume.addEventListener('input', () => {
          const val = Number(this.vcVolume.value);
          this.vcVolume.style.setProperty('--range-pct', `${Math.round(val * 100)}%`);
          if (this.volRaf) return;
          this.volRaf = requestAnimationFrame(() => {
            this.volRaf = 0;
            if (this.miniPlayer) this.miniPlayer.setVolume(this.vcVolume.value);
          });
        });
      }
      if (this.vcRateBtn) {
        this.vcRateBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (this.miniPlayer) {
            const r = this.miniPlayer.cycleRate();
            if (HV.osd && r) HV.osd.show(`${r}x 倍速`);
          }
        });
      }
      if (this.vcLoopBtn) {
        this.vcLoopBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (this.miniPlayer && typeof this.miniPlayer.cycleLoopMode === 'function') {
            this.miniPlayer.cycleLoopMode();
            this.syncVideoControls();
          }
        });
      }
      if (this.vcTracksBtn) {
        this.vcTracksBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (this.callbacks.onOpenVideoTracks) this.callbacks.onOpenVideoTracks(this.vcTracksBtn);
        });
      }
      if (this.vcShotBtn) {
        this.vcShotBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (this.callbacks.onVideoScreenshot) this.callbacks.onVideoScreenshot();
        });
      }
      if (this.vcBoxZoomBtn) {
        this.vcBoxZoomBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (this.miniPlayer && typeof this.miniPlayer.toggleBoxZoomMode === 'function') {
            this.miniPlayer.toggleBoxZoomMode();
            this.syncVideoControls();
          }
        });
      }
      if (this.vcZoomResetBtn) {
        this.vcZoomResetBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (this.miniPlayer && typeof this.miniPlayer.resetVideoZoom === 'function') {
            this.miniPlayer.resetVideoZoom(false);
            this.syncVideoControls();
          }
        });
      }
      // HTML5 fallback interactive box-zoom drag selection & zoomed pan
      if (this.videoBoxZoomOverlay) {
        this.videoBoxZoomOverlay.addEventListener('pointerdown', (e) => {
          if (e.button !== 0 || !this.videoSlot) return;
          e.preventDefault();
          e.stopPropagation();
          const rect = this.videoSlot.getBoundingClientRect();
          const x = U.clamp(e.clientX - rect.left, 0, rect.width);
          const y = U.clamp(e.clientY - rect.top, 0, rect.height);
          this.videoBoxDrag = { pointerId: e.pointerId, startX: x, startY: y, curX: x, curY: y, rect };
          try { this.videoBoxZoomOverlay.setPointerCapture(e.pointerId); } catch {}
          if (this.videoBoxZoomRect) {
            this.videoBoxZoomRect.hidden = false;
            this.videoBoxZoomRect.style.left = `${rect.left - this.videoStage.getBoundingClientRect().left + x}px`;
            this.videoBoxZoomRect.style.top = `${rect.top - this.videoStage.getBoundingClientRect().top + y}px`;
            this.videoBoxZoomRect.style.width = '0px';
            this.videoBoxZoomRect.style.height = '0px';
          }
        });
        this.videoBoxZoomOverlay.addEventListener('pointermove', (e) => {
          if (!this.videoBoxDrag || e.pointerId !== this.videoBoxDrag.pointerId) return;
          const r = this.videoBoxDrag.rect;
          const x = U.clamp(e.clientX - r.left, 0, r.width);
          const y = U.clamp(e.clientY - r.top, 0, r.height);
          this.videoBoxDrag.curX = x;
          this.videoBoxDrag.curY = y;
          if (this.videoBoxZoomRect) {
            const sr = this.videoStage.getBoundingClientRect();
            const l = Math.min(this.videoBoxDrag.startX, x);
            const t = Math.min(this.videoBoxDrag.startY, y);
            this.videoBoxZoomRect.style.left = `${r.left - sr.left + l}px`;
            this.videoBoxZoomRect.style.top = `${r.top - sr.top + t}px`;
            this.videoBoxZoomRect.style.width = `${Math.abs(x - this.videoBoxDrag.startX)}px`;
            this.videoBoxZoomRect.style.height = `${Math.abs(y - this.videoBoxDrag.startY)}px`;
          }
        });
        const finishBoxDrag = (e, canceled) => {
          if (!this.videoBoxDrag || e.pointerId !== this.videoBoxDrag.pointerId) return;
          const d = this.videoBoxDrag;
          this.videoBoxDrag = null;
          try { this.videoBoxZoomOverlay.releasePointerCapture(e.pointerId); } catch {}
          if (this.videoBoxZoomRect) this.videoBoxZoomRect.hidden = true;
          if (!canceled && this.miniPlayer && typeof this.miniPlayer.commitHtml5BoxZoom === 'function') {
            this.miniPlayer.commitHtml5BoxZoom(d.startX, d.startY, d.curX, d.curY, d.rect.width, d.rect.height);
          } else if (this.miniPlayer && typeof this.miniPlayer.setBoxZoomMode === 'function') {
            this.miniPlayer.setBoxZoomMode(false);
          }
          this.syncVideoControls();
        };
        this.videoBoxZoomOverlay.addEventListener('pointerup', (e) => finishBoxDrag(e, false));
        this.videoBoxZoomOverlay.addEventListener('pointercancel', (e) => finishBoxDrag(e, true));
      }
      if (this.videoSlot) {
        this.videoSlot.addEventListener('pointerdown', (e) => {
          if (e.button !== 0 || !this.miniPlayer || this.miniPlayer.mpvActive) return;
          const zs = this.miniPlayer.getVideoZoomState ? this.miniPlayer.getVideoZoomState() : { scale: 1 };
          if (zs.scale <= 1.01) return;
          const r = this.videoSlot.getBoundingClientRect();
          this.videoPanDrag = { pointerId: e.pointerId, lastX: e.clientX, lastY: e.clientY, w: r.width, h: r.height, moved: false };
          try { this.videoSlot.setPointerCapture(e.pointerId); } catch {}
        });
        this.videoSlot.addEventListener('pointermove', (e) => {
          if (!this.videoPanDrag || e.pointerId !== this.videoPanDrag.pointerId) return;
          const dx = e.clientX - this.videoPanDrag.lastX;
          const dy = e.clientY - this.videoPanDrag.lastY;
          if (!this.videoPanDrag.moved && (Math.abs(dx) >= 4 || Math.abs(dy) >= 4)) this.videoPanDrag.moved = true;
          if (this.videoPanDrag.moved) {
            this.videoPanDrag.lastX = e.clientX;
            this.videoPanDrag.lastY = e.clientY;
            this.miniPlayer.panHtml5By(dx, dy, this.videoPanDrag.w, this.videoPanDrag.h);
          }
        });
        const endVideoPan = (e) => {
          if (!this.videoPanDrag || e.pointerId !== this.videoPanDrag.pointerId) return;
          try { this.videoSlot.releasePointerCapture(e.pointerId); } catch {}
          this.videoPanDrag = null;
        };
        this.videoSlot.addEventListener('pointerup', endVideoPan);
        this.videoSlot.addEventListener('pointercancel', endVideoPan);
      }
      if (this.vcSeek) {
        this.vcSeek.addEventListener('pointerdown', (e) => {
          this.videoSeeking = true;
          try { this.vcSeek.setPointerCapture(e.pointerId); } catch {}
        });
        this.vcSeek.addEventListener('input', () => {
          const frac = Number(this.vcSeek.value) / 1000;
          this.vcSeek.style.setProperty('--range-pct', `${(frac * 100).toFixed(2)}%`);
          if (this.seekRaf) return;
          this.seekRaf = requestAnimationFrame(() => {
            this.seekRaf = 0;
            if (this.miniPlayer) this.miniPlayer.seekFraction(Number(this.vcSeek.value) / 1000);
          });
        });
        const endSeek = (e) => {
          if (!this.videoSeeking) return;
          this.videoSeeking = false;
          try { if (e && e.pointerId != null) this.vcSeek.releasePointerCapture(e.pointerId); } catch {}
          if (this.miniPlayer) this.miniPlayer.seekFraction(Number(this.vcSeek.value) / 1000);
        };
        this.vcSeek.addEventListener('pointerup', endSeek);
        this.vcSeek.addEventListener('pointercancel', endSeek);
        this.vcSeek.addEventListener('change', endSeek);
      }
      if (this.vcRtxBtn) {
        this.vcRtxBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          const next = !this.rtxVsrEnabled;
          this.applyRtxVsr(next);
          if (this.callbacks.onToggleRtxVsr) this.callbacks.onToggleRtxVsr(next);
        });
      }
      if (this.vcHdrBtn) {
        this.vcHdrBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (this.callbacks.onToggleRtxHdr) this.callbacks.onToggleRtxHdr();
        });
      }
      if (this.vcMiniBtn) {
        this.vcMiniBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (this.currentFile && this.callbacks.onPopOutVideo) {
            this.callbacks.onPopOutVideo(this.currentFile);
          } else if (this.miniPlayer && this.currentFile) {
            this.miniPlayer.popOut(this.currentFile);
            this.syncVideoStagePresentation(this.currentFile);
          }
        });
      }
      if (this.vcPipBtn) {
        this.vcPipBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (this.miniPlayer) this.miniPlayer.requestSystemPip();
        });
      }
      if (this.vcFullscreenBtn) {
        this.vcFullscreenBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (this.callbacks.onFullscreenToggle) this.callbacks.onFullscreenToggle();
        });
      }
      if (this.videoReturnBtn) {
        this.videoReturnBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          const targetFile = (this.miniPlayer && this.miniPlayer.getActiveFile()) || this.currentFile;
          if (!targetFile) return;
          if (this.callbacks.onReturnFromMini) {
            this.callbacks.onReturnFromMini(targetFile);
            return;
          }
          if (this.miniPlayer && this.videoSlot) {
            this.miniPlayer.mountToStage(this.videoSlot, targetFile, { autoplay: true, force: true });
            this.syncVideoStagePresentation(targetFile);
          }
        });
      }
      if (this.videoSystemBtn) {
        this.videoSystemBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (this.currentFile && this.honey && typeof this.honey.openFileExternal === 'function') {
            this.honey.openFileExternal(this.currentFile.path).catch(() => {});
          }
        });
      }
      if (this.videoRetryBtn) {
        this.videoRetryBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (this.currentFile) this.showIndex(this.index, { force: true });
        });
      }

      this.badges.addEventListener('click', (event) => {
        if (event.target.closest('[data-live]')) {
          this.playLive();
          return;
        }
        if (event.target.closest('[data-badge-action="info"]')) {
          this.handleToolbarAction('info');
        }
      });
      this.liveFab.addEventListener('click', () => this.playLive());
      this.liveCloseBtn.addEventListener('click', () => this.closeLive());
      this.liveLayer.addEventListener('click', (event) => {
        if (event.target === this.liveLayer) this.closeLive();
      });
      this.livePlayer.addEventListener('error', () => {
        if (!this.liveLayer.hidden) this.liveError.hidden = false;
      });
      this.livePlayer.addEventListener('ended', () => {
        this.closeLive();
      });

      this.toolbar.addEventListener('click', (event) => {
        const button = event.target.closest('[data-action]');
        if (!button || button.disabled) return;
        this.handleToolbarAction(button.dataset.action);
      });
    }

    onWheel(event) {
      if (this.isShowingVideo()) {
        // Allow wheel navigation between items when viewing video (unless over range input)
        if (event.target.closest('.video-controls')) return;
        event.preventDefault();
        const delta = event.deltaY;
        if (!delta) return;
        const now = performance.now();
        if (now - this.wheelNavAt < 160) return;
        this.wheelNavAt = now;
        this.requestNavigate(delta > 0 ? 1 : -1);
        return;
      }
      if (!this.displayWidth || this.imageBox.hidden) return;
      event.preventDefault();
      const rect = this.stage.getBoundingClientRect();
      let delta = event.deltaY;
      if (event.deltaMode === 1) delta *= 16;
      else if (event.deltaMode === 2) delta *= rect.height;
      if (!delta) return;

      const now = performance.now();
      if (now - this.lastWheelEventAt > 220) this.wheelNavAccum = 0;
      this.lastWheelEventAt = now;

      const wheelMode = this.getWheelMode();
      const shouldZoom = wheelMode === 'zoom'
        ? !(event.ctrlKey || event.metaKey)
        : (event.ctrlKey || event.metaKey);

      if (shouldZoom) {
        this.wheelNavAccum = 0;
        const factor = Math.exp(-delta * 0.0016);
        this.zoomBy(factor, { x: event.clientX - rect.left, y: event.clientY - rect.top });
        return;
      }

      this.wheelNavAccum += delta;
      if (now - this.wheelNavAt < 100) return;
      if (Math.abs(this.wheelNavAccum) < 28) return;
      const direction = this.wheelNavAccum > 0 ? 1 : -1;
      this.wheelNavAccum = 0;
      this.wheelNavAt = now;
      this.requestNavigate(direction);
    }

    onPointerDown(event) {
      if (this.isShowingVideo() || !this.displayWidth || this.imageBox.hidden) return;
      if (event.button !== 0 && event.button !== 1) return;
      event.preventDefault();
      this.drag = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        startTx: this.tx,
        startTy: this.ty,
        moved: false
      };
      this.stage.classList.add('dragging');
      this.imageBox.classList.add('no-anim');
      try {
        this.stage.setPointerCapture(event.pointerId);
      } catch {
        // ignore
      }
    }

    onPointerMove(event) {
      if (!this.drag || event.pointerId !== this.drag.pointerId) return;
      this.pendingDragPoint = { x: event.clientX, y: event.clientY };
      if (this.dragRaf) return;
      this.dragRaf = requestAnimationFrame(() => {
        this.dragRaf = 0;
        if (!this.drag || !this.pendingDragPoint) return;
        const dx = this.pendingDragPoint.x - this.drag.startX;
        const dy = this.pendingDragPoint.y - this.drag.startY;
        if (Math.abs(dx) + Math.abs(dy) > 2) this.drag.moved = true;
        const prevTx = this.tx;
        const prevTy = this.ty;
        this.tx = this.drag.startTx + dx;
        this.ty = this.drag.startTy + dy;
        this.clampPan();
        if (this.tx !== prevTx || this.ty !== prevTy) {
          this.zoomMode = 'free';
        }
        this.applyTransform(true, false);
      });
    }

    onPointerUp(event) {
      if (!this.drag || event.pointerId !== this.drag.pointerId) return;
      if (this.dragRaf) {
        cancelAnimationFrame(this.dragRaf);
        this.dragRaf = 0;
      }
      this.pendingDragPoint = null;
      this.stage.classList.remove('dragging');
      this.imageBox.classList.remove('no-anim');
      try {
        this.stage.releasePointerCapture(event.pointerId);
      } catch {
        // ignore
      }
      this.drag = null;
      this.updateControls();
    }
  }

  HV.Viewer = Viewer;
})();
