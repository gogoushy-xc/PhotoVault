'use strict';

(function () {
  const HV = window.HV = window.HV || {};
  const U = HV.utils;

  const CHUNK_SIZE = 12;

  class Feed {
    constructor(options) {
      this.honey = options.honey;
      this.callbacks = options.callbacks || {};
      this.scrollEl = options.scrollEl;
      this.listEl = options.listEl;
      this.emptyEl = options.emptyEl;
      this.endEl = options.endEl;
      this.endCountEl = options.endCountEl;
      this.titleEl = options.titleEl;
      this.subEl = options.subEl;
      this.sortLabelEl = options.sortLabelEl;
      this.sortBtn = options.sortBtn;
      this.hudEl = options.hudEl;
      this.hudCurrentEl = options.hudCurrentEl;
      this.hudTotalEl = options.hudTotalEl;
      this.nowBtn = options.nowBtn;
      this.nowIndexEl = options.nowIndexEl;
      this.nowNameEl = options.nowNameEl;
      this.moreBtn = options.moreBtn;
      this.progressEl = options.progressEl;
      this.topBtn = options.topBtn;
      this.backTopBtn = options.backTopBtn;
      this.rulerTicksEl = options.rulerTicksEl;
      this.rulerMarkEl = options.rulerMarkEl;
      this.coachEl = options.coachEl;
      this.nextChapterEl = options.nextChapterEl;
      this.nextNameEl = options.nextNameEl;
      this.nextBtnEl = options.nextBtnEl;

      this.files = [];
      this.folderLabel = '';
      this.sortLabelText = '';
      this.searchTerm = '';
      this.chaptered = false;
      this.nextChapter = '';
      this.cards = [];
      this.rendered = 0;
      this.activeIndex = 0;
      this.hasData = false;
      this.previewCache = new Map();
      this.heicQueue = [];
      this.heicActive = 0;
      this.active = false;
      this.scrollTick = null;
      this.hudQuiet = false;
      this.hudQuietTimer = null;
      this.coachTimer = null;
      this.coachShownAt = 0;
      this.coachDismissed = false;
      this.lastScrollTop = 0;
      this.clickTimer = null;
      this.zoomDrag = null;
      this.lastBoundaryAt = 0;

      window.addEventListener('resize', U.rafThrottle(() => this.handleResize()));

      this.observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            const index = Number(entry.target.dataset.index);
            if (entry.isIntersecting) this.loadCard(index);
            else this.unloadCard(index);
          }
        },
        { root: this.scrollEl, rootMargin: '900px 0px 900px 0px', threshold: 0.01 }
      );

      this.feedVideoMuted = true;
      this.activeVideoCard = null;
      this.activeVideoEl = null;
      this.feedVideoToken = 0;
      this.mpvOccluded = false;
      this._mpvFeedActive = false;
      this._mpvLoading = false;
      this._mpvFeedPaused = false;
      this._mpvFeedVisible = false;
      this._mpvFrameReady = false;
      this._mpvReadyTimer = null;
      this._mpvReadyStartAt = 0;
      this._mpvFeedPollTimer = null;
      this._mpvFeedEofPath = '';
      this._videoActivateTimer = null;
      this._scrollSettleTimer = null;
      this._mpvClickTimer = null;
      this._isScrolling = false;
      this._programmaticTarget = -1;
      this._programmaticTargetTop = -1;
      this._programmaticUntil = 0;
      this._justSettledUntil = 0;
      this._lastVideoWheelAt = 0;

      this.bindEvents();
    }

    bindEvents() {
      this.scrollEl.addEventListener('scroll', () => this.onScroll(), { passive: true });
      this.scrollEl.addEventListener('wheel', (event) => this.onBoundaryWheel(event), { passive: false });

      this.listEl.addEventListener('click', (event) => {
        const videoAction = event.target.closest('[data-feed-video-action]');
        if (videoAction) {
          event.stopPropagation();
          const vCard = videoAction.closest('.feed-card');
          if (!vCard) return;
          const vIdx = Number(vCard.dataset.index);
          const vFile = vCard._file || this.files[vIdx];
          const act = videoAction.dataset.feedVideoAction;
          if (act === 'mini') {
            if (vFile && this.callbacks.onPopOutVideo) this.callbacks.onPopOutVideo(vFile);
          } else if (act === 'mute') {
            this.toggleFeedMute();
          } else if (act === 'toggle-play') {
            if (this.activeVideoCard === vCard) {
              this.toggleActiveVideoPlay();
            } else {
              this.activateVideoForIndex(vIdx);
            }
          } else if (this.callbacks.onOpen) {
            this.callbacks.onOpen(vIdx);
          }
          return;
        }
        const card = event.target.closest('.feed-card');
        if (!card || event.detail > 1) return;
        if (card._zoom && card._zoom.active) return;
        const index = Number(card.dataset.index);
        clearTimeout(this.clickTimer);
        this.clickTimer = setTimeout(() => {
          this.clickTimer = null;
          if (!card.isConnected) return;
          if (this.callbacks.onOpen) this.callbacks.onOpen(index);
        }, 300);
      });

      this.listEl.addEventListener('dblclick', (event) => {
        const card = event.target.closest('.feed-card');
        if (!card) return;
        event.preventDefault();
        clearTimeout(this.clickTimer);
        this.clickTimer = null;
        if (card.dataset.state !== 'loaded') {
          if (this.callbacks.onOpen) this.callbacks.onOpen(Number(card.dataset.index));
          return;
        }
        this.toggleCardZoom(card, event.clientX, event.clientY);
      });

      this.listEl.addEventListener('pointerdown', (event) => this.onZoomPointerDown(event));
      this.listEl.addEventListener('pointermove', (event) => this.onZoomPointerMove(event));
      this.listEl.addEventListener('pointerup', (event) => this.onZoomPointerUp(event));
      this.listEl.addEventListener('pointercancel', (event) => this.onZoomPointerUp(event));

      this.listEl.addEventListener('contextmenu', (event) => {
        clearTimeout(this.clickTimer);
        this.clickTimer = null;
        const card = event.target.closest('.feed-card');
        if (!card) return;
        event.preventDefault();
        const file = this.files[Number(card.dataset.index)];
        if (file && this.callbacks.onContext) {
          this.callbacks.onContext(file, event.clientX, event.clientY);
        }
      });

      this.sortBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        if (this.callbacks.onSort) this.callbacks.onSort(this.sortBtn);
      });

      this.nowBtn.addEventListener('click', () => this.openActive());

      this.moreBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        const file = this.files[this.activeIndex];
        if (file && this.callbacks.onMore) this.callbacks.onMore(this.moreBtn, file);
      });

      this.topBtn.addEventListener('click', () => this.scrollToTop());
      this.backTopBtn.addEventListener('click', () => this.scrollToTop());
      if (this.nextBtnEl) {
        this.nextBtnEl.addEventListener('click', () => {
          if (this.callbacks.onBoundary) this.callbacks.onBoundary(1);
        });
      }
      this.endEl.addEventListener('click', (event) => {
        if (event.target.closest('#feedNextBtn')) return;
        if (event.target.closest('button')) this.scrollToTop();
      });

      if (this.honey && typeof this.honey.onMpvWheel === 'function') {
        this.honey.onMpvWheel((payload) => {
          if (!payload || payload.slot !== 'main' || !this.active || !this.isVideoTrackFeed()) return;
          if (!payload.delta) return;
          this.stepVideoFeed(payload.delta < 0 ? 1 : -1, { throttle: true });
        });
      }
      if (this.honey && typeof this.honey.onMpvClick === 'function') {
        this.honey.onMpvClick((payload) => {
          if (!payload || payload.slot !== 'main' || !this._mpvFeedActive || !this.active) return;
          clearTimeout(this._mpvClickTimer);
          this._mpvClickTimer = setTimeout(() => {
            this._mpvClickTimer = null;
            if (!this.active || !this._mpvFeedActive) return;
            this.toggleActiveVideoPlay();
          }, 210);
        });
      }
      if (this.honey && typeof this.honey.onMpvDblClick === 'function') {
        this.honey.onMpvDblClick((payload) => {
          if (!payload || payload.slot !== 'main' || !this._mpvFeedActive || !this.active) return;
          clearTimeout(this._mpvClickTimer);
          this._mpvClickTimer = null;
          this.openActive();
        });
      }
      if (this.honey && typeof this.honey.onMpvActivity === 'function') {
        this.honey.onMpvActivity((payload) => {
          if (payload && payload.slot === 'main' && this._mpvFeedActive && this.active) {
            if (this.callbacks.onActivity) this.callbacks.onActivity();
          }
        });
      }
      if (this.honey && typeof this.honey.onMpvContextMenu === 'function') {
        this.honey.onMpvContextMenu((payload) => {
          if (payload && payload.slot === 'main' && this._mpvFeedActive && this.active) {
            const file = this.files[this.activeIndex];
            if (file && this.callbacks.onContext) {
              const dpr = window.devicePixelRatio || 1;
              this.callbacks.onContext(file, Math.round((payload.x || 0) / dpr), Math.round((payload.y || 0) / dpr));
            }
          }
        });
      }
    }

    setData(files, options = {}) {
      this.stopActiveFeedVideo();
      clearTimeout(this._scrollSettleTimer);
      this._scrollSettleTimer = null;
      this._isScrolling = false;
      this._programmaticTarget = -1;
      this._programmaticTargetTop = -1;
      this._programmaticUntil = 0;
      clearTimeout(this.clickTimer);
      this.clickTimer = null;
      this.zoomDrag = null;
      this.lastBoundaryAt = 0;
      for (const card of this.cards) {
        this.observer.unobserve(card);
        if (card._loadToken != null) card._loadToken += 1;
      }
      this.unloadAll();
      for (const task of this.heicQueue) task.reject(new Error('预览任务已取消'));
      this.heicQueue = [];
      this.previewCache.clear();
      this.files = Array.isArray(files) ? files : [];
      this.folderLabel = options.folderLabel || '连续阅读';
      this.sortLabelText = options.sortLabel || '名称 A → Z';
      this.searchTerm = options.searchTerm || '';
      this.chaptered = Boolean(options.chaptered);
      this.nextChapter = options.nextChapter || '';
      this.cards = [];
      this.rendered = 0;
      this.activeIndex = 0;
      this.hasData = true;
      this.listEl.replaceChildren();
      this.endEl.hidden = true;
      this.scrollEl.scrollTop = 0;
      this.lastScrollTop = 0;
      this.setHudQuiet(false);
      this.updateHeader();
      this.buildRuler();
      this.updateNextChapter();
      this.updateHud();

      if (!this.files.length) {
        this.emptyEl.hidden = false;
        this.hudEl.hidden = true;
        this.endEl.hidden = true;
        this.hideCoach();
        return;
      }

      this.emptyEl.hidden = true;
      this.hudEl.hidden = false;
      this.renderMore(CHUNK_SIZE);
      this.updateEnd();
      this.updateProgress();
      if (this.active) {
        requestAnimationFrame(() => {
          if (this.active) this.loadVisibleCards();
        });
        this.maybeShowCoach();
      }
    }

    updateHeader() {
      this.titleEl.textContent = this.folderLabel;
      const parts = [`${this.files.length} 张`];
      if (this.searchTerm) parts.push(`搜索“${this.searchTerm}”`);
      this.subEl.textContent = parts.join(' · ');
      this.sortLabelEl.textContent = this.sortLabelText;
      this.hudTotalEl.textContent = this.files.length;
    }

    buildRuler() {
      if (!this.rulerTicksEl) return;
      this.rulerTicksEl.replaceChildren();
      const count = this.files.length;
      const visible = count >= 4;
      this.rulerTicksEl.style.display = visible ? '' : 'none';
      if (this.rulerMarkEl) this.rulerMarkEl.style.display = visible ? '' : 'none';
      if (!visible) return;
      const ticks = Math.min(40, Math.max(3, count));
      const fragment = document.createDocumentFragment();
      for (let index = 0; index < ticks; index += 1) {
        const tick = document.createElement('span');
        tick.className = index % 5 === 0 ? 'ruler-tick major' : 'ruler-tick';
        tick.style.top = `${(index / (ticks - 1)) * 100}%`;
        fragment.appendChild(tick);
      }
      this.rulerTicksEl.appendChild(fragment);
    }

    updateNextChapter() {
      if (!this.nextChapterEl) return;
      this.nextChapterEl.hidden = !this.chaptered;
      if (!this.chaptered) return;
      const hasNext = Boolean(this.nextChapter);
      const label = this.nextChapterEl.querySelector('.feed-next-label');
      if (label) label.textContent = hasNext ? '下一章' : '收尾';
      if (this.nextNameEl) this.nextNameEl.textContent = hasNext ? this.nextChapter : '本层已到末尾';
      if (this.nextBtnEl) this.nextBtnEl.hidden = !hasNext;
      this.nextChapterEl.classList.toggle('is-last', !hasNext);
    }

    maybeShowCoach() {
      if (!this.coachEl || this.coachDismissed || this.files.length < 4) return;
      this.coachShownAt = Date.now();
      this.coachEl.hidden = false;
      requestAnimationFrame(() => {
        if (this.coachEl) this.coachEl.classList.add('is-visible');
      });
      clearTimeout(this.coachTimer);
      this.coachTimer = setTimeout(() => this.hideCoach(true), 7200);
    }

    hideCoach(permanent = false) {
      clearTimeout(this.coachTimer);
      if (permanent) this.coachDismissed = true;
      if (!this.coachEl || this.coachEl.hidden) return;
      this.coachEl.classList.remove('is-visible');
      setTimeout(() => {
        if (this.coachEl && !this.coachEl.classList.contains('is-visible')) this.coachEl.hidden = true;
      }, 260);
    }

    renderMore(count = CHUNK_SIZE) {
      if (this.rendered >= this.files.length) return;
      const end = Math.min(this.files.length, this.rendered + count);
      const fragment = document.createDocumentFragment();
      for (let index = this.rendered; index < end; index += 1) {
        const card = this.createCard(this.files[index], index);
        this.cards.push(card);
        fragment.appendChild(card);
        this.observer.observe(card);
      }
      this.listEl.appendChild(fragment);
      this.rendered = end;
      this.updateEnd();
    }

    ensureRendered(index) {
      if (index < this.rendered) return;
      // A single click can jump to an arbitrary file; render all cards up to it.
      // Images are lazy and offscreen cards are unloaded, so this stays bounded
      // by the number of cards, not by decoded bitmaps.
      while (this.rendered <= index && this.rendered < this.files.length) {
        this.renderMore(CHUNK_SIZE);
      }
    }

    createCard(file, index) {
      const isVideo = U.isVideoFile(file);
      const card = U.createEl('article', isVideo ? 'feed-card is-video' : 'feed-card');
      card.dataset.index = String(index);
      card._file = file;

      const media = U.createEl('div', 'fc-media');
      media.dataset.state = 'idle';
      const shimmer = U.createEl('div', 'fc-shimmer');
      const image = document.createElement('img');
      image.className = 'fc-image';
      image.alt = file.name || '';
      image.title = isVideo ? '点击在单图中播放视频' : '双击原位放大 / 还原；拖动查看放大区域';
      image.loading = 'lazy';
      image.decoding = 'async';
      image.draggable = false;
      media.append(shimmer, image);
      if (isVideo) {
        const overlay = U.createEl('div', 'fc-video-overlay');
        overlay.innerHTML = `
          <span class="fc-video-badge">${U.icon('video')}<span>${U.formatFileType(file)}</span></span>
          <button class="fc-video-play" type="button" data-feed-video-action="toggle-play" title="播放 / 暂停">${U.icon('play')}</button>
          <div class="fc-video-bar">
            <button class="fc-video-btn" type="button" data-feed-video-action="mute" title="静音 / 开启声音（记住选择）">${U.icon(this.feedVideoMuted ? 'volume-mute' : 'volume')}<span class="fc-mute-label">${this.feedVideoMuted ? '已静音' : '有声'}</span></button>
            <button class="fc-video-btn" type="button" data-feed-video-action="open" title="进入单视频模式">${U.icon('maximize')}<span>单视频</span></button>
            <button class="fc-video-mini" type="button" data-feed-video-action="mini" title="弹出全局置顶悬浮小窗">${U.icon('mini-player')}<span>全局小窗</span></button>
          </div>
        `;
        media.append(overlay);
      }
      card.append(media);
      card.dataset.loaded = 'false';
      card._media = media;
      card._image = image;

      return card;
    }

    async loadCard(index) {
      const card = this.cards[index];
      const file = this.files[index];
      if (!card || !file || !this.active) return;
      if (card.dataset.state === 'loading' || card.dataset.state === 'loaded') return;
      card.dataset.state = 'loading';
      const token = (card._loadToken || 0) + 1;
      card._loadToken = token;

      const media = card._media;
      const image = card._image;

      try {
        const preview = await this.getFeedSource(file, card);
        if (!card.isConnected || !this.active || card._loadToken !== token) return;
        const url = preview.url;
        image.onload = () => {
          if (!card.isConnected || card._loadToken !== token) return;
          const width = image.naturalWidth || 0;
          const height = image.naturalHeight || 0;
          if (width && height && !U.isVideoFile(file)) media.style.aspectRatio = `${width} / ${height}`;
          media.classList.add('loaded');
          card.dataset.state = 'loaded';
          card.dataset.loaded = 'true';
          if (Math.abs(index - this.activeIndex) <= 1) {
            this.preloadAhead(index);
          }
        };
        image.onerror = () => {
          if (!card.isConnected || card._loadToken !== token) return;
          this.showCardError(card, media);
        };
        image.src = url;
        if (image.complete && image.naturalWidth > 0) {
          setTimeout(() => {
            if (image.onload && card.isConnected && card._loadToken === token) image.onload();
          }, 0);
        }
      } catch {
        if (!card.isConnected || card._loadToken !== token) return;
        this.showCardError(card, media);
      }
    }

    showCardError(card, media) {
      this.resetCardZoom(card);
      card.dataset.state = 'error';
      media.classList.add('loaded');
      const error = U.createEl('div', 'fc-error');
      error.innerHTML = `${U.icon('image')}<span>这张图片无法显示</span>`;
      media.appendChild(error);
    }

    getFeedSource(file, card = null, index = -1) {
      if (U.isVideoFile(file)) {
        return this.honey.thumb(file.path, 960).then((res) => {
          if (res && res.url && !res.fallback) return { url: res.url, videoThumb: true };
          throw new Error('暂无视频封面');
        });
      }
      if (file.kind !== 'heic') {
        // Chromium decodes JPEG/PNG/WebP/AVIF natively and asynchronously. Loading the
        // original avoids an extra nativeImage resize + JPEG encode on every feed image.
        return Promise.resolve({ url: file.url, original: true });
      }
      if (this.previewCache.has(file.path)) return this.previewCache.get(file.path);
      const taskIndex = index >= 0 ? index : (card ? Number(card.dataset.index) : this.activeIndex);
      const promise = new Promise((resolve, reject) => {
        this.heicQueue.push({ file, card, index: taskIndex, resolve, reject });
        this.pumpHeicQueue();
      });
      this.previewCache.set(file.path, promise);
      if (this.previewCache.size > 300) {
        this.previewCache.delete(this.previewCache.keys().next().value);
      }
      promise.catch(() => this.previewCache.delete(file.path));
      return promise;
    }

    preloadAhead(centerIndex = this.activeIndex) {
      if (!this.active || !this.files.length) return;
      const offsets = [1, 2, 3, -1];
      for (const offset of offsets) {
        const idx = centerIndex + offset;
        if (idx < 0 || idx >= this.files.length) continue;
        const file = this.files[idx];
        if (!file || file.kind !== 'heic') continue;
        if (this.previewCache.has(file.path)) continue;
        this.getFeedSource(file, null, idx).catch(() => {});
      }
    }

    cancelHeicPreview(filePath) {
      if (!filePath) return;
      for (let index = this.heicQueue.length - 1; index >= 0; index -= 1) {
        const task = this.heicQueue[index];
        if (task.file.path !== filePath) continue;
        this.heicQueue.splice(index, 1);
        task.reject(new Error('预览任务已取消'));
      }
      this.previewCache.delete(filePath);
    }

    clearPreviewCache() {
      this.previewCache.clear();
    }

    setEnabled(active, options = {}) {
      const next = Boolean(active);
      if (next === this.active) return;
      this.active = next;
      if (this.active) {
        this.pumpHeicQueue();
        this.loadVisibleCards();
        if (!options.deferActivate) {
          this.activateVideoForIndex(this.activeIndex);
        }
      } else {
        this.stopActiveFeedVideo();
        clearTimeout(this._scrollSettleTimer);
        this._scrollSettleTimer = null;
        clearTimeout(this.clickTimer);
        this.clickTimer = null;
        this.zoomDrag = null;
        this._isScrolling = false;
        this._programmaticTarget = -1;
        this._programmaticUntil = 0;
        this.hideCoach(true);
        for (const task of this.heicQueue) task.reject(new Error('预览任务已取消'));
        this.heicQueue = [];
        this.setHudQuiet(false);
        this.unloadAll();
      }
    }

    deactivate() {
      this.setEnabled(false);
    }

    setHudQuiet(quiet) {
      const next = Boolean(quiet);
      if (next === this.hudQuiet) return;
      this.hudQuiet = next;
      if (this.hudEl) this.hudEl.classList.toggle('is-away', next);
    }

    toggleCardZoom(card, clientX, clientY) {
      if (!card || card.dataset.state !== 'loaded' || !card._image || !card._image.naturalWidth) return;
      if (card._zoom && card._zoom.active) {
        this.resetCardZoom(card);
        return;
      }
      const media = card._media;
      const rect = media.getBoundingClientRect();
      const originX = U.clamp((clientX - rect.left) / Math.max(1, rect.width), 0, 1);
      const originY = U.clamp((clientY - rect.top) / Math.max(1, rect.height), 0, 1);
      card._zoom = { active: true, scale: 2.4, originX, originY, tx: 0, ty: 0 };
      media.classList.add('is-zoomed');
      this.applyCardZoom(card);
    }

    resetCardZoom(card) {
      if (!card) return;
      card._zoom = null;
      if (card._image) {
        card._image.style.transform = '';
        card._image.style.transformOrigin = '';
      }
      if (card._media) card._media.classList.remove('is-zoomed', 'is-panning');
      if (this.zoomDrag && this.zoomDrag.card === card) this.zoomDrag = null;
    }

    applyCardZoom(card) {
      if (!card || !card._zoom || !card._zoom.active || !card._image) return;
      const zoom = card._zoom;
      card._image.style.transformOrigin = `${zoom.originX * 100}% ${zoom.originY * 100}%`;
      card._image.style.transform = `translate3d(${zoom.tx}px, ${zoom.ty}px, 0) scale(${zoom.scale})`;
    }

    onZoomPointerDown(event) {
      if (event.button !== 0) return;
      const card = event.target.closest('.feed-card');
      if (!card || !card._zoom || !card._zoom.active) return;
      event.preventDefault();
      const zoom = card._zoom;
      this.zoomDrag = {
        card,
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        startTx: zoom.tx,
        startTy: zoom.ty,
        moved: false
      };
      card._media.classList.add('is-panning');
      try {
        card._media.setPointerCapture(event.pointerId);
      } catch {
        // Pointer capture is best-effort.
      }
    }

    onZoomPointerMove(event) {
      if (!this.zoomDrag || event.pointerId !== this.zoomDrag.pointerId) return;
      const drag = this.zoomDrag;
      const card = drag.card;
      const zoom = card && card._zoom;
      if (!zoom || !zoom.active) return;
      event.preventDefault();
      const dx = event.clientX - drag.startX;
      const dy = event.clientY - drag.startY;
      if (Math.abs(dx) + Math.abs(dy) > 2) drag.moved = true;
      const media = card._media;
      const width = media.clientWidth;
      const height = media.clientHeight;
      const maxTx = zoom.originX * width * (zoom.scale - 1);
      const minTx = -(1 - zoom.originX) * width * (zoom.scale - 1);
      const maxTy = zoom.originY * height * (zoom.scale - 1);
      const minTy = -(1 - zoom.originY) * height * (zoom.scale - 1);
      zoom.tx = U.clamp(drag.startTx + dx, minTx, maxTx);
      zoom.ty = U.clamp(drag.startTy + dy, minTy, maxTy);
      this.applyCardZoom(card);
    }

    onZoomPointerUp(event) {
      if (!this.zoomDrag || event.pointerId !== this.zoomDrag.pointerId) return;
      const card = this.zoomDrag.card;
      this.zoomDrag = null;
      if (card && card._media) {
        card._media.classList.remove('is-panning');
        try {
          card._media.releasePointerCapture(event.pointerId);
        } catch {
          // Pointer capture is best-effort.
        }
      }
    }

    unloadCard(index) {
      const card = this.cards[index];
      if (!card || card.dataset.state === 'idle') return;
      if (card._file && card._file.kind === 'heic' && Math.abs(index - this.activeIndex) > 4) {
        this.cancelHeicPreview(card._file.path);
      }
      this.resetCardZoom(card);
      card._loadToken = (card._loadToken || 0) + 1;
      card._image.onload = null;
      card._image.onerror = null;
      card._image.removeAttribute('src');
      const error = card._media.querySelector('.fc-error');
      if (error) error.remove();
      card._media.classList.remove('loaded', 'has-blur');
      card.dataset.state = 'idle';
      card.dataset.loaded = 'false';
    }

    unloadAll() {
      for (let index = 0; index < this.cards.length; index += 1) this.unloadCard(index);
    }

    findFirstCardAtOrAfter(viewTop) {
      let low = 0;
      let high = this.cards.length - 1;
      let result = this.cards.length;
      while (low <= high) {
        const middle = (low + high) >> 1;
        const card = this.cards[middle];
        if (!card || card.getBoundingClientRect().bottom >= viewTop) {
          result = middle;
          high = middle - 1;
        } else {
          low = middle + 1;
        }
      }
      return result;
    }

    isVideoTrackFeed() {
      if (document.body && document.body.dataset && document.body.dataset.mediaTrack === 'video') {
        return true;
      }
      const cur = this.files[this.activeIndex];
      return Boolean(cur && U.isVideoFile(cur));
    }

    scrollCardIntoView(index, behavior = 'auto') {
      const card = this.cards[index];
      if (!card || !this.scrollEl) return -1;
      const cardRect = card.getBoundingClientRect();
      const scrollRect = this.scrollEl.getBoundingClientRect();
      const delta = cardRect.top - scrollRect.top;
      const nextTop = index === 0 ? 0 : Math.max(0, Math.round(this.scrollEl.scrollTop + delta));
      if (typeof this.scrollEl.scrollTo === 'function') {
        this.scrollEl.scrollTo({ top: nextTop, behavior });
      } else {
        this.scrollEl.scrollTop = nextTop;
      }
      return nextTop;
    }

    clearMpvVisibleClass() {
      if (!this.listEl) return;
      this.listEl.querySelectorAll('.feed-card.is-mpv-visible').forEach((el) => {
        el.classList.remove('is-mpv-visible');
      });
    }

    stopMpvReadyProbe() {
      if (this._mpvReadyTimer) {
        clearTimeout(this._mpvReadyTimer);
        this._mpvReadyTimer = null;
      }
    }

    scheduleVideoActivation(target, delayMs = 90) {
      clearTimeout(this._videoActivateTimer);
      this._videoActivateTimer = null;
      if (delayMs <= 0) {
        this.activateVideoForIndex(target);
        return;
      }
      this._videoActivateTimer = setTimeout(() => {
        this._videoActivateTimer = null;
        if (!this.active || this.activeIndex !== target) return;
        this.activateVideoForIndex(target);
      }, delayMs);
    }

    scheduleScrollSettle(delayMs = 150) {
      clearTimeout(this._scrollSettleTimer);
      this._scrollSettleTimer = setTimeout(() => {
        this._scrollSettleTimer = null;
        this._isScrolling = false;
        const wasProgrammatic = this._programmaticTarget >= 0;
        const lockedTarget = this._programmaticTarget;
        this._programmaticTarget = -1;
        this._programmaticTargetTop = -1;
        this._programmaticUntil = 0;
        if (!this.active || !this.files.length) return;
        if (wasProgrammatic && lockedTarget >= 0 && lockedTarget < this.files.length) {
          if (this.activeIndex !== lockedTarget) {
            this.activeIndex = lockedTarget;
            this.updateHud();
          }
        } else {
          this.updateActiveFromScroll({ deferVideo: true });
        }
        const curFile = this.files[this.activeIndex];
        const curCard = this.cards[this.activeIndex];
        if (!curFile || !U.isVideoFile(curFile)) {
          this.stopActiveFeedVideo();
          return;
        }
        if (this.activeVideoCard === curCard && this._mpvFeedActive) {
          if (this._mpvFrameReady && !this.mpvOccluded) {
            this.syncFeedMpvBounds();
          }
        } else if (!this._videoActivateTimer) {
          this.activateVideoForIndex(this.activeIndex);
        }
      }, delayMs);
    }

    stepVideoFeed(delta, options = {}) {
      if (!this.active || !this.files.length) return false;
      const step = delta > 0 ? 1 : -1;
      if (options.throttle) {
        const now = Date.now();
        if (this._lastVideoWheelAt && now - this._lastVideoWheelAt < 220) return false;
        this._lastVideoWheelAt = now;
      }
      const target = this.activeIndex + step;
      if (target < 0 || target >= this.files.length) {
        return this.requestBoundary(step);
      }
      const instant = Boolean(options.instant);
      this.ensureRendered(target);
      this.stopActiveFeedVideo();
      this._programmaticTarget = target;
      this._programmaticUntil = Date.now() + (instant ? 280 : 620);
      this._isScrolling = !instant;
      this.activeIndex = target;
      this.updateHud();
      this.preloadAhead(target);
      if (this.callbacks.onActive) this.callbacks.onActive(target);
      const targetTop = this.scrollCardIntoView(target, instant ? 'auto' : 'smooth');
      this._programmaticTargetTop = targetTop;
      const needsScroll = targetTop >= 0 && Math.abs(this.scrollEl.scrollTop - targetTop) >= 2;
      if (!needsScroll) {
        this._isScrolling = false;
      }
      this.scheduleVideoActivation(target, instant ? 0 : 90);
      this.scheduleScrollSettle(instant || !needsScroll ? 50 : 240);
      return true;
    }

    toggleFeedMute() {
      this.feedVideoMuted = !this.feedVideoMuted;
      if (this.activeVideoEl) {
        this.activeVideoEl.muted = this.feedVideoMuted;
      }
      if (this._mpvFeedActive && this.honey && typeof this.honey.mpvSetProperty === 'function') {
        this.honey.mpvSetProperty('main', 'mute', this.feedVideoMuted).catch(() => {});
      }
      this.syncFeedVideoOverlayState();
    }

    toggleActiveVideoPlay() {
      if (!this.active) return;
      if (this._mpvFeedActive && this.honey && typeof this.honey.mpvSetProperty === 'function') {
        this._mpvFeedPaused = !this._mpvFeedPaused;
        this.honey.mpvSetProperty('main', 'pause', this._mpvFeedPaused).catch(() => {});
      } else if (this.activeVideoEl) {
        if (this.activeVideoEl.paused) this.activeVideoEl.play().catch(() => {});
        else this.activeVideoEl.pause();
      } else {
        this.activateVideoForIndex(this.activeIndex);
      }
    }

    loadVisibleCards() {
      if (!this.active || !this.files.length) return;
      const view = this.scrollEl.getBoundingClientRect();
      const start = Math.max(0, this.findFirstCardAtOrAfter(view.top - 2400) - 1);
      const visible = [];
      for (let index = start; index < this.cards.length; index += 1) {
        const card = this.cards[index];
        if (!card || !card.isConnected) continue;
        const rect = card.getBoundingClientRect();
        if (rect.top > view.bottom + 2400) break;
        if (rect.bottom >= view.top - 2400) visible.push(index);
      }
      visible.sort((a, b) => Math.abs(a - this.activeIndex) - Math.abs(b - this.activeIndex));
      for (const index of visible) this.loadCard(index);
      this.preloadAhead(this.activeIndex);
    }

    pumpHeicQueue() {
      if (!this.active) return;
      while (this.heicActive < 3 && this.heicQueue.length) {
        if (this.heicQueue.length > 1) {
          this.heicQueue.sort((a, b) => {
            const da = Math.abs((a.index ?? this.activeIndex) - this.activeIndex);
            const db = Math.abs((b.index ?? this.activeIndex) - this.activeIndex);
            return da - db;
          });
        }
        const task = this.heicQueue.shift();
        this.heicActive += 1;
        this.honey.preview(task.file.path, 1600).then(task.resolve, task.reject).finally(() => {
          this.heicActive -= 1;
          this.pumpHeicQueue();
        });
      }
    }

    show(index, options = {}) {
      if (!this.files.length) return;
      this.setHudQuiet(false);
      const target = U.clamp(Number(index) || 0, 0, this.files.length - 1);
      this.ensureRendered(target);
      this.hideFeedMpv(true);
      clearTimeout(this._videoActivateTimer);
      this._videoActivateTimer = null;
      clearTimeout(this._scrollSettleTimer);
      this._scrollSettleTimer = null;
      this.stopMpvReadyProbe();
      this._isScrolling = false;
      this._programmaticTarget = target;
      this._programmaticUntil = Date.now() + 420;
      const scrollToTarget = () => {
        const card = this.cards[target];
        if (!card) return;
        const cardRect = card.getBoundingClientRect();
        const scrollRect = this.scrollEl.getBoundingClientRect();
        const delta = cardRect.top - scrollRect.top;
        const nextTop = (target === 0 && !options.preserveHeader)
          ? 0
          : Math.max(0, this.scrollEl.scrollTop + delta);
        if (typeof this.scrollEl.scrollTo === 'function') {
          this.scrollEl.scrollTo({ top: nextTop, behavior: 'auto' });
        } else {
          this.scrollEl.scrollTop = nextTop;
        }
      };
      scrollToTarget();
      requestAnimationFrame(() => {
        scrollToTarget();
        this.loadVisibleCards();
        requestAnimationFrame(() => {
          scrollToTarget();
          this.loadVisibleCards();
          this._isScrolling = false;
          this._programmaticTarget = -1;
          this._programmaticUntil = 0;
          this.setActive(target, { notify: false, force: true });
        });
      });
    }

    move(delta) {
      if (!this.files.length) return;
      if (this.isVideoTrackFeed()) {
        this.stepVideoFeed(delta, { throttle: false });
        return;
      }
      const next = this.activeIndex + delta;
      if (next < 0) {
        this.requestBoundary(-1);
        return;
      }
      if (next >= this.files.length) {
        this.requestBoundary(1);
        return;
      }
      this.scrollToIndex(next, true);
    }

    isAtTop(margin = 2) {
      return this.scrollEl.scrollTop <= margin;
    }

    isAtBottom(margin = 2) {
      return this.scrollEl.scrollTop + this.scrollEl.clientHeight >= this.scrollEl.scrollHeight - margin;
    }

    requestBoundary(direction) {
      if (!this.active || !this.files.length) return false;
      const now = Date.now();
      if (now - this.lastBoundaryAt < 900) return false;
      this.lastBoundaryAt = now;
      if (!this.callbacks.onBoundary) return false;
      return Boolean(this.callbacks.onBoundary(direction));
    }

    onBoundaryWheel(event) {
      if (!this.active || !this.files.length) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (!event.deltaY) return;

      // In Video Track Feed, snap seamlessly 1 video per wheel notch (TikTok / Shorts style)
      if (this.isVideoTrackFeed()) {
        event.preventDefault();
        if (Math.abs(event.deltaY) < 4) return;
        this.stepVideoFeed(event.deltaY > 0 ? 1 : -1, { throttle: true });
        return;
      }

      if (event.deltaY > 0 && this.isAtBottom()) {
        if (this.requestBoundary(1)) event.preventDefault();
      } else if (event.deltaY < 0 && this.isAtTop()) {
        if (this.requestBoundary(-1)) event.preventDefault();
      }
    }

    handleResize() {
      for (const card of this.cards) {
        if (!card || !card._zoom || !card._zoom.active) continue;
        const media = card._media;
        const width = media.clientWidth;
        const height = media.clientHeight;
        const zoom = card._zoom;
        const maxTx = zoom.originX * width * (zoom.scale - 1);
        const minTx = -(1 - zoom.originX) * width * (zoom.scale - 1);
        const maxTy = zoom.originY * height * (zoom.scale - 1);
        const minTy = -(1 - zoom.originY) * height * (zoom.scale - 1);
        zoom.tx = U.clamp(zoom.tx, minTx, maxTx);
        zoom.ty = U.clamp(zoom.ty, minTy, maxTy);
        this.applyCardZoom(card);
      }
      if (this._mpvFeedActive && this._mpvFrameReady && !this._isScrolling && !this.mpvOccluded) {
        this.syncFeedMpvBounds();
      }
    }

    openActive() {
      if (!this.files.length) return;
      if (this.callbacks.onOpen) this.callbacks.onOpen(this.activeIndex);
    }

    scrollToIndex(index, smooth = false) {
      const target = U.clamp(index, 0, this.files.length - 1);
      this.ensureRendered(target);
      const isVideoTarget = this.isVideoTrackFeed() || Boolean(this.files[target] && U.isVideoFile(this.files[target]));
      if (isVideoTarget) {
        this.stopActiveFeedVideo();
        this._programmaticTarget = target;
        this._programmaticUntil = Date.now() + (smooth ? 620 : 280);
        this._isScrolling = Boolean(smooth);
        this.activeIndex = target;
        this.updateHud();
        this.preloadAhead(target);
        if (this.callbacks.onActive) this.callbacks.onActive(target);
        requestAnimationFrame(() => {
          this._programmaticTargetTop = this.scrollCardIntoView(target, smooth ? 'smooth' : 'auto');
          this.scheduleVideoActivation(target, smooth ? 90 : 0);
          this.scheduleScrollSettle(smooth ? 240 : 50);
        });
        return;
      }
      requestAnimationFrame(() => {
        const card = this.cards[target];
        if (!card) return;
        const cardRect = card.getBoundingClientRect();
        const scrollRect = this.scrollEl.getBoundingClientRect();
        const delta = cardRect.top - scrollRect.top;
        this.scrollEl.scrollTo({
          top: Math.max(0, this.scrollEl.scrollTop + delta),
          behavior: smooth ? 'smooth' : 'auto'
        });
        this.setActive(target, { notify: true });
        setTimeout(() => this.updateActiveFromScroll(), smooth ? 420 : 40);
      });
    }

    scrollToTop() {
      if (this.isVideoTrackFeed()) {
        this.scrollToIndex(0, true);
        return;
      }
      this.scrollEl.scrollTo({ top: 0, behavior: 'smooth' });
    }

    setActive(index, options = {}) {
      if (index === this.activeIndex && !options.force) {
        this.updateHud();
        return;
      }
      this.activeIndex = index;
      this.updateHud();
      this.preloadAhead(index);
      if (!options.deferVideo) {
        this.activateVideoForIndex(index);
      }
      if (options.notify !== false && this.callbacks.onActive) this.callbacks.onActive(index);
    }

    syncFeedVideoOverlayState() {
      const label = this.feedVideoMuted ? '已静音' : '有声';
      const iconHref = this.feedVideoMuted ? '#i-volume-mute' : '#i-volume';
      this.listEl.querySelectorAll('[data-feed-video-action="mute"]').forEach((btn) => {
        const use = btn.querySelector('use');
        if (use) use.setAttribute('href', iconHref);
        const span = btn.querySelector('.fc-mute-label');
        if (span) span.textContent = label;
      });
    }

    hideFeedMpv(pause = false) {
      this.clearMpvVisibleClass();
      if (!pause && !this._mpvFeedVisible) return;
      this._mpvFeedVisible = false;
      if (this.honey && typeof this.honey.mpvHide === 'function') {
        this.honey.mpvHide('main', pause).catch(() => {});
      }
    }

    setSurfaceOccluded(occluded) {
      this.mpvOccluded = Boolean(occluded);
      if (!this._mpvFeedActive) return;
      if (this.mpvOccluded) {
        this.hideFeedMpv(false);
      } else if (this._mpvFrameReady && !this._isScrolling) {
        this.syncFeedMpvBounds();
      }
    }

    syncFeedMpvBounds() {
      if (!this._mpvFeedActive || !this.activeVideoCard || !this.activeVideoCard._media) return;
      if (!this.honey || typeof this.honey.mpvSetBounds !== 'function') return;
      if (this.mpvOccluded || !this.active || !this.scrollEl.offsetParent || this._isScrolling || !this._mpvFrameReady) {
        this.hideFeedMpv(false);
        return;
      }
      const mRect = this.activeVideoCard._media.getBoundingClientRect();
      const sRect = this.scrollEl.getBoundingClientRect();
      let top = Math.max(mRect.top, sRect.top + 4);
      let bottom = Math.min(mRect.bottom - 44, sRect.bottom - 8);
      const left = Math.max(mRect.left, sRect.left);
      const right = Math.min(mRect.right, sRect.right);

      // Hide native WS_POPUP when card is scrolled mostly out of viewport instead of shrinking video
      const visibleH = Math.max(0, Math.min(mRect.bottom, sRect.bottom) - Math.max(mRect.top, sRect.top));
      if (mRect.height > 0 && visibleH < mRect.height * 0.45) {
        this.hideFeedMpv(false);
        return;
      }

      const badge = this.activeVideoCard._media.querySelector('.fc-video-badge');
      if (badge && badge.offsetParent) {
        const bSt = window.getComputedStyle(badge);
        if (bSt.visibility !== 'hidden' && bSt.opacity !== '0') {
          const bRect = badge.getBoundingClientRect();
          if (bRect.width > 0 && bRect.height > 0 && bRect.right > left && bRect.left < right) {
            top = Math.max(top, Math.ceil(bRect.bottom) + 10);
          }
        }
      }

      const bar = this.activeVideoCard._media.querySelector('.fc-video-bar');
      if (bar && bar.offsetParent) {
        const barRect = bar.getBoundingClientRect();
        if (barRect.width > 0 && barRect.height > 0 && barRect.right > left && barRect.left < right) {
          bottom = Math.min(bottom, Math.floor(barRect.top) - 10);
        }
      }

      const fullscreenIdle = document.body.classList.contains('fullscreen')
        && document.body.classList.contains('is-idle');
      if (!fullscreenIdle) {
        for (const hudEl of [document.querySelector('.feed-hud'), document.getElementById('immersiveBar')]) {
          if (!hudEl || hudEl.hidden || !hudEl.offsetParent) continue;
          const hSt = window.getComputedStyle(hudEl);
          if (hSt.visibility === 'hidden' || hSt.display === 'none') continue;
          const hRect = hudEl.getBoundingClientRect();
          if (hRect.width <= 0 || hRect.height <= 0 || hRect.right <= left || hRect.left >= right) continue;
          if (hRect.bottom <= sRect.top + 140) {
            top = Math.max(top, Math.ceil(hRect.bottom) + 10);
          } else if (hRect.top >= sRect.bottom - 140) {
            bottom = Math.min(bottom, Math.floor(hRect.top) - 10);
          }
        }
      }

      const dpr = window.devicePixelRatio || 1;
      const w = Math.max(0, Math.round((right - left) * dpr));
      const h = Math.max(0, Math.round((bottom - top) * dpr));
      if (w < 16 || h < 16) {
        this.hideFeedMpv(false);
        return;
      }
      this._mpvFeedVisible = true;
      this.clearMpvVisibleClass();
      this.activeVideoCard.classList.add('is-mpv-visible');
      this.honey.mpvSetBounds('main', {
        x: Math.round(left * dpr),
        y: Math.round(top * dpr),
        width: w,
        height: h
      }, true).catch(() => {});
    }

    startMpvReadyProbe(index, file, tok, initialStatus) {
      this.stopMpvReadyProbe();
      const revealIfReady = () => {
        if (this._isScrolling && !this._scrollSettleTimer) {
          this._isScrolling = false;
        }
        if (!this._isScrolling && !this.mpvOccluded) {
          this.syncFeedMpvBounds();
        }
      };
      // Reveal immediately if status already reports frameReady=true or mock backend omits frameReady
      if (!initialStatus || typeof initialStatus.frameReady !== 'boolean' || initialStatus.frameReady === true) {
        this._mpvFrameReady = true;
        revealIfReady();
        return;
      }
      this._mpvFrameReady = false;
      this._mpvReadyStartAt = Date.now();
      const pollReady = async () => {
        this._mpvReadyTimer = null;
        if (!this._mpvFeedActive || !this.active || tok !== this.feedVideoToken) return;
        try {
          const st = await this.honey.mpvStatus('main');
          if (!this._mpvFeedActive || !this.active || tok !== this.feedVideoToken) return;
          const timedOut = Date.now() - this._mpvReadyStartAt >= 750;
          if ((st && (st.frameReady === true || typeof st.frameReady !== 'boolean')) || timedOut) {
            this._mpvFrameReady = true;
            if (st && st.paused && !this._mpvFeedPaused && typeof this.honey.mpvSetProperty === 'function') {
              this.honey.mpvSetProperty('main', 'pause', false).catch(() => {});
            }
            revealIfReady();
            return;
          }
        } catch {
          if (Date.now() - this._mpvReadyStartAt >= 750) {
            this._mpvFrameReady = true;
            revealIfReady();
            return;
          }
        }
        this._mpvReadyTimer = setTimeout(pollReady, 30);
      };
      this._mpvReadyTimer = setTimeout(pollReady, 30);
    }

    stopFeedMpvPoll() {
      this._mpvFeedPollInFlight = false;
      if (this._mpvFeedPollTimer) {
        clearInterval(this._mpvFeedPollTimer);
        this._mpvFeedPollTimer = null;
      }
    }

    startFeedMpvPoll(index, file, tok) {
      this.stopFeedMpvPoll();
      this._mpvFeedEofPath = '';
      this._mpvFeedPollInFlight = false;
      this._mpvFeedPollTimer = setInterval(async () => {
        if (this._mpvFeedPollInFlight) return;
        if (!this._mpvFeedActive || !this.active || tok !== this.feedVideoToken) {
          this.stopFeedMpvPoll();
          return;
        }
        this._mpvFeedPollInFlight = true;
        try {
          const st = await this.honey.mpvStatus('main');
          if (!this._mpvFeedActive || !this.active || tok !== this.feedVideoToken) return;
          if (st) this._mpvFeedPaused = Boolean(st.paused);
          if (st && st.eofReached && file && this._mpvFeedEofPath !== file.path) {
            // Ensure EOF belongs to the currently loaded file (ignore stale EOF from previous file)
            if (st.path && !U.samePath(st.path, file.path)) return;
            this._mpvFeedEofPath = file.path;
            this.stopFeedMpvPoll();
            this.stepVideoFeed(1, { throttle: false });
          }
        } catch {
          // ignore transient poll error
        } finally {
          this._mpvFeedPollInFlight = false;
        }
      }, 350);
    }

    stopActiveFeedVideo() {
      this.feedVideoToken += 1;
      clearTimeout(this._videoActivateTimer);
      this._videoActivateTimer = null;
      clearTimeout(this._mpvClickTimer);
      this._mpvClickTimer = null;
      this.stopMpvReadyProbe();
      this.stopFeedMpvPoll();
      this._mpvFeedPaused = false;
      this._mpvFrameReady = false;
      this.clearMpvVisibleClass();
      if (this._mpvFeedActive || this._mpvLoading || this._mpvFeedVisible) {
        this._mpvFeedActive = false;
        this._mpvLoading = false;
        this._mpvFeedVisible = false;
        if (this.honey && typeof this.honey.mpvHide === 'function') {
          this.honey.mpvHide('main', true).catch(() => {});
        }
      }
      if (this.activeVideoEl) {
        try {
          this.activeVideoEl.pause();
          this.activeVideoEl.removeAttribute('src');
          this.activeVideoEl.load();
        } catch {}
        this.activeVideoEl.remove();
        this.activeVideoEl = null;
      }
      if (this.activeVideoCard) {
        this.activeVideoCard.classList.remove('is-video-playing', 'is-mpv-visible');
        this.activeVideoCard = null;
      }
    }

    async activateVideoForIndex(index) {
      if (!this.active) {
        this.stopActiveFeedVideo();
        return;
      }
      const card = this.cards[index];
      const file = this.files[index];
      if (!card || !file || !U.isVideoFile(file)) {
        this.stopActiveFeedVideo();
        return;
      }
      if (this.activeVideoCard === card && (this.activeVideoEl || this._mpvFeedActive)) {
        if (this.activeVideoEl) {
          this.activeVideoEl.muted = this.feedVideoMuted;
          if (this.activeVideoEl.paused) {
            this.activeVideoEl.play().catch(() => {});
          }
        } else if (this._mpvFeedActive && this._mpvFrameReady && !this._isScrolling && !this.mpvOccluded) {
          this.syncFeedMpvBounds();
        }
        return;
      }

      this.stopActiveFeedVideo();
      const tok = ++this.feedVideoToken;

      if (!card.isConnected || tok !== this.feedVideoToken || !this.active) return;

      // v3.0: Prefer native embedded libmpv-2.dll for zero-transcode instant playback
      if (this.honey && typeof this.honey.mpvStatus === 'function' && typeof this.honey.mpvLoad === 'function') {
        try {
          if (this._mpvChecked === undefined) {
            const st = await this.honey.mpvStatus('main');
            this._mpvChecked = Boolean(st && st.available);
          }
          if (this._mpvChecked && card.isConnected && tok === this.feedVideoToken && this.active) {
            // Avoid dual-audio playback when standalone mini-player is open
            if (typeof this.honey.mpvSetProperty === 'function') {
              this.honey.mpvSetProperty('mini', 'pause', true).catch(() => {});
            }
            this._mpvFeedActive = true;
            this._mpvLoading = true;
            this._mpvFeedPaused = false;
            this._mpvFrameReady = false;
            this.activeVideoCard = card;
            this.activeVideoEl = null;
            card.classList.add('is-video-playing');
            const dispH = Math.round((window.screen && window.screen.height ? window.screen.height : 1440) * (window.devicePixelRatio || 1));
            const loadStatus = await this.honey.mpvLoad({
              slot: 'main',
              windowLabel: 'main',
              filePath: file.path,
              startTime: 0,
              muted: this.feedVideoMuted,
              volume: 0.85,
              playbackRate: 1,
              rtxVsr: true,
              displayHeight: dispH
            });
            this._mpvLoading = false;
            if (tok !== this.feedVideoToken || !this.active) {
              // Only send mpvHide if we actually left Feed or no newer active Feed video took over
              if (!this.active || !this._mpvFeedActive) {
                if (this.honey && typeof this.honey.mpvHide === 'function') {
                  this.honey.mpvHide('main', true).catch(() => {});
                }
              }
              return;
            }
            this.syncFeedVideoOverlayState();
            this.startMpvReadyProbe(index, file, tok, loadStatus);
            this.startFeedMpvPoll(index, file, tok);
            return;
          }
        } catch {
          this._mpvLoading = false;
          this._mpvChecked = false;
        }
      }

      const video = document.createElement('video');
      video.className = 'fc-video-player';
      video.playsInline = true;
      video.preload = 'auto';
      video.muted = this.feedVideoMuted;
      video.src = file.url;
      video.addEventListener('ended', () => {
        if (tok !== this.feedVideoToken || !this.active) return;
        this.stepVideoFeed(1, { throttle: false });
      });
      video.addEventListener('click', (e) => {
        e.stopPropagation();
        if (video.paused) video.play().catch(() => {});
        else video.pause();
      });

      card._media.insertBefore(video, card._media.querySelector('.fc-video-overlay'));
      card.classList.add('is-video-playing');
      this.activeVideoCard = card;
      this.activeVideoEl = video;
      this.syncFeedVideoOverlayState();
      video.play().catch(() => {});
    }

    onScroll() {
      if (this.scrollTick) return;
      this.scrollTick = requestAnimationFrame(() => {
        this.scrollTick = null;
        const top = this.scrollEl.scrollTop;
        const delta = top - this.lastScrollTop;
        this.lastScrollTop = top;
        if (Math.abs(delta) > 4 && !this.coachDismissed
          && Date.now() - this.coachShownAt > 900) this.hideCoach(true);
        if (delta > 5 && top > 100) this.setHudQuiet(true);
        else if (delta < -5 || top < 80) this.setHudQuiet(false);
        clearTimeout(this.hudQuietTimer);
        this.hudQuietTimer = setTimeout(() => this.setHudQuiet(false), 1100);

        const videoFeed = this.isVideoTrackFeed();
        const nowTs = Date.now();
        const inProgrammatic = this._programmaticTarget >= 0 && nowTs < this._programmaticUntil;
        const absDelta = Math.abs(delta);
        if (videoFeed && absDelta > 0) {
          const reachedTarget = inProgrammatic
            && this._programmaticTargetTop >= 0
            && Math.abs(top - this._programmaticTargetTop) <= 1;
          if (reachedTarget) {
            clearTimeout(this._scrollSettleTimer);
            this._scrollSettleTimer = null;
            this._isScrolling = false;
            this._programmaticTarget = -1;
            this._programmaticTargetTop = -1;
            this._programmaticUntil = 0;
            this._justSettledUntil = nowTs + 90;
            if (this._mpvFeedActive && this._mpvFrameReady && !this.mpvOccluded) {
              this.syncFeedMpvBounds();
            }
          } else if (nowTs < this._justSettledUntil && absDelta < 4) {
            // Ignore sub-pixel / tail frames emitted right after smooth scroll settled on target
          } else if (this._isScrolling || absDelta >= 2) {
            this._isScrolling = true;
            if (this._mpvFeedVisible) {
              // Hide WS_POPUP immediately while scrolling to prevent SwapChain resize thrashing and ghost frames
              this.hideFeedMpv(false);
            }
            this.scheduleScrollSettle(110);
          }
        }

        if (!inProgrammatic) {
          this.updateActiveFromScroll({ deferVideo: videoFeed });
        }
        if (!videoFeed) {
          this.syncFeedMpvBounds();
        }
        this.updateProgress();
        const remaining = this.scrollEl.scrollHeight - this.scrollEl.scrollTop - this.scrollEl.clientHeight;
        if (remaining < 1200 && this.rendered < this.files.length) {
          this.renderMore(CHUNK_SIZE);
        }
      });
    }

    updateActiveFromScroll(options = {}) {
      if (!this.files.length || !this.scrollEl.offsetParent) return;
      const scrollRect = this.scrollEl.getBoundingClientRect();
      const probeY = this.isVideoTrackFeed()
        ? (scrollRect.top + scrollRect.height * 0.5)
        : (scrollRect.top + 4);
      const first = this.findFirstCardAtOrAfter(probeY);
      const target = first < this.cards.length ? first : Math.max(0, this.cards.length - 1);
      if (target !== this.activeIndex) {
        this.setActive(target, { deferVideo: Boolean(options.deferVideo) });
      } else {
        this.updateHud();
      }
    }

    updateHud() {
      if (!this.files.length) {
        this.hudCurrentEl.textContent = '0';
        this.hudTotalEl.textContent = '0';
        this.nowIndexEl.textContent = '#000';
        this.nowNameEl.textContent = '—';
        return;
      }
      const file = this.files[this.activeIndex];
      this.hudCurrentEl.textContent = this.activeIndex + 1;
      this.hudTotalEl.textContent = this.files.length;
      this.nowIndexEl.textContent = `#${U.pad(this.activeIndex + 1, 3)}`;
      this.nowNameEl.textContent = file ? file.name : '—';
      if (file) this.nowNameEl.title = file.name;
    }

    updateProgress() {
      const max = this.scrollEl.scrollHeight - this.scrollEl.clientHeight;
      const ratio = max > 0 ? U.clamp(this.scrollEl.scrollTop / max, 0, 1) : 0;
      this.progressEl.style.width = `${(ratio * 100).toFixed(2)}%`;
      if (this.rulerMarkEl && this.rulerMarkEl.style.display !== 'none') {
        this.rulerMarkEl.style.top = `${(ratio * 100).toFixed(2)}%`;
      }
    }

    updateEnd() {
      const atEnd = this.rendered >= this.files.length;
      this.endEl.hidden = !atEnd || !this.files.length;
      this.endCountEl.textContent = String(this.files.length);
    }

    refresh() {
      if (!this.files.length) return;
      requestAnimationFrame(() => {
        this.updateActiveFromScroll();
        this.updateProgress();
      });
    }
  }

  HV.Feed = Feed;
})();
