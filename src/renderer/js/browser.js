'use strict';

(function () {
  const HV = window.HV = window.HV || {};
  const U = HV.utils;
  const { qs } = U;

  const PINNED_KEY = 'honeyview.pinnedFolders.v1';
  const PREFS_KEY = 'honeyview.browserPrefs.v1';
  const CHUNK_SIZE = 60;
  const THUMB_CONCURRENCY = 4;
  const COVER_CONCURRENCY = 2;
  const SIDEBAR_MIN = 180;
  const SIDEBAR_MAX = 420;
  const SIDEBAR_DEFAULT = 248;

  class BoundedQueue {
    constructor(concurrency) {
      this.concurrency = concurrency;
      this.active = 0;
      this.stack = [];
      this.pendingByKey = new Map();
    }

    enqueue(key, task) {
      if (this.pendingByKey.has(key)) return;
      const item = { key, task, canceled: false };
      this.pendingByKey.set(key, item);
      this.stack.push(item);
      this.pump();
    }

    cancel(key) {
      const item = this.pendingByKey.get(key);
      if (!item) return;
      item.canceled = true;
      this.pendingByKey.delete(key);
      if (this.stack.length > 64 && this.stack.length > this.pendingByKey.size * 2) {
        this.stack = this.stack.filter((it) => !it.canceled);
      }
    }

    clear() {
      for (const item of this.stack) item.canceled = true;
      this.stack.length = 0;
      this.pendingByKey.clear();
    }

    pump() {
      while (this.active < this.concurrency && this.stack.length > 0) {
        const item = this.stack.pop();
        if (!item || item.canceled) continue;
        this.pendingByKey.delete(item.key);
        this.active += 1;
        Promise.resolve()
          .then(() => item.task())
          .catch(() => {})
          .finally(() => {
            this.active -= 1;
            this.pump();
          });
      }
    }
  }

  class Browser {
    constructor(options) {
      this.root = options.root;
      this.honey = options.honey;
      this.callbacks = options.callbacks || {};

      this.sidebar = qs('#explorerSidebar', this.root);
      this.resizer = qs('#explorerResizer', this.root);
      this.pinnedList = qs('#explorerPinnedList', this.root);
      this.addPinBtn = qs('#explorerAddPinBtn', this.root);
      this.selectedFolderPath = null;
      this.quickList = qs('#explorerQuickList', this.root);
      this.drivesList = qs('#explorerDrivesList', this.root);

      this.progressEl = qs('#browserProgress', this.root);
      this.backBtn = qs('#browserBackBtn', this.root);
      this.forwardBtn = qs('#browserForwardBtn', this.root);
      this.upBtn = qs('#browserUpBtn', this.root);
      this.refreshBtn = qs('#browserRefreshBtn', this.root);
      this.breadcrumbsEl = qs('#browserBreadcrumbs', this.root);
      this.pathInputEl = qs('#browserPathInput', this.root);
      this.statsEl = qs('#browserStats', this.root);
      this.viewSwitchEl = qs('#browserViewSwitch', this.root);
      this.sortBtn = qs('#browserSortBtn', this.root);
      this.sortLabelEl = qs('#browserSortLabel', this.root);
      this.pinCurrentBtn = qs('#browserPinBtn', this.root);

      this.batchBar = qs('#browserBatchBar', this.root);
      this.batchCountEl = qs('#browserBatchCount', this.root);
      this.selectAllBtn = qs('#browserSelectAllBtn', this.root);
      this.clearSelBtn = qs('#browserClearSelBtn', this.root);
      this.batchTrashBtn = qs('#browserBatchTrashBtn', this.root);

      this.scrollEl = qs('#browserScroll', this.root);
      this.listHeadEl = qs('#browserListHead', this.root);
      this.foldersSection = qs('#browserFoldersSection', this.root);
      this.foldersGrid = qs('#browserFoldersGrid', this.root);
      this.imagesSection = qs('#browserImagesSection', this.root);
      this.imagesGrid = qs('#browserImagesGrid', this.root);
      this.videosSection = qs('#browserVideosSection', this.root);
      this.videosGrid = qs('#browserVideosGrid', this.root);
      this.sentinelEl = qs('#browserSentinel', this.root);
      this.emptyEl = qs('#browserEmpty', this.root);
      this.emptyTextEl = qs('#browserEmptyText', this.root);
      this.emptyActionsEl = qs('#browserEmptyActions', this.root);
      this.emptyUpBtn = qs('#browserEmptyUpBtn', this.root);
      this.emptyUnpinBtn = qs('#browserEmptyUnpinBtn', this.root);
      this.emptyClearFilterBtn = qs('#browserEmptyClearFilterBtn', this.root);

      this.folderMenuEl = qs('#folderContextMenu');

      this.prefs = this.loadPrefs();
      this.pinned = this.loadPinned();

      this.currentFolder = null;
      this.parentFolder = null;
      this.rawDirs = [];
      this.rawImages = [];
      this.dirs = [];
      this.images = [];
      this.renderedImageCount = 0;
      this.searchQuery = '';
      this.rootsLoaded = false;
      this.expanded = new Set();
      this.childrenCache = new Map();
      this.coverCache = new Map();
      this.thumbCache = new Map();
      this.scrollMemory = new Map();
      this.history = [];
      this.historyIndex = -1;
      this.loadSeq = 0;
      this.progressTimer = null;
      this.wheelLockUntil = 0;

      this.selectedPaths = new Set();
      this.anchorIndex = -1;
      this.focusedPath = null;
      this.heicWarmTimer = null;
      this.heicWarmPath = null;
      this.folderMenuTarget = null;
      this.errorFolder = null;

      this.thumbQueue = new BoundedQueue(THUMB_CONCURRENCY);
      this.coverQueue = new BoundedQueue(COVER_CONCURRENCY);

      this.loadObserver = new IntersectionObserver((entries) => {
        for (const entry of entries) {
          const el = entry.target;
          const qKey = el.dataset.queueKey || '';
          if (entry.isIntersecting) {
            if (el.dataset.coverPath) {
              this.scheduleFolderCover(el, el.dataset.coverPath, Number(el.dataset.dirMtime) || 0);
            } else if (el.dataset.thumbPath) {
              this.scheduleImageThumb(el, el.dataset.thumbPath, el.dataset.thumbKey);
            }
          } else if (qKey) {
            if (el.dataset.coverPath) this.coverQueue.cancel(qKey);
            else if (el.dataset.thumbPath) this.thumbQueue.cancel(qKey);
          }
        }
      }, { root: this.scrollEl, rootMargin: '400px 0px', threshold: 0.01 });

      this.unloadObserver = new IntersectionObserver((entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) continue;
          const el = entry.target;
          const img = el.querySelector('img');
          if (img && img.getAttribute('src')) {
            img.removeAttribute('src');
            img.classList.remove('loaded');
          }
        }
      }, { root: this.scrollEl, rootMargin: '1200px 0px', threshold: 0 });

      this.sentinelObserver = new IntersectionObserver((entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting && this.renderedImageCount < this.images.length) {
            this.renderNextImageChunk();
          }
        }
      }, { root: this.scrollEl, rootMargin: '600px 0px', threshold: 0.01 });

      this.applyPrefsUi();
      this.bindEvents();
      this.renderPinned();
    }

    loadPrefs() {
      const raw = U.readStorage(PREFS_KEY, {});
      const viewMode = ['large', 'small', 'list'].includes(raw.viewMode) ? raw.viewMode : 'large';
      const sortKey = ['name', 'date', 'size'].includes(raw.sortKey) ? raw.sortKey : 'name';
      const sortDir = raw.sortDir === -1 ? -1 : 1;
      const sidebarWidth = U.clamp(Number(raw.sidebarWidth) || SIDEBAR_DEFAULT, SIDEBAR_MIN, SIDEBAR_MAX);
      const sidebarOpen = raw.sidebarOpen !== false;
      const lastFolder = typeof raw.lastFolder === 'string' && raw.lastFolder ? raw.lastFolder : null;
      return { viewMode, sortKey, sortDir, sidebarWidth, sidebarOpen, lastFolder };
    }

    savePrefs() {
      U.writeStorage(PREFS_KEY, this.prefs);
    }

    applyPrefsUi() {
      this.root.dataset.view = this.prefs.viewMode;
      if (this.sidebar) {
        this.sidebar.style.width = `${this.prefs.sidebarWidth}px`;
        this.sidebar.style.flexBasis = `${this.prefs.sidebarWidth}px`;
        this.sidebar.hidden = !this.prefs.sidebarOpen;
      }
      if (this.resizer) this.resizer.hidden = !this.prefs.sidebarOpen;
      if (this.viewSwitchEl) {
        this.viewSwitchEl.querySelectorAll('[data-view]').forEach((btn) => {
          const active = btn.dataset.view === this.prefs.viewMode;
          btn.classList.toggle('active', active);
          btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        });
      }
      this.updateSortIndicators();
    }

    toggleSidebar(force) {
      const next = typeof force === 'boolean' ? force : !this.prefs.sidebarOpen;
      this.prefs.sidebarOpen = next;
      this.savePrefs();
      this.applyPrefsUi();
      return next;
    }

    setViewMode(viewMode) {
      if (!['large', 'small', 'list'].includes(viewMode)) return;
      if (this.prefs.viewMode === viewMode) return;
      const keepTopPath = this.focusedPath || [...this.selectedPaths][0] || null;
      this.prefs.viewMode = viewMode;
      this.savePrefs();
      this.applyPrefsUi();
      this.renderView();
      if (keepTopPath) this.scrollToImagePath(keepTopPath, false);
    }

    stepViewMode(delta) {
      const order = ['large', 'small', 'list'];
      const idx = order.indexOf(this.prefs.viewMode);
      const next = order[U.clamp(idx + delta, 0, order.length - 1)];
      if (next && next !== this.prefs.viewMode) this.setViewMode(next);
    }

    setSort(sortKey, sortDir, options = {}) {
      const key = ['name', 'date', 'size'].includes(sortKey) ? sortKey : this.prefs.sortKey;
      const dir = sortDir === -1 ? -1 : 1;
      if (this.prefs.sortKey === key && this.prefs.sortDir === dir && !options.force) return;
      this.prefs.sortKey = key;
      this.prefs.sortDir = dir;
      this.savePrefs();
      this.updateSortIndicators();
      this.applyFilterAndSort();
      this.renderView();
      if (options.notify !== false && this.callbacks.onSortChange) {
        this.callbacks.onSortChange(key, dir);
      }
    }

    toggleSortColumn(columnKey) {
      if (this.prefs.sortKey === columnKey) {
        this.setSort(columnKey, this.prefs.sortDir < 0 ? 1 : -1);
      } else {
        const defaultDir = columnKey === 'name' ? 1 : -1;
        this.setSort(columnKey, defaultDir);
      }
    }

    updateSortIndicators() {
      if (this.sortLabelEl) {
        this.sortLabelEl.textContent = U.sortLabel(this.prefs.sortKey, this.prefs.sortDir);
      }
      if (this.listHeadEl) {
        this.listHeadEl.querySelectorAll('[data-sort-col]').forEach((btn) => {
          const active = btn.dataset.sortCol === this.prefs.sortKey;
          btn.classList.toggle('is-sorted', active);
          btn.dataset.dir = active ? (this.prefs.sortDir < 0 ? 'desc' : 'asc') : '';
        });
      }
    }

    setSearchFilter(query) {
      const next = String(query || '').trim();
      if (next === this.searchQuery) return;
      this.searchQuery = next;
      this.applyFilterAndSort();
      this.updateStats();
      this.renderView();
    }

    applyFilterAndSort() {
      const q = this.searchQuery.toLowerCase();
      const filteredDirs = q
        ? this.rawDirs.filter((d) => d.name.toLowerCase().includes(q))
        : this.rawDirs.slice();
      const filteredImages = q
        ? this.rawImages.filter((f) => f.name.toLowerCase().includes(q))
        : this.rawImages.slice();

      const dir = this.prefs.sortDir < 0 ? -1 : 1;
      const key = this.prefs.sortKey;

      filteredDirs.sort((a, b) => {
        let res = 0;
        if (key === 'date') res = (a.mtimeMs || 0) - (b.mtimeMs || 0);
        else res = U.collator.compare(a.name, b.name);
        if (res === 0) res = U.collator.compare(a.name, b.name);
        return res * dir;
      });

      this.dirs = filteredDirs;
      this.images = U.sortFiles(filteredImages, key, dir);

      const valid = new Set(this.images.map((item) => item.path));
      for (const p of [...this.selectedPaths]) {
        if (!valid.has(p)) this.selectedPaths.delete(p);
      }
      if (this.focusedPath && !valid.has(this.focusedPath)) this.focusedPath = null;
      this.updateBatchBar();
    }

    loadPinned() {
      const raw = U.readStorage(PINNED_KEY, []);
      if (!Array.isArray(raw)) return [];
      return raw.filter((item) => item && typeof item.path === 'string' && item.path).slice(0, 24);
    }

    savePinned() {
      U.writeStorage(PINNED_KEY, this.pinned);
    }

    getPinned() {
      return [...this.pinned];
    }

    async addCustomPin() {
      if (!this.honey || typeof this.honey.openFolderDialog !== 'function') return null;
      const folderPath = await this.honey.openFolderDialog();
      if (!folderPath) return null;
      if (!this.isPinned(folderPath)) {
        this.togglePin(folderPath, U.basename(folderPath) || folderPath);
      }
      return folderPath;
    }

    isPinned(folderPath) {
      if (!folderPath) return false;
      return this.pinned.some((item) => U.samePath(item.path, folderPath));
    }

    togglePin(folderPath, label) {
      if (!folderPath) return;
      if (this.isPinned(folderPath)) {
        this.pinned = this.pinned.filter((item) => !U.samePath(item.path, folderPath));
      } else {
        this.pinned.unshift({ path: folderPath, name: label || U.basename(folderPath) || folderPath });
        this.pinned = this.pinned.slice(0, 24);
      }
      this.savePinned();
      this.renderPinned();
      this.updatePinButton();
      if (this.callbacks.onPinnedChanged) this.callbacks.onPinnedChanged(this.pinned);
    }

    clearCaches() {
      this.coverCache.clear();
      this.thumbCache.clear();
      this.childrenCache.clear();
    }

    async ensureRoots() {
      if (this.rootsLoaded) return;
      this.rootsLoaded = true;
      try {
        const data = await this.honey.listRoots();
        this.renderQuick(data && Array.isArray(data.quick) ? data.quick : []);
        this.renderDrives(data && Array.isArray(data.drives) ? data.drives : []);
      } catch {
        this.rootsLoaded = false;
      }
    }

    async openInitial() {
      await this.ensureRoots();
      if (this.currentFolder) {
        return this.openFolder(this.currentFolder);
      }
      if (this.prefs.lastFolder) {
        const ok = await this.openFolder(this.prefs.lastFolder, { silentError: true });
        if (ok) return true;
      }
      if (this.pinned.length) {
        const ok = await this.openFolder(this.pinned[0].path, { silentError: true });
        if (ok) return true;
      }
      const data = await this.honey.listRoots().catch(() => null);
      const first = (data && data.quick && data.quick[0]) || (data && data.drives && data.drives[0]);
      if (first && first.path) {
        return this.openFolder(first.path);
      }
      return false;
    }

    rememberScroll() {
      if (!this.currentFolder || !this.scrollEl) return;
      const key = U.pathKey(this.currentFolder);
      this.scrollMemory.delete(key);
      this.scrollMemory.set(key, this.scrollEl.scrollTop);
      if (this.scrollMemory.size > 100) {
        this.scrollMemory.delete(this.scrollMemory.keys().next().value);
      }
    }

    pushHistory(folderPath) {
      const current = this.history[this.historyIndex];
      if (current && U.samePath(current, folderPath)) return;
      if (this.historyIndex < this.history.length - 1) {
        this.history = this.history.slice(0, this.historyIndex + 1);
      }
      this.history.push(folderPath);
      if (this.history.length > 60) {
        this.history.shift();
      }
      this.historyIndex = this.history.length - 1;
      this.updateHistoryButtons();
    }

    updateHistoryButtons() {
      if (this.backBtn) this.backBtn.disabled = this.historyIndex <= 0;
      if (this.forwardBtn) this.forwardBtn.disabled = this.historyIndex < 0 || this.historyIndex >= this.history.length - 1;
    }

    goBack() {
      if (this.historyIndex <= 0) return false;
      this.historyIndex -= 1;
      this.updateHistoryButtons();
      return this.openFolder(this.history[this.historyIndex], { recordHistory: false, restoreScroll: true });
    }

    goForward() {
      if (this.historyIndex < 0 || this.historyIndex >= this.history.length - 1) return false;
      this.historyIndex += 1;
      this.updateHistoryButtons();
      return this.openFolder(this.history[this.historyIndex], { recordHistory: false, restoreScroll: true });
    }

    goUp() {
      if (this.parentFolder) return this.openFolder(this.parentFolder, { restoreScroll: true });
      return false;
    }

    refreshCurrent() {
      if (!this.currentFolder) return false;
      this.childrenCache.delete(U.pathKey(this.currentFolder));
      return this.openFolder(this.currentFolder, { recordHistory: false, restoreScroll: true });
    }

    showProgressDelayed() {
      clearTimeout(this.progressTimer);
      this.progressTimer = setTimeout(() => {
        if (this.progressEl) this.progressEl.hidden = false;
      }, 150);
    }

    hideProgress() {
      clearTimeout(this.progressTimer);
      this.progressTimer = null;
      if (this.progressEl) this.progressEl.hidden = true;
    }

    async openFolder(folderPath, options = {}) {
      if (!folderPath) return false;
      await this.ensureRoots();
      this.closeFolderContextMenu();
      this.closePathEditor(false);
      this.rememberScroll();

      const seq = ++this.loadSeq;
      this.thumbQueue.clear();
      this.coverQueue.clear();
      this.showProgressDelayed();

      try {
        const data = await this.honey.browseDir(folderPath);
        if (seq !== this.loadSeq) return false;
        this.hideProgress();
        this.errorFolder = null;

        this.currentFolder = data.folder;
        this.parentFolder = data.parent || null;
        this.rawDirs = Array.isArray(data.dirs) ? data.dirs : [];
        this.rawImages = Array.isArray(data.images) ? data.images : [];
        this.selectedPaths.clear();
        this.anchorIndex = -1;
        this.focusedPath = null;

        if (options.recordHistory !== false) {
          this.pushHistory(data.folder);
        } else {
          this.updateHistoryButtons();
        }

        this.prefs.lastFolder = data.folder;
        this.savePrefs();

        this.applyFilterAndSort();
        this.renderBreadcrumbs(data.breadcrumbs || []);
        this.updatePinButton();
        this.updateStats();
        this.renderView();
        this.syncSidebarActive();

        if (options.highlightPath) {
          this.highlightImage(options.highlightPath);
        } else if (this.scrollEl) {
          const savedScroll = options.restoreScroll ? this.scrollMemory.get(U.pathKey(data.folder)) : 0;
          requestAnimationFrame(() => {
            if (this.scrollEl) this.scrollEl.scrollTop = Number.isFinite(savedScroll) ? savedScroll : 0;
          });
        }

        if (options.notify !== false && this.callbacks.onFolderChange) {
          this.callbacks.onFolderChange({ ...data, images: this.images });
        }
        return true;
      } catch (error) {
        if (seq !== this.loadSeq) return false;
        this.hideProgress();
        if (!options.silentError) {
          this.renderErrorState(folderPath, error);
          if (this.callbacks.onError) this.callbacks.onError(error);
        }
        return false;
      }
    }

    renderErrorState(folderPath, error) {
      this.errorFolder = folderPath;
      this.rawDirs = [];
      this.rawImages = [];
      this.dirs = [];
      this.images = [];
      this.selectedPaths.clear();
      this.updateBatchBar();
      this.foldersGrid.replaceChildren();
      this.imagesGrid.replaceChildren();
      if (this.videosGrid) this.videosGrid.replaceChildren();
      this.foldersSection.hidden = true;
      this.imagesSection.hidden = true;
      if (this.videosSection) this.videosSection.hidden = true;
      if (this.listHeadEl) this.listHeadEl.hidden = true;
      if (this.sentinelEl) this.sentinelEl.hidden = true;

      const msg = error && error.message ? error.message : '';
      let friendly = `无法访问目录「${folderPath}」`;
      if (/ENOENT|not found|找不到/i.test(msg)) friendly = `目录不存在或磁盘已离线：${folderPath}`;
      else if (/EACCES|EPERM|denied|权限/i.test(msg)) friendly = `没有访问此目录的权限：${folderPath}`;

      if (this.emptyTextEl) this.emptyTextEl.textContent = friendly;
      if (this.emptyActionsEl) this.emptyActionsEl.hidden = false;
      if (this.emptyUpBtn) this.emptyUpBtn.hidden = !this.parentFolder && !U.dirname(folderPath);
      if (this.emptyUnpinBtn) this.emptyUnpinBtn.hidden = !this.isPinned(folderPath);
      if (this.emptyClearFilterBtn) this.emptyClearFilterBtn.hidden = true;
      if (this.emptyEl) this.emptyEl.hidden = false;
    }

    updatePinButton() {
      if (!this.pinCurrentBtn) return;
      const pinned = this.isPinned(this.currentFolder);
      this.pinCurrentBtn.disabled = !this.currentFolder;
      this.pinCurrentBtn.classList.toggle('is-active', pinned);
      this.pinCurrentBtn.setAttribute('aria-pressed', pinned ? 'true' : 'false');
      this.pinCurrentBtn.title = pinned ? '取消收藏此目录' : '收藏到左侧常用目录';
      const label = this.pinCurrentBtn.querySelector('span');
      if (label) label.textContent = pinned ? '已收藏' : '收藏目录';
    }

    updateStats() {
      if (!this.statsEl) return;
      const parts = [];
      if (this.dirs.length) parts.push(`${this.dirs.length} 个文件夹`);
      if (this.images.length) {
        const videoCount = this.images.filter((f) => U.isVideoFile(f)).length;
        const photoCount = this.images.length - videoCount;
        if (photoCount) parts.push(`${photoCount} 张图片`);
        if (videoCount) parts.push(`${videoCount} 个视频`);
      }
      if (this.searchQuery) {
        this.statsEl.textContent = parts.length ? `筛选：${parts.join(' · ')}` : '无匹配结果';
      } else {
        this.statsEl.textContent = parts.length ? parts.join(' · ') : '空目录';
      }
      if (this.upBtn) this.upBtn.disabled = !this.parentFolder;
      if (this.refreshBtn) this.refreshBtn.disabled = !this.currentFolder;
    }

    updateBatchBar() {
      if (!this.batchBar) return;
      const count = this.selectedPaths.size;
      const show = count >= 2;
      this.batchBar.hidden = !show;
      if (show && this.batchCountEl) {
        const selected = this.getSelectedFiles();
        const allVid = selected.length > 0 && selected.every((f) => U.isVideoFile(f));
        const allImg = selected.length > 0 && selected.every((f) => !U.isVideoFile(f));
        const unit = allVid ? '个视频' : (allImg ? '张图片' : '项');
        this.batchCountEl.textContent = `已选 ${count} ${unit}`;
      }
    }

    renderBreadcrumbs(crumbs) {
      if (!this.breadcrumbsEl) return;
      this.breadcrumbsEl.replaceChildren();
      crumbs.forEach((crumb, idx) => {
        if (idx > 0) {
          const sep = document.createElement('span');
          sep.className = 'bc-sep';
          sep.textContent = '/';
          this.breadcrumbsEl.appendChild(sep);
        }
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = idx === crumbs.length - 1 ? 'bc-item is-current' : 'bc-item';
        btn.textContent = crumb.name;
        btn.title = crumb.path;
        btn.dataset.path = crumb.path;
        this.breadcrumbsEl.appendChild(btn);
      });
    }

    openPathEditor() {
      if (!this.pathInputEl || !this.breadcrumbsEl) return;
      this.breadcrumbsEl.hidden = true;
      this.pathInputEl.hidden = false;
      this.pathInputEl.value = this.currentFolder || '';
      requestAnimationFrame(() => {
        this.pathInputEl.focus();
        this.pathInputEl.select();
      });
    }

    closePathEditor(commit) {
      if (!this.pathInputEl || !this.breadcrumbsEl || this.pathInputEl.hidden) return;
      const next = this.pathInputEl.value.trim();
      this.pathInputEl.hidden = true;
      this.breadcrumbsEl.hidden = false;
      if (commit && next && !U.samePath(next, this.currentFolder)) {
        this.openFolder(next);
      }
    }

    renderPinned() {
      if (!this.pinnedList) return;
      this.pinnedList.replaceChildren();
      if (!this.pinned.length) {
        const hint = document.createElement('div');
        hint.className = 'exp-empty-hint';
        hint.textContent = '点右上角收藏常用图库目录';
        this.pinnedList.appendChild(hint);
        return;
      }
      for (const item of this.pinned) {
        const row = document.createElement('div');
        row.className = 'exp-row';
        row.dataset.path = item.path;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'exp-btn';
        btn.dataset.path = item.path;
        btn.title = item.path;
        btn.innerHTML = '<svg class="icon"><use href="#i-pin"></use></svg>';
        const name = document.createElement('span');
        name.className = 'exp-name';
        name.textContent = item.name;
        btn.appendChild(name);
        const unpin = document.createElement('button');
        unpin.type = 'button';
        unpin.className = 'exp-unpin';
        unpin.title = '移除收藏';
        unpin.setAttribute('aria-label', '移除收藏');
        unpin.dataset.unpin = item.path;
        unpin.innerHTML = '<svg class="icon"><use href="#i-x"></use></svg>';
        row.append(btn, unpin);
        this.pinnedList.appendChild(row);
      }
      this.syncSidebarActive();
    }

    renderQuick(items) {
      if (!this.quickList) return;
      this.quickList.replaceChildren();
      for (const item of items) {
        const row = document.createElement('div');
        row.className = 'exp-row';
        row.dataset.path = item.path;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'exp-btn';
        btn.dataset.path = item.path;
        btn.title = item.path;
        btn.innerHTML = '<svg class="icon"><use href="#i-folder"></use></svg>';
        const name = document.createElement('span');
        name.className = 'exp-name';
        name.textContent = item.name;
        btn.appendChild(name);
        row.appendChild(btn);
        this.quickList.appendChild(row);
      }
      this.syncSidebarActive();
    }

    renderDrives(drives) {
      if (!this.drivesList) return;
      this.drivesList.replaceChildren();
      for (const drive of drives) {
        this.drivesList.appendChild(this.createTreeNode(drive, 0));
      }
      this.syncSidebarActive();
    }

    createTreeNode(item, depth) {
      const wrap = document.createElement('div');
      wrap.className = 'exp-node';
      wrap.dataset.path = item.path;

      const row = document.createElement('div');
      row.className = 'exp-row';
      row.dataset.path = item.path;
      row.style.setProperty('--exp-depth', String(depth));

      const caret = document.createElement('button');
      caret.type = 'button';
      caret.className = 'exp-caret';
      caret.dataset.toggle = item.path;
      caret.dataset.depth = String(depth);
      caret.setAttribute('aria-label', '展开或折叠目录');
      caret.innerHTML = '<svg class="icon"><use href="#i-chevron-right"></use></svg>';

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'exp-btn';
      btn.dataset.path = item.path;
      btn.title = item.path;
      const iconId = depth === 0 ? '#i-hard-drive' : '#i-folder';
      btn.innerHTML = `<svg class="icon"><use href="${iconId}"></use></svg>`;
      const name = document.createElement('span');
      name.className = 'exp-name';
      name.textContent = item.name;
      btn.appendChild(name);

      row.append(caret, btn);
      const childrenWrap = document.createElement('div');
      childrenWrap.className = 'exp-children';
      childrenWrap.hidden = true;

      wrap.append(row, childrenWrap);
      return wrap;
    }

    async toggleTreeNode(caret) {
      const folderPath = caret.dataset.toggle;
      const depth = Number(caret.dataset.depth) || 0;
      const node = caret.closest('.exp-node');
      if (!node || !folderPath) return;
      const childrenWrap = node.querySelector(':scope > .exp-children');
      if (!childrenWrap) return;

      const key = U.pathKey(folderPath);
      if (this.expanded.has(key)) {
        this.expanded.delete(key);
        caret.classList.remove('expanded');
        childrenWrap.hidden = true;
        return;
      }

      this.expanded.add(key);
      caret.classList.add('expanded');
      childrenWrap.hidden = false;

      if (!childrenWrap.dataset.loaded) {
        let subdirs = this.childrenCache.get(key);
        if (!subdirs) {
          try {
            subdirs = await this.honey.listSubdirs(folderPath);
          } catch {
            subdirs = [];
          }
          this.childrenCache.set(key, subdirs);
        }
        childrenWrap.replaceChildren();
        if (!subdirs.length) {
          caret.classList.add('is-leaf');
        } else {
          const frag = document.createDocumentFragment();
          for (const sub of subdirs) {
            frag.appendChild(this.createTreeNode(sub, depth + 1));
          }
          childrenWrap.appendChild(frag);
        }
        childrenWrap.dataset.loaded = '1';
        this.syncSidebarActive();
      }
    }

    syncSidebarActive() {
      if (!this.sidebar) return;
      const current = this.currentFolder;
      this.sidebar.querySelectorAll('.exp-row').forEach((row) => {
        row.classList.toggle('active', Boolean(current && U.samePath(row.dataset.path, current)));
      });
    }

    renderView() {
      this.loadObserver.disconnect();
      this.unloadObserver.disconnect();
      this.sentinelObserver.disconnect();
      this.thumbQueue.clear();
      this.coverQueue.clear();
      this.foldersGrid.replaceChildren();
      this.imagesGrid.replaceChildren();
      if (this.videosGrid) this.videosGrid.replaceChildren();
      this.renderedImageCount = 0;

      const isList = this.prefs.viewMode === 'list';
      const hasDirs = this.dirs.length > 0;
      const hasImages = this.images.length > 0;
      const hasPhotoItems = this.images.some((f) => !U.isVideoFile(f));
      const hasVideoItems = this.images.some((f) => U.isVideoFile(f));

      if (this.listHeadEl) this.listHeadEl.hidden = !isList || (!hasDirs && !hasImages);
      this.foldersSection.hidden = !hasDirs;
      this.imagesSection.hidden = !hasPhotoItems;
      if (this.videosSection) this.videosSection.hidden = !hasVideoItems;

      if (!hasDirs && !hasImages) {
        if (this.sentinelEl) this.sentinelEl.hidden = true;
        if (this.emptyTextEl) {
          this.emptyTextEl.textContent = this.searchQuery
            ? `没有匹配「${this.searchQuery}」的文件夹或媒体`
            : '这个目录里没有子文件夹或支持的媒体文件';
        }
        if (this.emptyActionsEl) this.emptyActionsEl.hidden = !this.searchQuery;
        if (this.emptyUpBtn) this.emptyUpBtn.hidden = true;
        if (this.emptyUnpinBtn) this.emptyUnpinBtn.hidden = true;
        if (this.emptyClearFilterBtn) this.emptyClearFilterBtn.hidden = !this.searchQuery;
        this.emptyEl.hidden = false;
        return;
      }
      this.emptyEl.hidden = true;

      if (hasDirs) {
        const frag = document.createDocumentFragment();
        for (const dir of this.dirs) {
          frag.appendChild(this.createFolderCard(dir, isList));
        }
        this.foldersGrid.appendChild(frag);
      }

      if (hasImages) {
        this.renderNextImageChunk();
      } else if (this.sentinelEl) {
        this.sentinelEl.hidden = true;
      }
    }

    createFolderCard(dir, isList) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'bg-folder-card';
      card.dataset.folderPath = dir.path;
      card.title = dir.path;

      const thumb = document.createElement('div');
      thumb.className = 'bg-folder-thumb';
      thumb.dataset.coverPath = dir.path;
      thumb.dataset.dirMtime = String(dir.mtimeMs || 0);
      thumb.dataset.queueKey = `cover:${U.pathKey(dir.path)}`;
      thumb.innerHTML = '<svg class="icon bg-folder-fallback"><use href="#i-folder"></use></svg>';

      if (isList) {
        const name = document.createElement('span');
        name.className = 'bg-list-name';
        name.textContent = dir.name;
        const type = document.createElement('span');
        type.className = 'bg-list-type';
        type.textContent = '文件夹';
        const size = document.createElement('span');
        size.className = 'bg-list-size bg-folder-count';
        size.textContent = '—';
        const date = document.createElement('span');
        date.className = 'bg-list-date';
        date.textContent = dir.mtimeMs ? U.formatDateTime(dir.mtimeMs) : '—';
        card.append(thumb, name, type, size, date);
      } else {
        const meta = document.createElement('div');
        meta.className = 'bg-folder-meta';
        const name = document.createElement('span');
        name.className = 'bg-folder-name';
        name.textContent = dir.name;
        const count = document.createElement('span');
        count.className = 'bg-folder-count';
        count.textContent = '';
        meta.append(name, count);
        card.append(thumb, meta);
      }

      this.loadObserver.observe(thumb);
      return card;
    }

    createImageCard(file, index, isList) {
      const isVideo = U.isVideoFile(file);
      const card = document.createElement('button');
      card.type = 'button';
      card.className = isVideo ? 'bg-image-card is-video' : 'bg-image-card';
      if (this.selectedPaths.has(file.path)) card.classList.add('is-selected');
      card.dataset.imageIndex = String(index);
      card.dataset.imagePath = file.path;
      card.title = file.name;

      const thumbKey = `${file.path}|${file.mtimeMs || 0}|${file.size || 0}`;
      const media = document.createElement('div');
      media.className = 'bg-image-media';
      media.dataset.thumbPath = file.path;
      media.dataset.thumbKey = thumbKey;
      media.dataset.queueKey = `thumb:${thumbKey}`;
      const img = document.createElement('img');
      img.alt = file.name;
      img.decoding = 'async';
      img.draggable = false;
      media.appendChild(img);
      if (isVideo) {
        const badge = document.createElement('span');
        badge.className = 'bg-video-badge';
        badge.innerHTML = `${U.icon('video')}<span>${U.formatFileType(file)}</span>`;
        media.appendChild(badge);
        if (!isList) {
          const miniBtn = document.createElement('span');
          miniBtn.className = 'bg-video-mini-btn';
          miniBtn.setAttribute('role', 'button');
          miniBtn.tabIndex = -1;
          miniBtn.title = '在悬浮小窗中播放';
          miniBtn.innerHTML = U.icon('mini-player');
          media.appendChild(miniBtn);
        }
      }

      if (isList) {
        const name = document.createElement('span');
        name.className = 'bg-list-name';
        name.textContent = file.name;
        const type = document.createElement('span');
        type.className = 'bg-list-type';
        type.textContent = U.formatFileType(file);
        const size = document.createElement('span');
        size.className = 'bg-list-size';
        size.textContent = U.formatBytes(file.size);
        const date = document.createElement('span');
        date.className = 'bg-list-date';
        date.textContent = file.mtimeMs ? U.formatDateTime(file.mtimeMs) : '—';
        card.append(media, name, type, size, date);
      } else {
        const caption = document.createElement('div');
        caption.className = 'bg-image-name';
        caption.textContent = file.name;
        card.append(media, caption);
      }

      this.loadObserver.observe(media);
      this.unloadObserver.observe(media);
      return card;
    }

    renderNextImageChunk() {
      const start = this.renderedImageCount;
      if (start >= this.images.length) {
        if (this.sentinelEl) this.sentinelEl.hidden = true;
        return;
      }
      const end = Math.min(this.images.length, start + CHUNK_SIZE);
      const isList = this.prefs.viewMode === 'list';
      const imgFrag = document.createDocumentFragment();
      const vidFrag = document.createDocumentFragment();
      for (let idx = start; idx < end; idx += 1) {
        const item = this.images[idx];
        const card = this.createImageCard(item, idx, isList);
        if (this.videosGrid && U.isVideoFile(item)) {
          vidFrag.appendChild(card);
        } else {
          imgFrag.appendChild(card);
        }
      }
      if (imgFrag.childNodes.length) this.imagesGrid.appendChild(imgFrag);
      if (this.videosGrid && vidFrag.childNodes.length) this.videosGrid.appendChild(vidFrag);
      this.renderedImageCount = end;

      if (this.sentinelEl) {
        const more = this.renderedImageCount < this.images.length;
        this.sentinelEl.hidden = !more;
        if (more) this.sentinelObserver.observe(this.sentinelEl);
        else this.sentinelObserver.unobserve(this.sentinelEl);
      }
    }

    ensureIndexRendered(index) {
      while (this.renderedImageCount <= index && this.renderedImageCount < this.images.length) {
        this.renderNextImageChunk();
      }
    }

    scheduleFolderCover(thumbEl, folderPath, dirMtime) {
      const cacheKey = `${U.pathKey(folderPath)}|${dirMtime}`;
      if (this.coverCache.has(cacheKey)) {
        this.applyFolderCover(thumbEl, this.coverCache.get(cacheKey));
        return;
      }
      const qKey = thumbEl.dataset.queueKey || `cover:${U.pathKey(folderPath)}`;
      this.coverQueue.enqueue(qKey, async () => {
        if (!thumbEl.isConnected) return;
        let info = this.coverCache.get(cacheKey);
        if (info === undefined) {
          try {
            info = await this.honey.folderCover(folderPath);
          } catch {
            info = null;
          }
          this.coverCache.set(cacheKey, info || null);
          if (this.coverCache.size > 500) this.coverCache.delete(this.coverCache.keys().next().value);
        }
        if (thumbEl.isConnected) this.applyFolderCover(thumbEl, info);
      });
    }

    applyFolderCover(thumbEl, info) {
      if (!info || !info.url) return;
      let img = thumbEl.querySelector('img');
      if (!img) {
        img = document.createElement('img');
        img.alt = '';
        img.decoding = 'async';
        img.draggable = false;
        thumbEl.appendChild(img);
      }
      if (img.getAttribute('src') !== info.url) {
        img.onload = () => img.classList.add('loaded');
        img.src = info.url;
      }
      const card = thumbEl.closest('.bg-folder-card');
      const countEl = card && card.querySelector('.bg-folder-count');
      if (countEl && info.directCount > 0) {
        countEl.textContent = `${info.directCount} 项`;
      }
    }

    scheduleImageThumb(mediaEl, filePath, thumbKey) {
      const img = mediaEl.querySelector('img');
      if (!img) return;
      const cached = this.thumbCache.get(thumbKey);
      if (cached) {
        if (img.getAttribute('src') !== cached) {
          img.onload = () => img.classList.add('loaded');
          img.src = cached;
        }
        return;
      }
      const qKey = mediaEl.dataset.queueKey || `thumb:${thumbKey}`;
      this.thumbQueue.enqueue(qKey, async () => {
        if (!mediaEl.isConnected) return;
        let url = this.thumbCache.get(thumbKey);
        if (!url) {
          try {
            const result = await this.honey.thumb(filePath, 360);
            url = result && result.url;
            if (url) {
              this.thumbCache.set(thumbKey, url);
              if (this.thumbCache.size > 1200) this.thumbCache.delete(this.thumbCache.keys().next().value);
            }
          } catch {
            return;
          }
        }
        if (!mediaEl.isConnected || !url) return;
        img.onload = () => img.classList.add('loaded');
        img.src = url;
      });
    }

    scheduleHeicPrefetch(file) {
      clearTimeout(this.heicWarmTimer);
      this.heicWarmTimer = null;
      if (!file || !U.needsTranscode(file) || !this.honey.fullImage) return;
      if (this.heicWarmPath === file.path) return;
      this.heicWarmTimer = setTimeout(() => {
        this.heicWarmTimer = null;
        this.heicWarmPath = file.path;
        this.honey.fullImage(file.path).catch(() => {});
      }, 180);
    }

    syncSelectionClasses() {
      this.scrollEl.querySelectorAll('.bg-image-card').forEach((card) => {
        const p = card.dataset.imagePath;
        card.classList.toggle('is-selected', this.selectedPaths.has(p));
        card.classList.toggle('is-focused', Boolean(this.focusedPath && p === this.focusedPath));
      });
      this.updateBatchBar();
    }

    selectImageAt(index, event = {}) {
      const file = this.images[index];
      if (!file) return;
      if (event.shiftKey && this.anchorIndex >= 0 && this.anchorIndex < this.images.length) {
        const start = Math.min(this.anchorIndex, index);
        const end = Math.max(this.anchorIndex, index);
        if (!event.ctrlKey && !event.metaKey) this.selectedPaths.clear();
        for (let i = start; i <= end; i += 1) {
          this.selectedPaths.add(this.images[i].path);
        }
      } else if (event.ctrlKey || event.metaKey) {
        if (this.selectedPaths.has(file.path)) this.selectedPaths.delete(file.path);
        else this.selectedPaths.add(file.path);
        this.anchorIndex = index;
      } else {
        this.selectedPaths.clear();
        this.selectedPaths.add(file.path);
        this.anchorIndex = index;
      }
      this.focusedPath = file.path;
      this.syncSelectionClasses();
      this.scheduleHeicPrefetch(file);
    }

    selectAllImages() {
      this.selectedPaths.clear();
      for (const file of this.images) this.selectedPaths.add(file.path);
      if (this.images.length) {
        this.anchorIndex = 0;
        this.focusedPath = this.images[0].path;
      }
      this.syncSelectionClasses();
    }

    clearSelection() {
      this.selectedPaths.clear();
      this.focusedPath = null;
      this.anchorIndex = -1;
      this.syncSelectionClasses();
    }

    getSelectedFiles() {
      if (!this.selectedPaths.size) return [];
      return this.images.filter((file) => this.selectedPaths.has(file.path));
    }

    getPrimarySelectedFile() {
      if (this.focusedPath) {
        const found = this.images.find((file) => file.path === this.focusedPath);
        if (found) return found;
      }
      const first = [...this.selectedPaths][0];
      return first ? this.images.find((file) => file.path === first) || null : null;
    }

    scrollToImagePath(filePath, pulse = false) {
      const idx = this.images.findIndex((item) => U.samePath(item.path, filePath));
      if (idx < 0) return false;
      this.ensureIndexRendered(idx);
      const card = this.scrollEl.querySelector(`.bg-image-card[data-image-index="${idx}"]`);
      if (!card) return false;
      requestAnimationFrame(() => {
        card.scrollIntoView({ block: 'center', behavior: 'instant' });
        if (pulse) {
          card.classList.remove('is-locate-pulse');
          void card.offsetWidth;
          card.classList.add('is-locate-pulse');
        }
      });
      return true;
    }

    highlightImage(filePath) {
      if (!filePath) return false;
      const idx = this.images.findIndex((item) => U.samePath(item.path, filePath));
      if (idx < 0) return false;
      this.selectedPaths.clear();
      this.selectedPaths.add(this.images[idx].path);
      this.anchorIndex = idx;
      this.focusedPath = this.images[idx].path;
      this.syncSelectionClasses();
      return this.scrollToImagePath(this.images[idx].path, true);
    }

    releaseMediaRefs(paths) {
      const set = new Set((paths || []).map((p) => U.pathKey(p)));
      if (!set.size) return;
      this.scrollEl.querySelectorAll('.bg-image-card').forEach((card) => {
        if (!set.has(U.pathKey(card.dataset.imagePath))) return;
        const img = card.querySelector('img');
        if (img) {
          img.removeAttribute('src');
          img.classList.remove('loaded');
        }
      });
    }

    removeImagesByPaths(paths) {
      const set = new Set((paths || []).map((p) => U.pathKey(p)));
      if (!set.size) return;
      this.rawImages = this.rawImages.filter((item) => !set.has(U.pathKey(item.path)));
      for (const p of [...this.selectedPaths]) {
        if (set.has(U.pathKey(p))) this.selectedPaths.delete(p);
      }
      this.applyFilterAndSort();
      this.updateStats();
      this.renderView();
    }

    estimateGridColumns() {
      if (this.prefs.viewMode === 'list') return 1;
      const cards = this.scrollEl.querySelectorAll('.bg-image-card');
      if (cards.length < 2) return 1;
      const firstTop = cards[0].offsetTop;
      let cols = 0;
      for (const card of cards) {
        if (card.offsetTop !== firstTop) break;
        cols += 1;
      }
      return Math.max(1, cols);
    }

    moveSelectionBy(delta, extend = false) {
      if (!this.images.length) return;
      const curIdx = this.focusedPath
        ? this.images.findIndex((f) => f.path === this.focusedPath)
        : -1;
      const nextIdx = curIdx < 0
        ? (delta > 0 ? 0 : this.images.length - 1)
        : U.clamp(curIdx + delta, 0, this.images.length - 1);
      this.ensureIndexRendered(nextIdx);
      this.selectImageAt(nextIdx, { shiftKey: extend });
      const card = this.scrollEl.querySelector(`.bg-image-card[data-image-index="${nextIdx}"]`);
      if (card) card.scrollIntoView({ block: 'nearest' });
    }

    handleKeyDown(event) {
      const command = event.ctrlKey || event.metaKey;

      if (event.altKey && !command && !event.shiftKey) {
        if (event.key === 'ArrowLeft') {
          event.preventDefault();
          this.goBack();
          return true;
        }
        if (event.key === 'ArrowRight') {
          event.preventDefault();
          this.goForward();
          return true;
        }
      }

      if (command && !event.altKey) {
        const k = event.key.toLowerCase();
        if (k === 'l') {
          event.preventDefault();
          this.openPathEditor();
          return true;
        }
        if (k === 'a') {
          event.preventDefault();
          this.selectAllImages();
          return true;
        }
        if (k === 'e' && event.shiftKey) {
          event.preventDefault();
          this.toggleSidebar();
          return true;
        }
      }

      if (event.key === 'F5') {
        event.preventDefault();
        this.refreshCurrent();
        return true;
      }

      if (event.key === 'Backspace') {
        event.preventDefault();
        this.goUp();
        return true;
      }

      if (event.key === 'Escape') {
        if (this.pathInputEl && !this.pathInputEl.hidden) {
          event.preventDefault();
          this.closePathEditor(false);
          return true;
        }
        if (this.folderMenuEl && !this.folderMenuEl.hidden) {
          event.preventDefault();
          this.closeFolderContextMenu();
          return true;
        }
        if (this.selectedPaths.size > 0) {
          event.preventDefault();
          this.clearSelection();
          return true;
        }
        return false;
      }

      if (event.key === 'Delete') {
        const selected = this.getSelectedFiles();
        if (selected.length && this.callbacks.onRequestTrash) {
          event.preventDefault();
          this.callbacks.onRequestTrash(selected);
          return true;
        }
        return false;
      }

      if (event.key === 'Enter' || event.key === ' ') {
        const primary = this.getPrimarySelectedFile();
        if (primary && this.callbacks.onOpenImage) {
          event.preventDefault();
          this.callbacks.onOpenImage(this.currentFolder, primary.path, this.images, { fromBrowser: true });
          return true;
        }
        return false;
      }

      if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
        event.preventDefault();
        const cols = this.estimateGridColumns();
        const delta = event.key === 'ArrowLeft' ? -1
          : event.key === 'ArrowRight' ? 1
            : event.key === 'ArrowUp' ? -cols : cols;
        this.moveSelectionBy(delta, event.shiftKey);
        return true;
      }

      return false;
    }

    openFolderContextMenu(folderPath, x, y) {
      if (!this.folderMenuEl || !folderPath) return;
      this.folderMenuTarget = folderPath;
      const pinBtn = this.folderMenuEl.querySelector('[data-folder-action="pin"] span');
      if (pinBtn) pinBtn.textContent = this.isPinned(folderPath) ? '取消收藏此目录' : '收藏到常用目录';
      this.folderMenuEl.hidden = false;
      const rect = this.folderMenuEl.getBoundingClientRect();
      const left = U.clamp(x, 12, window.innerWidth - rect.width - 12);
      const top = U.clamp(y, 52, window.innerHeight - rect.height - 12);
      this.folderMenuEl.style.left = `${left}px`;
      this.folderMenuEl.style.top = `${top}px`;
    }

    closeFolderContextMenu() {
      if (this.folderMenuEl) this.folderMenuEl.hidden = true;
      this.folderMenuTarget = null;
    }

    getStateSummary() {
      return {
        currentFolder: this.currentFolder,
        viewMode: this.prefs.viewMode,
        sortKey: this.prefs.sortKey,
        sortDir: this.prefs.sortDir,
        sidebarOpen: this.prefs.sidebarOpen,
        sidebarWidth: this.prefs.sidebarWidth,
        dirsCount: this.dirs.length,
        imagesCount: this.images.length,
        renderedImages: this.renderedImageCount,
        selectedCount: this.selectedPaths.size,
        historyLength: this.history.length,
        historyIndex: this.historyIndex,
        searchQuery: this.searchQuery
      };
    }

    bindEvents() {
      if (this.backBtn) this.backBtn.addEventListener('click', () => this.goBack());
      if (this.forwardBtn) this.forwardBtn.addEventListener('click', () => this.goForward());
      if (this.upBtn) this.upBtn.addEventListener('click', () => this.goUp());
      if (this.refreshBtn) this.refreshBtn.addEventListener('click', () => this.refreshCurrent());

      if (this.pinCurrentBtn) {
        this.pinCurrentBtn.addEventListener('click', () => {
          if (this.currentFolder) this.togglePin(this.currentFolder, U.basename(this.currentFolder));
        });
      }

      if (this.viewSwitchEl) {
        this.viewSwitchEl.addEventListener('click', (event) => {
          const btn = event.target.closest('[data-view]');
          if (btn && btn.dataset.view) this.setViewMode(btn.dataset.view);
        });
      }

      if (this.sortBtn) {
        this.sortBtn.addEventListener('click', () => {
          if (this.callbacks.onOpenSort) this.callbacks.onOpenSort(this.sortBtn);
          else {
            const order = ['name', 'date', 'size'];
            const next = order[(order.indexOf(this.prefs.sortKey) + 1) % order.length];
            this.setSort(next, next === 'name' ? 1 : -1);
          }
        });
      }

      if (this.listHeadEl) {
        this.listHeadEl.addEventListener('click', (event) => {
          const btn = event.target.closest('[data-sort-col]');
          if (btn && btn.dataset.sortCol) this.toggleSortColumn(btn.dataset.sortCol);
        });
      }

      if (this.selectAllBtn) this.selectAllBtn.addEventListener('click', () => this.selectAllImages());
      if (this.clearSelBtn) this.clearSelBtn.addEventListener('click', () => this.clearSelection());
      if (this.batchTrashBtn) {
        this.batchTrashBtn.addEventListener('click', () => {
          const selected = this.getSelectedFiles();
          if (selected.length && this.callbacks.onRequestTrash) this.callbacks.onRequestTrash(selected);
        });
      }

      if (this.emptyUpBtn) {
        this.emptyUpBtn.addEventListener('click', () => {
          const fallback = this.parentFolder || (this.errorFolder ? U.dirname(this.errorFolder) : null);
          if (fallback) this.openFolder(fallback);
        });
      }
      if (this.emptyUnpinBtn) {
        this.emptyUnpinBtn.addEventListener('click', () => {
          if (this.errorFolder) {
            this.togglePin(this.errorFolder);
            this.emptyUnpinBtn.hidden = true;
          }
        });
      }
      if (this.emptyClearFilterBtn) {
        this.emptyClearFilterBtn.addEventListener('click', () => {
          if (this.callbacks.onClearSearch) this.callbacks.onClearSearch();
          else this.setSearchFilter('');
        });
      }

      if (this.breadcrumbsEl) {
        this.breadcrumbsEl.addEventListener('click', (event) => {
          const btn = event.target.closest('.bc-item');
          if (btn && btn.dataset.path) {
            this.openFolder(btn.dataset.path);
          } else {
            this.openPathEditor();
          }
        });
      }

      if (this.pathInputEl) {
        this.pathInputEl.addEventListener('keydown', (event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            this.closePathEditor(true);
          } else if (event.key === 'Escape') {
            event.preventDefault();
            this.closePathEditor(false);
          }
        });
        this.pathInputEl.addEventListener('blur', () => this.closePathEditor(false));
      }

      if (this.resizer && this.sidebar) {
        this.resizer.addEventListener('dblclick', () => {
          this.prefs.sidebarWidth = SIDEBAR_DEFAULT;
          this.savePrefs();
          this.applyPrefsUi();
        });
        this.resizer.addEventListener('pointerdown', (event) => {
          event.preventDefault();
          const startX = event.clientX;
          const startW = this.prefs.sidebarWidth;
          this.resizer.classList.add('is-dragging');
          let resizeRaf = 0;
          let latestClientX = startX;
          const onMove = (e) => {
            latestClientX = e.clientX;
            if (resizeRaf) return;
            resizeRaf = requestAnimationFrame(() => {
              resizeRaf = 0;
              const nextW = U.clamp(startW + (latestClientX - startX), SIDEBAR_MIN, SIDEBAR_MAX);
              this.prefs.sidebarWidth = nextW;
              this.sidebar.style.width = `${nextW}px`;
              this.sidebar.style.flexBasis = `${nextW}px`;
            });
          };
          const onUp = () => {
            if (resizeRaf) {
              cancelAnimationFrame(resizeRaf);
              resizeRaf = 0;
            }
            this.resizer.classList.remove('is-dragging');
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onUp);
            this.savePrefs();
          };
          window.addEventListener('pointermove', onMove);
          window.addEventListener('pointerup', onUp);
        });
      }

      if (this.sidebar) {
        this.sidebar.addEventListener('click', (event) => {
          const unpin = event.target.closest('[data-unpin]');
          if (unpin) {
            event.stopPropagation();
            this.togglePin(unpin.dataset.unpin);
            return;
          }
          const caret = event.target.closest('[data-toggle]');
          if (caret) {
            event.stopPropagation();
            this.toggleTreeNode(caret);
            return;
          }
          const btn = event.target.closest('.exp-btn');
          if (btn && btn.dataset.path) {
            this.openFolder(btn.dataset.path);
          }
        });
      }

      if (this.addPinBtn) {
        this.addPinBtn.addEventListener('click', () => {
          this.addCustomPin().catch(() => {});
        });
      }

      if (this.foldersGrid) {
        this.foldersGrid.addEventListener('click', (event) => {
          const card = event.target.closest('.bg-folder-card');
          if (!card || !card.dataset.folderPath) return;
          this.selectedFolderPath = card.dataset.folderPath;
          this.foldersGrid.querySelectorAll('.bg-folder-card.is-selected').forEach((el) => {
            if (el !== card) el.classList.remove('is-selected');
          });
          card.classList.add('is-selected');
          card.focus({ preventScroll: true });
        });
        this.foldersGrid.addEventListener('dblclick', (event) => {
          const card = event.target.closest('.bg-folder-card');
          if (card && card.dataset.folderPath) this.openFolder(card.dataset.folderPath);
        });
        this.foldersGrid.addEventListener('keydown', (event) => {
          if (event.key === 'Enter') {
            const card = event.target.closest('.bg-folder-card');
            if (card && card.dataset.folderPath) {
              event.preventDefault();
              this.openFolder(card.dataset.folderPath);
            }
          }
        });
        this.foldersGrid.addEventListener('contextmenu', (event) => {
          const card = event.target.closest('.bg-folder-card');
          if (!card || !card.dataset.folderPath) return;
          event.preventDefault();
          this.openFolderContextMenu(card.dataset.folderPath, event.clientX, event.clientY);
        });
      }

      if (this.folderMenuEl) {
        this.folderMenuEl.addEventListener('click', (event) => {
          const btn = event.target.closest('[data-folder-action]');
          if (!btn || !this.folderMenuTarget) return;
          const action = btn.dataset.folderAction;
          const target = this.folderMenuTarget;
          this.closeFolderContextMenu();
          if (action === 'open') {
            this.openFolder(target);
          } else if (action === 'pin') {
            this.togglePin(target, U.basename(target));
          } else if (action === 'show') {
            this.honey.showInFolder(target).catch(() => {});
          } else if ((action === 'viewer' || action === 'feed' || action === 'pager') && this.callbacks.onOpenFolderMode) {
            this.callbacks.onOpenFolderMode(target, action);
          }
        });
      }

      document.addEventListener('pointerdown', (event) => {
        if (this.folderMenuEl && !this.folderMenuEl.hidden && !this.folderMenuEl.contains(event.target)) {
          this.closeFolderContextMenu();
        }
      });

      const mediaGrids = [this.imagesGrid, this.videosGrid].filter(Boolean);
      for (const gridEl of mediaGrids) {
        gridEl.addEventListener('click', (event) => {
          const miniBtn = event.target.closest('.bg-video-mini-btn');
          if (miniBtn) {
            event.stopPropagation();
            event.preventDefault();
            const card = miniBtn.closest('.bg-image-card');
            const idx = card ? Number(card.dataset.imageIndex) : -1;
            const file = Number.isInteger(idx) && idx >= 0 ? this.images[idx] : null;
            if (file && this.callbacks.onPopOutVideo) this.callbacks.onPopOutVideo(file);
            return;
          }
          const card = event.target.closest('.bg-image-card');
          if (!card) return;
          const idx = Number(card.dataset.imageIndex);
          if (Number.isInteger(idx) && idx >= 0) {
            this.selectImageAt(idx, event);
          }
        });
        gridEl.addEventListener('dblclick', (event) => {
          if (event.target.closest('.bg-video-mini-btn')) return;
          const card = event.target.closest('.bg-image-card');
          if (!card) return;
          const filePath = card.dataset.imagePath;
          if (filePath && this.callbacks.onOpenImage) {
            this.callbacks.onOpenImage(this.currentFolder, filePath, this.images, { fromBrowser: true });
          }
        });
        gridEl.addEventListener('mouseover', (event) => {
          const card = event.target.closest('.bg-image-card');
          if (!card) return;
          const idx = Number(card.dataset.imageIndex);
          const file = this.images[idx];
          if (file && file.kind === 'heic') this.scheduleHeicPrefetch(file);
        });
        gridEl.addEventListener('contextmenu', (event) => {
          const card = event.target.closest('.bg-image-card');
          if (!card) return;
          event.preventDefault();
          const idx = Number(card.dataset.imageIndex);
          const file = this.images[idx];
          if (!file) return;
          if (!this.selectedPaths.has(file.path)) {
            this.selectImageAt(idx, {});
          }
          if (this.callbacks.onContext) {
            this.callbacks.onContext(file, event.clientX, event.clientY);
          }
        });
      }

      if (this.scrollEl) {
        this.scrollEl.addEventListener('click', (event) => {
          if (event.target === this.scrollEl) this.clearSelection();
        });
        this.scrollEl.addEventListener('wheel', (event) => {
          if (!event.ctrlKey) return;
          event.preventDefault();
          const now = Date.now();
          if (now < this.wheelLockUntil) return;
          this.wheelLockUntil = now + 180;
          this.stepViewMode(event.deltaY > 0 ? 1 : -1);
        }, { passive: false });
      }

      this.root.addEventListener('mouseup', (event) => {
        if (event.button === 3) {
          event.preventDefault();
          this.goBack();
        } else if (event.button === 4) {
          event.preventDefault();
          this.goForward();
        }
      });
    }
  }

  HV.Browser = Browser;
})();
