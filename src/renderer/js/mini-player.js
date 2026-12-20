'use strict';

(function () {
  const HV = window.HV = window.HV || {};
  const U = HV.utils;
  const { qs } = U;

  const RATES = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];
  const LOOP_MODES = ['next', 'repeat-one', 'pause'];
  const SAFE_TOP = 56;
  const SAFE_BOTTOM = 72;
  const SAFE_SIDE = 20;
  const MIN_WIDTH = 240;
  const MAX_WIDTH = 640;

  class MiniPlayer {
    constructor(options = {}) {
      this.callbacks = options.callbacks || {};
      this.store = options.store || HV.store;

      this.host = qs('#miniPlayerHost');
      this.card = qs('#miniPlayerCard');
      this.videoSlot = qs('#miniPlayerVideoSlot');
      this.overlay = qs('#miniPlayerOverlay');
      this.dragHandle = qs('#miniPlayerDragHandle');
      this.titleEl = qs('#miniPlayerTitle');
      this.returnBtn = qs('#miniPlayerReturnBtn');
      this.collapseBtn = qs('#miniPlayerCollapseBtn');
      this.closeBtn = qs('#miniPlayerCloseBtn');
      this.playBtn = qs('#miniPlayerPlayBtn');
      this.seekEl = qs('#miniPlayerSeek');
      this.timeEl = qs('#miniPlayerTime');
      this.muteBtn = qs('#miniPlayerMuteBtn');
      this.resizeHandle = qs('#miniPlayerResize');

      this.tabEl = qs('#miniPlayerTab');
      this.expandBtn = qs('#miniPlayerExpandBtn');
      this.tabTitleEl = qs('#miniPlayerTabTitle');
      this.tabPlayBtn = qs('#miniPlayerTabPlayBtn');
      this.tabCloseBtn = qs('#miniPlayerTabCloseBtn');

      this.prefs = this.store && typeof this.store.loadMiniPlayer === 'function'
        ? this.store.loadMiniPlayer()
        : { corner: 'bottom-right', width: 340, collapsed: false, muted: false, volume: 1, playbackRate: 1 };

      // Single shared <video> DOM element reused across main stage and floating mini-player
      this.video = document.createElement('video');
      this.video.id = 'sharedVideoEl';
      this.video.className = 'shared-video-el';
      this.video.playsInline = true;
      this.video.preload = 'metadata';
      this.video.controls = false;
      this.video.volume = U.clamp(Number(this.prefs.volume) || 1, 0, 1);
      this.video.muted = Boolean(this.prefs.muted);
      this.video.playbackRate = Number(this.prefs.playbackRate) || 1;

      this.activeFile = null;
      this.mode = 'idle'; // 'idle' | 'stage' | 'mini' | 'global-mini'
      this.stageSlot = null;
      this.globalWindowOpen = false;
      this.rtxVsr = true;
      this.rtxThreshold = '1080';
      this.hdrPassthrough = true;
      this.rtxHdr = false;
      this.subtitleBlobUrl = '';
      this.streamCache = new Map();
      this.transcodeTried = new Set();
      this.seeking = false;
      this.dragState = null;
      this.resizeState = null;

      // v3.0: Native embedded libmpv-2.dll engine state
      this.mpvAvailable = false;
      this.mpvActive = false;
      this.mpvOccluded = false;
      this.mpvState = null;
      this.mpvPollTimer = null;
      this.mpvPollInFlight = false;
      this.mpvResizeObserver = null;
      this.mpvEofPath = '';
      this.mpvLoadSeq = 0;
      this.mpvProbeDone = false;
      this.loopMode = (this.prefs && LOOP_MODES.includes(this.prefs.loopMode)) ? this.prefs.loopMode : 'next';
      this.videoRotation = 0;
      this.videoFlipH = false;
      this.videoFlipV = false;
      this.abLoopState = 0; // 0=off, 1=A set, 2=A-B active
      this.tempSpeedPrev = null;
      this.videoZoomState = { scale: 1, panX: 0, panY: 0, boxZoomMode: false };
      this.mpvProbePromise = this.probeMpv();

      this.bindEvents();
      this.applyHostGeometry();
    }

    async probeMpv() {
      if (!window.honey || typeof window.honey.mpvStatus !== 'function') {
        this.mpvAvailable = false;
        this.mpvProbeDone = true;
        return false;
      }
      try {
        const st = await window.honey.mpvStatus('main');
        this.mpvAvailable = Boolean(st && st.available);
        this.mpvState = st || null;
        this.mpvProbeDone = true;
        return this.mpvAvailable;
      } catch {
        this.mpvAvailable = false;
        this.mpvProbeDone = true;
        return false;
      }
    }

    getTelemetry() {
      if (this.mpvActive && this.mpvState && this.mpvState.available !== false) {
        return {
          engine: 'libmpv',
          available: true,
          paused: Boolean(this.mpvState.paused),
          muted: Boolean(this.mpvState.muted),
          volume: Number.isFinite(this.mpvState.volume) ? this.mpvState.volume : 1,
          playbackRate: Number.isFinite(this.mpvState.playbackRate) ? this.mpvState.playbackRate : 1,
          currentTime: Number.isFinite(this.mpvState.timePos) ? this.mpvState.timePos : 0,
          duration: Number.isFinite(this.mpvState.duration) ? this.mpvState.duration : 0,
          videoWidth: Number(this.mpvState.videoWidth) || 0,
          videoHeight: Number(this.mpvState.videoHeight) || 0,
          displayWidth: Number(this.mpvState.displayWidth) || Number(this.mpvState.videoWidth) || 0,
          displayHeight: Number(this.mpvState.displayHeight) || Number(this.mpvState.videoHeight) || 0,
          videoZoomScale: Number(this.mpvState.videoZoomScale) || this.videoZoomState.scale || 1,
          boxZoomMode: Boolean(this.mpvState.boxZoomMode || this.videoZoomState.boxZoomMode),
          hwdec: this.mpvState.hwdecCurrent || '',
          videoCodec: this.mpvState.videoCodec || '',
          audioCodec: this.mpvState.audioCodec || '',
          rtxVsrEnabled: Boolean(this.mpvState.rtxVsrEnabled),
          rtxVsrActive: Boolean(this.mpvState.rtxVsrActive),
          rtxVsrScale: Number(this.mpvState.rtxVsrScale) || 1,
          rtxVsrStatusText: this.mpvState.rtxVsrStatusText || '',
          hdrPassthroughEnabled: this.mpvState.hdrPassthroughEnabled !== false,
          hdrOutputActive: Boolean(this.mpvState.hdrOutputActive),
          rtxHdrEnabled: Boolean(this.mpvState.rtxHdrEnabled),
          rtxHdrActive: Boolean(this.mpvState.rtxHdrActive),
          displayHdrActive: Boolean(this.mpvState.displayHdrActive),
          hdrStatusText: this.mpvState.hdrStatusText || ''
        };
      }
      return {
        engine: 'html5',
        available: this.mpvAvailable,
        paused: Boolean(this.video.paused || this.video.ended),
        muted: Boolean(this.video.muted || this.video.volume === 0),
        volume: Number.isFinite(this.video.volume) ? this.video.volume : 1,
        playbackRate: Number(this.video.playbackRate) || 1,
        currentTime: Number.isFinite(this.video.currentTime) ? this.video.currentTime : 0,
        duration: Number.isFinite(this.video.duration) ? this.video.duration : 0,
        videoWidth: this.video.videoWidth || 0,
        videoHeight: this.video.videoHeight || 0,
        hwdec: '',
        videoCodec: '',
        audioCodec: '',
        rtxVsrEnabled: Boolean(this.rtxVsr),
        rtxVsrActive: false,
        rtxVsrScale: 1,
        videoZoomScale: this.videoZoomState.scale || 1,
        boxZoomMode: Boolean(this.videoZoomState.boxZoomMode),
        rtxVsrStatusText: this.mpvAvailable ? 'RTX 超分待机' : '内置播放器（放 libmpv-2.dll 开启真超分）',
        hdrPassthroughEnabled: Boolean(this.hdrPassthrough),
        hdrOutputActive: false,
        rtxHdrEnabled: Boolean(this.rtxHdr),
        rtxHdrActive: false,
        displayHdrActive: false,
        hdrStatusText: ''
      };
    }

    getVideoZoomState() {
      return { ...this.videoZoomState };
    }

    applyHtml5ZoomTransform() {
      if (this.mpvActive || !this.video) return;
      const { scale, panX, panY } = this.videoZoomState;
      const parts = [];
      if (scale > 1.001) {
        parts.push(`translate(${(panX * scale * 100).toFixed(3)}%, ${(panY * scale * 100).toFixed(3)}%)`);
        parts.push(`scale(${scale.toFixed(4)})`);
      }
      if (this.videoRotation) parts.push(`rotate(${this.videoRotation}deg)`);
      if (this.videoFlipH || this.videoFlipV) {
        parts.push(`scale(${this.videoFlipH ? -1 : 1}, ${this.videoFlipV ? -1 : 1})`);
      }
      this.video.style.transform = parts.join(' ');
      this.video.style.transformOrigin = 'center center';
    }

    setBoxZoomMode(enabled) {
      const next = Boolean(enabled);
      this.videoZoomState.boxZoomMode = next;
      if (this.mpvActive && window.honey && typeof window.honey.mpvSetZoomMode === 'function') {
        window.honey.mpvSetZoomMode('main', next).catch(() => {});
      }
      if (HV.osd) {
        HV.osd.show(
          next ? '画框局部放大' : '退出画框放大',
          next ? '在视频画面拖出区域 · 按 Esc 取消' : ''
        );
      }
      this.emitState();
      return next;
    }

    toggleBoxZoomMode() {
      return this.setBoxZoomMode(!this.videoZoomState.boxZoomMode);
    }

    resetVideoZoom(silent = false) {
      const wasActive = this.videoZoomState.scale > 1.01 || this.videoZoomState.boxZoomMode;
      this.videoZoomState = { scale: 1, panX: 0, panY: 0, boxZoomMode: false };
      if (this.mpvActive && window.honey && typeof window.honey.mpvResetZoom === 'function') {
        window.honey.mpvResetZoom('main').catch(() => {});
      } else {
        this.applyHtml5ZoomTransform();
      }
      if (!silent && wasActive && HV.osd) {
        HV.osd.show('视频缩放', '已复位 1.0x');
      }
      this.emitState();
    }

    commitHtml5BoxZoom(x0, y0, x1, y1, cw, ch) {
      this.videoZoomState.boxZoomMode = false;
      if (cw < 16 || ch < 16) {
        this.emitState();
        return false;
      }
      const left = Math.max(0, Math.min(cw, Math.min(x0, x1)));
      const right = Math.max(0, Math.min(cw, Math.max(x0, x1)));
      const top = Math.max(0, Math.min(ch, Math.min(y0, y1)));
      const bottom = Math.max(0, Math.min(ch, Math.max(y0, y1)));
      const bw = right - left;
      const bh = bottom - top;
      if (bw < 16 || bh < 16) {
        this.emitState();
        return false;
      }
      const vw = (this.video && this.video.videoWidth) || cw;
      const vh = (this.video && this.video.videoHeight) || ch;
      const vr = vw / Math.max(1, vh);
      const cr = cw / Math.max(1, ch);
      const w0 = vr > cr ? cw : ch * vr;
      const h0 = vr > cr ? cw / vr : ch;
      const curScale = Math.max(1, Math.min(8, this.videoZoomState.scale || 1));
      const u = ((left + right) * 0.5 - cw * 0.5) / (w0 * curScale) - (this.videoZoomState.panX || 0);
      const v = ((top + bottom) * 0.5 - ch * 0.5) / (h0 * curScale) - (this.videoZoomState.panY || 0);
      const nextScale = Math.max(1, Math.min(8, curScale * Math.min(cw / bw, ch / bh)));
      const maxX = Math.max(0, (w0 * nextScale - cw) / (2 * w0 * nextScale));
      const maxY = Math.max(0, (h0 * nextScale - ch) / (2 * h0 * nextScale));
      const panX = Math.max(-maxX, Math.min(maxX, -u));
      const panY = Math.max(-maxY, Math.min(maxY, -v));
      this.videoZoomState = { scale: nextScale, panX, panY, boxZoomMode: false };
      this.applyHtml5ZoomTransform();
      if (HV.osd) HV.osd.show(`局部放大 ${nextScale.toFixed(1)}x`, '拖动平移 · 按 0 复位');
      this.emitState();
      return true;
    }

    panHtml5By(dx, dy, cw, ch) {
      if (this.mpvActive || this.videoZoomState.scale <= 1.001) return;
      const vw = (this.video && this.video.videoWidth) || cw;
      const vh = (this.video && this.video.videoHeight) || ch;
      const vr = vw / Math.max(1, vh);
      const cr = cw / Math.max(1, ch);
      const w0 = vr > cr ? cw : ch * vr;
      const h0 = vr > cr ? cw / vr : ch;
      const s = this.videoZoomState.scale;
      const maxX = Math.max(0, (w0 * s - cw) / (2 * w0 * s));
      const maxY = Math.max(0, (h0 * s - ch) / (2 * h0 * s));
      this.videoZoomState.panX = Math.max(-maxX, Math.min(maxX, this.videoZoomState.panX + dx / (w0 * s)));
      this.videoZoomState.panY = Math.max(-maxY, Math.min(maxY, this.videoZoomState.panY + dy / (h0 * s)));
      this.applyHtml5ZoomTransform();
    }

    getDisplayHeightPx() {
      return Math.round((window.screen && window.screen.height ? window.screen.height : 1440) * (window.devicePixelRatio || 1));
    }

    getRtxTargetHeightPx() {
      switch (this.rtxThreshold) {
        case '720':
          return 1080;
        case '1080':
          return 1440;
        case '1440':
          return 2160;
        case 'all':
          return 4320;
        default:
          return this.getDisplayHeightPx();
      }
    }

    syncMpvBounds() {
      if (!this.mpvActive || !window.honey || typeof window.honey.mpvSetBounds !== 'function') return;
      if (this.mpvOccluded || this.mode !== 'stage' || !this.stageSlot || !this.stageSlot.offsetParent) {
        window.honey.mpvHide('main', false).catch(() => {});
        return;
      }
      const rect = this.stageSlot.getBoundingClientRect();
      let safeTop = rect.top;
      let safeBottom = rect.bottom;
      let safeLeft = rect.left;
      let safeRight = rect.right;
      const fullscreenIdle = document.body.classList.contains('fullscreen')
        && document.body.classList.contains('is-idle');

      if (!fullscreenIdle) {
        const leftHudSelectors = ['.stage-nav.prev', '#railHandle'];
        for (const sel of leftHudSelectors) {
          const el = document.querySelector(sel);
          if (!el || el.hidden || !el.offsetParent) continue;
          const st = window.getComputedStyle(el);
          if (st.visibility === 'hidden' || st.display === 'none' || Number(st.opacity) <= 0.01) continue;
          const lRect = el.getBoundingClientRect();
          if (lRect.width > 0 && lRect.height > 0 && lRect.bottom > safeTop && lRect.top < safeBottom) {
            if (lRect.right > safeLeft && lRect.left < safeLeft + 120) {
              safeLeft = Math.max(safeLeft, Math.ceil(lRect.right) + 8);
            }
          }
        }

        const rightHudSelectors = ['.stage-nav.next'];
        for (const sel of rightHudSelectors) {
          const el = document.querySelector(sel);
          if (!el || el.hidden || !el.offsetParent) continue;
          const st = window.getComputedStyle(el);
          if (st.visibility === 'hidden' || st.display === 'none' || Number(st.opacity) <= 0.01) continue;
          const rRect = el.getBoundingClientRect();
          if (rRect.width > 0 && rRect.height > 0 && rRect.bottom > safeTop && rRect.top < safeBottom) {
            if (rRect.left < safeRight && rRect.right > safeRight - 120) {
              safeRight = Math.min(safeRight, Math.floor(rRect.left) - 8);
            }
          }
        }

        const topHudSelectors = [
          '.viewer-topbar .vt-left',
          '.viewer-topbar .vt-right',
          '#viewerHeader',
          '.viewer-hud',
          '#immersiveBar'
        ];
        for (const sel of topHudSelectors) {
          const el = document.querySelector(sel);
          if (!el || el.hidden || !el.offsetParent) continue;
          const st = window.getComputedStyle(el);
          if (st.visibility === 'hidden' || st.display === 'none') continue;
          const hRect = el.getBoundingClientRect();
          if (hRect.width > 0 && hRect.height > 0 && hRect.right > safeLeft && hRect.left < safeRight) {
            if (hRect.bottom > safeTop && hRect.top < safeBottom) {
              safeTop = Math.max(safeTop, Math.ceil(hRect.bottom) + 10);
            }
          }
        }

        const bottomHudSelectors = ['#viewerVideoControls', '.viewer-bottombar'];
        for (const sel of bottomHudSelectors) {
          const el = document.querySelector(sel);
          if (!el || el.hidden || !el.offsetParent) continue;
          const st = window.getComputedStyle(el);
          if (st.visibility === 'hidden' || st.display === 'none') continue;
          const bRect = el.getBoundingClientRect();
          if (bRect.width > 0 && bRect.height > 0 && bRect.right > safeLeft && bRect.left < safeRight) {
            if (bRect.top < safeBottom && bRect.bottom > safeTop) {
              safeBottom = Math.min(safeBottom, Math.floor(bRect.top) - 10);
            }
          }
        }
      }

      const avoidOverlay = (el) => {
        if (!el || el.hidden) return true;
        const st = window.getComputedStyle(el);
        if (st.visibility === 'hidden' || st.display === 'none') return true;
        const pRect = el.getBoundingClientRect();
        if (pRect.width <= 0 || pRect.height <= 0) return true;
        if (pRect.right <= safeLeft || pRect.left >= safeRight || pRect.bottom <= safeTop || pRect.top >= safeBottom) {
          return true;
        }
        const verticalSafeBottom = Math.min(safeBottom, Math.floor(pRect.top) - 10);
        const horizSafeRight = Math.min(safeRight, Math.floor(pRect.left) - 10);
        if (verticalSafeBottom - safeTop >= 180) {
          safeBottom = verticalSafeBottom;
          return true;
        }
        if (horizSafeRight - safeLeft >= 240) {
          safeRight = horizSafeRight;
          return true;
        }
        window.honey.mpvHide('main', false).catch(() => {});
        return false;
      };

      const settingsModalEl = document.getElementById('settingsModal');
      if (settingsModalEl && !settingsModalEl.hidden) {
        const drawerEl = settingsModalEl.querySelector('.drawer-sheet, .modal');
        if (!avoidOverlay(drawerEl)) return;
      }

      if (!avoidOverlay(document.querySelector('.video-track-popover'))) return;

      const dpr = window.devicePixelRatio || 1;
      const w = Math.max(0, Math.round((safeRight - safeLeft) * dpr));
      const h = Math.max(0, Math.round(Math.max(0, safeBottom - safeTop) * dpr));
      if (w < 8 || h < 8) {
        window.honey.mpvHide('main', false).catch(() => {});
        return;
      }
      window.honey.mpvSetBounds('main', {
        x: Math.round(safeLeft * dpr),
        y: Math.round(safeTop * dpr),
        width: w,
        height: h
      }, true).catch(() => {});
    }

    setSurfaceOccluded(occluded) {
      this.mpvOccluded = Boolean(occluded);
      if (!this.mpvActive) return;
      if (this.mpvOccluded) {
        if (window.honey && typeof window.honey.mpvHide === 'function') {
          window.honey.mpvHide('main', false).catch(() => {});
        }
      } else {
        this.syncMpvBounds();
      }
    }

    startMpvPoll() {
      this.stopMpvPoll();
      this.mpvPollInFlight = false;
      this.mpvPollTimer = setInterval(async () => {
        if (this.mpvPollInFlight) return;
        if (!this.mpvActive || this.mode !== 'stage' || !window.honey || typeof window.honey.mpvStatus !== 'function') return;
        this.mpvPollInFlight = true;
        try {
          const st = await window.honey.mpvStatus('main');
          if (!this.mpvActive) return;
          this.mpvState = st;
          this.emitState();
          if (st && st.eofReached && this.activeFile) {
            if (this.loopMode === 'repeat-one') {
              window.honey.mpvCommand('main', ['seek', '0', 'absolute']).catch(() => {});
              window.honey.mpvSetProperty('main', 'pause', false).catch(() => {});
            } else if (this.loopMode === 'pause') {
              this.mpvEofPath = this.activeFile.path;
            } else if (this.mpvEofPath !== this.activeFile.path) {
              this.mpvEofPath = this.activeFile.path;
              if (this.callbacks.onEnded) this.callbacks.onEnded(this.activeFile);
            }
          }
        } catch {
          // ignore transient poll error
        } finally {
          this.mpvPollInFlight = false;
        }
      }, 250);
    }

    stopMpvPoll() {
      this.mpvPollInFlight = false;
      if (this.mpvPollTimer) {
        clearInterval(this.mpvPollTimer);
        this.mpvPollTimer = null;
      }
    }

    detachMpv(pause = true) {
      this.mpvLoadSeq += 1;
      this.stopMpvPoll();
      if (this.mpvResizeObserver) {
        try { this.mpvResizeObserver.disconnect(); } catch {}
        this.mpvResizeObserver = null;
      }
      if (this.mpvActive && window.honey && typeof window.honey.mpvHide === 'function') {
        window.honey.mpvHide('main', pause).catch(() => {});
      }
      this.mpvActive = false;
      this.video.hidden = false;
    }

    getVideoElement() {
      return this.video;
    }

    getActiveFile() {
      return this.activeFile;
    }

    getMode() {
      return this.mode;
    }

    isOpen() {
      return (this.mode === 'mini' || this.mode === 'global-mini') && Boolean(this.activeFile);
    }

    isGlobalOpen() {
      return this.mode === 'global-mini' && this.globalWindowOpen;
    }

    setRtxVsr(enabled) {
      this.rtxVsr = Boolean(enabled);
      if (this.video) {
        this.video.classList.toggle('rtx-vsr-direct', this.rtxVsr);
      }
      if (this.mpvActive && window.honey && typeof window.honey.mpvSetRtxVsr === 'function') {
        window.honey.mpvSetRtxVsr('main', this.rtxVsr, this.getRtxTargetHeightPx())
          .then((st) => {
            if (st) this.mpvState = st;
            this.emitState();
          })
          .catch(() => {});
      }
    }

    setRtxThreshold(tier) {
      this.rtxThreshold = ['720', '1080', '1440', 'all'].includes(String(tier)) ? String(tier) : '1080';
      if (this.mpvActive && window.honey && typeof window.honey.mpvSetRtxVsr === 'function') {
        window.honey.mpvSetRtxVsr('main', this.rtxVsr, this.getRtxTargetHeightPx())
          .then((st) => {
            if (st) this.mpvState = st;
            this.emitState();
          })
          .catch(() => {});
      }
    }

    setScaleQuality(quality) {
      this.scaleQuality = quality === 'sharp' ? 'sharp' : 'balanced';
      if (window.honey && typeof window.honey.mpvSetScaleQuality === 'function') {
        window.honey.mpvSetScaleQuality('main', this.scaleQuality).catch(() => {});
      }
    }

    setHdrConfig(hdrPassthrough, rtxHdr) {
      this.hdrPassthrough = Boolean(hdrPassthrough);
      this.rtxHdr = Boolean(rtxHdr);
      if (window.honey && typeof window.honey.mpvSetHdrConfig === 'function') {
        window.honey.mpvSetHdrConfig('main', this.hdrPassthrough, this.rtxHdr)
          .then((st) => {
            if (st && this.mpvActive) {
              this.mpvState = st;
              this.emitState();
            }
          })
          .catch(() => {});
      }
    }

    clearSubtitleTrack() {
      if (this.subtitleBlobUrl) {
        URL.revokeObjectURL(this.subtitleBlobUrl);
        this.subtitleBlobUrl = '';
      }
      if (this.video) {
        this.video.querySelectorAll('track').forEach((t) => t.remove());
      }
    }

    async loadSubtitleTrack(file) {
      this.clearSubtitleTrack();
      if (!file || !file.path || !window.honey || typeof window.honey.videoSubtitleVtt !== 'function') return;
      try {
        const vtt = await window.honey.videoSubtitleVtt(file.path);
        if (!vtt || !this.activeFile || this.activeFile.path !== file.path) return;
        const blob = new Blob([vtt], { type: 'text/vtt;charset=utf-8' });
        this.subtitleBlobUrl = URL.createObjectURL(blob);
        const track = document.createElement('track');
        track.kind = 'subtitles';
        track.label = '默认字幕';
        track.srclang = 'zh';
        track.src = this.subtitleBlobUrl;
        track.default = true;
        this.video.appendChild(track);
        if (this.video.textTracks && this.video.textTracks[0]) {
          this.video.textTracks[0].mode = 'showing';
        }
      } catch {
        // ignore
      }
    }

    async resolvePlayableStream(file) {
      if (!file || !file.path) return { url: '', streamPath: '', remuxed: false, error: '无效文件' };
      const needsRemux = /\.(mkv|avi|flv|ts|m2ts|mts|wmv|rmvb|rm|mpg|mpeg|vob|3gp|ogv|f4v|asf|divx)$/i.test(file.path);
      if (!needsRemux || !window.honey || typeof window.honey.prepareVideoPlayback !== 'function') {
        return { url: file.url, streamPath: file.path, remuxed: false, error: null };
      }
      if (this.streamCache.has(file.path)) {
        return this.streamCache.get(file.path);
      }
      try {
        const res = await window.honey.prepareVideoPlayback(file.path);
        if (res && res.ok && res.url) {
          const entry = {
            url: res.url,
            streamPath: res.playablePath || file.path,
            remuxed: Boolean(res.remuxed),
            error: null
          };
          this.streamCache.set(file.path, entry);
          return entry;
        }
        return {
          url: file.url,
          streamPath: file.path,
          remuxed: false,
          error: (res && res.error) || '封装转换失败，请检查 ffmpeg.exe 或使用系统播放器打开'
        };
      } catch (err) {
        return {
          url: file.url,
          streamPath: file.path,
          remuxed: false,
          error: String(err || '封装转换失败')
        };
      }
    }

    async tryTranscodeFallback(file) {
      if (!file || !file.path || this.transcodeTried.has(file.path)) return null;
      if (!window.honey || typeof window.honey.transcodeVideoFallback !== 'function') return null;
      this.transcodeTried.add(file.path);
      try {
        const res = await window.honey.transcodeVideoFallback(file.path);
        if (res && res.ok && res.url) {
          const entry = {
            url: res.url,
            streamPath: res.playablePath || file.path,
            remuxed: true,
            transcoded: true,
            error: null
          };
          this.streamCache.set(file.path, entry);
          return entry;
        }
      } catch {
        // ignore
      }
      return null;
    }

    isOnStage() {
      return this.mode === 'stage';
    }

    isPlayingFile(filePath) {
      return Boolean(this.activeFile && filePath && this.activeFile.path === filePath);
    }

    savePrefs() {
      if (this.store && typeof this.store.saveMiniPlayer === 'function') {
        this.store.saveMiniPlayer(this.prefs);
      }
    }

    emitState() {
      this.syncUi();
      if (this.callbacks.onStateChange) {
        const t = this.getTelemetry();
        this.callbacks.onStateChange({
          mode: this.mode,
          file: this.activeFile,
          paused: t.paused,
          muted: t.muted,
          volume: t.volume,
          playbackRate: t.playbackRate,
          currentTime: t.currentTime,
          duration: t.duration,
          telemetry: t,
          collapsed: Boolean(this.prefs.collapsed)
        });
      }
    }

    ensureSource(file, force = false, resolvedUrl = null) {
      const targetUrl = resolvedUrl || (file && file.url);
      if (!file || !targetUrl) return false;
      const sameFile = this.activeFile && this.activeFile.path === file.path;
      const currentAttr = this.video.getAttribute('src');
      this.activeFile = file;
      if (!sameFile || currentAttr !== targetUrl || force) {
        this.video.src = targetUrl;
        this.video.volume = U.clamp(Number(this.prefs.volume) || 1, 0, 1);
        this.video.muted = Boolean(this.prefs.muted);
        this.video.playbackRate = Number(this.prefs.playbackRate) || 1;
        this.video.classList.toggle('rtx-vsr-direct', Boolean(this.rtxVsr));
        this.video.load();
        this.loadSubtitleTrack(file);
        return true;
      }
      return false;
    }

    mountToStage(slotEl, file, options = {}) {
      if (!slotEl || !file) return false;
      if (this.globalWindowOpen) {
        this.globalWindowOpen = false;
        if (!options.skipCloseMiniWindow && window.honey && typeof window.honey.closeMiniWindow === 'function') {
          window.honey.closeMiniWindow().catch(() => {});
        }
      }
      this.stageSlot = slotEl;
      this.mode = 'stage';
      this.videoRotation = 0;
      this.videoFlipH = false;
      this.videoFlipV = false;
      this.abLoopState = 0;
      if (this.host) this.host.hidden = true;

      // Cold-start race guard: wait for initial libmpv probe before falling back to HTML5 <video>
      if (!this.mpvProbeDone && this.mpvProbePromise && window.honey && typeof window.honey.mpvLoad === 'function') {
        const waitSeq = ++this.mpvLoadSeq;
        this.activeFile = file;
        this.mpvProbePromise.then(() => {
          if (waitSeq !== this.mpvLoadSeq || this.mode !== 'stage' || !this.activeFile || this.activeFile.path !== file.path) return;
          this.mountToStage(slotEl, file, options);
        });
        return true;
      }

      if (this.mpvAvailable && window.honey && typeof window.honey.mpvLoad === 'function') {
        this.activeFile = file;
        this.mpvActive = true;
        this.mpvEofPath = '';
        const loadSeq = ++this.mpvLoadSeq;
        try {
          this.video.pause();
          this.video.removeAttribute('src');
        } catch {}
        this.video.hidden = true;
        slotEl.replaceChildren();
        if (this.mpvResizeObserver) {
          try { this.mpvResizeObserver.disconnect(); } catch {}
        }
        if (typeof ResizeObserver === 'function') {
          this.mpvResizeObserver = new ResizeObserver(U.rafThrottle(() => this.syncMpvBounds()));
          this.mpvResizeObserver.observe(slotEl);
        }
        window.honey.mpvLoad({
          slot: 'main',
          windowLabel: 'main',
          filePath: file.path,
          startTime: Number.isFinite(Number(options.startTime)) ? Number(options.startTime) : 0,
          muted: Boolean(this.prefs.muted),
          volume: U.clamp(Number(this.prefs.volume) || 1, 0, 1),
          playbackRate: Number(this.prefs.playbackRate) || 1,
          rtxVsr: Boolean(this.rtxVsr),
          displayHeight: this.getRtxTargetHeightPx()
        }).then((st) => {
          if (loadSeq !== this.mpvLoadSeq) return;
          if (!this.mpvActive || !this.activeFile || this.activeFile.path !== file.path) {
            if (window.honey && typeof window.honey.mpvHide === 'function') {
              window.honey.mpvHide('main', true).catch(() => {});
            }
            return;
          }
          this.mpvState = st || null;
          if (options.autoplay === false && window.honey.mpvSetProperty) {
            window.honey.mpvSetProperty('main', 'pause', true).catch(() => {});
          }
          requestAnimationFrame(() => this.syncMpvBounds());
          this.startMpvPoll();
          this.emitState();
        }).catch((err) => {
          if (loadSeq !== this.mpvLoadSeq) return;
          if (window.honey && typeof window.honey.logClientError === 'function') {
            window.honey.logClientError('mpvLoad', String(err && err.message ? err.message : err)).catch(() => {});
          }
          // Graceful fallback to HTML5 <video> if libmpv fails for any reason
          this.detachMpv(true);
          this.mpvAvailable = false;
          this.mountToStage(slotEl, file, options);
        });
        this.emitState();
        return true;
      }

      this.detachMpv(true);
      const changed = this.ensureSource(file, Boolean(options.force), options.resolvedUrl || null);
      if (this.video.parentElement !== slotEl) {
        slotEl.replaceChildren(this.video);
      }
      if (Number.isFinite(Number(options.startTime)) && Number(options.startTime) > 0) {
        const seekTo = Number(options.startTime);
        const applySeek = () => {
          this.video.removeEventListener('loadedmetadata', applySeek);
          if (Number.isFinite(this.video.duration)) {
            this.video.currentTime = Math.min(seekTo, Math.max(0, this.video.duration - 0.1));
          }
        };
        if (this.video.readyState >= 1) applySeek();
        else this.video.addEventListener('loadedmetadata', applySeek);
      }

      if (options.autoplay !== false && (changed || this.video.paused)) {
        const p = this.video.play();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      }
      this.emitState();
      return true;
    }

    popOut(file, options = {}) {
      const target = file || this.activeFile;
      if (!target) return false;

      if (HV.platform && HV.platform.isTauri && window.honey && typeof window.honey.openMiniWindow === 'function' && !options.forceInApp) {
        const isSame = this.activeFile && this.activeFile.path === target.path;
        const curPos = this.mpvActive && this.mpvState ? (this.mpvState.timePos || 0) : (Number.isFinite(this.video.currentTime) ? this.video.currentTime : 0);
        const startTime = Number.isFinite(Number(options.startTime))
          ? Number(options.startTime)
          : (isSame ? curPos : 0);
        this.detachMpv(true);
        try { this.video.pause(); } catch {}
        this.activeFile = target;
        this.mode = 'global-mini';
        this.globalWindowOpen = true;
        if (this.host) this.host.hidden = true;
        this.emitState();

        Promise.resolve().then(() => window.honey.openMiniWindow({
          filePath: target.path,
          streamPath: target.path,
          name: target.name || '视频',
          currentTime: startTime,
          paused: options.autoplay === false,
          muted: Boolean(this.prefs.muted),
          volume: U.clamp(Number(this.prefs.volume) || 1, 0, 1),
          playbackRate: Number(this.prefs.playbackRate) || 1,
          theme: document.documentElement.dataset.theme || 'dark',
          rtxVsr: Boolean(this.rtxVsr)
        })).then((opened) => {
          if (!opened) {
            this.globalWindowOpen = false;
            this.popOut(target, { ...options, forceInApp: true });
          }
        }).catch(() => {
          this.globalWindowOpen = false;
          this.popOut(target, { ...options, forceInApp: true });
        });
        return true;
      }

      if (!this.host || !this.videoSlot) return false;

      const wasPlaying = !this.video.paused && !this.video.ended;
      const changed = this.ensureSource(target, Boolean(options.force));

      if (this.video.parentElement !== this.videoSlot) {
        this.videoSlot.replaceChildren(this.video);
      }

      this.mode = 'mini';
      if (!options.keepCollapsed) {
        this.prefs.collapsed = false;
      }
      this.host.hidden = false;
      this.applyHostGeometry();

      if (options.autoplay !== false && (changed || wasPlaying || this.video.paused)) {
        const p = this.video.play();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      }
      this.emitState();
      return true;
    }

    dockToStage(slotEl, options = {}) {
      const target = (options && options.file) || this.activeFile;
      if (!target || !slotEl) return false;
      // Standalone global mini-window or native libmpv must always re-mount via mountToStage
      // so the global window closes cleanly and libmpv reloads on the main stage.
      if (this.globalWindowOpen || this.mode === 'global-mini' || this.mpvAvailable) {
        return this.mountToStage(slotEl, target, {
          autoplay: options.autoplay !== false,
          startTime: options.startTime,
          skipCloseMiniWindow: Boolean(options.skipCloseMiniWindow),
          force: true
        });
      }
      this.stageSlot = slotEl;
      this.video.hidden = false;
      if (this.video.parentElement !== slotEl) {
        slotEl.replaceChildren(this.video);
      }
      this.mode = 'stage';
      if (this.host) this.host.hidden = true;
      this.emitState();
      return true;
    }

    pauseIfOnStage() {
      if (this.mode !== 'stage') return;
      this.detachMpv(true);
      try {
        this.video.pause();
      } catch {
        // ignore
      }
      this.emitState();
    }

    close() {
      this.detachMpv(true);
      if (this.globalWindowOpen && window.honey && typeof window.honey.closeMiniWindow === 'function') {
        this.globalWindowOpen = false;
        window.honey.closeMiniWindow().catch(() => {});
      }
      this.clearSubtitleTrack();
      try {
        this.video.pause();
        this.video.removeAttribute('src');
        this.video.load();
      } catch {
        // ignore
      }
      if (this.video.parentElement) {
        this.video.parentElement.removeChild(this.video);
      }
      this.activeFile = null;
      this.mode = 'idle';
      if (this.host) this.host.hidden = true;
      this.emitState();
    }

    handleGlobalClosed() {
      this.globalWindowOpen = false;
      if (this.mode === 'global-mini') {
        const prevFile = this.activeFile;
        this.mode = 'idle';
        this.activeFile = null;
        this.emitState();
        return prevFile;
      }
      return null;
    }

    releaseIfPathMatches(pathSet) {
      if (!this.activeFile || !pathSet || !pathSet.size) return false;
      if (pathSet.has(this.activeFile.path)) {
        this.close();
        return true;
      }
      return false;
    }

    /* ——— Playback controls ——— */

    togglePlay() {
      if (!this.activeFile) return;
      if (this.mpvActive && window.honey && typeof window.honey.mpvSetProperty === 'function') {
        const nextPaused = !(this.mpvState && this.mpvState.paused);
        window.honey.mpvSetProperty('main', 'pause', nextPaused).catch(() => {});
        if (this.mpvState) this.mpvState.paused = nextPaused;
        this.emitState();
        return;
      }
      if (this.video.paused || this.video.ended) {
        const p = this.video.play();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } else {
        this.video.pause();
      }
      this.emitState();
    }

    toggleMute() {
      const nextMuted = this.mpvActive ? !(this.mpvState && this.mpvState.muted) : !this.video.muted;
      this.video.muted = nextMuted;
      this.prefs.muted = nextMuted;
      if (this.mpvActive && window.honey && typeof window.honey.mpvSetProperty === 'function') {
        window.honey.mpvSetProperty('main', 'mute', nextMuted).catch(() => {});
        if (this.mpvState) this.mpvState.muted = nextMuted;
      }
      this.savePrefs();
      this.emitState();
    }

    setVolume(val) {
      const v = U.clamp(Number(val), 0, 1);
      if (!Number.isFinite(v)) return;
      const shouldMute = v <= 0.001;
      this.video.volume = v;
      this.video.muted = shouldMute;
      this.prefs.volume = v;
      this.prefs.muted = shouldMute;
      if (this.mpvActive && window.honey && typeof window.honey.mpvSetProperty === 'function') {
        window.honey.mpvSetProperty('main', 'volume', Math.round(v * 100)).catch(() => {});
        window.honey.mpvSetProperty('main', 'mute', shouldMute).catch(() => {});
        if (this.mpvState) {
          this.mpvState.volume = v;
          this.mpvState.muted = shouldMute;
        }
      }
      this.savePrefs();
      this.emitState();
    }

    adjustVolume(delta) {
      const cur = this.mpvActive && this.mpvState
        ? (this.mpvState.muted ? 0 : (Number(this.mpvState.volume) || 0))
        : (this.video.muted ? 0 : (Number(this.video.volume) || 0));
      const next = U.clamp(Math.round((cur + delta) * 20) / 20, 0, 1);
      this.setVolume(next);
      if (HV.osd) HV.osd.show(next <= 0.001 ? '已静音' : `音量 ${Math.round(next * 100)}%`);
      return next;
    }

    seekRelative(deltaSeconds) {
      if (!this.activeFile) return;
      const sec = Number(deltaSeconds) || 0;
      if (!sec) return;
      const sign = sec > 0 ? `+${sec}s` : `${sec}s`;
      if (this.mpvActive && window.honey && typeof window.honey.mpvCommand === 'function') {
        window.honey.mpvCommand('main', ['seek', String(sec), 'relative']).catch(() => {});
        if (this.mpvState) {
          const dur = Number.isFinite(this.mpvState.duration) ? this.mpvState.duration : 0;
          const nextPos = Math.max(0, (this.mpvState.timePos || 0) + sec);
          this.mpvState.timePos = dur > 0 ? Math.min(dur, nextPos) : nextPos;
        }
        this.emitState();
        if (HV.osd) HV.osd.show(sec > 0 ? `快进 ${sign}` : `快退 ${sign}`, this.mpvState ? U.formatDuration(this.mpvState.timePos) : '');
        return;
      }
      const dur = Number.isFinite(this.video.duration) ? this.video.duration : 0;
      const next = Math.max(0, (this.video.currentTime || 0) + sec);
      this.video.currentTime = dur > 0 ? Math.min(dur, next) : next;
      this.emitState();
      if (HV.osd) HV.osd.show(sec > 0 ? `快进 ${sign}` : `快退 ${sign}`, U.formatDuration(this.video.currentTime));
    }

    frameStep(dir = 1) {
      if (!this.activeFile) return;
      if (this.mpvActive && window.honey && typeof window.honey.mpvCommand === 'function') {
        const cmd = dir >= 0 ? 'frame-step' : 'frame-back-step';
        window.honey.mpvCommand('main', [cmd]).catch(() => {});
        if (this.mpvState) this.mpvState.paused = true;
        this.emitState();
        if (HV.osd) HV.osd.show(dir >= 0 ? '逐帧前进 +1' : '逐帧后退 -1');
        return;
      }
      this.video.pause();
      this.video.currentTime = Math.max(0, (this.video.currentTime || 0) + (dir >= 0 ? 1 / 30 : -1 / 30));
      this.emitState();
      if (HV.osd) HV.osd.show(dir >= 0 ? '逐帧前进' : '逐帧后退');
    }

    getLoopMode() {
      return this.loopMode;
    }

    cycleLoopMode() {
      const idx = LOOP_MODES.indexOf(this.loopMode);
      this.loopMode = LOOP_MODES[(idx + 1) % LOOP_MODES.length];
      this.prefs.loopMode = this.loopMode;
      this.savePrefs();
      this.video.loop = this.loopMode === 'repeat-one';
      const label = this.loopMode === 'repeat-one'
        ? '单曲循环'
        : this.loopMode === 'pause'
          ? '播完暂停'
          : '顺序连播';
      if (HV.osd) HV.osd.show(`循环模式 · ${label}`);
      this.emitState();
      return this.loopMode;
    }

    setTempSpeed(active) {
      if (!this.activeFile) return;
      if (active) {
        if (this.tempSpeedPrev !== null) return;
        const cur = this.mpvActive && this.mpvState
          ? (Number(this.mpvState.playbackRate) || 1)
          : (Number(this.video.playbackRate) || 1);
        this.tempSpeedPrev = cur;
        const fast = Math.max(2, cur * 2);
        if (this.mpvActive && window.honey && typeof window.honey.mpvSetProperty === 'function') {
          window.honey.mpvSetProperty('main', 'speed', Math.min(4, fast)).catch(() => {});
          window.honey.mpvSetProperty('main', 'pause', false).catch(() => {});
        } else {
          this.video.playbackRate = Math.min(4, fast);
          if (this.video.paused) this.video.play().catch(() => {});
        }
        if (HV.osd) HV.osd.show(`${Math.min(4, fast)}x 临时倍速`, '松开空格恢复', 3000);
      } else if (this.tempSpeedPrev !== null) {
        const restore = this.tempSpeedPrev;
        this.tempSpeedPrev = null;
        if (this.mpvActive && window.honey && typeof window.honey.mpvSetProperty === 'function') {
          window.honey.mpvSetProperty('main', 'speed', restore).catch(() => {});
        } else {
          this.video.playbackRate = restore;
        }
        if (HV.osd) HV.osd.show(`恢复 ${restore}x 倍速`, '', 750);
      }
    }

    rotateVideo(degrees) {
      if (!this.activeFile) return;
      this.videoRotation = ((this.videoRotation + degrees) % 360 + 360) % 360;
      if (this.mpvActive && window.honey && typeof window.honey.mpvSetProperty === 'function') {
        window.honey.mpvSetProperty('main', 'video-rotate', this.videoRotation).catch(() => {});
      }
      if (HV.osd) HV.osd.show(`视频旋转 ${this.videoRotation}°`);
    }

    toggleVideoFlip(axis = 'h') {
      if (!this.activeFile) return;
      if (!this.mpvActive || !window.honey || typeof window.honey.mpvCommand !== 'function') return;
      if (axis === 'v') {
        this.videoFlipV = !this.videoFlipV;
        window.honey.mpvCommand('main', ['vf', 'toggle', 'vflip']).catch(() => {});
        if (HV.osd) HV.osd.show(this.videoFlipV ? '视频垂直翻转' : '还原视频垂直方向');
      } else {
        this.videoFlipH = !this.videoFlipH;
        window.honey.mpvCommand('main', ['vf', 'toggle', 'hflip']).catch(() => {});
        if (HV.osd) HV.osd.show(this.videoFlipH ? '视频水平翻转' : '还原视频水平方向');
      }
    }

    toggleAbLoop() {
      if (!this.activeFile || !this.mpvActive || !window.honey || typeof window.honey.mpvCommand !== 'function') return;
      window.honey.mpvCommand('main', ['ab-loop']).catch(() => {});
      this.abLoopState = (this.abLoopState + 1) % 3;
      const cur = this.mpvState ? U.formatDuration(this.mpvState.timePos) : '';
      if (HV.osd) {
        if (this.abLoopState === 1) HV.osd.show('A-B 循环 · 已设起点 A', cur);
        else if (this.abLoopState === 2) HV.osd.show('A-B 循环 · 区间生效', `终点 ${cur}`);
        else HV.osd.show('A-B 循环 · 已取消');
      }
    }

    async takeScreenshot() {
      if (!this.activeFile) return null;
      if (this.mpvActive && window.honey && typeof window.honey.mpvScreenshot === 'function') {
        const saved = await window.honey.mpvScreenshot('main');
        if (HV.osd) HV.osd.show('已保存原画截帧', saved ? U.basename(saved) : '', 1800);
        return saved;
      }
      return null;
    }

    async getDetails() {
      if (!this.mpvActive || !window.honey || typeof window.honey.mpvDetails !== 'function') return null;
      try {
        return await window.honey.mpvDetails('main');
      } catch {
        return null;
      }
    }

    selectTrack(type, id) {
      if (!this.mpvActive || !window.honey || typeof window.honey.mpvSetProperty !== 'function') return;
      const prop = type === 'audio' ? 'aid' : 'sid';
      window.honey.mpvSetProperty('main', prop, id === 'no' ? 'no' : Number(id)).catch(() => {});
      if (HV.osd) HV.osd.show(type === 'audio' ? '已切换音轨' : (id === 'no' ? '已隐藏字幕' : '已切换字幕轨'));
    }

    async addExternalSubtitle() {
      if (!this.mpvActive || !window.honey || typeof window.honey.openSubtitleDialog !== 'function') return false;
      const subPath = await window.honey.openSubtitleDialog();
      if (!subPath) return false;
      await window.honey.mpvCommand('main', ['sub-add', subPath, 'select']);
      if (HV.osd) HV.osd.show('已加载外挂字幕', U.basename(subPath), 1800);
      return true;
    }

    cycleRate() {
      const cur = this.mpvActive && this.mpvState ? (Number(this.mpvState.playbackRate) || 1) : (Number(this.video.playbackRate) || 1);
      const idx = RATES.findIndex((r) => Math.abs(r - cur) < 0.05);
      const next = RATES[(idx + 1) % RATES.length];
      this.setPlaybackRate(next);
      return next;
    }

    setPlaybackRate(rate) {
      const r = U.clamp(Number(rate) || 1, 0.25, 4);
      this.video.playbackRate = r;
      this.prefs.playbackRate = r;
      if (this.mpvActive && window.honey && typeof window.honey.mpvSetProperty === 'function') {
        window.honey.mpvSetProperty('main', 'speed', r).catch(() => {});
        if (this.mpvState) this.mpvState.playbackRate = r;
      }
      this.savePrefs();
      this.emitState();
    }

    seekFraction(fraction) {
      const frac = U.clamp(fraction, 0, 1);
      if (this.mpvActive && window.honey && typeof window.honey.mpvCommand === 'function') {
        const dur = this.mpvState && Number.isFinite(this.mpvState.duration) ? this.mpvState.duration : 0;
        if (dur > 0) {
          const targetSec = frac * dur;
          window.honey.mpvCommand('main', ['seek', String(targetSec.toFixed(2)), 'absolute']).catch(() => {});
          if (this.mpvState) this.mpvState.timePos = targetSec;
          this.emitState();
        }
        return;
      }
      const duration = this.video.duration;
      if (!Number.isFinite(duration) || duration <= 0) return;
      this.video.currentTime = frac * duration;
      this.emitState();
    }

    async requestSystemPip() {
      if (!this.activeFile) return false;
      try {
        if (document.pictureInPictureElement === this.video) {
          await document.exitPictureInPicture();
          return true;
        }
        if (document.pictureInPictureEnabled && typeof this.video.requestPictureInPicture === 'function') {
          await this.video.requestPictureInPicture();
          return true;
        }
      } catch {
        // ignore unsupported PiP error
      }
      return false;
    }

    toggleCollapse(force) {
      this.prefs.collapsed = typeof force === 'boolean' ? force : !this.prefs.collapsed;
      this.savePrefs();
      this.applyHostGeometry();
      this.emitState();
    }

    /* ——— Geometry, 4-corner snap & anti-occlusion ——— */

    getSafeBounds(cardWidth, cardHeight) {
      const vw = Math.max(320, window.innerWidth || 1280);
      const vh = Math.max(240, window.innerHeight || 800);
      const maxLeft = Math.max(SAFE_SIDE, vw - cardWidth - SAFE_SIDE);
      const maxTop = Math.max(SAFE_TOP, vh - cardHeight - SAFE_BOTTOM);
      return { vw, vh, minLeft: SAFE_SIDE, maxLeft, minTop: SAFE_TOP, maxTop };
    }

    cornerPosition(corner, cardWidth, cardHeight) {
      const b = this.getSafeBounds(cardWidth, cardHeight);
      switch (corner) {
        case 'top-left':
          return { left: b.minLeft, top: b.minTop };
        case 'top-right':
          return { left: b.maxLeft, top: b.minTop };
        case 'bottom-left':
          return { left: b.minLeft, top: b.maxTop };
        case 'bottom-right':
        default:
          return { left: b.maxLeft, top: b.maxTop };
      }
    }

    applyHostGeometry() {
      if (!this.host || !this.card || !this.tabEl) return;
      const width = U.clamp(Math.round(Number(this.prefs.width) || 340), MIN_WIDTH, MAX_WIDTH);
      this.prefs.width = width;
      const collapsed = Boolean(this.prefs.collapsed);
      const corner = this.prefs.corner || 'bottom-right';
      const isLeft = corner.endsWith('left');

      this.host.dataset.corner = corner;
      this.host.classList.toggle('is-collapsed', collapsed);
      this.card.hidden = collapsed;
      this.tabEl.hidden = !collapsed;
      this.card.style.width = `${width}px`;

      // Update collapse chevron direction
      const collapseUse = this.collapseBtn && this.collapseBtn.querySelector('use');
      if (collapseUse) {
        collapseUse.setAttribute('href', isLeft ? '#i-chevron-left' : '#i-chevron-right');
      }

      if (collapsed) {
        this.host.style.left = '';
        this.host.style.top = '';
        this.host.style.right = isLeft ? 'auto' : '12px';
        if (isLeft) this.host.style.left = '12px';
        this.host.style.bottom = corner.startsWith('top') ? 'auto' : `${SAFE_BOTTOM}px`;
        if (corner.startsWith('top')) this.host.style.top = `${SAFE_TOP + 8}px`;
        return;
      }

      const estimatedHeight = Math.round(width * 9 / 16);
      const pos = this.cornerPosition(corner, width, estimatedHeight);
      this.host.style.right = 'auto';
      this.host.style.bottom = 'auto';
      this.host.style.left = `${Math.round(pos.left)}px`;
      this.host.style.top = `${Math.round(pos.top)}px`;
    }

    snapToNearestCorner(left, top, width, height) {
      const vw = Math.max(320, window.innerWidth || 1280);
      const vh = Math.max(240, window.innerHeight || 800);
      const cx = left + width / 2;
      const cy = top + height / 2;
      const horiz = cx < vw / 2 ? 'left' : 'right';
      const vert = cy < vh / 2 ? 'top' : 'bottom';
      this.prefs.corner = `${vert}-${horiz}`;
      this.savePrefs();
      this.host.classList.add('is-snapping');
      this.applyHostGeometry();
      setTimeout(() => {
        if (this.host) this.host.classList.remove('is-snapping');
      }, 220);
    }

    /* ——— UI Sync ——— */

    syncUi() {
      const file = this.activeFile;
      const name = file ? file.name : '—';
      if (this.titleEl) {
        this.titleEl.textContent = name;
        this.titleEl.title = file ? file.path : '';
      }
      if (this.tabTitleEl) {
        this.tabTitleEl.textContent = name;
      }

      const paused = this.video.paused || this.video.ended;
      const playIcon = paused ? '#i-play' : '#i-pause';
      const playUse = this.playBtn && this.playBtn.querySelector('use');
      if (playUse) playUse.setAttribute('href', playIcon);
      const tabPlayUse = this.tabPlayBtn && this.tabPlayBtn.querySelector('use');
      if (tabPlayUse) tabPlayUse.setAttribute('href', playIcon);

      const muted = this.video.muted || this.video.volume === 0;
      const muteUse = this.muteBtn && this.muteBtn.querySelector('use');
      if (muteUse) muteUse.setAttribute('href', muted ? '#i-volume-mute' : '#i-volume');

      const cur = this.video.currentTime || 0;
      const dur = Number.isFinite(this.video.duration) ? this.video.duration : 0;
      if (this.timeEl) {
        this.timeEl.textContent = `${U.formatDuration(cur)}`;
      }
      if (this.seekEl && !this.seeking) {
        this.seekEl.value = dur > 0 ? String(Math.round((cur / dur) * 1000)) : '0';
      }
      if (this.host) {
        this.host.classList.toggle('is-playing', !paused);
      }
    }

    /* ——— Events ——— */

    bindEvents() {
      const onVideoUpdate = () => this.emitState();
      this.video.addEventListener('play', onVideoUpdate);
      this.video.addEventListener('pause', onVideoUpdate);
      this.video.addEventListener('ended', () => {
        onVideoUpdate();
        if (this.mode === 'stage' && this.callbacks.onEnded) {
          this.callbacks.onEnded(this.activeFile);
        }
      });
      this.video.addEventListener('loadedmetadata', onVideoUpdate);
      this.video.addEventListener('timeupdate', onVideoUpdate);
      this.video.addEventListener('volumechange', onVideoUpdate);
      this.video.addEventListener('ratechange', onVideoUpdate);
      if (this.host) {
        let lastMiniWheel = 0;
        this.host.addEventListener('wheel', (e) => {
          e.preventDefault();
          e.stopPropagation();
          const now = Date.now();
          if (now - lastMiniWheel < 240 || Math.abs(e.deltaY) < 4) return;
          lastMiniWheel = now;
          if (this.callbacks.onStepVideo) {
            this.callbacks.onStepVideo(e.deltaY > 0 ? 1 : -1);
          }
        }, { passive: false });
      }

      this.video.addEventListener('error', () => {
        if (this.callbacks.onError && this.activeFile) {
          this.callbacks.onError(this.video.error, this.activeFile);
        }
      });

      // Clicking video surface inside mini-player toggles play/pause
      if (this.videoSlot) {
        this.videoSlot.addEventListener('click', () => this.togglePlay());
      }
      if (this.playBtn) this.playBtn.addEventListener('click', (e) => { e.stopPropagation(); this.togglePlay(); });
      if (this.tabPlayBtn) this.tabPlayBtn.addEventListener('click', (e) => { e.stopPropagation(); this.togglePlay(); });
      if (this.muteBtn) this.muteBtn.addEventListener('click', (e) => { e.stopPropagation(); this.toggleMute(); });
      if (this.collapseBtn) this.collapseBtn.addEventListener('click', (e) => { e.stopPropagation(); this.toggleCollapse(true); });
      if (this.expandBtn) this.expandBtn.addEventListener('click', (e) => { e.stopPropagation(); this.toggleCollapse(false); });
      if (this.closeBtn) this.closeBtn.addEventListener('click', (e) => { e.stopPropagation(); this.close(); });
      if (this.tabCloseBtn) this.tabCloseBtn.addEventListener('click', (e) => { e.stopPropagation(); this.close(); });

      if (this.returnBtn) {
        this.returnBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (this.activeFile && this.callbacks.onReturnToVideo) {
            this.callbacks.onReturnToVideo(this.activeFile);
          }
        });
      }

      if (this.seekEl) {
        this.seekEl.addEventListener('pointerdown', () => { this.seeking = true; });
        this.seekEl.addEventListener('input', () => {
          const frac = Number(this.seekEl.value) / 1000;
          this.seekFraction(frac);
        });
        const endSeek = () => { this.seeking = false; };
        this.seekEl.addEventListener('pointerup', endSeek);
        this.seekEl.addEventListener('change', endSeek);
      }

      // Free drag + 4-corner snap
      if (this.dragHandle) {
        this.dragHandle.addEventListener('pointerdown', (e) => {
          if (e.button !== 0 || e.target.closest('button')) return;
          e.preventDefault();
          const rect = this.host.getBoundingClientRect();
          this.dragState = {
            pointerId: e.pointerId,
            startX: e.clientX,
            startY: e.clientY,
            origLeft: rect.left,
            origTop: rect.top,
            width: rect.width,
            height: rect.height
          };
          this.host.classList.add('is-dragging');
          this.host.classList.remove('is-snapping');
          try { this.dragHandle.setPointerCapture(e.pointerId); } catch { /* ignore */ }
        });

        this.dragHandle.addEventListener('pointermove', (e) => {
          if (!this.dragState || e.pointerId !== this.dragState.pointerId) return;
          const dx = e.clientX - this.dragState.startX;
          const dy = e.clientY - this.dragState.startY;
          const b = this.getSafeBounds(this.dragState.width, this.dragState.height);
          const nextLeft = U.clamp(this.dragState.origLeft + dx, b.minLeft, b.maxLeft);
          const nextTop = U.clamp(this.dragState.origTop + dy, b.minTop, b.maxTop);
          this.host.style.left = `${Math.round(nextLeft)}px`;
          this.host.style.top = `${Math.round(nextTop)}px`;
        });

        const endDrag = (e) => {
          if (!this.dragState || e.pointerId !== this.dragState.pointerId) return;
          const rect = this.host.getBoundingClientRect();
          this.host.classList.remove('is-dragging');
          try { this.dragHandle.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
          this.dragState = null;
          this.snapToNearestCorner(rect.left, rect.top, rect.width, rect.height);
        };
        this.dragHandle.addEventListener('pointerup', endDrag);
        this.dragHandle.addEventListener('pointercancel', endDrag);
      }

      // Proportional corner resize
      if (this.resizeHandle) {
        this.resizeHandle.addEventListener('pointerdown', (e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          e.stopPropagation();
          const rect = this.card.getBoundingClientRect();
          this.resizeState = {
            pointerId: e.pointerId,
            startX: e.clientX,
            startWidth: rect.width
          };
          this.host.classList.add('is-dragging');
          try { this.resizeHandle.setPointerCapture(e.pointerId); } catch { /* ignore */ }
        });

        this.resizeHandle.addEventListener('pointermove', (e) => {
          if (!this.resizeState || e.pointerId !== this.resizeState.pointerId) return;
          const dx = e.clientX - this.resizeState.startX;
          const nextW = U.clamp(Math.round(this.resizeState.startWidth + dx), MIN_WIDTH, MAX_WIDTH);
          this.prefs.width = nextW;
          this.applyHostGeometry();
        });

        const endResize = (e) => {
          if (!this.resizeState || e.pointerId !== this.resizeState.pointerId) return;
          this.host.classList.remove('is-dragging');
          try { this.resizeHandle.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
          this.resizeState = null;
          this.savePrefs();
          this.applyHostGeometry();
        };
        this.resizeHandle.addEventListener('pointerup', endResize);
        this.resizeHandle.addEventListener('pointercancel', endResize);
      }

      window.addEventListener('resize', U.rafThrottle(() => {
        if (this.mode === 'mini') this.applyHostGeometry();
        if (this.mpvActive) this.syncMpvBounds();
      }));

      if (window.honey && typeof window.honey.onMpvClick === 'function') {
        window.honey.onMpvClick((payload) => {
          if (payload && payload.slot === 'main' && this.mpvActive && this.mode === 'stage') {
            this.togglePlay();
          }
        });
      }
      if (window.honey && typeof window.honey.onMpvDblClick === 'function') {
        window.honey.onMpvDblClick((payload) => {
          if (payload && payload.slot === 'main' && this.mpvActive && this.mode === 'stage') {
            if (this.callbacks.onDblClick) this.callbacks.onDblClick();
          }
        });
      }
      if (window.honey && typeof window.honey.onMpvWheel === 'function') {
        let lastNativeWheel = 0;
        window.honey.onMpvWheel((payload) => {
          if (!payload || payload.slot !== 'main' || !this.mpvActive || this.mode !== 'stage') return;
          const now = Date.now();
          if (now - lastNativeWheel < 220) return;
          lastNativeWheel = now;
          if (this.callbacks.onStageStepVideo) {
            this.callbacks.onStageStepVideo(payload.delta < 0 ? 1 : -1);
          }
        });
      }
      if (window.honey && typeof window.honey.onMpvContextMenu === 'function') {
        window.honey.onMpvContextMenu((payload) => {
          if (payload && payload.slot === 'main' && this.mpvActive && this.mode === 'stage') {
            if (this.callbacks.onContextMenu) this.callbacks.onContextMenu(payload);
          }
        });
      }
      if (window.honey && typeof window.honey.onMpvActivity === 'function') {
        window.honey.onMpvActivity((payload) => {
          if (payload && payload.slot === 'main' && this.mpvActive && this.mode === 'stage') {
            if (this.callbacks.onActivity) this.callbacks.onActivity();
          }
        });
      }
      if (window.honey && typeof window.honey.onMpvZoom === 'function') {
        window.honey.onMpvZoom((payload) => {
          if (!payload || payload.slot !== 'main') return;
          const prevScale = this.videoZoomState.scale || 1;
          const nextScale = Number(payload.scale) || 1;
          this.videoZoomState = {
            scale: nextScale,
            panX: Number(payload.panX) || 0,
            panY: Number(payload.panY) || 0,
            boxZoomMode: Boolean(payload.boxZoomMode)
          };
          if (HV.osd && Math.abs(nextScale - prevScale) > 0.04) {
            if (nextScale > 1.01) {
              HV.osd.show(`局部放大 ${nextScale.toFixed(1)}x`, '左键拖动平移 · 按 0 复位');
            } else {
              HV.osd.show('视频缩放', '已复位 1.0x');
            }
          }
          this.emitState();
        });
      }
    }
  }

  HV.MiniPlayer = MiniPlayer;
})();
