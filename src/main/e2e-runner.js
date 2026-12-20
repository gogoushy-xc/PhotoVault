'use strict';

// E2E 截图驱动，只在 HONEY_E2E=1 时由 main.js 动态加载。
// 生产包的 main.js 不再夹带这 1200 行测试代码。
module.exports = async function runE2EScreenshots(ctx) {
  const { app, path, fs, fsp, mainWindow, images, rendererReadyPromise, wait } = ctx;
  await rendererReadyPromise;
  await wait(1800);
  const outputDir = process.env.HONEY_E2E_DIR || path.join(app.getAppPath(), 'screenshots');
  await fsp.mkdir(outputDir, { recursive: true });

  const exec = (code) => mainWindow.webContents.executeJavaScript(code, true);
  const shot = async (name) => {
    const image = await mainWindow.webContents.capturePage();
    await fsp.writeFile(path.join(outputDir, `${name}.png`), image.toPNG());
    console.log(`[e2e] captured ${name}.png`);
  };

  const waitFeedLoaded = async (minimum = 1) => {
    const loaded = await exec(`new Promise((resolve) => {
      const started = Date.now();
      const tick = () => {
        const count = document.querySelectorAll('.feed-card[data-loaded="true"]').length;
        if (count >= ${minimum} || Date.now() - started > 8000) resolve(count);
        else setTimeout(tick, 80);
      };
      tick();
    })`);
    await wait(300);
    return loaded;
  };

  try {
    mainWindow.setContentSize(1440, 900);
    await wait(500);
    await exec('window.__honeyTest.setUiZoom(1)');
    await wait(400);
    await shot('01-welcome');
    await exec(`document.fonts.load('500 20px "Liubai Wordmark"')`);
    const fontCheck = await exec(`(() => ({
      wordmark: document.fonts.check('500 20px "Liubai Wordmark"'),
      ui400: document.fonts.check('400 14px "Liubai UI"'),
      ui500: document.fonts.check('500 14px "Liubai UI"'),
      ui600: document.fonts.check('600 14px "Liubai UI"'),
      bodyFont: getComputedStyle(document.body).fontFamily
    }))()`);
    console.log('[e2e] fonts:', JSON.stringify(fontCheck));

    await exec('window.__honeyTest.loadDemo()');
    await wait(2800);
    await shot('02-viewer');

    await exec("window.__honeyTest.openByName('02-night-street.heic')");
    await wait(1600);
    await shot('03-viewer-heic');

    await exec("window.__honeyTest.toggleInfo(true)");
    await wait(900);
    await shot('04-info-panel');

    await exec("window.__honeyTest.setMode('feed')");
    await wait(1600);
    const feedReady = await waitFeedLoaded();
    await shot('05-feed');
    console.log('[e2e] feed ready cards:', feedReady);
    const feedLoadState = await exec(`(() => {
      const images = [...document.querySelectorAll('.feed-card img.fc-image')];
      const loaded = images.filter((image) => image.complete && image.naturalWidth > 0);
      return {
        cards: document.querySelectorAll('.feed-card').length,
        images: images.length,
        loaded: loaded.length,
        firstWidth: images[0]?.naturalWidth || 0
      };
    })()`);
    console.log('[e2e] feed load state:', JSON.stringify(feedLoadState));
    if (feedLoadState.loaded < 1) throw new Error(`连续阅读图片未加载: ${JSON.stringify(feedLoadState)}`);

    await exec('window.__honeyTest.scrollFeed(0)');
    await wait(1600);
    await shot('06-feed-top');

    await exec('window.__honeyTest.scrollFeed(780)');
    await wait(2000);
    await shot('07-feed-scrolled');

    await exec("window.__honeyTest.setMode('viewer'); window.__honeyTest.openByName('01-city-waterfront.heic'); window.__honeyTest.toggleInfo(false)");
    await wait(1800);
    await shot('08-viewer-heic');
    const feedLoaded = await exec("document.querySelectorAll('.feed-card img.fc-image[src]').length");
    console.log('[e2e] loaded feed images while viewer:', feedLoaded);
    const cacheStats = await exec('window.__honeyTest.cacheStats()');
    console.log('[e2e] cache:', JSON.stringify(cacheStats));

    await exec('window.__honeyTest.setZoomTo(1)');
    await wait(700);
    await shot('09-viewer-100');

    await exec("window.__honeyTest.setTheme('light'); window.__honeyTest.setMode('feed')");
    await wait(1200);
    const lightFeedReady = await waitFeedLoaded();
    if (lightFeedReady < 1) throw new Error('浅色连续阅读图片未加载');
    await shot('10-feed-light');

    await exec("window.__honeyTest.setTheme('light'); window.__honeyTest.openSettings()");
    await wait(800);
    await shot('11-settings');
    const themeDebug = await exec(`(() => {
      const title = document.querySelector('.titlebar');
      const modal = document.querySelector('.modal');
      return {
        theme: document.documentElement.dataset.theme,
        body: getComputedStyle(document.body).backgroundColor,
        titlebar: title ? getComputedStyle(title).backgroundColor : null,
        modal: modal ? getComputedStyle(modal).backgroundColor : null,
        backdrop: getComputedStyle(document.querySelector('.modal-backdrop')).backgroundColor
      };
    })()`);
    console.log('[e2e] theme:', JSON.stringify(themeDebug));

    await exec('window.__honeyTest.closeModal()');
    await wait(300);
    await exec("const trigger = document.querySelector('#titleMenuBtn'); trigger.focus(); trigger.click();");
    await wait(350);
    const titleMenuState = await exec(`(() => {
      const menu = document.querySelector('#titleMenu');
      return {
        open: !menu.hidden,
        expanded: document.querySelector('#titleMenuBtn').getAttribute('aria-expanded'),
        items: [...menu.querySelectorAll('.menu-item')].map((item) => (item.textContent || '').trim())
      };
    })()`);
    console.log('[e2e] title overflow menu:', JSON.stringify(titleMenuState));
    if (!titleMenuState.open || titleMenuState.expanded !== 'true'
      || titleMenuState.items.length < 3 || !titleMenuState.items.join('').includes('设置')) {
      throw new Error(`标题栏溢出菜单不可用: ${JSON.stringify(titleMenuState)}`);
    }
    await exec("document.querySelector('#settingsBtn').click()");
    await wait(500);
    const focusTrap = await exec(`(() => {
      const modal = document.querySelector('#settingsModal .modal');
      const focusables = [...modal.querySelectorAll('button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])')]
        .filter((element) => element.getClientRects().length > 0);
      if (!focusables.length) return { count: 0 };
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const describe = (element) => element
        ? { id: element.id, cls: element.className, tag: element.tagName, text: (element.textContent || '').trim().slice(0, 20) }
        : null;
      const activeBefore = describe(document.activeElement);
      last.focus();
      const activeAfterFocus = describe(document.activeElement);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
      const activeAfterTab = describe(document.activeElement);
      return {
        count: focusables.length,
        first: describe(first),
        last: describe(last),
        activeBefore,
        activeAfterFocus,
        activeAfterTab,
        wrappedToFirst: document.activeElement === first,
        settingsOpen: !document.querySelector('#settingsModal').hidden,
        activeModal: window.__honeyTest.getState().activeModal
      };
    })()`);
    console.log('[e2e] modal focus trap:', JSON.stringify(focusTrap));
    if (!focusTrap.wrappedToFirst) throw new Error(`弹窗焦点循环失败: ${JSON.stringify(focusTrap)}`);
    await exec('window.__honeyTest.closeModal()');
    await wait(300);
    const focusReturn = await exec("document.activeElement?.id || ''");
    console.log('[e2e] modal focus return:', focusReturn);
    if (focusReturn !== 'titleMenuBtn') throw new Error(`弹窗关闭后焦点未归还: ${focusReturn}`);
    await exec("document.activeElement?.blur()");

    await exec("document.dispatchEvent(new KeyboardEvent('keydown', { key: '?', bubbles: true, cancelable: true }))");
    await wait(700);
    await shot('29-shortcuts');
    await exec('window.__honeyTest.closeModal()');
    await wait(300);

    const orientationFolder = path.join(app.getAppPath(), 'test-fixtures', 'orientation');
    if (fs.existsSync(orientationFolder)) {
      await exec('window.__honeyTest.closeModal()');
      await exec(`window.__honeyTest.loadFolder(${JSON.stringify(orientationFolder)})`);
      await wait(1500);
      await exec("window.__honeyTest.openByName('landscape_6.jpg')");
      await wait(1500);
      await shot('12-exif-orientation');
      await exec("window.__honeyTest.toggleInfo(true)");
      await wait(900);
      await shot('13-exif-info');
      await exec("window.__honeyTest.openByName('exif-camera.jpg')");
      await wait(900);
      await shot('14-exif-camera');
    }

    const liveFolder = path.join(app.getAppPath(), 'test-fixtures', 'live');
    if (fs.existsSync(liveFolder)) {
      await exec('window.__honeyTest.toggleInfo(false)');
      await exec(`window.__honeyTest.loadFolder(${JSON.stringify(liveFolder)})`);
      await wait(1200);
      await exec("window.__honeyTest.openByName('IMG_1000.jpg')");
      await wait(1000);
      const liveButton = await exec("Boolean(document.querySelector('#liveFab') && !document.querySelector('#liveFab').hidden)");
      console.log('[e2e] live button:', liveButton);
      await shot('17-live-button');
      await exec("document.querySelector('#liveFab')?.click()");
      await wait(1200);
      const liveState = await exec(`(() => {
        const video = document.querySelector('#livePlayer');
        const overlay = document.querySelector('#liveOverlay');
        return {
          hidden: overlay.hidden,
          readyState: video.readyState,
          duration: Number.isFinite(video.duration) ? video.duration : null,
          videoWidth: video.videoWidth,
          videoHeight: video.videoHeight,
          paused: video.paused,
          currentTime: video.currentTime,
          error: video.error && video.error.code
        };
      })()`);
      console.log('[e2e] live video:', JSON.stringify(liveState));
      await shot('18-live-playing');
      await exec("document.querySelector('#liveCloseBtn')?.click()");
    }

    const hdrFolder = path.join(app.getAppPath(), 'test-fixtures', 'hdr');
    if (fs.existsSync(hdrFolder)) {
      await exec('window.__honeyTest.closeModal()');
      await exec(`window.__honeyTest.loadFolder(${JSON.stringify(hdrFolder)})`);
      await wait(1200);
      await exec("window.__honeyTest.openByName('IMG_HDR.jpg')");
      await wait(1000);
      const hdrBadge = await exec("document.querySelector('#fileBadges').textContent");
      await exec('window.__honeyTest.toggleInfo(true)');
      await wait(700);
      const hdrInfo = await exec("document.querySelector('#infoBody').textContent");
      console.log('[e2e] hdr badge:', JSON.stringify(hdrBadge), 'has color section:', hdrInfo.includes('色彩'));
      await shot('20-hdr-source');
      await exec('window.__honeyTest.toggleInfo(false)');
    }

    const treeFolder = path.join(app.getAppPath(), 'test-fixtures', 'tree');
    if (fs.existsSync(treeFolder)) {
      await exec('window.__honeyTest.closeModal()');
      await exec(`window.__honeyTest.loadFolder(${JSON.stringify(treeFolder)})`);
      await wait(1800);
      await exec("if (!window.__honeyTest.getState().folderPanelOpen) window.__honeyTest.toggleFolderPanel(true)");
      await wait(400);
      const treeInitial = await exec('window.__honeyTest.getState()');
      console.log('[e2e] folder tree initial:', JSON.stringify(treeInitial));
      if (!treeInitial.folderPanelOpen || treeInitial.total !== 6 || treeInitial.folderRows < 3) {
        throw new Error(`目录树初始状态不正确: ${JSON.stringify(treeInitial)}`);
      }
      const treeCounts = await exec(`(() => Object.fromEntries(
        [...document.querySelectorAll('.folder-row')].map((row) => {
          const count = row.querySelector('.folder-count');
          const label = row.querySelector('.folder-label');
          return [
            row.querySelector('.folder-name')?.textContent || '',
            {
              text: count?.textContent || '',
              total: Number(count?.dataset.total),
              direct: Number(count?.dataset.direct),
              title: label?.title || ''
            }
          ];
        })
      ))()`);
      console.log('[e2e] folder counts:', JSON.stringify(treeCounts));
      if (treeCounts.tree.total !== 6 || treeCounts.tree.direct !== 1
        || treeCounts.travel.total !== 3 || treeCounts.travel.direct !== 0
        || treeCounts.tree.text !== '6' || treeCounts.travel.text !== '3'
        || !treeCounts.tree.title.includes('本层 1 张')
        || !treeCounts.tree.title.includes('含子目录 6 张')
        || !treeCounts.travel.title.includes('本层 0 张')) {
        throw new Error(`目录计数未同时保留总数与直接数: ${JSON.stringify(treeCounts)}`);
      }
      await shot('21-folder-tree');

      await exec("document.querySelector('#folderCollapseAll').click()");
      await wait(350);
      const collapsed = await exec('window.__honeyTest.getState()');
      if (collapsed.folderRows !== 1) throw new Error(`全部折叠后应只剩根目录: ${JSON.stringify(collapsed)}`);
      await exec("document.querySelector('#folderExpandAll').click()");
      await wait(500);
      const expanded = await exec('window.__honeyTest.getState()');
      if (expanded.folderRows !== 6) throw new Error(`全部展开后应有 6 行: ${JSON.stringify(expanded)}`);

      await exec("document.querySelector('#folderRecursiveToggle').click()");
      await wait(900);
      const treeDirect = await exec('window.__honeyTest.getState()');
      console.log('[e2e] folder tree direct-only:', JSON.stringify(treeDirect));
      if (treeDirect.total !== 1) throw new Error(`仅当前层级应显示 1 张，实际 ${treeDirect.total}`);
      await exec("document.querySelector('#folderRecursiveToggle').click()");
      await wait(700);

      await exec(`(() => {
        const row = [...document.querySelectorAll('.folder-row')].find((el) => el.querySelector('.folder-name')?.textContent === 'travel');
        row?.querySelector('.folder-label')?.click();
      })()`);
      await wait(3300);
      const treeSelected = await exec('window.__honeyTest.getState()');
      console.log('[e2e] folder tree selected:', JSON.stringify(treeSelected));
      if (treeSelected.total !== 3 || !treeSelected.scopeLabel.includes('travel')) {
        throw new Error(`目录筛选不正确: ${JSON.stringify(treeSelected)}`);
      }
      await shot('22-folder-tree-travel');

      await exec("window.__honeyTest.setTheme('dark')");
      await wait(700);
      await shot('23-folder-tree-dark');
      await exec("window.__honeyTest.setTheme('light')");
      await wait(400);

      await exec("window.__honeyTest.setMode('feed')");
      await wait(1200);
      const treeFeedReady = await waitFeedLoaded();
      const treeFeed = await exec('window.__honeyTest.getState()');
      console.log('[e2e] folder tree feed:', JSON.stringify({ ...treeFeed, loaded: treeFeedReady }));
      if (treeFeed.folderPanelOpen || treeFeed.total !== 3 || !treeFeed.scopeLabel.includes('travel') || treeFeedReady < 1) {
        throw new Error(`目录筛选未带入连续阅读: ${JSON.stringify(treeFeed)}`);
      }
      await shot('24-folder-tree-feed');

      const feedZoomIn = await exec(`(() => {
        const card = [...document.querySelectorAll('.feed-card')].find((item) => item.dataset.loaded === 'true');
        if (!card) return { error: 'no-loaded-card' };
        const media = card.querySelector('.fc-media');
        const rect = media.getBoundingClientRect();
        const x = rect.left + rect.width * 0.35;
        const y = rect.top + rect.height * 0.4;
        card.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: x, clientY: y, detail: 1 }));
        card.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: x, clientY: y, detail: 2 }));
        card.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, clientX: x, clientY: y }));
        const image = card.querySelector('.fc-image');
        return {
          zoomed: media.classList.contains('is-zoomed'),
          transform: image.style.transform,
          origin: image.style.transformOrigin,
          mode: window.__honeyTest.getState().mode
        };
      })()`);
      await wait(500);
      const feedZoomState = await exec('window.__honeyTest.getState()');
      console.log('[e2e] feed double-click zoom:', JSON.stringify({ ...feedZoomIn, modeAfter: feedZoomState.mode }));
      if (!feedZoomIn.zoomed || !feedZoomIn.transform || feedZoomState.mode !== 'feed') {
        throw new Error(`连续阅读双击放大失败: ${JSON.stringify(feedZoomIn)}`);
      }
      await shot('28-feed-zoom');

      const feedZoomOut = await exec(`(() => {
        const card = [...document.querySelectorAll('.feed-card')].find((item) => item.dataset.loaded === 'true');
        if (!card) return { error: 'no-loaded-card' };
        const media = card.querySelector('.fc-media');
        const rect = media.getBoundingClientRect();
        const x = rect.left + rect.width * 0.35;
        const y = rect.top + rect.height * 0.4;
        card.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, clientX: x, clientY: y }));
        const image = card.querySelector('.fc-image');
        return {
          zoomed: media.classList.contains('is-zoomed'),
          transform: image.style.transform,
          mode: window.__honeyTest.getState().mode
        };
      })()`);
      await wait(400);
      if (feedZoomOut.zoomed || feedZoomOut.transform || feedZoomOut.mode !== 'feed') {
        throw new Error(`连续阅读双击还原失败: ${JSON.stringify(feedZoomOut)}`);
      }

      await exec("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'i', bubbles: true }))");
      await wait(1000);
      const feedInfo = await exec('window.__honeyTest.getState()');
      console.log('[e2e] feed I ->', JSON.stringify(feedInfo));
      if (feedInfo.mode !== 'viewer' || !feedInfo.infoVisible || feedInfo.total !== 3) {
        throw new Error(`连续阅读按 I 未正确打开信息: ${JSON.stringify(feedInfo)}`);
      }
      await exec("window.__honeyTest.toggleInfo(false)");
      await wait(300);
      const treeBack = await exec('window.__honeyTest.getState()');
      if (!treeBack.folderPanelOpen) throw new Error(`返回单图后目录树未恢复: ${JSON.stringify(treeBack)}`);

      const beforeScan = await exec('window.__honeyTest.getState()');
      await exec(`void window.__honeyTest.loadFolder(${JSON.stringify(treeFolder)}, { stepDelayMs: 180 })`);
      await wait(700);
      const scanUi = await exec(`(() => ({
        hidden: document.querySelector('#scanOverlay').hidden,
        stats: document.querySelector('#scanStats').textContent,
        cancelDisabled: document.querySelector('#scanCancelBtn').disabled
      }))()`);
      console.log('[e2e] scan progress:', JSON.stringify(scanUi));
      if (scanUi.hidden || scanUi.cancelDisabled || !scanUi.stats) {
        throw new Error(`扫描进度遮罩未正确显示: ${JSON.stringify(scanUi)}`);
      }
      await shot('25-scan-progress');
      await exec("document.querySelector('#scanCancelBtn').click()");
      await wait(1000);
      const afterScan = await exec('window.__honeyTest.getState()');
      const scanHidden = await exec("document.querySelector('#scanOverlay').hidden");
      console.log('[e2e] scan cancelled:', JSON.stringify({ hidden: scanHidden, total: afterScan.total }));
      if (!scanHidden) throw new Error('取消扫描后遮罩未关闭');
      if (afterScan.total !== beforeScan.total || afterScan.folderFilter !== beforeScan.folderFilter) {
        throw new Error(`取消扫描破坏了当前图库: ${JSON.stringify(afterScan)}`);
      }

      await exec("document.querySelector('#folderRecursiveToggle').click()");
      await wait(900);
      const treeEmpty = await exec('window.__honeyTest.getState()');
      const emptyUi = await exec(`(() => ({
        total: window.__honeyTest.getState().total,
        stageEmpty: !document.querySelector('#stageEmpty').hidden,
        includeVisible: !document.querySelector('#emptyIncludeBtn').hidden,
        showAllVisible: !document.querySelector('#emptyShowAllBtn').hidden
      }))()`);
      console.log('[e2e] empty state:', JSON.stringify(emptyUi));
      if (treeEmpty.total !== 0 || !emptyUi.stageEmpty || !emptyUi.includeVisible || !emptyUi.showAllVisible) {
        throw new Error(`目录空状态动作不完整: ${JSON.stringify(emptyUi)}`);
      }
      await exec("document.querySelector('#emptyIncludeBtn').click()");
      await wait(900);
      const treeRestored = await exec('window.__honeyTest.getState()');
      if (treeRestored.total !== 3) throw new Error(`空状态包含子文件夹未恢复: ${JSON.stringify(treeRestored)}`);

      const streetPath = path.join(treeFolder, 'street');
      await exec(`window.__honeyTest.selectFolder(${JSON.stringify(streetPath)})`);
      await wait(600);
      await exec("window.__honeyTest.setMode('feed')");
      await wait(1200);
      await exec("window.__honeyTest.scrollFeed(999999)");
      await wait(900);
      const chapterEnd = await exec(`(() => ({
        endVisible: !document.querySelector('#feedEnd').hidden,
        nextVisible: !document.querySelector('#feedNextChapter').hidden,
        nextName: document.querySelector('#feedNextName').textContent.trim(),
        nextButton: !document.querySelector('#feedNextBtn').hidden,
        scope: window.__honeyTest.getState().scopeLabel
      }))()`);
      console.log('[e2e] feed chapter end:', JSON.stringify(chapterEnd));
      if (!chapterEnd.endVisible || !chapterEnd.nextVisible
        || chapterEnd.nextName !== 'travel' || !chapterEnd.nextButton) {
        throw new Error(`连续阅读章末接力页不正确: ${JSON.stringify(chapterEnd)}`);
      }
      await shot('33-feed-chapter-end');
      await exec("document.querySelector('#feedNextBtn').click()");
      await wait(1100);
      const chapterNext = await exec('window.__honeyTest.getState()');
      console.log('[e2e] chapter continue ->', JSON.stringify({ total: chapterNext.total, scope: chapterNext.scopeLabel }));
      if (chapterNext.total !== 3 || !chapterNext.scopeLabel.includes('travel')) {
        throw new Error(`章末「继续」未进入下一目录: ${JSON.stringify(chapterNext)}`);
      }
      await exec("window.__honeyTest.setMode('viewer')");
      await wait(400);
      await exec(`window.__honeyTest.selectFolder(${JSON.stringify(streetPath)})`);
      await wait(700);
      await exec('window.__honeyTest.openIndex(1)');
      await wait(700);
      const folderStart = await exec('window.__honeyTest.getState()');
      if (folderStart.total !== 2 || folderStart.index !== 1) {
        throw new Error(`目录接力起点不正确: ${JSON.stringify(folderStart)}`);
      }
      await exec("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))");
      await wait(1000);
      const folderNext = await exec('window.__honeyTest.getState()');
      console.log('[e2e] folder auto-next:', JSON.stringify(folderNext));
      if (folderNext.total !== 3 || folderNext.index !== 0 || !folderNext.scopeLabel.includes('travel')) {
        throw new Error(`目录自动接力失败: ${JSON.stringify(folderNext)}`);
      }
      await exec("document.dispatchEvent(new KeyboardEvent('keydown', { key: '[', bubbles: true, cancelable: true }))");
      await wait(900);
      const folderPrev = await exec('window.__honeyTest.getState()');
      if (folderPrev.total !== 2 || folderPrev.index !== 1 || !folderPrev.scopeLabel.includes('street')) {
        throw new Error(`上一個目录失败: ${JSON.stringify(folderPrev)}`);
      }
      await exec("document.dispatchEvent(new KeyboardEvent('keydown', { key: ']', bubbles: true, cancelable: true }))");
      await wait(900);
      const folderManualNext = await exec('window.__honeyTest.getState()');
      if (folderManualNext.total !== 3 || folderManualNext.index !== 0 || !folderManualNext.scopeLabel.includes('travel')) {
        throw new Error(`下一個目录失败: ${JSON.stringify(folderManualNext)}`);
      }

      await exec(`window.__honeyTest.selectFolder(${JSON.stringify(streetPath)})`);
      await wait(600);
      await exec("window.__honeyTest.setMode('feed')");
      await wait(1200);
      await exec("window.__honeyTest.scrollFeed(999999)");
      await wait(500);
      await exec("document.querySelector('#feedScroll').dispatchEvent(new WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true }))");
      await wait(1200);
      const feedBoundary = await exec('window.__honeyTest.getState()');
      console.log('[e2e] feed boundary next:', JSON.stringify(feedBoundary));
      if (feedBoundary.mode !== 'feed' || feedBoundary.total !== 3 || !feedBoundary.scopeLabel.includes('travel')) {
        throw new Error(`连续阅读末尾未进入下个目录: ${JSON.stringify(feedBoundary)}`);
      }

      await exec(`window.__honeyTest.selectFolder(${JSON.stringify(streetPath)})`);
      await wait(600);
      await exec("window.__honeyTest.setMode('pager')");
      await wait(1100);
      await exec("document.activeElement?.blur()");
      await exec("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown', bubbles: true, cancelable: true }))");
      await wait(800);
      const pagerLast = await exec('window.__honeyTest.getState()');
      console.log('[e2e] pager last page:', JSON.stringify({ index: pagerLast.index, total: pagerLast.total }));
      if (pagerLast.mode !== 'pager' || pagerLast.index !== 1) {
        throw new Error(`翻页末页定位不正确: ${JSON.stringify(pagerLast)}`);
      }
      await exec("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown', bubbles: true, cancelable: true }))");
      await wait(1300);
      const pagerRelay = await exec('window.__honeyTest.getState()');
      console.log('[e2e] pager folder relay:', JSON.stringify({ mode: pagerRelay.mode, total: pagerRelay.total, index: pagerRelay.index, scope: pagerRelay.scopeLabel }));
      if (pagerRelay.mode !== 'pager' || pagerRelay.total !== 3
        || pagerRelay.index !== 0 || !pagerRelay.scopeLabel.includes('travel')) {
        throw new Error(`翻页目录接力失败: ${JSON.stringify(pagerRelay)}`);
      }
    }

    await exec("window.__honeyTest.toggleInfo(false)");
    await exec("window.__honeyTest.loadDemo().then(() => window.__honeyTest.setMode('feed'))");
    await wait(1400);
    const feedMenu = await exec(`(() => {
      const card = document.querySelectorAll('.feed-card')[0];
      if (card) card.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 700, clientY: 400 }));
      const menu = document.querySelector('#contextMenu');
      return {
        menuVisible: !menu.hidden,
        fromFeed: menu.classList.contains('from-feed'),
        hasOpenViewer: Boolean(menu.querySelector('[data-action="open-viewer"]')),
        fitDisplay: getComputedStyle(menu.querySelector('[data-action="fit"]')).display
      };
    })()`);
    console.log('[e2e] feed context menu:', JSON.stringify(feedMenu));
    await wait(200);
    const menuFocusFirst = await exec("document.activeElement?.dataset?.action || null");
    await exec("document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))");
    await wait(120);
    const menuFocusSecond = await exec("document.activeElement?.dataset?.action || null");
    console.log('[e2e] menu keyboard:', JSON.stringify({ menuFocusFirst, menuFocusSecond }));
    if (menuFocusFirst !== 'open-viewer' || menuFocusSecond !== 'copy-image') {
      throw new Error(`右键菜单键盘导航不正确: ${JSON.stringify({ menuFocusFirst, menuFocusSecond })}`);
    }
    await wait(200);
    await shot('15-feed-context-menu');
    await exec("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))");

    await exec(`(() => {
      document.querySelector('#searchBtn').click();
      const input = document.querySelector('#searchInput');
      input.value = 'golden';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await wait(1000);
    const searchState = await exec('window.__honeyTest.getState()');
    console.log('[e2e] search state:', JSON.stringify(searchState));
    await shot('16-feed-search');

    await exec("document.querySelector('#searchClearBtn').click(); document.querySelector('#searchBtn').click()");
    await wait(900);

    await exec("window.__honeyTest.loadDemo(); window.__honeyTest.setMode('viewer'); window.__honeyTest.openIndex(0)");
    await wait(1600);
    await exec("document.querySelector('#toolsBtn').focus(); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))");
    await wait(300);
    const tabFocusState = await exec('window.__honeyTest.getState()');
    console.log('[e2e] Tab on control:', tabFocusState.mode);
    if (tabFocusState.mode !== 'viewer') throw new Error('Tab 在工具栏按钮上仍抢占模式切换');
    await exec("document.activeElement?.blur()");
    const decayBefore = await exec('window.__honeyTest.getState()');
    await exec(`(() => {
      const stage = document.querySelector('#stage');
      const rect = stage.getBoundingClientRect();
      stage.dispatchEvent(new WheelEvent('wheel', {
        deltaY: 15, bubbles: true, cancelable: true,
        clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2
      }));
    })()`);
    await wait(400);
    await exec(`(() => {
      const stage = document.querySelector('#stage');
      const rect = stage.getBoundingClientRect();
      stage.dispatchEvent(new WheelEvent('wheel', {
        deltaY: 15, bubbles: true, cancelable: true,
        clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2
      }));
    })()`);
    await wait(300);
    const decayAfter = await exec('window.__honeyTest.getState()');
    console.log('[e2e] wheel decay:', JSON.stringify({ before: decayBefore.index, after: decayAfter.index }));
    if (decayAfter.index !== decayBefore.index) throw new Error('滚轮累积未随时间衰减');

    const wheelBefore = await exec('window.__honeyTest.getState()');
    await exec(`(() => {
      const stage = document.querySelector('#stage');
      const rect = stage.getBoundingClientRect();
      stage.dispatchEvent(new WheelEvent('wheel', {
        deltaY: 120,
        bubbles: true,
        cancelable: true,
        clientX: rect.left + rect.width / 2,
        clientY: rect.top + rect.height / 2
      }));
    })()`);
    await wait(500);
    const wheelAfter = await exec('window.__honeyTest.getState()');
    const zoomBefore = await exec("document.querySelector('#zoomLabel').textContent");
    await exec(`(() => {
      const stage = document.querySelector('#stage');
      const rect = stage.getBoundingClientRect();
      stage.dispatchEvent(new WheelEvent('wheel', {
        deltaY: -120,
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
        clientX: rect.left + rect.width / 2,
        clientY: rect.top + rect.height / 2
      }));
    })()`);
    await wait(400);
    const zoomAfter = await exec("document.querySelector('#zoomLabel').textContent");
    console.log('[e2e] wheel nav/zoom:', JSON.stringify({ wheelBefore, wheelAfter, zoomBefore, zoomAfter }));
    if (wheelAfter.index !== wheelBefore.index + 1) throw new Error('滚轮未切换图片');
    if (zoomAfter === zoomBefore) throw new Error('Ctrl+滚轮未缩放');
    await exec("window.__honeyTest.setZoomTo(0); window.__honeyTest.openIndex(0)");
    await wait(800);

    await exec("document.querySelector('#slideshowBtn').click()");
    await wait(4800);
    const slideshowState = await exec('window.__honeyTest.getState()');
    console.log('[e2e] slideshow advanced to:', JSON.stringify(slideshowState));
    await exec("document.querySelector('#slideshowBtn').click()");

    await exec("document.activeElement?.blur(); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))");
    await wait(700);
    const tabFeedState = await exec('window.__honeyTest.getState()');
    console.log('[e2e] tab to feed:', JSON.stringify(tabFeedState));
    if (tabFeedState.mode !== 'feed') throw new Error(`Tab 未循环到连续阅读: ${JSON.stringify(tabFeedState)}`);
    await exec("document.activeElement?.blur(); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))");
    await wait(700);
    const tabPagerState = await exec('window.__honeyTest.getState()');
    console.log('[e2e] tab to pager:', JSON.stringify(tabPagerState));
    if (tabPagerState.mode !== 'pager') throw new Error(`Tab 未循环到翻页: ${JSON.stringify(tabPagerState)}`);
    await exec("document.activeElement?.blur(); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))");
    await wait(700);
    const tabViewerState = await exec('window.__honeyTest.getState()');
    console.log('[e2e] tab back to viewer:', JSON.stringify(tabViewerState));
    if (tabViewerState.mode !== 'viewer') throw new Error(`Tab 未循环回单图: ${JSON.stringify(tabViewerState)}`);

    // P0 回归 1：模式切换直出顶栏（无需二次展开），顶部可拉起工具模块默认收起/展开/点外部收起，dock 无模式切换与工具条
    const p0ToolsCheck = await exec(`(() => {
      const drawer = document.querySelector('#toolsDrawer');
      const bottombar = document.querySelector('.viewer-bottombar');
      const titlebar = document.querySelector('#titlebar');
      const initialHidden = drawer.hidden;
      const modeInTitlebar = Boolean(titlebar.querySelector('#modeSwitch'));
      const modeRect = document.querySelector('#modeSwitch').getBoundingClientRect();
      const dockHasModeSwitch = Boolean(bottombar.querySelector('#modeSwitch'));
      const dockHasToolbar = Boolean(bottombar.querySelector('#viewerToolbar'));
      document.querySelector('#toolsBtn').click();
      const openHidden = drawer.hidden;
      const rotateBtn = drawer.querySelector('[data-action="rotate-right"]');
      const rotateVisible = Boolean(rotateBtn) && rotateBtn.getBoundingClientRect().width > 0;
      document.querySelector('#stage').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      const closedHidden = drawer.hidden;
      return {
        initialHidden,
        modeInTitlebar,
        modeWidth: Math.round(modeRect.width),
        dockHasModeSwitch,
        dockHasToolbar,
        openHidden,
        rotateVisible,
        closedHidden
      };
    })()`);
    console.log('[e2e] p0 top tools drawer:', JSON.stringify(p0ToolsCheck));
    if (!p0ToolsCheck.initialHidden || !p0ToolsCheck.modeInTitlebar || p0ToolsCheck.modeWidth < 90
      || p0ToolsCheck.dockHasModeSwitch || p0ToolsCheck.dockHasToolbar
      || p0ToolsCheck.openHidden || !p0ToolsCheck.rotateVisible || !p0ToolsCheck.closedHidden) {
      throw new Error(`顶栏模式切换或可拉起工具模块验收失败: ${JSON.stringify(p0ToolsCheck)}`);
    }

    // P0 回归 2：进入连续阅读后，顶栏模式切换「单图」直接可见且一次点击即可退回单图（无冗余左侧按钮）
    await exec("window.__honeyTest.setMode('feed')");
    await wait(500);
    const modeInFeed = await exec(`(() => {
      const btn = document.querySelector('#modeSwitch button[data-mode=viewer]');
      const rect = btn.getBoundingClientRect();
      return {
        redundantBackRemoved: !document.querySelector('#backToViewerBtn'),
        width: Math.round(rect.width),
        text: btn.textContent.trim()
      };
    })()`);
    console.log('[e2e] p0 viewer entry in feed:', JSON.stringify(modeInFeed));
    if (!modeInFeed.redundantBackRemoved || modeInFeed.width < 32) {
      throw new Error(`连续阅读下顶栏回单图入口不正确: ${JSON.stringify(modeInFeed)}`);
    }
    await exec("document.querySelector('#modeSwitch button[data-mode=viewer]').click()");
    await wait(500);
    const backFromFeed = await exec('window.__honeyTest.getState().mode');
    if (backFromFeed !== 'viewer') throw new Error(`连续阅读点顶栏单图未退回: ${backFromFeed}`);

    // P0 回归 3：翻页模式下非全屏按 Esc 退回单图；展开顶部工具模块也可切回单图
    await exec("window.__honeyTest.setMode('pager')");
    await wait(500);
    await exec("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))");
    await wait(500);
    const escFromPager = await exec('window.__honeyTest.getState().mode');
    if (escFromPager !== 'viewer') throw new Error(`翻页模式按 Esc 未退回单图: ${escFromPager}`);

    await exec("window.__honeyTest.setMode('feed')");
    await wait(400);
    await exec("document.querySelector('#modeSwitch button[data-mode=viewer]').click()");
    await wait(500);
    const backViaTitlebar = await exec('window.__honeyTest.getState().mode');
    if (backViaTitlebar !== 'viewer') throw new Error(`连续阅读通过顶栏模式切换未一步切回单图: ${backViaTitlebar}`);

    await exec("window.__honeyTest.setUiZoom(1.25)");
    await wait(900);
    await shot('19-ui-zoom-125');
    await exec("window.__honeyTest.setUiZoom(1)");
    await wait(400);

    await exec("window.__honeyTest.loadDemo(); window.__honeyTest.setMode('pager')");
    await wait(1400);
    const pagerState = await exec(`(() => {
      const root = document.querySelector('#pager');
      const image = document.querySelector('#pagerImage');
      return {
        mode: window.__honeyTest.getState().mode,
        index: window.__honeyTest.getState().index,
        hidden: root.hidden,
        direction: root.dataset.direction,
        count: document.querySelector('#pagerCount').textContent.trim(),
        title: document.querySelector('#pagerTitle').textContent.trim(),
        imageReady: image.classList.contains('is-ready'),
        imageWidth: image.naturalWidth,
        edgeLeft: document.querySelector('#pagerPrevEdge').getAttribute('aria-label'),
        edgeRight: document.querySelector('#pagerNextEdge').getAttribute('aria-label')
      };
    })()`);
    console.log('[e2e] pager:', JSON.stringify(pagerState));
    if (pagerState.mode !== 'pager' || pagerState.hidden || pagerState.index !== 0
      || pagerState.direction !== 'ltr' || pagerState.count !== '01–02 / 08'
      || !pagerState.imageReady || pagerState.imageWidth < 100
      || pagerState.edgeLeft !== '上一页' || pagerState.edgeRight !== '下一页') {
      throw new Error(`翻页模式初始状态不正确: ${JSON.stringify(pagerState)}`);
    }
    await shot('42-pager');

    await exec(`(() => {
      const stage = document.querySelector('#pagerStage');
      const rect = stage.getBoundingClientRect();
      stage.dispatchEvent(new WheelEvent('wheel', {
        deltaY: 120, bubbles: true, cancelable: true,
        clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2
      }));
    })()`);
    await wait(850);
    const pagerWheel = await exec('window.__honeyTest.getState()');
    console.log('[e2e] pager wheel:', JSON.stringify({ index: pagerWheel.index }));
    if (pagerWheel.index !== 1) throw new Error(`翻页滚轮未前进: ${pagerWheel.index}`);
    await exec("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }))");
    await wait(750);

    await exec("document.querySelector('#fullscreenBtn').click()");
    await wait(1200);
    const pagerFull = await exec(`(() => ({
      full: document.body.classList.contains('fullscreen'),
      pagerVisible: !document.querySelector('#pager').hidden,
      topVisible: getComputedStyle(document.querySelector('.pager-top')).opacity !== '0',
      hudVisible: getComputedStyle(document.querySelector('.pager-hud')).opacity !== '0',
      rail: getComputedStyle(document.querySelector('#rail')).display
    }))()`);
    console.log('[e2e] pager fullscreen:', JSON.stringify(pagerFull));
    if (!pagerFull.full || !pagerFull.pagerVisible || !pagerFull.topVisible
      || !pagerFull.hudVisible || pagerFull.rail !== 'none') {
      throw new Error(`翻页全屏不正确: ${JSON.stringify(pagerFull)}`);
    }
    await shot('43-pager-fullscreen');
    await exec("document.body.classList.add('is-idle')");
    await wait(200);
    const pagerFullIdle = await exec(`(() => {
      const top = getComputedStyle(document.querySelector('.pager-top'));
      const hud = getComputedStyle(document.querySelector('.pager-hud'));
      return { topOpacity: top.opacity, topVisibility: top.visibility, hudOpacity: hud.opacity };
    })()`);
    console.log('[e2e] pager fullscreen idle:', JSON.stringify(pagerFullIdle));
    if (Number(pagerFullIdle.topOpacity) > 0.05 || pagerFullIdle.topVisibility !== 'hidden'
      || Number(pagerFullIdle.hudOpacity) > 0.05) {
      throw new Error(`翻页全屏空闲态未隐藏工具: ${JSON.stringify(pagerFullIdle)}`);
    }
    await exec("document.body.classList.remove('is-idle')");
    await wait(200);
    await exec("document.querySelector('#immersiveExitBtn').click()");
    await wait(1000);

    // 先按 P 切单页测试竖图单页适配，测完再切回默认双页对开
    await exec("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', bubbles: true, cancelable: true }))");
    await wait(300);
    for (let i = 0; i < 3; i += 1) {
      await exec("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))");
      await wait(650);
    }
    const pagerPortrait = await exec(`(() => {
      const image = document.querySelector('#pagerImage');
      const frame = document.querySelector('#pagerFrame').getBoundingClientRect();
      return {
        index: window.__honeyTest.getState().index,
        width: image.naturalWidth,
        height: image.naturalHeight,
        frameWidth: Math.round(frame.width),
        frameHeight: Math.round(frame.height),
        count: document.querySelector('#pagerCount').textContent.trim()
      };
    })()`);
    console.log('[e2e] pager portrait:', JSON.stringify(pagerPortrait));
    if (pagerPortrait.index !== 3 || pagerPortrait.height <= pagerPortrait.width
      || pagerPortrait.frameHeight <= pagerPortrait.frameWidth || pagerPortrait.count !== '04 / 08') {
      throw new Error(`翻页竖图适配不正确: ${JSON.stringify(pagerPortrait)}`);
    }
    await shot('44-pager-portrait');
    await exec("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', bubbles: true, cancelable: true }))");
    await wait(300);
    await exec("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true }))");
    await wait(800);

    await exec("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))");
    await wait(800);
    const pagerNext = await exec('window.__honeyTest.getState()');
    console.log('[e2e] pager ArrowRight:', JSON.stringify({ index: pagerNext.index }));
    if (pagerNext.index !== 1) throw new Error(`翻页右方向键未前进: ${pagerNext.index}`);

    await exec("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'd', bubbles: true, cancelable: true }))");
    await wait(400);
    const pagerRtl = await exec(`(() => ({
      direction: document.querySelector('#pager').dataset.direction,
      label: document.querySelector('#pagerDirectionLabel').textContent.trim(),
      edgeLeft: document.querySelector('#pagerPrevEdge').getAttribute('aria-label'),
      edgeRight: document.querySelector('#pagerNextEdge').getAttribute('aria-label')
    }))()`);
    console.log('[e2e] pager RTL:', JSON.stringify(pagerRtl));
    if (pagerRtl.direction !== 'rtl' || pagerRtl.label !== '右 → 左'
      || pagerRtl.edgeLeft !== '下一页' || pagerRtl.edgeRight !== '上一页') {
      throw new Error(`翻页方向切换不正确: ${JSON.stringify(pagerRtl)}`);
    }
    await exec("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))");
    await wait(800);
    const pagerRtlBack = await exec('window.__honeyTest.getState()');
    if (pagerRtlBack.index !== 0) throw new Error(`右到左模式下右方向键未后退: ${pagerRtlBack.index}`);
    await exec("document.querySelector('#pagerPrevEdge').click()");
    await wait(800);
    const pagerRtlEdge = await exec('window.__honeyTest.getState()');
    console.log('[e2e] pager RTL edge:', JSON.stringify({ index: pagerRtlEdge.index }));
    if (pagerRtlEdge.index !== 1) throw new Error(`右到左模式下左边缘未前进: ${pagerRtlEdge.index}`);
    await exec("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'd', bubbles: true, cancelable: true }))");
    await wait(350);

    const pagerZoomBefore = await exec('window.__honeyTest.getState()');
    await exec(`(() => {
      const stage = document.querySelector('#pagerStage');
      const rect = stage.getBoundingClientRect();
      stage.dispatchEvent(new WheelEvent('wheel', {
        deltaY: -120, ctrlKey: true, bubbles: true, cancelable: true,
        clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2
      }));
    })()`);
    await wait(350);
    const pagerZoomed = await exec(`(() => ({
      index: window.__honeyTest.getState().index,
      zoomed: document.querySelector('#pagerStage').classList.contains('is-zoomed'),
      hint: document.querySelector('#pagerHint').textContent.trim()
    }))()`);
    console.log('[e2e] pager zoom:', JSON.stringify(pagerZoomed));
    if (!pagerZoomed.zoomed || pagerZoomed.index !== pagerZoomBefore.index) {
      throw new Error(`翻页 Ctrl+滚轮缩放不正确: ${JSON.stringify(pagerZoomed)}`);
    }
    await exec("document.dispatchEvent(new KeyboardEvent('keydown', { key: '0', bubbles: true, cancelable: true }))");
    await wait(300);
    await exec("window.__honeyTest.setMode('viewer')");
    await wait(500);

    const feedJump = await exec('window.__honeyTest.feedJumpTest(3000)');
    console.log('[e2e] feed deep jump:', JSON.stringify(feedJump));
    if (!feedJump || feedJump.rendered < 3000 || feedJump.cards < 3000
      || feedJump.scrollTop <= 0 || feedJump.active < 2990 || !feedJump.targetVisible) {
      throw new Error(`连续阅读深位跳转失败: ${JSON.stringify(feedJump)}`);
    }
    await exec("window.__honeyTest.loadDemo(); window.__honeyTest.setMode('viewer')");
    await wait(900);

    if (fs.existsSync(treeFolder)) {
      mainWindow.setContentSize(960, 620);
      await exec("window.__honeyTest.setUiZoom(1.25)");
      await wait(800);
      await exec(`window.__honeyTest.loadFolder(${JSON.stringify(treeFolder)})`);
      await wait(1800);
      const compactState = await exec('window.__honeyTest.getState()');
      const compactMetrics = await exec(`(() => {
        const viewer = document.querySelector('#viewer').getBoundingClientRect();
        const folder = document.querySelector('#folderPanel');
        const info = document.querySelector('#infoPanel');
        return {
          innerWidth: window.innerWidth,
          innerHeight: window.innerHeight,
          viewerWidth: Math.round(viewer.width),
          viewerHeight: Math.round(viewer.height),
          folderPosition: getComputedStyle(folder).position,
          folderVisible: !folder.hidden,
          infoPosition: getComputedStyle(info).position
        };
      })()`);
      console.log('[e2e] compact layout:', JSON.stringify({ ...compactState, ...compactMetrics }));
      if (!compactState.compact || compactState.infoVisible || compactState.folderPanelOpen
        || compactMetrics.viewerWidth < 420 || compactMetrics.folderPosition !== 'absolute') {
        throw new Error(`窄窗默认布局不正确: ${JSON.stringify({ ...compactState, ...compactMetrics })}`);
      }

      await exec("document.querySelector('#folderTreeBtn').click()");
      await wait(450);
      const compactDrawer = await exec(`(() => {
        const viewer = document.querySelector('#viewer').getBoundingClientRect();
        const folder = document.querySelector('#folderPanel');
        return {
          viewerWidth: Math.round(viewer.width),
          folderWidth: Math.round(folder.getBoundingClientRect().width),
          visibleWidth: Math.round(viewer.width - folder.getBoundingClientRect().width),
          folderVisible: !folder.hidden,
          folderPosition: getComputedStyle(folder).position
        };
      })()`);
      console.log('[e2e] compact drawer:', JSON.stringify(compactDrawer));
      if (!compactDrawer.folderVisible || compactDrawer.folderPosition !== 'absolute'
        || compactDrawer.viewerWidth < 420 || compactDrawer.visibleWidth < 420) {
        throw new Error(`窄窗目录抽屉不正确: ${JSON.stringify(compactDrawer)}`);
      }
      await shot('26-compact-960');

      await exec("window.__honeyTest.toggleInfo(true)");
      await wait(700);
      const compactInfo = await exec(`(() => {
        const viewer = document.querySelector('#viewer').getBoundingClientRect();
        return {
          viewerWidth: Math.round(viewer.width),
          infoVisible: window.__honeyTest.getState().infoVisible,
          folderVisible: !document.querySelector('#folderPanel').hidden,
          infoPosition: getComputedStyle(document.querySelector('#infoPanel')).position
        };
      })()`);
      console.log('[e2e] compact info:', JSON.stringify(compactInfo));
      if (!compactInfo.infoVisible || compactInfo.folderVisible || compactInfo.viewerWidth < 420 || compactInfo.infoPosition !== 'absolute') {
        throw new Error(`窄窗信息浮层不正确: ${JSON.stringify(compactInfo)}`);
      }
      await shot('27-compact-info');
      const compactChrome = await exec(`(() => {
        const viewer = document.querySelector('#viewer').getBoundingClientRect();
        const bar = document.querySelector('.viewer-bottombar').getBoundingClientRect();
        const topbar = document.querySelector('.viewer-topbar').getBoundingClientRect();
        const name = document.querySelector('#fileName');
        const nameRect = name.getBoundingClientRect();
        const infoRect = document.querySelector('#infoPanel').getBoundingClientRect();
        return {
          docOverflow: document.documentElement.scrollWidth - window.innerWidth,
          viewer: { left: Math.round(viewer.left), right: Math.round(viewer.right), width: Math.round(viewer.width) },
          bar: { left: Math.round(bar.left), right: Math.round(bar.right), width: Math.round(bar.width), height: Math.round(bar.height) },
          topbar: { left: Math.round(topbar.left), right: Math.round(topbar.right) },
          nameWidth: Math.round(nameRect.width),
          nameRight: Math.round(nameRect.right),
          infoLeft: Math.round(infoRect.left),
          nameVisible: getComputedStyle(name).display !== 'none',
          bodyOverflow: document.body.scrollWidth - window.innerWidth
        };
      })()`);
      console.log('[e2e] compact chrome:', JSON.stringify(compactChrome));
      if (compactChrome.docOverflow > 1 || compactChrome.bodyOverflow > 1
        || compactChrome.bar.right > compactChrome.infoLeft + 1
        || compactChrome.bar.left < compactChrome.viewer.left - 1
        || compactChrome.nameRight > compactChrome.infoLeft
        || compactChrome.nameWidth < 80 || !compactChrome.nameVisible) {
        throw new Error(`窄窗界面溢出或文件名被裁: ${JSON.stringify(compactChrome)}`);
      }
      await exec("window.__honeyTest.toggleInfo(false)");
      await wait(400);
      await exec("document.querySelector('#folderPanelClose').click()");
      await wait(500);
      const compactRail = await exec(`(() => {
        const handle = document.querySelector('#railHandle');
        const rail = document.querySelector('#rail').getBoundingClientRect();
        return {
          handleVisible: !handle.hidden,
          railLeft: Math.round(rail.left),
          railRight: Math.round(rail.right),
          viewerWidth: Math.round(document.querySelector('#viewer').getBoundingClientRect().width)
        };
      })()`);
      console.log('[e2e] compact rail:', JSON.stringify(compactRail));
      if (!compactRail.handleVisible || compactRail.railRight > 1 || compactRail.viewerWidth < 700) {
        throw new Error(`窄窗缩略图抽屉未收进画布外: ${JSON.stringify(compactRail)}`);
      }
      await exec("document.querySelector('#railHandle').click()");
      await wait(500);
      const compactRailOpen = await exec(`(() => {
        const rail = document.querySelector('#rail').getBoundingClientRect();
        const handle = document.querySelector('#railHandle');
        const name = document.querySelector('#fileName').getBoundingClientRect();
        return {
          left: Math.round(rail.left),
          right: Math.round(rail.right),
          handleHidden: handle.hidden,
          nameLeft: Math.round(name.left),
          toolbarLeft: Math.round(document.querySelector('.viewer-bottombar').getBoundingClientRect().left)
        };
      })()`);
      console.log('[e2e] compact rail open:', JSON.stringify(compactRailOpen));
      if (compactRailOpen.left !== 0 || !compactRailOpen.handleHidden
        || compactRailOpen.nameLeft < 80 || compactRailOpen.toolbarLeft < 80) {
        throw new Error(`窄窗缩略图抽屉无法展开: ${JSON.stringify(compactRailOpen)}`);
      }
      await shot('30-compact-rail');
      await exec("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))");
      await wait(400);
      const compactClosed = await exec("window.__honeyTest.getState().compact && document.querySelector('#rail').getBoundingClientRect().right <= 1");
      if (!compactClosed) throw new Error('Esc 未关闭窄窗缩略图抽屉');
      await exec("window.__honeyTest.toggleInfo(false)");
      await exec("window.__honeyTest.setMode('pager')");
      await wait(1000);
      const compactPager = await exec(`(() => {
        const pager = document.querySelector('#pager');
        const top = document.querySelector('.pager-top').getBoundingClientRect();
        const hud = document.querySelector('.pager-hud').getBoundingClientRect();
        const image = document.querySelector('#pagerImage');
        return {
          visible: !pager.hidden,
          mode: window.__honeyTest.getState().mode,
          count: document.querySelector('#pagerCount').textContent.trim(),
          topInside: top.left >= 0 && top.right <= innerWidth + 1,
          hudInside: hud.left >= 0 && hud.right <= innerWidth + 1,
          imageReady: image.classList.contains('is-ready'),
          docOverflow: document.documentElement.scrollWidth - window.innerWidth
        };
      })()`);
      console.log('[e2e] pager compact:', JSON.stringify(compactPager));
      if (!compactPager.visible || compactPager.mode !== 'pager' || compactPager.count !== '01 / 06'
        || !compactPager.topInside || !compactPager.hudInside || !compactPager.imageReady
        || compactPager.docOverflow > 1) {
        throw new Error(`窄窗翻页模式不正确: ${JSON.stringify(compactPager)}`);
      }
      await shot('45-pager-960');
      await exec("window.__honeyTest.setMode('viewer')");
      await wait(400);
      mainWindow.setContentSize(1440, 900);
      await exec("window.__honeyTest.setUiZoom(1)");
      await wait(500);

      for (const [width, height, name] of [
        [1366, 768, '31-viewer-1366'],
        [1920, 1080, '32-viewer-1920'],
        [2560, 1440, '35-viewer-2560'],
        [3440, 1440, '36-viewer-3440']
      ]) {
        mainWindow.setContentSize(width, height);
        await wait(600);
        await exec("window.__honeyTest.loadDemo(); window.__honeyTest.setMode('viewer'); window.__honeyTest.openIndex(0)");
        await wait(1400);
        const metrics = await exec(`(() => {
          const viewer = document.querySelector('#viewer').getBoundingClientRect();
          const bar = document.querySelector('.viewer-bottombar').getBoundingClientRect();
          const name = document.querySelector('#fileName').getBoundingClientRect();
          const image = document.querySelector('#imageBox');
          return {
            innerWidth: window.innerWidth,
            innerHeight: window.innerHeight,
            viewerWidth: Math.round(viewer.width),
            viewerHeight: Math.round(viewer.height),
            toolbarInside: bar.left >= viewer.left - 1 && bar.right <= viewer.right + 1,
            nameVisible: name.width > 80,
            imageWidth: Math.round(image.getBoundingClientRect().width),
            docOverflow: document.documentElement.scrollWidth - window.innerWidth
          };
        })()`);
        console.log(`[e2e] ${name}:`, JSON.stringify(metrics));
        if (!metrics.toolbarInside || !metrics.nameVisible || metrics.docOverflow > 1
          || metrics.imageWidth < 400 || metrics.viewerHeight < 500) {
          throw new Error(`${name} 布局不正确: ${JSON.stringify(metrics)}`);
        }
        await shot(name);
      }
      mainWindow.setContentSize(1920, 1080);
      await wait(500);
      await exec("window.__honeyTest.setMode('feed')");
      await wait(1600);
      const feedWide = await exec(`(() => {
        const inner = document.querySelector('.feed-inner').getBoundingClientRect();
        const ruler = document.querySelector('#feedRuler');
        const ticks = document.querySelectorAll('.ruler-tick').length;
        return {
          innerWidth: Math.round(inner.width),
          innerLeft: Math.round(inner.left),
          rulerVisible: Boolean(ruler) && getComputedStyle(ruler).display !== 'none',
          ticks,
          docOverflow: document.documentElement.scrollWidth - window.innerWidth
        };
      })()`);
      console.log('[e2e] 34-feed-1920:', JSON.stringify(feedWide));
      if (feedWide.innerWidth < 700 || feedWide.docOverflow > 1 || !feedWide.rulerVisible || feedWide.ticks < 8) {
        throw new Error(`1920 连续阅读布局不正确: ${JSON.stringify(feedWide)}`);
      }
      await shot('34-feed-1920');

      for (const [width, height, name] of [
        [2560, 1440, '37-feed-2560'],
        [3440, 1440, '38-feed-3440']
      ]) {
        mainWindow.setContentSize(width, height);
        await wait(900);
        const wideFeed = await exec(`(() => {
          const inner = document.querySelector('.feed-inner').getBoundingClientRect();
          const ruler = document.querySelector('#feedRuler').getBoundingClientRect();
          return {
            innerWidth: window.innerWidth,
            innerHeight: window.innerHeight,
            column: Math.round(inner.width),
            rulerRight: Math.round(window.innerWidth - ruler.right),
            docOverflow: document.documentElement.scrollWidth - window.innerWidth
          };
        })()`);
        console.log(`[e2e] ${name}:`, JSON.stringify(wideFeed));
        if (wideFeed.innerWidth < width - 40 || wideFeed.docOverflow > 1
          || wideFeed.column < 700 || wideFeed.rulerRight < 8) {
          throw new Error(`${name} 超宽屏连续阅读布局不正确: ${JSON.stringify(wideFeed)}`);
        }
        await shot(name);
      }

      await exec("window.__honeyTest.setMode('viewer')");
      mainWindow.setContentSize(1440, 900);
      await wait(400);
    }

    await exec("window.__honeyTest.loadDemo(); window.__honeyTest.setMode('viewer'); window.__honeyTest.openIndex(0)");
    await wait(900);
    await exec("document.querySelector('#toolsBtn').click()");
    await wait(200);
    const normalFullscreen = await exec(`(() => {
      const button = document.querySelector('#fullscreenBtn');
      const rect = button ? button.getBoundingClientRect() : null;
      return {
        present: Boolean(button),
        visible: Boolean(rect && rect.width > 0 && getComputedStyle(button).display !== 'none'),
        pressed: button?.getAttribute('aria-pressed') || ''
      };
    })()`);
    console.log('[e2e] fullscreen button:', JSON.stringify(normalFullscreen));
    if (!normalFullscreen.present || !normalFullscreen.visible || normalFullscreen.pressed !== 'false') {
      throw new Error(`单图全屏入口不可用: ${JSON.stringify(normalFullscreen)}`);
    }

    await exec("document.querySelector('#fullscreenBtn').click()");
    await wait(1600);
    const fullscreenState = await exec(`(() => ({
      full: document.body.classList.contains('fullscreen'),
      titlebar: getComputedStyle(document.querySelector('#titlebar')).display,
      railRight: Math.round(document.querySelector('#rail').getBoundingClientRect().right),
      folder: getComputedStyle(document.querySelector('#folderPanel')).display,
      exitVisible: getComputedStyle(document.querySelector('#immersiveExitBtn')).display !== 'none',
      exitOpacity: getComputedStyle(document.querySelector('#immersiveExitBtn')).opacity,
      topbarOpacity: getComputedStyle(document.querySelector('.viewer-topbar')).opacity,
      pressed: document.querySelector('#fullscreenBtn')?.getAttribute('aria-pressed'),
      docOverflow: document.documentElement.scrollWidth - window.innerWidth
    }))()`);
    console.log('[e2e] fullscreen:', JSON.stringify(fullscreenState));
    if (!fullscreenState.full || fullscreenState.titlebar !== 'none'
      || fullscreenState.railRight > 1 || fullscreenState.folder !== 'none'
      || !fullscreenState.exitVisible || fullscreenState.exitOpacity !== '1'
      || fullscreenState.topbarOpacity !== '1' || fullscreenState.pressed !== 'true'
      || fullscreenState.docOverflow > 1) {
      throw new Error(`沉浸全屏布局不正确: ${JSON.stringify(fullscreenState)}`);
    }
    await shot('40-fullscreen');

    await exec("document.body.classList.add('is-idle')");
    await wait(200);
    const idleState = await exec(`(() => ({
      idle: document.body.classList.contains('is-idle'),
      exitOpacity: getComputedStyle(document.querySelector('#immersiveExitBtn')).opacity,
      topbarOpacity: getComputedStyle(document.querySelector('.viewer-topbar')).opacity,
      bottombarOpacity: getComputedStyle(document.querySelector('.viewer-bottombar')).opacity
    }))()`);
    console.log('[e2e] fullscreen idle:', JSON.stringify(idleState));
    if (!idleState.idle || Number(idleState.exitOpacity) > 0.05
      || Number(idleState.topbarOpacity) > 0.05 || Number(idleState.bottombarOpacity) > 0.05) {
      throw new Error(`全屏空闲态未隐藏工具: ${JSON.stringify(idleState)}`);
    }
    await shot('41-fullscreen-idle');
    await exec("document.body.classList.remove('is-idle')");
    await wait(200);

    // 全屏悬浮条：可拉起工具浮层并点外部收起，且全屏内可直接切换模式（viewer -> feed -> viewer）
    const fullToolsCheck = await exec(`(() => {
      const drawer = document.querySelector('#toolsDrawer');
      document.querySelector('#immersiveToolsBtn').click();
      const open = !drawer.hidden;
      document.querySelector('#stage').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      const closed = drawer.hidden;
      return { open, closed };
    })()`);
    console.log('[e2e] fullscreen tools drawer:', JSON.stringify(fullToolsCheck));
    if (!fullToolsCheck.open || !fullToolsCheck.closed) {
      throw new Error(`全屏下工具浮层不可用: ${JSON.stringify(fullToolsCheck)}`);
    }
    await exec("document.querySelector('#immersiveModes button[data-mode=feed]').click()");
    await wait(600);
    const fullSwitchFeed = await exec("({ mode: window.__honeyTest.getState().mode, full: document.body.classList.contains('fullscreen') })");
    console.log('[e2e] fullscreen switch to feed:', JSON.stringify(fullSwitchFeed));
    if (fullSwitchFeed.mode !== 'feed' || !fullSwitchFeed.full) {
      throw new Error(`全屏下无法切换模式: ${JSON.stringify(fullSwitchFeed)}`);
    }
    await exec("document.querySelector('#immersiveModes button[data-mode=viewer]').click()");
    await wait(600);

    await exec("document.querySelector('#immersiveExitBtn').click()");
    await wait(1200);
    const restoredState = await exec(`(() => ({
      full: document.body.classList.contains('fullscreen'),
      titlebar: getComputedStyle(document.querySelector('#titlebar')).display,
      rail: getComputedStyle(document.querySelector('#rail')).display,
      barDisplay: getComputedStyle(document.querySelector('#immersiveBar')).display,
      exitVisible: getComputedStyle(document.querySelector('#immersiveExitBtn')).display !== 'none',
      topbarOpacity: getComputedStyle(document.querySelector('.viewer-topbar')).opacity,
      pressed: document.querySelector('#fullscreenBtn')?.getAttribute('aria-pressed')
    }))()`);
    console.log('[e2e] fullscreen restored:', JSON.stringify(restoredState));
    if (restoredState.full || restoredState.titlebar === 'none' || restoredState.rail === 'none'
      || restoredState.barDisplay !== 'none' || restoredState.exitVisible
      || Number(restoredState.topbarOpacity) < 0.95 || restoredState.pressed !== 'false') {
      throw new Error(`退出全屏后界面未恢复: ${JSON.stringify(restoredState)}`);
    }

    // V4：非全屏下误点 #immersiveExitBtn 绝不能反向进入全屏
    await exec("document.querySelector('#immersiveExitBtn').click()");
    await wait(250);
    if (await exec("document.body.classList.contains('fullscreen')")) {
      throw new Error('非全屏下点击 #immersiveExitBtn 不应反向进入全屏');
    }

    // V4：全屏单图左侧 #railHandle 应可见，idle 时 #immersiveBar 自动隐身，点「← 浏览」退出全屏并回目录总览
    await exec("document.querySelector('#toolsBtn').click()");
    await wait(200);
    await exec("document.querySelector('#fullscreenBtn').click()");
    await wait(700);
    const idleOn = await exec("window.__honeyTest.forceIdleForTest(true)");
    await wait(450);
    const fsV4 = await exec(`(() => ({
      railHandleHidden: document.querySelector('#railHandle').hidden,
      railHandleDisplay: getComputedStyle(document.querySelector('#railHandle')).display,
      idleOn: ${JSON.stringify(idleOn)},
      barOpacityWhenIdle: getComputedStyle(document.querySelector('#immersiveBar')).opacity
    }))()`);
    await exec("window.__honeyTest.forceIdleForTest(false)");
    await exec("document.querySelector('#immersiveHomeBtn').click()");
    await wait(700);
    const fullOverviewState = await exec(`(() => ({
      full: document.body.classList.contains('fullscreen'),
      mode: window.__honeyTest.getState().mode,
      browserVisible: !document.querySelector('#browser').hidden,
      toolsHiddenInBrowser: getComputedStyle(document.querySelector('#toolsBtn')).display === 'none',
      sortHiddenInBrowser: getComputedStyle(document.querySelector('#sortBtn')).display === 'none'
    }))()`);
    console.log('[e2e] fullscreen v4 overview:', JSON.stringify({ fsV4, fullOverviewState }));
    if (fsV4.railHandleHidden || fsV4.railHandleDisplay === 'none' || Number(fsV4.barOpacityWhenIdle) > 0.05
      || fullOverviewState.full || fullOverviewState.mode !== 'browser' || !fullOverviewState.browserVisible
      || !fullOverviewState.toolsHiddenInBrowser || !fullOverviewState.sortHiddenInBrowser) {
      throw new Error(`V4 全屏与返回总览异常: ${JSON.stringify({ fsV4, fullOverviewState })}`);
    }

    // V4：阅读态左侧「← 浏览」按钮与 Logo 返回目录总览；右上角更多菜单「返回欢迎页」回到欢迎页
    await exec("window.__honeyTest.loadDemo()");
    await wait(900);
    const backBtnVisible = await exec("!document.querySelector('#backToBrowserBtn').hidden");
    await exec("document.querySelector('#backToBrowserBtn').click()");
    await wait(500);
    const backToOverviewMode = await exec("window.__honeyTest.getState().mode");
    await exec("document.querySelector('#titleMenuBtn').click()");
    await wait(200);
    await exec("document.querySelector('#welcomeMenuBtn').click()");
    await wait(500);
    const welcomeMenuState = await exec(`(() => ({
      libraryOpen: window.__honeyTest.getState().libraryOpen,
      welcomeVisible: !document.querySelector('#welcome').hidden
    }))()`);
    console.log('[e2e] v4 navigation:', JSON.stringify({ backBtnVisible, backToOverviewMode, welcomeMenuState }));
    if (!backBtnVisible || backToOverviewMode !== 'browser' || welcomeMenuState.libraryOpen || !welcomeMenuState.welcomeVisible) {
      throw new Error(`V4 双层导航与返回欢迎页异常: ${JSON.stringify({ backBtnVisible, backToOverviewMode, welcomeMenuState })}`);
    }

    // 单图打开走快速路径：只读同层、不出扫描遮罩、立即出图
    const quickTarget = path.join(treeFolder, 'cover.jpg');
    const quickOpen = await exec(`(async () => {
      const started = Date.now();
      const ok = await window.__honeyTest.openTarget(${JSON.stringify(quickTarget)});
      const elapsed = Date.now() - started;
      const state = window.__honeyTest.getState();
      return {
        ok,
        elapsed,
        total: state.total,
        overlayHidden: document.getElementById('scanOverlay').hidden,
        imageReady: Boolean(document.getElementById('viewerImage').getAttribute('src'))
      };
    })()`);
    console.log('[e2e] quick open:', JSON.stringify(quickOpen));
    if (!quickOpen.ok || quickOpen.overlayHidden !== true || quickOpen.total > 2 || !quickOpen.imageReady) {
      throw new Error(`单图打开未按快速路径工作: ${JSON.stringify(quickOpen)}`);
    }

    // 位置标尺：可见、能按拖动比例跳转
    await exec('window.__honeyTest.loadDemo()');
    await wait(2800);
    const trackState = await exec(`(() => {
      const el = document.getElementById('dockTrack');
      const rect = el.getBoundingClientRect();
      const before = window.__honeyTest.getState().index;
      const total = window.__honeyTest.getState().total;
      el.dispatchEvent(new PointerEvent('pointerdown', {
        clientX: rect.left + rect.width * .8,
        clientY: rect.top + 8,
        bubbles: true,
        pointerId: 7
      }));
      return {
        visible: !el.hidden,
        total,
        before,
        after: window.__honeyTest.getState().index,
        tip: document.getElementById('dockTrackTip').textContent
      };
    })()`);
    console.log('[e2e] dock track:', JSON.stringify(trackState));
    if (!trackState.visible || trackState.total < 2 || trackState.after <= trackState.before) {
      throw new Error(`位置标尺未按预期工作: ${JSON.stringify(trackState)}`);
    }

    // V2 回归 1：双主题全模式统一（墨色全黑、纸白全白，单图与连续不再黑白割裂）
    await exec("window.__honeyTest.setTheme('dark'); window.__honeyTest.setMode('viewer')");
    await wait(300);
    const darkViewerBg = await exec("getComputedStyle(document.querySelector('#viewer')).backgroundColor");
    await exec("window.__honeyTest.setMode('feed')");
    await wait(300);
    const darkFeedBg = await exec("getComputedStyle(document.querySelector('#feed')).backgroundColor");
    await exec("window.__honeyTest.setTheme('light'); window.__honeyTest.setMode('viewer')");
    await wait(300);
    const lightViewerBg = await exec("getComputedStyle(document.querySelector('#viewer')).backgroundColor");
    await exec("window.__honeyTest.setMode('feed')");
    await wait(300);
    const lightFeedBg = await exec("getComputedStyle(document.querySelector('#feed')).backgroundColor");
    console.log('[e2e] theme unification:', JSON.stringify({ darkViewerBg, darkFeedBg, lightViewerBg, lightFeedBg }));
    if (darkViewerBg !== darkFeedBg || lightViewerBg !== lightFeedBg || darkViewerBg === lightViewerBg) {
      throw new Error(`双主题全模式未统一: ${JSON.stringify({ darkViewerBg, darkFeedBg, lightViewerBg, lightFeedBg })}`);
    }
    await exec("window.__honeyTest.setTheme('dark')");
    await wait(200);

    // V2.1 回归：翻页阅读双页对开（封面 index=0 单页，翻到 index=5 展示双页 06–07 / 08）
    await exec("window.__honeyTest.loadDemo()");
    await wait(800);
    await exec("window.__honeyTest.openIndex(5); window.__honeyTest.setMode('pager')");
    await wait(1200);
    const spreadState = await exec(`(() => {
      const root = document.querySelector('#pager');
      const img1 = document.querySelector('#pagerImage');
      const img2 = document.querySelector('#pagerImageSecond');
      return {
        isSpread: root.classList.contains('is-spread'),
        secondHidden: img2.hidden,
        secondWidth: img2.naturalWidth,
        count: document.querySelector('#pagerCount').textContent.trim(),
        kicker: document.querySelector('#pagerKicker').textContent.trim()
      };
    })()`);
    console.log('[e2e] pager double spread:', JSON.stringify(spreadState));
    if (!spreadState.isSpread || spreadState.secondHidden || spreadState.secondWidth < 100
      || !spreadState.count.includes('–')) {
      throw new Error(`翻页双页对开未生效: ${JSON.stringify(spreadState)}`);
    }

    // V3 回归：本机目录导航 + 大图/小图/列表三视图 + 2A完整构图 + 1A单选/双击进单图 + 3A Esc返回 + 历史前进后退 + 搜索过滤
    await exec(`window.__honeyTest.openLocalBrowser(${JSON.stringify(treeFolder)})`);
    await wait(900);
    const browserState = await exec(`(() => {
      const firstImg = document.querySelector('.bg-image-media img');
      return {
        mode: window.__honeyTest.getState().mode,
        browserVisible: !document.querySelector('#browser').hidden,
        viewMode: document.querySelector('#browser').dataset.view,
        objectFit: firstImg ? getComputedStyle(firstImg).objectFit : '',
        folderCards: document.querySelectorAll('.bg-folder-card').length,
        imageCards: document.querySelectorAll('.bg-image-card').length,
        breadcrumbs: [...document.querySelectorAll('.bc-item')].map((el) => el.textContent.trim()),
        drives: document.querySelectorAll('#explorerDrivesList .exp-node').length
      };
    })()`);
    console.log('[e2e] browser grid:', JSON.stringify(browserState));
    if (browserState.mode !== 'browser' || !browserState.browserVisible
      || browserState.folderCards < 2 || browserState.imageCards < 1 || browserState.drives < 1
      || browserState.objectFit !== 'contain') {
      throw new Error(`本机目录与封面网格浏览异常: ${JSON.stringify(browserState)}`);
    }

    // 三视图切换（小图 -> 列表 -> 大图）
    await exec("window.__honeyTest.setBrowserView('small')");
    await wait(150);
    const smallView = await exec("document.querySelector('#browser').dataset.view");
    await exec("window.__honeyTest.setBrowserView('list')");
    await wait(150);
    const listCheck = await exec(`(() => ({
      view: document.querySelector('#browser').dataset.view,
      headVisible: !document.querySelector('#browserListHead').hidden
    }))()`);
    await exec("window.__honeyTest.setBrowserView('large')");
    await wait(150);
    console.log('[e2e] browser views:', JSON.stringify({ smallView, listCheck }));
    if (smallView !== 'small' || listCheck.view !== 'list' || !listCheck.headVisible) {
      throw new Error(`浏览模式三视图切换异常: ${JSON.stringify({ smallView, listCheck })}`);
    }

    // 历史栈：点进子目录 -> 后退回根目录
    await exec("document.querySelector('.bg-folder-card').click()");
    await wait(600);
    const inSub = await exec("window.__honeyTest.getBrowserState().currentFolder");
    await exec("window.__honeyTest.browserBack()");
    await wait(600);
    const backRoot = await exec("window.__honeyTest.getBrowserState().currentFolder");
    console.log('[e2e] browser history:', JSON.stringify({ inSub, backRoot }));
    if (!inSub || !backRoot || inSub === backRoot) {
      throw new Error(`浏览模式历史后退异常: ${JSON.stringify({ inSub, backRoot })}`);
    }

    // 1A：单击选中不跳转，双击进单图；3A：单图按 Esc 返回浏览网格并高亮定位
    await exec("document.querySelector('.bg-image-card').click()");
    await wait(200);
    const afterSingleClick = await exec(`(() => ({
      mode: window.__honeyTest.getState().mode,
      selected: document.querySelectorAll('.bg-image-card.is-selected').length
    }))()`);
    if (afterSingleClick.mode !== 'browser' || afterSingleClick.selected !== 1) {
      throw new Error(`1A 单击选中异常: ${JSON.stringify(afterSingleClick)}`);
    }
    await exec("document.querySelector('.bg-image-card').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))");
    await wait(700);
    const openedFromGrid = await exec("window.__honeyTest.getState().mode");
    if (openedFromGrid !== 'viewer') {
      throw new Error(`网格双击图片未进入单图模式: ${openedFromGrid}`);
    }
    await exec("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))");
    await wait(400);
    const returnedFromViewer = await exec(`(() => ({
      mode: window.__honeyTest.getState().mode,
      selected: document.querySelectorAll('.bg-image-card.is-selected').length
    }))()`);
    console.log('[e2e] browser 1A/3A:', JSON.stringify({ afterSingleClick, openedFromGrid, returnedFromViewer }));
    if (returnedFromViewer.mode !== 'browser' || returnedFromViewer.selected < 1) {
      throw new Error(`3A Esc 返回浏览网格异常: ${JSON.stringify(returnedFromViewer)}`);
    }

    console.log('[e2e] done');
  } catch (error) {
    console.error('[e2e] screenshot flow failed', error);
    process.exitCode = 1;
  } finally {
    await wait(400);
    app.quit();
  }
};
