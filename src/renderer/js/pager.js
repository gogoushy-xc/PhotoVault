'use strict';

(function () {
  const HV = window.HV = window.HV || {};
  const U = HV.utils;
  const { qs } = U;

  const HEIC_PREVIEW_MAX = 3000;
  const MAX_PRELOADS = 4;
  const WHEEL_STEP = 26;
  const TURN_MS = 160;
  const RAPID_TURN_MS = 320;
  const THUMB_FALLBACK_MS = 60;
  const WIDE_SPREAD_RATIO = 1.95;

  class Pager {
    constructor(options) {
      this.root = options.root;
      this.honey = options.honey;
      this.callbacks = options.callbacks || {};

      this.stage = qs('#pagerStage', this.root);
      this.frame = qs('#pagerFrame', this.root);
      this.image = qs('#pagerImage', this.root);
      this.secondImage = qs('#pagerImageSecond', this.root);
      this.videoCard = qs('#pagerVideoCard', this.root);
      this.videoThumb = qs('#pagerVideoThumb', this.root);
      this.videoBadge = qs('#pagerVideoBadge', this.root);
      this.videoTitle = qs('#pagerVideoTitle', this.root);
      this.videoSub = qs('#pagerVideoSub', this.root);
      this.videoPlayBtn = qs('#pagerVideoPlayBtn', this.root);
      this.videoMiniBtn = qs('#pagerVideoMiniBtn', this.root);
      this.loadingEl = qs('#pagerLoading', this.root);
      this.messageEl = qs('#pagerMessage', this.root);
      this.messageTitle = qs('#pagerMessageTitle', this.root);
      this.messageText = qs('#pagerMessageText', this.root);
      this.retryBtn = qs('#pagerRetryBtn', this.root);
      this.viewerBtn = qs('#pagerViewerBtn', this.root);
      this.prevEdge = qs('#pagerPrevEdge', this.root);
      this.nextEdge = qs('#pagerNextEdge', this.root);
      this.heading = qs('#pagerTop', this.root);
      this.kickerEl = qs('#pagerKicker', this.root);
      this.titleEl = qs('#pagerTitle', this.root);
      this.metaEl = qs('#pagerMeta', this.root);
      this.layoutBtn = qs('#pagerLayoutBtn', this.root);
      this.layoutLabel = qs('#pagerLayoutLabel', this.root);
      this.coverBtn = qs('#pagerCoverBtn', this.root);
      this.directionBtn = qs('#pagerDirectionBtn', this.root);
      this.directionLabel = qs('#pagerDirectionLabel', this.root);
      this.hud = qs('#pagerHud', this.root);
      this.countEl = qs('#pagerCount', this.root);
      this.nameEl = qs('#pagerName', this.root);
      this.progressEl = qs('#pagerProgress', this.root);
      this.hintEl = qs('#pagerHint', this.root);

      this.files = [];
      this.folderLabel = '';
      this.index = -1;
      this.pageCount = 1;
      this.currentPath = null;
      this.direction = 'ltr';
      this.layout = 'double';
      this.coverSingle = false;
      this.enabled = false;
      this.loaded = false;

      this.naturalWidth = 0;
      this.naturalHeight = 0;
      this.secondWidth = 0;
      this.secondHeight = 0;
      this.baseWidth = 0;
      this.baseHeight = 0;
      this.fitScale = 1;
      this.scale = 1;
      this.tx = 0;
      this.ty = 0;
      this.zoomMode = 'fit';

      this.loadSeq = 0;
      this.switchAbortController = null;
      this.lastSwitchAt = 0;
      this.loadingTimer = null;
      this.thumbTimer = null;
      this.turnTimer = null;
      this.hintTimer = null;
      this.wheelAccum = 0;
      this.wheelAt = 0;
      this.wheelResetTimer = null;
      this.drag = null;
      this.sourceCache = new Map();
      this.preloads = new Map();

      this.bindEvents();
      this.resizeObserver = new ResizeObserver(U.rafThrottle(() => this.handleResize()));
      this.resizeObserver.observe(this.stage);
      this.updateChrome();
    }

    /* ——— Public data API ——— */

    setData(files, options = {}) {
      this.invalidate();
      this.files = Array.isArray(files) ? files.slice() : [];
      this.folderLabel = options.folderLabel || '';
      this.index = -1;
      this.pageCount = 1;
      this.currentPath = null;
      this.loaded = false;
      this.sourceCache.clear();
      this.clearPreloads();
      this.clearLoadState();
      this.frame.hidden = true;
      if (this.videoCard) this.videoCard.hidden = true;
      this.image.removeAttribute('src');
      this.image.className = 'pager-image';
      if (this.secondImage) {
        this.secondImage.removeAttribute('src');
        this.secondImage.className = 'pager-image pager-image-second';
        this.secondImage.hidden = true;
      }
      this.naturalWidth = 0;
      this.naturalHeight = 0;
      this.secondWidth = 0;
      this.secondHeight = 0;
      this.baseWidth = 0;
      this.baseHeight = 0;
      this.setDirection(options.direction || 'ltr');
      this.updateChrome();
      if (!this.files.length) this.showEmpty();
    }

    setEnabled(active) {
      const next = Boolean(active);
      if (next === this.enabled) return;
      this.enabled = next;
      if (!next) {
        this.invalidate();
        this.clearPreloads();
        this.sourceCache.clear();
        this.clearLoadState();
        this.loaded = false;
        this.currentPath = null;
        this.index = -1;
        this.pageCount = 1;
        this.naturalWidth = 0;
        this.naturalHeight = 0;
        this.secondWidth = 0;
        this.secondHeight = 0;
        this.image.removeAttribute('src');
        this.image.className = 'pager-image';
        if (this.secondImage) {
          this.secondImage.removeAttribute('src');
          this.secondImage.className = 'pager-image pager-image-second';
          this.secondImage.hidden = true;
        }
        this.frame.hidden = true;
        if (this.videoCard) this.videoCard.hidden = true;
        this.messageEl.hidden = true;
        this.root.classList.remove('has-message', 'is-spread');
      }
    }

    setFiles(files) {
      this.files = Array.isArray(files) ? files : [];
    }

    syncFiles(files, index) {
      this.files = Array.isArray(files) ? files.slice() : [];
      if (!this.files.length) {
        this.index = -1;
        this.pageCount = 1;
        this.currentPath = null;
        if (this.enabled) this.showEmpty();
        return;
      }
      this.index = U.clamp(Number(index) || 0, 0, this.files.length - 1);
      this.currentPath = this.files[this.index] ? this.files[this.index].path : null;
      this.updateChrome();
    }

    effectiveDouble() {
      if (this.layout !== 'double') return false;
      const rect = this.stage ? this.stage.getBoundingClientRect() : null;
      const width = rect && rect.width ? rect.width : window.innerWidth;
      return width > 900;
    }

    wantsSecondPage(index) {
      if (!this.effectiveDouble()) return false;
      if (this.coverSingle && index === 0) return false;
      if (index + 1 >= this.files.length) return false;
      const first = this.files[index];
      const second = this.files[index + 1];
      if ((first && U.isVideoFile(first)) || (second && U.isVideoFile(second))) return false;
      return true;
    }

    setLayout(layout) {
      const next = layout === 'single' ? 'single' : 'double';
      if (next === this.layout) return;
      this.layout = next;
      this.updateChrome();
      if (this.enabled && this.files.length && this.index >= 0) {
        this.showIndex(this.index, { force: true, notify: false });
      }
    }

    toggleLayout() {
      this.setLayout(this.layout === 'double' ? 'single' : 'double');
    }

    toggleCoverSingle() {
      this.coverSingle = !this.coverSingle;
      this.updateChrome();
      if (this.enabled && this.files.length && this.index >= 0) {
        this.showIndex(this.index, { force: true, notify: false });
      }
    }

    setDirection(direction, options = {}) {
      const next = direction === 'rtl' ? 'rtl' : 'ltr';
      if (next === this.direction && !options.force) {
        this.updateChrome();
        return;
      }
      this.direction = next;
      this.root.dataset.direction = next;
      this.updateChrome();
      if (options.notify && this.callbacks.onDirection) this.callbacks.onDirection(next);
    }

    toggleDirection() {
      this.setDirection(this.direction === 'ltr' ? 'rtl' : 'ltr', { notify: true });
    }

    currentFile() {
      return this.files[this.index] || null;
    }

    /* ——— Events ——— */

    bindEvents() {
      this.prevEdge.addEventListener('click', (event) => {
        event.stopPropagation();
        this.edgeStep('left');
      });
      this.nextEdge.addEventListener('click', (event) => {
        event.stopPropagation();
        this.edgeStep('right');
      });
      if (this.layoutBtn) {
        this.layoutBtn.addEventListener('click', (event) => {
          event.stopPropagation();
          this.toggleLayout();
        });
      }
      if (this.coverBtn) {
        this.coverBtn.addEventListener('click', (event) => {
          event.stopPropagation();
          this.toggleCoverSingle();
        });
      }
      this.directionBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        this.toggleDirection();
      });
      this.retryBtn.addEventListener('click', () => {
        if (this.files.length) this.showIndex(this.index, { force: true, notify: false });
      });
      this.viewerBtn.addEventListener('click', () => {
        if (this.callbacks.onViewer) this.callbacks.onViewer();
      });
      if (this.videoPlayBtn) {
        this.videoPlayBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          const file = this.currentFile();
          if (file && this.callbacks.onOpenVideoInViewer) this.callbacks.onOpenVideoInViewer(file);
          else if (this.callbacks.onViewer) this.callbacks.onViewer();
        });
      }
      if (this.videoMiniBtn) {
        this.videoMiniBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          const file = this.currentFile();
          if (file && this.callbacks.onPopOutVideo) this.callbacks.onPopOutVideo(file);
        });
      }

      this.stage.addEventListener('wheel', (event) => this.onWheel(event), { passive: false });
      this.stage.addEventListener('dblclick', (event) => this.onDoubleClick(event));
      this.stage.addEventListener('pointerdown', (event) => this.onPointerDown(event));
      this.stage.addEventListener('pointermove', (event) => this.onPointerMove(event));
      this.stage.addEventListener('pointerup', (event) => this.onPointerUp(event));
      this.stage.addEventListener('pointercancel', (event) => this.onPointerUp(event));
      this.stage.addEventListener('contextmenu', (event) => {
        event.preventDefault();
        const file = this.currentFile();
        if (file && this.callbacks.onContext) {
          this.callbacks.onContext(file, event.clientX, event.clientY);
        }
      });
    }

    /* ——— Page loading (Zero-blank-frame offscreen decode) ——— */

    async sourceFor(file) {
      if (!U.needsTranscode(file)) return { url: file.url };
      if (this.sourceCache.has(file.path)) return this.sourceCache.get(file.path);
      const promise = this.honey.preview(file.path, HEIC_PREVIEW_MAX)
        .then((result) => ({ url: result.url, cached: result.cached }))
        .catch((error) => {
          this.sourceCache.delete(file.path);
          throw error;
        });
      this.sourceCache.set(file.path, promise);
      if (this.sourceCache.size > 16) {
        this.sourceCache.delete(this.sourceCache.keys().next().value);
      }
      return promise;
    }

    decodeOffscreen(url, token, signal) {
      return new Promise((resolve, reject) => {
        if (signal && signal.aborted) {
          resolve({ url, canceled: true, width: 0, height: 0 });
          return;
        }
        const img = new Image();
        img.decoding = 'async';
        let settled = false;
        const cleanup = () => {
          img.onload = null;
          img.onerror = null;
          if (signal) signal.removeEventListener('abort', onAbort);
        };
        const done = () => {
          if (settled) return;
          settled = true;
          cleanup();
          if (token !== this.loadSeq || (signal && signal.aborted)) {
            resolve({ url, canceled: true, width: 0, height: 0 });
            return;
          }
          if (!img.naturalWidth || !img.naturalHeight) {
            reject(new Error('图片尺寸无效'));
            return;
          }
          resolve({ url, width: img.naturalWidth, height: img.naturalHeight });
        };
        const fail = () => {
          if (settled) return;
          settled = true;
          cleanup();
          if (token !== this.loadSeq || (signal && signal.aborted)) {
            resolve({ url, canceled: true, width: 0, height: 0 });
            return;
          }
          reject(new Error('这张图片无法显示'));
        };
        const onAbort = () => {
          if (settled) return;
          settled = true;
          cleanup();
          img.src = '';
          resolve({ url, canceled: true, width: 0, height: 0 });
        };
        if (signal) signal.addEventListener('abort', onAbort, { once: true });

        img.onload = () => {
          if (typeof img.decode === 'function') img.decode().then(done, done);
          else done();
        };
        img.onerror = fail;
        img.src = url;
        if (img.complete && img.naturalWidth > 0) {
          if (typeof img.decode === 'function') img.decode().then(done, done);
          else done();
        }
      });
    }

    invalidate() {
      this.loadSeq += 1;
      if (this.switchAbortController) {
        try { this.switchAbortController.abort(); } catch { /* ignore */ }
        this.switchAbortController = null;
      }
      clearTimeout(this.loadingTimer);
      clearTimeout(this.thumbTimer);
      clearTimeout(this.turnTimer);
      clearTimeout(this.hintTimer);
      clearTimeout(this.wheelResetTimer);
    }

    clearLoadState() {
      clearTimeout(this.loadingTimer);
      clearTimeout(this.thumbTimer);
      clearTimeout(this.turnTimer);
      this.loadingEl.hidden = true;
      this.messageEl.hidden = true;
      this.root.classList.remove('has-message', 'is-zoomed');
    }

    showVideoPage(file, token) {
      this.frame.hidden = true;
      this.loadingEl.hidden = true;
      this.messageEl.hidden = true;
      this.root.classList.remove('has-message', 'is-spread', 'is-zoomed');
      this.pageCount = 1;
      this.loaded = true;
      if (this.videoCard) {
        this.videoCard.hidden = false;
        if (this.videoTitle) this.videoTitle.textContent = file.name || '视频';
        if (this.videoBadge) this.videoBadge.textContent = U.formatFileType(file);
        if (this.videoSub) {
          this.videoSub.textContent = `${U.formatBytes(file.size)} · 点击在单图播放或弹出悬浮小窗`;
        }
        if (this.videoThumb) {
          this.videoThumb.hidden = true;
          this.videoThumb.removeAttribute('src');
          if (this.honey && typeof this.honey.thumb === 'function') {
            this.honey.thumb(file.path, 480).then((res) => {
              if (token !== this.loadSeq || !res || !res.url || res.fallback) return;
              this.videoThumb.src = res.url;
              this.videoThumb.hidden = false;
            }).catch(() => {});
          }
        }
      }
      this.updateChrome();
    }

    showIndex(index, options = {}) {
      if (!this.files.length) {
        this.showEmpty();
        return;
      }
      const target = U.clamp(Number(index) || 0, 0, this.files.length - 1);
      const file = this.files[target];
      if (!file) return;
      const same = this.loaded && this.currentPath === file.path;
      this.index = target;
      this.currentPath = file.path;
      if (same && !options.force) {
        this.updateChrome();
        if (options.notify !== false && this.callbacks.onActive) this.callbacks.onActive(target);
        return;
      }

      const now = performance.now();
      const isRapid = (now - this.lastSwitchAt) < RAPID_TURN_MS;
      this.lastSwitchAt = now;

      this.invalidate();
      const token = this.loadSeq;
      const controller = new AbortController();
      this.switchAbortController = controller;
      const { signal } = controller;

      if (U.isVideoFile(file)) {
        if (options.notify !== false && this.callbacks.onActive) this.callbacks.onActive(target);
        this.showVideoPage(file, token);
        return;
      }

      if (this.videoCard) this.videoCard.hidden = true;

      const tryDouble = this.wantsSecondPage(target);
      const secondFile = tryDouble ? this.files[target + 1] : null;
      const hadVisiblePage = this.loaded && !this.frame.hidden && Boolean(this.image.getAttribute('src'));

      this.messageEl.hidden = true;
      this.root.classList.remove('has-message');
      this.updateChrome();
      if (options.notify !== false && this.callbacks.onActive) this.callbacks.onActive(target);

      this.loadingEl.hidden = true;
      this.loadingTimer = setTimeout(() => {
        if (token === this.loadSeq && !signal.aborted && !hadVisiblePage) {
          this.loadingEl.hidden = false;
        }
      }, 160);

      // 60ms thumbnail placeholder if full decode takes longer
      this.thumbTimer = setTimeout(() => {
        if (token !== this.loadSeq || signal.aborted) return;
        this.loadThumbPlaceholder(file, token, signal);
      }, THUMB_FALLBACK_MS);

      (async () => {
        try {
          // Decode spread pages in parallel (~2x faster page flip on high-res manga/photo sets)
          const firstTask = this.sourceFor(file)
            .then((src) => this.decodeOffscreen(src.url, token, signal).then((dim) => ({ src, dim })));
          const secondTask = (secondFile && this.secondImage)
            ? this.sourceFor(secondFile)
                .then((src) => this.decodeOffscreen(src.url, token, signal).then((dim) => ({ src, dim })))
                .catch(() => null)
            : Promise.resolve(null);

          const [firstRes, secondRes] = await Promise.all([firstTask, secondTask]);
          if (token !== this.loadSeq || signal.aborted) return;
          const firstSource = firstRes.src;
          const firstDim = firstRes.dim;
          if (firstDim.canceled) return;

          const firstIsWide = (firstDim.width / firstDim.height) >= WIDE_SPREAD_RATIO;
          let paired = false;
          let secondDim = null;
          let secondUrl = null;

          if (!firstIsWide && secondRes && secondRes.dim && !secondRes.dim.canceled) {
            const dim2 = secondRes.dim;
            const secondIsWide = (dim2.width / dim2.height) >= WIDE_SPREAD_RATIO;
            if (!secondIsWide) {
              paired = true;
              secondDim = dim2;
              secondUrl = secondRes.src.url;
            }
          }

          clearTimeout(this.loadingTimer);
          clearTimeout(this.thumbTimer);
          this.loadingEl.hidden = true;

          // Atomic swap onto visible elements (both URLs are already decoded in cache)
          this.naturalWidth = firstDim.width;
          this.naturalHeight = firstDim.height;
          this.secondWidth = paired && secondDim ? secondDim.width : 0;
          this.secondHeight = paired && secondDim ? secondDim.height : 0;
          this.pageCount = paired ? 2 : 1;
          this.root.classList.toggle('is-spread', paired);

          this.image.alt = file.name || '';
          this.image.src = firstSource.url;
          this.image.classList.remove('from-left', 'from-right');
          this.image.classList.add('is-ready');

          if (this.secondImage) {
            if (paired && secondUrl) {
              this.secondImage.alt = secondFile.name || '';
              this.secondImage.src = secondUrl;
              this.secondImage.hidden = false;
              this.secondImage.classList.remove('from-left', 'from-right');
              this.secondImage.classList.add('is-ready');
            } else {
              this.secondImage.hidden = true;
              this.secondImage.removeAttribute('src');
              this.secondImage.classList.remove('is-ready', 'from-left', 'from-right');
            }
          }

          this.zoomMode = 'fit';
          this.scale = 1;
          this.tx = 0;
          this.ty = 0;
          this.frame.hidden = false;
          this.layoutFrame();
          this.applyTransform(false);
          this.loaded = true;
          this.updateChrome();

          if (!isRapid) {
            clearTimeout(this.turnTimer);
            this.turnTimer = setTimeout(() => {
              this.image.classList.remove('from-left', 'from-right');
              if (this.secondImage) this.secondImage.classList.remove('from-left', 'from-right');
            }, TURN_MS);
          }
          this.preloadNeighbors();
        } catch (error) {
          if (token !== this.loadSeq || signal.aborted) return;
          this.showError(error);
        }
      })();
    }

    async loadThumbPlaceholder(file, token, signal) {
      if (!this.honey || typeof this.honey.thumb !== 'function') return;
      try {
        const res = await this.honey.thumb(file.path, 480);
        if (token !== this.loadSeq || signal.aborted || !res || !res.url || res.fallback) return;
        const dim = await this.decodeOffscreen(res.url, token, signal);
        if (token !== this.loadSeq || signal.aborted || dim.canceled) return;
        this.naturalWidth = dim.width;
        this.naturalHeight = dim.height;
        this.pageCount = 1;
        this.root.classList.remove('is-spread');
        this.image.alt = file.name || '';
        this.image.src = res.url;
        this.image.classList.add('is-ready');
        if (this.secondImage) this.secondImage.hidden = true;
        this.frame.hidden = false;
        this.layoutFrame();
        this.applyTransform(false);
        this.loadingEl.hidden = true;
      } catch {
        // ignore thumbnail placeholder error
      }
    }

    entryClass(turn) {
      const forwardFrom = this.direction === 'rtl' ? 'from-left' : 'from-right';
      const backwardFrom = forwardFrom === 'from-left' ? 'from-right' : 'from-left';
      return turn < 0 ? backwardFrom : forwardFrom;
    }

    preloadNeighbors() {
      if (!this.enabled || !this.files.length) return;
      const wanted = new Set();
      const offsets = this.pageCount === 2 ? [-2, -1, 2, 3] : [-1, 1, 2];
      for (const offset of offsets) {
        const at = this.index + offset;
        if (at < 0 || at >= this.files.length) continue;
        const file = this.files[at];
        if (!file || U.isVideoFile(file) || wanted.has(file.path)) continue;
        wanted.add(file.path);
        if (this.preloads.has(file.path)) continue;
        const token = this.loadSeq;
        this.sourceFor(file).then((source) => {
          if (token !== this.loadSeq || !this.enabled || !wanted.has(file.path)) return;
          const image = new Image();
          image.decoding = 'async';
          image.src = source.url;
          if (typeof image.decode === 'function') image.decode().catch(() => {});
          this.preloads.set(file.path, image);
          while (this.preloads.size > MAX_PRELOADS) {
            const [oldPath, oldImage] = this.preloads.entries().next().value;
            oldImage.removeAttribute('src');
            this.preloads.delete(oldPath);
          }
        }).catch(() => {});
      }
      for (const [filePath, image] of this.preloads) {
        if (wanted.has(filePath)) continue;
        image.removeAttribute('src');
        this.preloads.delete(filePath);
      }
    }

    clearPreloads() {
      for (const image of this.preloads.values()) image.removeAttribute('src');
      this.preloads.clear();
    }

    clearSourceCache() {
      this.sourceCache.clear();
      this.clearPreloads();
    }

    showEmpty() {
      this.invalidate();
      this.clearLoadState();
      this.frame.hidden = true;
      if (this.videoCard) this.videoCard.hidden = true;
      this.loaded = false;
      this.pageCount = 1;
      this.root.classList.add('has-message');
      this.root.classList.remove('is-spread');
      this.messageEl.hidden = false;
      this.messageTitle.textContent = '这一组里没有可翻页的图片';
      this.messageText.textContent = '试试清空搜索，或切回单图查看其他目录。';
      this.retryBtn.hidden = true;
      this.viewerBtn.hidden = false;
      this.prevEdge.disabled = true;
      this.nextEdge.disabled = true;
      this.updateChrome();
    }

    showError(error) {
      this.clearTimeoutLoading();
      this.frame.hidden = true;
      if (this.videoCard) this.videoCard.hidden = true;
      this.loaded = false;
      this.pageCount = 1;
      this.root.classList.add('has-message');
      this.root.classList.remove('is-spread');
      this.messageEl.hidden = false;
      this.messageTitle.textContent = '这一页没能打开';
      this.messageText.textContent = (error && error.message) || '文件可能已损坏或格式不受支持。';
      this.retryBtn.hidden = false;
      this.viewerBtn.hidden = false;
      this.prevEdge.disabled = false;
      this.nextEdge.disabled = false;
      this.updateChrome();
    }

    clearTimeoutLoading() {
      clearTimeout(this.loadingTimer);
      clearTimeout(this.thumbTimer);
      this.loadingEl.hidden = true;
    }

    /* ——— Navigation ——— */

    step(delta) {
      if (!this.enabled || !this.files.length || !delta) return false;
      let next;
      if (delta > 0) {
        next = this.index + this.pageCount;
      } else {
        if (this.index <= 0) {
          next = -1;
        } else if (this.effectiveDouble()) {
          if (this.coverSingle && this.index <= 1) next = 0;
          else next = Math.max(this.coverSingle ? 1 : 0, this.index - 2);
        } else {
          next = this.index - 1;
        }
      }
      if (next < 0) {
        if (this.callbacks.onBoundary && this.callbacks.onBoundary(-1)) return true;
        this.flashBoundary('已经是第一页');
        return false;
      }
      if (next >= this.files.length) {
        if (this.callbacks.onBoundary && this.callbacks.onBoundary(1)) return true;
        this.flashBoundary('已经是最后一页');
        return false;
      }
      this.showIndex(next, { turn: delta });
      return true;
    }

    next() {
      return this.step(1);
    }

    prev() {
      return this.step(-1);
    }

    edgeStep(side) {
      if (!this.enabled || this.scale > 1.02) return;
      const nextOnRight = this.direction === 'ltr';
      const delta = side === 'right'
        ? (nextOnRight ? 1 : -1)
        : (nextOnRight ? -1 : 1);
      this.step(delta);
    }

    arrow(direction) {
      if (!this.enabled || !this.files.length) return;
      if (this.scale > 1.02) {
        const shift = 76;
        if (direction === 'left') this.tx += shift;
        else if (direction === 'right') this.tx -= shift;
        else if (direction === 'up') this.ty += shift;
        else if (direction === 'down') this.ty -= shift;
        this.zoomMode = 'free';
        this.clampPan();
        this.applyTransform(false);
        this.updateControls();
        return;
      }
      if (direction === 'up') this.prev();
      else if (direction === 'down') this.next();
      else {
        const nextOnRight = this.direction === 'ltr';
        const delta = direction === 'right'
          ? (nextOnRight ? 1 : -1)
          : (nextOnRight ? -1 : 1);
        this.step(delta);
      }
    }

    goto(index) {
      if (!this.files.length) return;
      const target = U.clamp(Number(index) || 0, 0, this.files.length - 1);
      this.showIndex(target);
    }

    flashBoundary(text) {
      clearTimeout(this.hintTimer);
      if (this.hintEl) this.hintEl.textContent = text;
      this.hintTimer = setTimeout(() => this.updateChrome(), 1400);
    }

    /* ——— Zoom / pan ——— */

    layoutFrame() {
      if (!this.naturalWidth || !this.naturalHeight) return;
      const rect = this.stage.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const padX = Math.max(24, Math.min(120, rect.width * 0.045));
      const padY = Math.max(52, Math.min(140, rect.height * 0.075));
      const availableWidth = Math.max(100, rect.width - padX * 2);
      const availableHeight = Math.max(100, rect.height - padY * 2);

      if (this.pageCount === 2 && this.secondWidth && this.secondHeight) {
        const r1 = this.naturalWidth / this.naturalHeight;
        const r2 = this.secondWidth / this.secondHeight;
        const combinedRatio = r1 + r2;
        const maxH = Math.min(availableHeight, availableWidth / combinedRatio);
        const w1 = Math.max(1, Math.round(maxH * r1));
        const w2 = Math.max(1, Math.round(maxH * r2));
        const h = Math.max(1, Math.round(maxH));
        this.baseWidth = w1 + w2;
        this.baseHeight = h;
        this.fitScale = h / Math.max(this.naturalHeight, this.secondHeight);
        this.frame.style.width = `${this.baseWidth}px`;
        this.frame.style.height = `${this.baseHeight}px`;
        this.image.style.width = `${w1}px`;
        this.image.style.height = `${h}px`;
        if (this.secondImage) {
          this.secondImage.style.width = `${w2}px`;
          this.secondImage.style.height = `${h}px`;
        }
      } else {
        this.fitScale = Math.min(availableWidth / this.naturalWidth, availableHeight / this.naturalHeight, 2);
        this.baseWidth = this.naturalWidth * this.fitScale;
        this.baseHeight = this.naturalHeight * this.fitScale;
        this.frame.style.width = `${this.baseWidth}px`;
        this.frame.style.height = `${this.baseHeight}px`;
        this.image.style.width = '100%';
        this.image.style.height = '100%';
      }

      if (this.zoomMode === 'fit') {
        this.scale = 1;
        this.tx = 0;
        this.ty = 0;
      } else if (this.zoomMode === 'actual') {
        this.scale = U.clamp(1 / this.fitScale, 0.5, 8);
        this.tx = 0;
        this.ty = 0;
      } else {
        this.scale = U.clamp(this.scale, 0.5, 8);
        this.clampPan();
      }
    }

    resetZoom() {
      this.zoomMode = 'fit';
      this.scale = 1;
      this.tx = 0;
      this.ty = 0;
      this.applyTransform(false);
      this.updateControls();
    }

    applyTransform(animate = true) {
      if (!this.frame) return;
      this.frame.classList.toggle('no-anim', !animate);
      this.frame.style.transform = `translate3d(${this.tx}px, ${this.ty}px, 0) scale(${this.scale})`;
    }

    clampPan() {
      if (!this.baseWidth || !this.baseHeight) return;
      const rect = this.stage.getBoundingClientRect();
      const width = this.baseWidth * this.scale;
      const height = this.baseHeight * this.scale;
      const limitX = Math.max(0, (width - rect.width) / 2);
      const limitY = Math.max(0, (height - rect.height) / 2);
      this.tx = U.clamp(this.tx, -limitX, limitX);
      this.ty = U.clamp(this.ty, -limitY, limitY);
    }

    zoomBy(factor, anchor = null) {
      if (!this.loaded || !this.naturalWidth || this.frame.hidden) return;
      const rect = this.stage.getBoundingClientRect();
      const point = anchor || { x: rect.width / 2, y: rect.height / 2 };
      const oldScale = this.scale;
      const nextScale = U.clamp(oldScale * factor, 0.5, 8);
      if (Math.abs(nextScale - oldScale) < 0.00005) return;
      const centerX = rect.width / 2;
      const centerY = rect.height / 2;
      const ux = (point.x - centerX - this.tx) / oldScale;
      const uy = (point.y - centerY - this.ty) / oldScale;
      this.scale = nextScale;
      this.tx = point.x - centerX - nextScale * ux;
      this.ty = point.y - centerY - nextScale * uy;
      this.zoomMode = 'free';
      this.clampPan();
      this.applyTransform(false);
      this.updateControls();
    }

    setZoomMode(mode) {
      if (!this.loaded || this.frame.hidden) return;
      if (mode === 'actual') {
        this.zoomMode = 'actual';
        this.scale = U.clamp(1 / this.fitScale, 0.5, 8);
      } else {
        this.zoomMode = 'fit';
        this.scale = 1;
      }
      this.tx = 0;
      this.ty = 0;
      this.applyTransform(true);
      this.updateControls();
    }

    toggleFitActual() {
      if (!this.loaded || this.frame.hidden) return;
      this.setZoomMode(this.zoomMode === 'fit' ? 'actual' : 'fit');
    }

    handleResize() {
      if (!this.loaded || this.frame.hidden) return;
      this.layoutFrame();
      this.applyTransform(false);
      this.updateControls();
    }

    /* ——— Input ——— */

    onWheel(event) {
      if (!this.enabled || !this.loaded) return;
      event.preventDefault();
      const rect = this.stage.getBoundingClientRect();
      if ((event.ctrlKey || event.metaKey) && !this.frame.hidden) {
        const factor = Math.exp(-event.deltaY * 0.0016);
        this.zoomBy(factor, { x: event.clientX - rect.left, y: event.clientY - rect.top });
        return;
      }
      if (this.scale > 1.02 && !this.frame.hidden) {
        this.tx -= event.deltaX;
        this.ty -= event.deltaY;
        this.zoomMode = 'free';
        this.clampPan();
        this.applyTransform(false);
        this.updateControls();
        return;
      }
      const now = performance.now();
      if (now - this.wheelAt < 190) return;
      const horizontal = Math.abs(event.deltaX) > Math.abs(event.deltaY) && event.deltaX !== 0;
      const raw = horizontal ? event.deltaX : event.deltaY;
      if (!raw) return;
      this.wheelAccum += raw;
      clearTimeout(this.wheelResetTimer);
      this.wheelResetTimer = setTimeout(() => { this.wheelAccum = 0; }, 220);
      if (Math.abs(this.wheelAccum) < WHEEL_STEP) return;
      this.wheelAccum = 0;
      this.wheelAt = now;
      if (horizontal) {
        const nextOnRight = this.direction === 'ltr';
        const delta = raw > 0 ? (nextOnRight ? 1 : -1) : (nextOnRight ? -1 : 1);
        this.step(delta);
      } else {
        this.step(raw > 0 ? 1 : -1);
      }
    }

    onDoubleClick(event) {
      if (event.target.closest('.pager-edge, .pager-top, .pager-hud, .pager-message, .pager-loading, .pager-video-card')) return;
      event.preventDefault();
      this.toggleFitActual();
    }

    onPointerDown(event) {
      if (!this.enabled || !this.loaded || this.frame.hidden || this.scale <= 1.02 || event.button !== 0) return;
      if (event.target.closest('.pager-edge, .pager-top, .pager-hud, .pager-message, .pager-loading, .pager-video-card')) return;
      event.preventDefault();
      this.drag = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        startTx: this.tx,
        startTy: this.ty
      };
      this.stage.classList.add('is-panning');
      try { this.stage.setPointerCapture(event.pointerId); } catch { /* ignore */ }
    }

    onPointerMove(event) {
      if (!this.drag || event.pointerId !== this.drag.pointerId) return;
      this.tx = this.drag.startTx + (event.clientX - this.drag.startX);
      this.ty = this.drag.startTy + (event.clientY - this.drag.startY);
      this.clampPan();
      this.applyTransform(false);
    }

    onPointerUp(event) {
      if (!this.drag || event.pointerId !== this.drag.pointerId) return;
      this.stage.classList.remove('is-panning');
      try { this.stage.releasePointerCapture(event.pointerId); } catch { /* ignore */ }
      this.drag = null;
      this.updateControls();
    }

    /* ——— Chrome ——— */

    updateChrome() {
      const total = this.files.length;
      const current = this.index >= 0 ? this.index + 1 : 0;
      const endPage = this.pageCount === 2 ? Math.min(total, current + 1) : current;
      const file = this.currentFile();
      const second = this.pageCount === 2 ? this.files[this.index + 1] : null;
      const isDouble = this.layout === 'double';

      this.root.dataset.layout = this.layout;
      this.root.dataset.direction = this.direction;

      if (this.kickerEl) {
        this.kickerEl.textContent = isDouble ? '翻页阅读 · 双页对开' : '翻页阅读 · 单页';
      }
      if (this.titleEl) this.titleEl.textContent = this.folderLabel || '翻页阅读';
      if (this.metaEl) {
        if (!total) this.metaEl.textContent = '没有可翻页的图片';
        else if (this.pageCount === 2) this.metaEl.textContent = `第 ${current}–${endPage} 页 / 共 ${total} 页`;
        else this.metaEl.textContent = `第 ${current} 页 / 共 ${total} 页`;
      }
      if (this.countEl) {
        this.countEl.textContent = this.pageCount === 2
          ? `${U.pad(current)}–${U.pad(endPage)} / ${U.pad(total)}`
          : `${U.pad(current)} / ${U.pad(total)}`;
      }
      if (this.nameEl) {
        this.nameEl.textContent = file
          ? (second ? `${file.name} · ${second.name}` : file.name)
          : '—';
      }
      if (this.progressEl) this.progressEl.style.width = total ? `${(endPage / total) * 100}%` : '0%';
      if (this.layoutLabel) this.layoutLabel.textContent = isDouble ? '双页' : '单页';
      if (this.layoutBtn) {
        this.layoutBtn.setAttribute('aria-pressed', isDouble ? 'true' : 'false');
        this.layoutBtn.title = isDouble ? '当前双页对开；点击切换单页 (P)' : '当前单页；点击切换双页对开 (P)';
      }
      if (this.coverBtn) {
        this.coverBtn.hidden = !isDouble;
        this.coverBtn.classList.toggle('is-active', this.coverSingle);
        this.coverBtn.setAttribute('aria-pressed', this.coverSingle ? 'true' : 'false');
        this.coverBtn.title = this.coverSingle ? '封面单独居中；点击改为首页直接配对 (C)' : '首页直接配对；点击改为封面单页 (C)';
      }
      if (this.directionLabel) this.directionLabel.textContent = this.direction === 'rtl' ? '右 → 左' : '左 → 右';
      if (this.directionBtn) this.directionBtn.title = this.direction === 'rtl'
        ? '当前从右向左翻页（日漫）；点击改为从左向右 (D)'
        : '当前从左向右翻页；点击改为从右向左 (D)';
      this.updateEdgeUi();
      this.updateControls();
    }

    updateEdgeUi() {
      if (!this.prevEdge || !this.nextEdge) return;
      const ltr = this.direction === 'ltr';
      this.prevEdge.setAttribute('aria-label', ltr ? '上一页' : '下一页');
      this.nextEdge.setAttribute('aria-label', ltr ? '下一页' : '上一页');
      this.prevEdge.title = ltr ? '上一页（点击左侧边缘）' : '下一页（点击左侧边缘）';
      this.nextEdge.title = ltr ? '下一页（点击右侧边缘）' : '上一页（点击右侧边缘）';
    }

    updateControls() {
      const zoomed = this.scale > 1.02;
      this.root.classList.toggle('is-zoomed', zoomed);
      this.stage.classList.toggle('is-zoomed', zoomed);
      if (this.prevEdge) this.prevEdge.disabled = !this.files.length || zoomed;
      if (this.nextEdge) this.nextEdge.disabled = !this.files.length || zoomed;
      if (this.hintEl) {
        if (!this.files.length) this.hintEl.textContent = '';
        else if (zoomed) this.hintEl.textContent = '拖动查看 · 双击还原 · 0 适应';
        else this.hintEl.textContent = '边缘点击 / ← → 翻页 · P 单/双页 · C 封面单页 · D 换向';
      }
    }
  }

  HV.Pager = Pager;
})();
