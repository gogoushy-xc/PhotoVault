'use strict';

/**
 * 留白 Liubai — 桌面端 UI 质量门禁（静态契约检查 + Playwright 真实渲染回归）
 *
 * 用法：
 *   node scripts/ui-gate.js          # 运行静态门禁 + Playwright UI 回归（若本机已安装 playwright）
 *   node scripts/ui-gate.js --static # 仅运行静态门禁（语法 / DOM ID / CSS / Tauri 命令对齐）
 */

const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { runStateMatrixAudit } = require('./ui-matrix-check');

const ROOT = path.resolve(__dirname, '..');

function runStaticGate() {
  console.log('[gate 1/2] 运行静态契约检查...');

  const jsDirs = [
    path.join(ROOT, 'src', 'renderer', 'js'),
    path.join(ROOT, 'scripts')
  ];
  let checkedJs = 0;
  for (const dir of jsDirs) {
    if (!fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir)) {
      if (!name.endsWith('.js')) continue;
      execFileSync(process.execPath, ['--check', path.join(dir, name)], { stdio: 'inherit' });
      checkedJs += 1;
    }
  }

  for (const jf of ['package.json', 'src-tauri/tauri.conf.json', 'src-tauri/capabilities/default.json']) {
    JSON.parse(fs.readFileSync(path.join(ROOT, jf), 'utf8'));
  }

  const html = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'index.html'), 'utf8');
  const htmlIds = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
  const missingIds = [];
  for (const rel of ['src/renderer/js/window-controls.js', 'src/renderer/js/mini-player.js', 'src/renderer/js/viewer.js', 'src/renderer/js/feed.js', 'src/renderer/js/pager.js', 'src/renderer/js/browser.js', 'src/renderer/js/app.js']) {
    const code = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    const dynIds = new Set([...code.matchAll(/\.id\s*=\s*['"]([A-Za-z0-9_-]+)['"]|\bid="([A-Za-z0-9_-]+)"/g)].map((m) => m[1] || m[2]));
    for (const m of code.matchAll(/(?:qs|querySelector)\(\s*['"]#([A-Za-z0-9_-]+)['"]\s*\)|getElementById\(\s*['"]([A-Za-z0-9_-]+)['"]\s*\)/g)) {
      const id = m[1] || m[2];
      if (id === 'backToViewerBtn' || id === 'fatalHint' || dynIds.has(id)) continue;
      if (!htmlIds.has(id)) missingIds.push(`${rel}: #${id}`);
    }
  }
  assert.deepStrictEqual(missingIds, [], `DOM ID 缺失: ${missingIds.join(', ')}`);

  const miniHtml = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'mini-window.html'), 'utf8');
  const miniIds = new Set([...miniHtml.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
  const miniJs = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'js', 'mini-window.js'), 'utf8');
  const missingMiniIds = [];
  for (const m of miniJs.matchAll(/getElementById\(\s*['"]([A-Za-z0-9_-]+)['"]\s*\)/g)) {
    if (!miniIds.has(m[1])) missingMiniIds.push(`mini-window.js: #${m[1]}`);
  }
  assert.deepStrictEqual(missingMiniIds, [], `mini-window.html DOM ID 缺失: ${missingMiniIds.join(', ')}`);
  assert.ok(!miniJs.includes('.mini-win-bottom') && miniJs.includes('.mini-bottom'), 'mini-window.js 必须查询真实底栏 .mini-bottom 避免 WS_POPUP 穿模');

  const cssFiles = ['src/renderer/styles.css', 'src/renderer/redesign-base.css', 'src/renderer/redesign-ui.css', 'src/renderer/typography.css', 'src/renderer/design-linear.css'];
  const definedVars = new Set();
  const cssContents = [];
  for (const rel of cssFiles) {
    const css = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    cssContents.push([rel, css]);
    let depth = 0;
    for (const ch of css) {
      if (ch === '{') depth += 1;
      else if (ch === '}') depth -= 1;
      assert.ok(depth >= 0, `${rel} 花括号不匹配（多余 }）`);
    }
    assert.strictEqual(depth, 0, `${rel} 花括号未闭合 (${depth})`);
    for (const m of css.matchAll(/(--[A-Za-z0-9_-]+)\s*:/g)) definedVars.add(m[1]);
  }
  const jsRuntimeVars = new Set(['--depth', '--exp-depth', '--slide-duration']);
  const undefVars = [];
  for (const [rel, css] of cssContents) {
    for (const m of css.matchAll(/var\(\s*(--[A-Za-z0-9_-]+)/g)) {
      if (!definedVars.has(m[1]) && !jsRuntimeVars.has(m[1])) undefVars.push(`${rel}: ${m[1]}`);
    }
  }
  assert.deepStrictEqual([...new Set(undefVars)], [], `CSS 引用了未定义的主题变量: ${[...new Set(undefVars)].join(', ')}`);

  const bridge = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'js', 'platform-bridge.js'), 'utf8');
  const libRs = fs.readFileSync(path.join(ROOT, 'src-tauri', 'src', 'lib.rs'), 'utf8');
  const commandsRs = fs.readFileSync(path.join(ROOT, 'src-tauri', 'src', 'commands.rs'), 'utf8');
  const mpvRs = fs.readFileSync(path.join(ROOT, 'src-tauri', 'src', 'mpv_engine.rs'), 'utf8');
  const winStateRs = fs.readFileSync(path.join(ROOT, 'src-tauri', 'src', 'window_state.rs'), 'utf8');
  const invoked = new Set([...bridge.matchAll(/invoke\(\s*'([a-z0-9_]+)'/g)].map((m) => m[1]));
  const registered = new Set([...libRs.matchAll(/commands::([a-z0-9_]+)/g)].map((m) => m[1]));
  const defined = new Set([...commandsRs.matchAll(/pub\s+(?:async\s+)?fn\s+([a-z0-9_]+)/g)].map((m) => m[1]));

  const unreg = [...invoked].filter((c) => !registered.has(c));
  const undef = [...registered].filter((c) => !defined.has(c));
  assert.deepStrictEqual(unreg, [], `存在未在 Rust 注册的 Tauri 命令: ${unreg.join(', ')}`);
  assert.deepStrictEqual(undef, [], `存在未实现的 Rust 命令: ${undef.join(', ')}`);

  // Rust emit 事件与前端监听 1:1 对齐
  const allRs = fs.readdirSync(path.join(ROOT, 'src-tauri', 'src'))
    .filter((f) => f.endsWith('.rs'))
    .map((f) => fs.readFileSync(path.join(ROOT, 'src-tauri', 'src', f), 'utf8'))
    .join('\n');
  const allJs = fs.readdirSync(path.join(ROOT, 'src', 'renderer', 'js'))
    .filter((f) => f.endsWith('.js'))
    .map((f) => fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'js', f), 'utf8'))
    .join('\n');
  const emittedEvents = new Set([...allRs.matchAll(/emit\(\s*"([a-z0-9:_-]+)"/g)].map((m) => m[1]));
  const listenedEvents = new Set([...allJs.matchAll(/(?:listen|subscribeEvent)\(\s*['"]([a-z0-9:_-]+)['"]/g)].map((m) => m[1]));
  const orphanEvents = [...emittedEvents].filter((ev) => !listenedEvents.has(ev));
  assert.deepStrictEqual(orphanEvents, [], `Rust 发出了前端未监听的事件: ${orphanEvents.join(', ')}`);

  // v2.2 静态契约断言：双轨 UI、浮层双列文件树、全局悬浮窗页面、FFmpeg 模块、RTX VSR 叠加层
  const requiredV22Ids = [
    'trackSwitch', 'modeBtnViewer', 'modeBtnFeed', 'modeBtnPager',
    'folderPanelBackdrop', 'folderTreeVideos', 'browserVideosSection',
    'browserVideosGrid', 'vcRtxBtn', 'vcHdrBtn', 'vcResBadge',
    'settingsAutoNextFolderToggle', 'settingsRtxVsrToggle',
    'settingsHdrPassthroughToggle', 'settingsRtxHdrToggle',
    'explorerAddPinBtn', 'homePathForm', 'homePathInput',
    'homePinnedGrid', 'homeDrivesGrid', 'homeAddPinBtn',
    'paletteQuickPicker', 'paletteOptions'
  ];
  for (const reqId of requiredV22Ids) {
    assert.ok(htmlIds.has(reqId), `index.html 缺少 v2.2 必需 DOM ID: #${reqId}`);
  }
  assert.ok(fs.existsSync(path.join(ROOT, 'src', 'renderer', 'mini-window.html')), '缺少全局悬浮窗页面 mini-window.html');
  assert.ok(fs.existsSync(path.join(ROOT, 'src', 'renderer', 'js', 'mini-window.js')), '缺少全局悬浮窗脚本 mini-window.js');
  assert.ok(fs.existsSync(path.join(ROOT, 'src-tauri', 'src', 'mpv_engine.rs')), '缺少 libmpv 原生视频引擎模块 mpv_engine.rs');
  assert.ok(!libRs.includes('WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS'), 'lib.rs 不应设置 WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS（会触发 Win11+NVIDIA MPO 掉帧）');
  assert.ok(mpvRs.includes('"keep-open", "yes"'), 'mpv_engine.rs 必须保持 keep-open=yes 防止 EOF 漏检');
  assert.ok(mpvRs.includes('"d3d11-flip", "yes"'), 'mpv_engine.rs 必须保持 d3d11-flip=yes 防止 Owned WS_POPUP 黑帧');
  assert.ok(mpvRs.includes('is_confirmed_8bit_sdr') && mpvRs.includes('get_status_inner(slot, false)'), 'mpv_engine.rs 必须对 d3d11vpp 走严格 8-bit SDR fail-closed 门控且 load_file 不提前 sync_rtx_filter（防 10-bit/HDR 首帧蓝屏）');
  assert.ok(mpvRs.includes('is_frame_ready') && mpvRs.includes('begin_slot_load') && mpvRs.includes('hide_slot_with_seq') && mpvRs.includes('still_hidden'), 'mpv_engine.rs 必须提供 frame_ready 首帧门控、begin_slot_load 防乱序守卫与 hide_slot 的 vis_seq 校验（防视频 Feed 残留与误暂停）');
  assert.ok(winStateRs.includes('win.inner_size()'), 'window_state.rs 必须保存 inner_size() 与 set_size() 对称防止重启窗口变大');
  const cmdsRs = fs.readFileSync(path.join(ROOT, 'src-tauri', 'src', 'commands.rs'), 'utf8');
  assert.ok(cmdsRs.includes('MINI_RETURNING'), 'commands.rs 必须使用 MINI_RETURNING 消除 mini:return 与 mini:closed 竞态');
  const viewerJs = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'js', 'viewer.js'), 'utf8');
  assert.ok(viewerJs.includes('onReturnFromMini') && !/videoReturnBtn[\s\S]{0,240}dockToStage/.test(viewerJs), 'viewer.js 的 #viewerVideoReturnBtn 必须走 onReturnFromMini / mountToStage（严禁仅调旧 dockToStage 导致不播放与窗口重叠）');
  assert.ok(!viewerJs.includes('preloadImages'), 'viewer.js 不得残留已废弃的 preloadImages 引用（应统一使用 preloadCache Map，防 showEmpty 抛 TypeError）');
  const feedJs = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'js', 'feed.js'), 'utf8');
  assert.ok(feedJs.includes('onMpvWheel') && feedJs.includes('onMpvClick') && feedJs.includes('onMpvDblClick') && feedJs.includes('startMpvReadyProbe') && feedJs.includes('is-mpv-visible'), 'feed.js 必须监听 mpv:wheel/click/dblclick、使用首帧就绪门控并切换 is-mpv-visible（防视频 Feed 卡住与画面残留）');
  const designLinearCss = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'design-linear.css'), 'utf8');
  const videoFeedScrollRule = designLinearCss.match(/body\[data-media-track="video"\]\s+\.feed-scroll\s*\{[\s\S]*?\}/);
  assert.ok(videoFeedScrollRule && !videoFeedScrollRule[0].includes('scroll-behavior: smooth') && !videoFeedScrollRule[0].includes('mandatory'), 'design-linear.css 视频轨 .feed-scroll 严禁使用 scroll-behavior: smooth 或 y mandatory（防切卡连撞/回弹乒乓）');
  assert.ok(!/\.viewer\.is-video-mode\s+\.viewer-bottombar\b/.test(designLinearCss), 'design-linear.css 严禁使用 .viewer.is-video-mode .viewer-bottombar（二者在 DOM 中为兄弟节点，须用 ~ 或 .workspace:has）');
  assert.ok(designLinearCss.includes('.feed-card.is-mpv-visible .fc-image'), 'design-linear.css 必须在 is-mpv-visible 时隐藏底层封面 .fc-image 避免露边残影');
  const appJs = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'js', 'app.js'), 'utf8');
  const retFnMatch = appJs.match(/function returnToVideoFromMini[\s\S]*?\n  \}/);
  assert.ok(retFnMatch && !retFnMatch[0].includes('dockToStage'), 'app.js returnToVideoFromMini 严禁在 showIndex 后调用 dockToStage 覆盖原生舞台');

  console.log(`      PASS: ${checkedJs} 个 JS 语法、DOM ID、零未定义 CSS 变量、${invoked.size} 个 Tauri 命令 & ${emittedEvents.size} 个事件 1:1 对齐 + v3.0 原生引擎契约`);
}

function startStaticServer() {
  const mimeTypes = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.woff2': 'font/woff2',
    '.json': 'application/json'
  };

  const server = http.createServer((req, res) => {
    const reqUrl = decodeURIComponent((req.url || '/').split('?')[0]);
    if (reqUrl.startsWith('/__fixture__/')) {
      if (reqUrl.endsWith('.mp4')) {
        res.writeHead(200, { 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes' });
        res.end(Buffer.alloc(0));
        return;
      }
      const svg = reqUrl.includes('wide')
        ? '<svg xmlns="http://www.w3.org/2000/svg" width="2100" height="900"><rect width="2100" height="900" fill="#234"/></svg>'
        : reqUrl.includes('portrait')
          ? '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1600"><rect width="1200" height="1600" fill="#345"/></svg>'
          : '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900"><rect width="1600" height="900" fill="#456"/></svg>';
      res.writeHead(200, { 'Content-Type': 'image/svg+xml' });
      res.end(svg);
      return;
    }

    const rel = reqUrl === '/' ? 'index.html' : reqUrl.replace(/^\/+/, '');
    const target = path.resolve(ROOT, 'src', 'renderer', rel);
    if (!target.startsWith(path.resolve(ROOT, 'src', 'renderer')) || !fs.existsSync(target) || fs.statSync(target).isDirectory()) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const ext = path.extname(target).toLowerCase();
    res.writeHead(200, { 'Content-Type': mimeTypes[ext] || 'application/octet-stream' });
    fs.createReadStream(target).pipe(res);
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function runPlaywrightGate() {
  let playwright;
  try {
    playwright = require('playwright');
  } catch {
    throw new Error('未检测到 playwright 依赖，请先执行 npm install');
  }

  console.log('[gate 2/2] 启动 Playwright 界面回归测试...');
  const { server, url } = await startStaticServer();
  const browser = await playwright.chromium.launch({ headless: true });

  try {
    const context = await browser.newContext({ viewport: { width: 1366, height: 860 } });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.addInitScript(() => {
      const files = [
        { path: 'C:/TestAlbum/01-landscape-16x9.jpg', url: '/__fixture__/16x9-1.svg', name: '01-landscape-16x9.jpg', ext: 'jpg', kind: 'image', size: 102400, mtimeMs: 1700000001000 },
        { path: 'C:/TestAlbum/02-landscape-16x9.jpg', url: '/__fixture__/16x9-2.svg', name: '02-landscape-16x9.jpg', ext: 'jpg', kind: 'image', size: 102400, mtimeMs: 1700000002000 },
        { path: 'C:/TestAlbum/03-portrait.jpg', url: '/__fixture__/portrait-3.svg', name: '03-portrait.jpg', ext: 'jpg', kind: 'image', size: 96000, mtimeMs: 1700000003000 },
        { path: 'C:/TestAlbum/04-portrait.jpg', url: '/__fixture__/portrait-4.svg', name: '04-portrait.jpg', ext: 'jpg', kind: 'image', size: 96000, mtimeMs: 1700000004000 },
        { path: 'C:/TestAlbum/05-ultra-wide.jpg', url: '/__fixture__/wide-5.svg', name: '05-ultra-wide.jpg', ext: 'jpg', kind: 'image', size: 180000, mtimeMs: 1700000005000 },
        { path: 'C:/TestAlbum/06-demo-clip.mp4', url: '/__fixture__/demo-clip.mp4', name: '06-demo-clip.mp4', ext: 'mp4', kind: 'video', size: 2048000, mtimeMs: 1700000006000 },
        { path: 'C:/TestAlbum/07-demo-clip-2.mp4', url: '/__fixture__/demo-clip-2.mp4', name: '07-demo-clip-2.mp4', ext: 'mp4', kind: 'video', size: 2560000, mtimeMs: 1700000007000 }
      ];
      let isFullscreen = false;
      const listeners = new Map();
      const emit = (name, payload) => {
        for (const fn of (listeners.get(name) || [])) fn({ payload });
      };

      window.__TAURI__ = {
        core: {
          convertFileSrc: (p) => {
            const match = files.find((f) => f.path === p);
            return match ? match.url : p;
          },
          invoke: async (cmd, args = {}) => {
            switch (cmd) {
              case 'app_initial':
                return { version: '2.0.0', platform: 'win32', isPackaged: true, isPortable: true, executable: 'C:/Liubai.exe', demoDir: 'C:/TestAlbum', startupTarget: 'C:/TestAlbum', e2e: false };
              case 'app_resolve_path':
                return { kind: 'folder', path: 'C:/TestAlbum', folder: 'C:/TestAlbum' };
              case 'library_scan_folder':
                return { files, errors: [], dirsScanned: 1, truncated: false, canceled: false, folder: 'C:/TestAlbum', tree: { path: 'C:/TestAlbum', name: 'TestAlbum', relPath: '', parentPath: null, directCount: files.length, totalCount: files.length, children: [] } };
              case 'fs_list_roots':
                return { quick: [{ name: '图片', path: 'C:/TestAlbum', kind: 'pictures' }], drives: [{ name: '本地磁盘 (C:)', path: 'C:/', kind: 'drive' }] };
              case 'fs_browse_dir':
                return { folder: args.dirPath || 'C:/TestAlbum', parent: 'C:/', breadcrumbs: [{ name: 'C:', path: 'C:/' }, { name: 'TestAlbum', path: 'C:/TestAlbum' }], dirs: [{ name: 'Sub', path: 'C:/TestAlbum/Sub', mtimeMs: 1700000000000 }], images: files };
              case 'fs_folder_cover':
                return { url: '/__fixture__/16x9-1.svg', directCount: 2, dirMtimeMs: 1700000000000 };
              case 'media_thumb':
              case 'media_preview':
              case 'media_full': {
                const match = files.find((f) => f.path === args.filePath);
                const thumbUrl = match && match.kind === 'video' ? '/__fixture__/16x9-1.svg' : (match ? match.url : '/__fixture__/16x9-1.svg');
                return { url: thumbUrl, cached: true, fallback: false, original: true };
              }
              case 'file_open_external':
                return true;
              case 'media_dimensions':
                return args.filePath && args.filePath.includes('wide')
                  ? { width: 2100, height: 900, displayWidth: 2100, displayHeight: 900, orientation: 1, size: 180000, mtimeMs: 1 }
                  : args.filePath && args.filePath.includes('portrait')
                    ? { width: 1200, height: 1600, displayWidth: 1200, displayHeight: 1600, orientation: 1, size: 96000, mtimeMs: 1 }
                    : { width: 1600, height: 900, displayWidth: 1600, displayHeight: 900, orientation: 1, size: 102400, mtimeMs: 1 };
              case 'media_meta':
                return { path: args.filePath, name: '01.jpg', ext: 'JPG', type: 'JPG', kind: 'image', width: 1600, height: 900, displayWidth: 1600, displayHeight: 900, orientation: 1, size: 102400, mtimeMs: 1, heic: false, make: 'Apple', model: 'iPhone 16 Pro' };
              case 'app_toggle_fullscreen':
                isFullscreen = !isFullscreen;
                emit('app:fullscreen', isFullscreen);
                return isFullscreen;
              case 'app_exit_fullscreen':
                isFullscreen = false;
                emit('app:fullscreen', false);
                return false;
              case 'app_get_always_on_top':
              case 'library_watch_folder':
              case 'library_cancel_scan':
                return false;
              case 'app_get_ui_zoom':
                return 1;
              case 'shell_status':
                return { supported: true, installed: false };
              case 'cache_stats':
                return { bytes: 0, files: 0, limitBytes: 320 * 1024 * 1024, limitFiles: 17000 };
              default:
                return null;
            }
          }
        },
        event: {
          listen: async (name, cb) => {
            if (!listeners.has(name)) listeners.set(name, []);
            listeners.get(name).push(cb);
            return () => {};
          }
        },
        window: {
          getCurrentWindow: () => ({
            minimize: async () => {},
            toggleMaximize: async () => {},
            close: async () => {},
            startDragging: async () => {}
          })
        }
      };
    });

    await page.goto(url, { waitUntil: 'networkidle' });
    await page.waitForSelector('#viewerImage[src]', { timeout: 5000 });

    // 1. 验证 Tauri Win11 标题栏关闭/最小化/最大化按钮铺满 48px 标题栏，无扁红条
    const titlebarCheck = await page.evaluate(() => {
      const tb = document.getElementById('titlebar').getBoundingClientRect();
      const close = document.getElementById('winCloseBtn').getBoundingClientRect();
      return {
        tbHeight: Math.round(tb.height),
        tbRight: Math.round(tb.right),
        closeHeight: Math.round(close.height),
        closeWidth: Math.round(close.width),
        closeRight: Math.round(close.right)
      };
    });
    assert.ok(titlebarCheck.closeHeight >= titlebarCheck.tbHeight - 2, `关闭按钮高度异常 (${titlebarCheck.closeHeight} vs ${titlebarCheck.tbHeight})`);
    assert.ok(Math.abs(titlebarCheck.closeRight - titlebarCheck.tbRight) <= 1, `关闭按钮未贴齐右边缘: ${JSON.stringify(titlebarCheck)}`);
    console.log('      PASS [1/4]: 标题栏三键高度与右边缘贴合正常', JSON.stringify(titlebarCheck));

    // 2. 验证翻页模式默认双页对开（含 16:9 横图正常配对，只有 >=1.95 超宽才单页）
    await page.click('#modeSwitch button[data-mode="pager"]');
    await page.waitForSelector('#pager.is-spread', { timeout: 4000 });
    const spreadCheck = await page.evaluate(() => ({
      isSpread: document.getElementById('pager').classList.contains('is-spread'),
      secondHidden: document.getElementById('pagerImageSecond').hidden,
      count: document.getElementById('pagerCount').textContent.trim()
    }));
    assert.ok(spreadCheck.isSpread && !spreadCheck.secondHidden && spreadCheck.count === '01–02 / 05', `翻页默认双页对开异常: ${JSON.stringify(spreadCheck)}`);
    console.log('      PASS [2/4]: 翻页模式默认双页对开正常 (含 16:9 横图)', JSON.stringify(spreadCheck));

    // 3. 验证全屏模式点击悬浮条后 2.5 秒真实自动隐藏（非伪造 is-idle）
    await page.click('#toolsBtn');
    await page.click('#fullscreenBtn');
    await page.waitForSelector('body.fullscreen', { timeout: 3000 });
    await page.click('#immersiveModes button[data-mode="pager"]');
    // 将鼠标移到屏幕中央远离悬浮条的位置
    await page.mouse.move(680, 500);
    await page.waitForTimeout(2650);

    const idleCheck = await page.evaluate(() => ({
      isIdle: document.body.classList.contains('is-idle'),
      barOpacity: getComputedStyle(document.getElementById('immersiveBar')).opacity,
      pagerTopOpacity: getComputedStyle(document.getElementById('pagerTop')).opacity
    }));
    assert.ok(idleCheck.isIdle && Number(idleCheck.barOpacity) < 0.05 && Number(idleCheck.pagerTopOpacity) < 0.05, `全屏 2.5s 自动隐身失败: ${JSON.stringify(idleCheck)}`);
    console.log('      PASS [3/4]: 全屏静置 2.5s 顶栏与翻页控制栏自动隐藏正常', JSON.stringify(idleCheck));

    // 4. 验证 Esc 退出全屏 + 浅色主题全屏暗房悬浮条文字对比度（防止黑底黑字 P0-3 复发）
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    const afterEsc = await page.evaluate(() => document.body.classList.contains('fullscreen'));
    assert.strictEqual(afterEsc, false, 'Esc 未退出全屏');

    await page.click('#modeSwitch button[data-mode="viewer"]');
    await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
    await page.click('#toolsBtn');
    await page.click('#fullscreenBtn');
    await page.waitForSelector('body.fullscreen', { timeout: 3000 });
    const contrastCheck = await page.evaluate(() => {
      const btn = document.querySelector('#immersiveModes button.active');
      const color = getComputedStyle(btn).color;
      const m = color.match(/rgb\((\d+),\s*(\d+),\s*(\d+)\)/);
      const luma = m ? (0.299 * Number(m[1]) + 0.587 * Number(m[2]) + 0.114 * Number(m[3])) : 0;
      return { color, luma: Math.round(luma) };
    });
    assert.ok(contrastCheck.luma >= 180, `浅色主题全屏暗色悬浮条文字过暗（黑底黑字）: ${JSON.stringify(contrastCheck)}`);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);
    console.log('      PASS [4/5]: Esc 退出全屏与浅色全屏暗房文字对比度正常', JSON.stringify(contrastCheck));

    // 5. 返回总览与浏览三视图切换
    await page.click('#backToBrowserBtn');
    await page.waitForSelector('#browser:not([hidden])', { timeout: 3000 });
    await page.click('#browserViewSwitch button[data-view="list"]');
    const listHeadVisible = await page.evaluate(() => !document.getElementById('browserListHead').hidden);
    assert.strictEqual(listHeadVisible, true, '浏览模式列表视图未生效');
    console.log('      PASS [5/5]: 返回总览与三视图切换正常');

    // 6. 验证 EXIF 徽章在深/浅主题下均具备独立背景与高对比度，且点击可展开信息面板
    await page.click('#modeSwitch button[data-mode="viewer"]');
    await page.waitForSelector('.badge-exif', { timeout: 3000 });
    for (const theme of ['dark', 'light']) {
      await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
      const badgeCheck = await page.evaluate(() => {
        const el = document.querySelector('.badge-exif');
        const st = getComputedStyle(el);
        const parseRgba = (s) => {
          const m = s.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
          if (!m) return [0, 0, 0, 0];
          return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
        };
        const fg = parseRgba(st.color);
        const bg = parseRgba(st.backgroundColor);
        const luma = (c) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
        return { fg: st.color, bg: st.backgroundColor, bgAlpha: bg[3], diff: Math.round(Math.abs(luma(fg) - luma(bg))) };
      });
      assert.ok(badgeCheck.bgAlpha >= 0.75, `${theme} 主题下 EXIF 徽章背景透明度不足: ${JSON.stringify(badgeCheck)}`);
      assert.ok(badgeCheck.diff >= 150, `${theme} 主题下 EXIF 徽章文字与背景对比度不足: ${JSON.stringify(badgeCheck)}`);
    }
    await page.click('.badge-exif');
    const infoOpen = await page.evaluate(() => document.getElementById('workspace').classList.contains('info-open'));
    assert.strictEqual(infoOpen, true, '点击 EXIF 徽章未打开信息面板');
    await page.click('#infoCloseBtn');
    console.log('      PASS [6/8]: EXIF 徽章高对比度与点击打开信息面板正常');

    // 7. 验证快速连续切图零白屏且无异步竞态覆盖（始终落点在最后一张目标图）
    await page.evaluate(() => {
      window.__blankFrames = 0;
      const box = document.getElementById('imageBox');
      const obs = new MutationObserver(() => {
        const img = document.getElementById('viewerImage');
        if (box.hidden || !img || !img.getAttribute('src')) {
          window.__blankFrames += 1;
        }
      });
      obs.observe(box, { attributes: true, subtree: true, attributeFilter: ['hidden', 'src', 'id'] });
      window.__blankObs = obs;
    });
    for (let i = 0; i < 4; i += 1) {
      await page.keyboard.press('ArrowRight');
      await page.waitForTimeout(35);
    }
    await page.waitForTimeout(260);
    const rapidCheck = await page.evaluate(() => {
      if (window.__blankObs) window.__blankObs.disconnect();
      const img = document.getElementById('viewerImage');
      const box = document.getElementById('imageBox');
      return {
        blankFrames: window.__blankFrames,
        boxHidden: box.hidden,
        src: img ? img.getAttribute('src') : '',
        fileName: document.getElementById('fileName').textContent.trim()
      };
    });
    assert.strictEqual(rapidCheck.blankFrames, 0, `快速切图出现空白帧: ${JSON.stringify(rapidCheck)}`);
    assert.strictEqual(rapidCheck.boxHidden, false, `快速切图后 imageBox 异常隐藏: ${JSON.stringify(rapidCheck)}`);
    assert.ok(rapidCheck.src.includes('wide-5.svg') && rapidCheck.fileName === '05-ultra-wide.jpg', `快速切图竞态落点异常: ${JSON.stringify(rapidCheck)}`);
    console.log('      PASS [7/8]: 快速连按切图零白屏且无竞态错乱', JSON.stringify(rapidCheck));

    // 8. 验证严格双轨切换（图片轨 -> 视频轨：单视频/Feed 流，隐藏漫画翻页）+ RTX 超分直通 + 悬浮小窗跨视图持久化
    await page.click('#trackSwitch button[data-track="video"]');
    await page.waitForSelector('#viewerVideoStage:not([hidden])', { timeout: 3000 });
    const stageVideoReady = await page.evaluate(() => {
      const v = document.querySelector('#viewerVideoSlot #sharedVideoEl');
      window.__sharedVideoNode = v;
      const modeViewerText = document.getElementById('modeBtnViewer')?.textContent?.trim();
      const pagerHidden = Boolean(document.getElementById('modeBtnPager')?.hidden);
      const rtxDirect = document.getElementById('viewerVideoStage')?.classList.contains('rtx-vsr-direct');
      return {
        hasVideo: Boolean(v && v.getAttribute('src') && v.getAttribute('src').includes('demo-clip.mp4')),
        modeViewerText,
        pagerHidden,
        rtxDirect
      };
    });
    assert.strictEqual(stageVideoReady.hasVideo, true, '视频轨主舞台未正确挂载 sharedVideoEl');
    assert.strictEqual(stageVideoReady.modeViewerText, '单视频', `视频轨单视频按钮文案异常: ${stageVideoReady.modeViewerText}`);
    assert.strictEqual(stageVideoReady.pagerHidden, true, '视频轨应隐藏漫画翻页按钮');
    assert.strictEqual(stageVideoReady.rtxDirect, true, 'RTX 超分直通默认应启用');

    await page.click('#vcMiniBtn');
    await page.waitForSelector('#miniPlayerHost:not([hidden])', { timeout: 3000 });
    const miniCheck1 = await page.evaluate(() => {
      const host = document.getElementById('miniPlayerHost');
      const v = document.querySelector('#miniPlayerVideoSlot #sharedVideoEl');
      const miniRect = host.getBoundingClientRect();
      const bar = document.querySelector('.viewer-bottombar');
      const barVisible = bar && bar.getBoundingClientRect().height > 0;
      const barRect = barVisible ? bar.getBoundingClientRect() : { top: window.innerHeight };
      return {
        sameNode: v === window.__sharedVideoNode,
        miniBottom: Math.round(miniRect.bottom),
        barTop: Math.round(barRect.top),
        parkedVisible: !document.getElementById('viewerVideoParked').hidden
      };
    });
    assert.strictEqual(miniCheck1.sameNode, true, '悬浮小窗未复用同一个 <video> 节点');
    assert.ok(miniCheck1.miniBottom <= miniCheck1.barTop + 4, `悬浮小窗遮挡底栏: ${JSON.stringify(miniCheck1)}`);

    // 切到总览模式，验证小窗持续存在且为同一节点
    await page.click('#backToBrowserBtn');
    await page.waitForSelector('#browser:not([hidden])', { timeout: 3000 });
    const inBrowserOk = await page.evaluate(() => {
      const host = document.getElementById('miniPlayerHost');
      const v = document.querySelector('#miniPlayerVideoSlot #sharedVideoEl');
      return !host.hidden && v === window.__sharedVideoNode;
    });
    assert.strictEqual(inBrowserOk, true, '切换到总览模式后悬浮小窗丢失或重建了视频节点');

    // 切到翻页模式，验证小窗持续存在且方向键仍绑定到翻页导航
    await page.click('#modeSwitch button[data-mode="pager"]');
    await page.waitForSelector('#pager:not([hidden])', { timeout: 3000 });
    const beforeKeyName = await page.evaluate(() => document.getElementById('pagerName').textContent.trim());
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(240);
    const afterKeyCheck = await page.evaluate(() => {
      const host = document.getElementById('miniPlayerHost');
      const v = document.querySelector('#miniPlayerVideoSlot #sharedVideoEl');
      return {
        stillOpen: !host.hidden,
        sameNode: v === window.__sharedVideoNode,
        pagerName: document.getElementById('pagerName').textContent.trim()
      };
    });
    assert.ok(afterKeyCheck.stillOpen && afterKeyCheck.sameNode, `翻页模式下悬浮小窗异常: ${JSON.stringify(afterKeyCheck)}`);
    assert.notStrictEqual(afterKeyCheck.pagerName, beforeKeyName, `小窗开启时方向键未作用于翻页导航: ${beforeKeyName} -> ${afterKeyCheck.pagerName}`);
    await page.click('#miniPlayerCloseBtn');
    console.log('      PASS [8/11]: 视频小窗跨视图零中断复用、避让底栏与快捷键隔离正常', JSON.stringify({ miniCheck1, afterKeyCheck }));

    // 9. 验证浅色主题（默认高频）关键控件对比度 >= 4.0:1（防未定义 CSS 变量回落暗色兜底色）
    await page.click('#modeSwitch button[data-mode="viewer"]');
    await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
    await page.waitForTimeout(150);
    const lightContrast = await page.evaluate(() => {
      const parseRgba = (s) => {
        const m = s && s.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
        return m ? [+m[1], +m[2], +m[3], m[4] === undefined ? 1 : +m[4]] : null;
      };
      const blend = (fg, bg) => [0, 1, 2].map((i) => Math.round(fg[i] * fg[3] + bg[i] * (1 - fg[3])));
      const lum = ([r, g, b]) => {
        const f = (c) => { const x = c / 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); };
        return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
      };
      const effBg = (el) => {
        const stack = [];
        for (let cur = el; cur && cur.nodeType === 1; cur = cur.parentElement) {
          const c = parseRgba(getComputedStyle(cur).backgroundColor);
          if (c && c[3] > 0) stack.push(c);
        }
        let bg = [255, 255, 255];
        for (let i = stack.length - 1; i >= 0; i -= 1) bg = blend(stack[i], bg);
        return bg;
      };
      const ratioOf = (sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const bg = effBg(el);
        const fg = blend(parseRgba(getComputedStyle(el).color), bg);
        const l1 = lum(fg); const l2 = lum(bg);
        return +((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)).toFixed(2);
      };
      return {
        trackInactive: ratioOf('#trackSwitch button:not(.active)'),
        railIndex: ratioOf('.rail-item.active .rail-index')
      };
    });
    assert.ok(lightContrast.trackInactive >= 4.0, `浅色模式轨道切换未选中按钮对比度过低: ${JSON.stringify(lightContrast)}`);
    if (lightContrast.railIndex !== null) {
      assert.ok(lightContrast.railIndex >= 4.5, `浅色模式缩略图序号对比度过低: ${JSON.stringify(lightContrast)}`);
    }
    console.log('      PASS [9/11]: 浅色主题高频控件对比度正常', JSON.stringify(lightContrast));

    // 10. 验证菜单/工具抽屉打开时全局快捷键不穿透
    const nameBeforeMenu = await page.evaluate(() => document.getElementById('fileName').textContent.trim());
    await page.click('#toolsBtn');
    await page.waitForSelector('#toolsDrawer:not([hidden])', { timeout: 2000 });
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(160);
    const nameAfterKey = await page.evaluate(() => document.getElementById('fileName').textContent.trim());
    assert.strictEqual(nameAfterKey, nameBeforeMenu, `工具抽屉打开时 ArrowRight 穿透切图: ${nameBeforeMenu} -> ${nameAfterKey}`);
    await page.keyboard.press('Escape');
    await page.waitForSelector('#toolsDrawer[hidden]', { state: 'attached', timeout: 2000 });
    console.log('      PASS [10/11]: 浮层菜单快捷键防穿透与 Esc 关闭正常');

    // 11. 验证窄屏（800×600 与 480×360）标题栏零水平溢出且关闭按钮贴齐右边缘
    for (const vp of [{ width: 800, height: 600 }, { width: 480, height: 360 }]) {
      await page.setViewportSize(vp);
      await page.waitForTimeout(150);
      const narrowCheck = await page.evaluate(() => {
        const tb = document.getElementById('titlebar');
        const close = document.getElementById('winCloseBtn').getBoundingClientRect();
        return {
          w: window.innerWidth,
          tbScrollW: tb.scrollWidth,
          tbClientW: tb.clientWidth,
          closeRight: Math.round(close.right)
        };
      });
      assert.ok(narrowCheck.tbScrollW <= narrowCheck.tbClientW + 1, `窄屏 ${vp.width}px 标题栏水平溢出: ${JSON.stringify(narrowCheck)}`);
      assert.ok(narrowCheck.closeRight <= vp.width + 1, `窄屏 ${vp.width}px 关闭按钮被挤出视口: ${JSON.stringify(narrowCheck)}`);
    }
    console.log('      PASS [11/12]: 窄屏 800px / 480px 标题栏零溢出且三键贴齐右缘');

    // 12. 验证原生 libmpv + 独立悬浮小窗切换回主舞台（主舞台按钮 / 首页 / Feed / 浏览 / 图片轨均零重叠且自动 mpv_load 播放）
    const miniPage = await context.newPage();
    await miniPage.setViewportSize({ width: 1280, height: 800 });
    miniPage.on('pageerror', (err) => errors.push(`miniReturnPage: ${err.message}`));
    await miniPage.addInitScript(() => {
      const mFiles = [
        { path: 'C:/MiniTest/IMG_3473.mp4', url: '/__fixture__/demo-clip.mp4', name: 'IMG_3473.mp4', ext: 'mp4', kind: 'video', size: 5000000, mtimeMs: 1700000001000 },
        { path: 'C:/MiniTest/IMG_3487.mp4', url: '/__fixture__/demo-clip.mp4', name: 'IMG_3487.mp4', ext: 'mp4', kind: 'video', size: 5000000, mtimeMs: 1700000002000 },
        { path: 'C:/MiniTest/PIC_01.jpg', url: '/__fixture__/16x9-1.svg', name: 'PIC_01.jpg', ext: 'jpg', kind: 'image', size: 102400, mtimeMs: 1700000003000 }
      ];
      window.__miniCalls = [];
      window.__miniListeners = {};
      window.__TAURI__ = {
        core: {
          convertFileSrc: (p) => {
            const m = mFiles.find((f) => f.path === p);
            return m ? m.url : p;
          },
          invoke: async (cmd, args = {}) => {
            window.__miniCalls.push({ cmd, args });
            switch (cmd) {
              case 'app_initial':
                return { version: '3.0.0', platform: 'win32', isPackaged: true, isPortable: true, executable: 'C:/Liubai.exe', demoDir: 'C:/MiniTest', startupTarget: 'C:/MiniTest/IMG_3473.mp4', e2e: false };
              case 'app_resolve_path':
                return { kind: 'file', path: args.target, folder: 'C:/MiniTest', name: 'IMG_3473.mp4' };
              case 'library_scan_folder':
                return { files: mFiles, errors: [], dirsScanned: 1, truncated: false, canceled: false, folder: 'C:/MiniTest', tree: { path: 'C:/MiniTest', name: 'MiniTest', relPath: '', parentPath: null, directCount: mFiles.length, totalCount: mFiles.length, children: [] } };
              case 'fs_list_roots':
                return { quick: [{ name: '测试', path: 'C:/MiniTest', kind: 'pictures' }], drives: [{ name: 'C:', path: 'C:/', kind: 'drive' }] };
              case 'fs_browse_dir':
                return { folder: 'C:/MiniTest', parent: 'C:/', breadcrumbs: [{ name: 'C:', path: 'C:/' }], dirs: [], images: mFiles };
              case 'mpv_status':
                return { available: true, active: true, visible: true, paused: false, muted: false, volume: 1, playbackRate: 1, timePos: 3.4, duration: 12, videoWidth: 1080, videoHeight: 1920, hwdecCurrent: 'd3d11va', path: args.slot === 'mini' ? 'C:/MiniTest/IMG_3487.mp4' : 'C:/MiniTest/IMG_3473.mp4' };
              case 'mpv_load':
                return { available: true, active: true, visible: true, paused: false, muted: false, volume: 1, playbackRate: 1, timePos: args.startTime || 0, duration: 12, videoWidth: 1080, videoHeight: 1920, hwdecCurrent: 'd3d11va', path: args.filePath };
              case 'mpv_set_bounds':
              case 'mpv_hide':
              case 'mpv_set_property':
              case 'mpv_set_hdr_config':
              case 'mpv_set_scale_quality':
              case 'mpv_set_rtx_vsr':
              case 'mini_window_open':
                return true;
              case 'mini_window_close':
                setTimeout(() => (window.__miniListeners['mini:closed'] || []).forEach((fn) => fn({ payload: true })), 8);
                return true;
              case 'media_thumb':
                return { url: '/__fixture__/16x9-1.svg', cached: true };
              case 'media_meta':
                return { width: 1080, height: 1920, duration: 12 };
              case 'app_get_ui_zoom':
                return 1;
              default:
                return null;
            }
          }
        },
        event: {
          listen: async (name, cb) => {
            (window.__miniListeners[name] = window.__miniListeners[name] || []).push(cb);
            return () => {};
          }
        },
        window: {
          getCurrentWindow: () => ({ minimize: async () => {}, toggleMaximize: async () => {}, close: async () => {}, startDragging: async () => {} })
        }
      };
    });
    await miniPage.goto(url, { waitUntil: 'domcontentloaded' });
    await miniPage.waitForSelector('#viewerVideoStage:not([hidden])', { timeout: 5000 });
    await miniPage.waitForTimeout(200);

    // 12a. 弹小窗 -> 小窗滚轮切到 IMG_3487.mp4 -> 点主舞台「回到主舞台」必须关闭小窗 + 仅一次 mpv_load(IMG_3487.mp4) + 不暂停 + 无残余 <video>
    await miniPage.click('#vcMiniBtn');
    await miniPage.waitForTimeout(120);
    await miniPage.evaluate(() => (window.__miniListeners['mini:step'] || []).forEach((fn) => fn({ payload: 1 })));
    await miniPage.waitForTimeout(120);
    await miniPage.evaluate(() => { window.__miniCalls.length = 0; });
    await miniPage.click('#viewerVideoReturnBtn');
    await miniPage.waitForTimeout(220);
    const retMainBtn = await miniPage.evaluate(() => ({
      fileName: document.getElementById('fileName')?.textContent?.trim(),
      parkedHidden: Boolean(document.getElementById('viewerVideoParked')?.hidden),
      slotHtml: document.getElementById('viewerVideoSlot')?.innerHTML,
      loads: window.__miniCalls.filter((c) => c.cmd === 'mpv_load').map((c) => ({ p: c.args.filePath, t: c.args.startTime })),
      closedMini: window.__miniCalls.some((c) => c.cmd === 'mini_window_close'),
      pauses: window.__miniCalls.filter((c) => c.cmd === 'mpv_set_property' && c.args.name === 'pause' && c.args.value === true).length
    }));
    assert.strictEqual(retMainBtn.fileName, 'IMG_3487.mp4', `主舞台切回未同步小窗视频: ${JSON.stringify(retMainBtn)}`);
    assert.strictEqual(retMainBtn.closedMini, true, `主舞台切回未关闭独立悬浮小窗: ${JSON.stringify(retMainBtn)}`);
    assert.strictEqual(retMainBtn.loads.length, 1, `主舞台切回 mpv_load 次数异常: ${JSON.stringify(retMainBtn)}`);
    assert.ok(retMainBtn.loads[0].p.endsWith('IMG_3487.mp4') && retMainBtn.loads[0].t > 3, `主舞台切回进度或目标异常: ${JSON.stringify(retMainBtn)}`);
    assert.strictEqual(retMainBtn.pauses, 0, `主舞台切回后被迟到 mini:closed 错误暂停: ${JSON.stringify(retMainBtn)}`);
    assert.strictEqual(retMainBtn.slotHtml, '', `原生 libmpv 模式下舞台不应残留空 <video>: ${retMainBtn.slotHtml}`);

    // 12b. 从首页 welcome 收到 mini:return 必须隐藏首页且显示视频主舞台零重叠并调用 mpv_load
    await miniPage.click('#vcMiniBtn');
    await miniPage.waitForTimeout(100);
    await miniPage.click('#brandHomeBtn');
    await miniPage.waitForSelector('#welcome:not([hidden])', { timeout: 2000 });
    await miniPage.evaluate(() => {
      window.__miniCalls.length = 0;
      (window.__miniListeners['mini:return'] || []).forEach((fn) => fn({ payload: { filePath: 'C:/MiniTest/IMG_3487.mp4', currentTime: 4.5 } }));
    });
    await miniPage.waitForTimeout(220);
    const retFromHome = await miniPage.evaluate(() => ({
      welcomeHidden: Boolean(document.getElementById('welcome')?.hidden),
      wsHidden: Boolean(document.getElementById('workspace')?.hidden),
      noLib: document.body.classList.contains('no-library'),
      feedHidden: Boolean(document.getElementById('feed')?.hidden),
      browserHidden: Boolean(document.getElementById('browser')?.hidden),
      loads: window.__miniCalls.filter((c) => c.cmd === 'mpv_load').map((c) => c.args.filePath)
    }));
    assert.ok(retFromHome.welcomeHidden && !retFromHome.wsHidden && !retFromHome.noLib && retFromHome.feedHidden && retFromHome.browserHidden, `从首页切回主舞台视图状态重叠: ${JSON.stringify(retFromHome)}`);
    assert.strictEqual(retFromHome.loads.length, 1, `从首页切回主舞台未触发 mpv_load: ${JSON.stringify(retFromHome)}`);

    // 12c. 从图片轨收到 mini:return 必须切回视频轨并刷新左侧缩略图栏
    await miniPage.click('#vcMiniBtn');
    await miniPage.waitForTimeout(100);
    await miniPage.click('#trackSwitch button[data-track="image"]');
    await miniPage.waitForTimeout(180);
    await miniPage.evaluate(() => {
      window.__miniCalls.length = 0;
      (window.__miniListeners['mini:return'] || []).forEach((fn) => fn({ payload: { filePath: 'C:/MiniTest/IMG_3473.mp4', currentTime: 1.8 } }));
    });
    await miniPage.waitForTimeout(220);
    const retFromImage = await miniPage.evaluate(() => ({
      track: document.body.dataset.mediaTrack,
      imgBoxHidden: Boolean(document.getElementById('imageBox')?.hidden),
      railTitles: Array.from(document.querySelectorAll('#railWindow .rail-item')).map((el) => el.title),
      loads: window.__miniCalls.filter((c) => c.cmd === 'mpv_load').map((c) => c.args.filePath)
    }));
    assert.strictEqual(retFromImage.track, 'video', `从图片轨切回未切到视频轨: ${JSON.stringify(retFromImage)}`);
    assert.strictEqual(retFromImage.imgBoxHidden, true, `从图片轨切回未隐藏图片盒造成重叠: ${JSON.stringify(retFromImage)}`);
    assert.ok(retFromImage.railTitles.some((t) => t.endsWith('.mp4')), `从图片轨切回未刷新左侧视频缩略图栏: ${JSON.stringify(retFromImage)}`);
    assert.strictEqual(retFromImage.loads.length, 1, `从图片轨切回未触发 mpv_load: ${JSON.stringify(retFromImage)}`);

    await miniPage.close();
    console.log('      PASS [12/13]: 原生悬浮小窗切回主舞台（主舞台按钮/首页/图片轨）零重叠且无缝 mpv_load 续播');

    // 13. 原生 libmpv 视频 Feed 流防卡住、防乒乓、防残留图像（frameReady 门控 + mpv:wheel/click/dblclick + 视口 1:1 对齐）
    const feedPage = await context.newPage();
    await feedPage.setViewportSize({ width: 1280, height: 800 });
    feedPage.on('pageerror', (err) => errors.push(`feedPage pageerror: ${err.message}`));
    await feedPage.addInitScript(() => {
      window.__feedCalls = [];
      window.__feedListeners = {};
      window.__feedFrameReady = false;
      window.__feedLoadedPath = '';
      const videos = Array.from({ length: 10 }, (_, i) => {
        const name = `IMG_${3470 + i}.mp4`;
        return {
          path: `C:/FeedTest/${name}`,
          name,
          ext: '.mp4',
          kind: 'video',
          size: 2048000,
          mtimeMs: 1700000000000 + i * 1000,
          folder: 'C:/FeedTest',
          relFolder: '',
          url: `/__fixture__/clip-${i}.mp4`
        };
      });
      window.__TAURI__ = {
        core: {
          convertFileSrc: (p) => p,
          invoke: async (cmd, args = {}) => {
            window.__feedCalls.push({ cmd, args: JSON.parse(JSON.stringify(args || {})) });
            switch (cmd) {
              case 'app_initial':
                return { version: '3.0.0', startupTarget: 'C:/FeedTest/IMG_3475.mp4', portable: true, platform: 'win32', exePath: '' };
              case 'app_resolve_path':
                return { kind: 'file', path: args.target, folder: 'C:/FeedTest', name: 'IMG_3475.mp4' };
              case 'library_scan_folder':
                return { files: videos, folders: [], folderPath: 'C:/FeedTest', label: 'FeedTest', total: videos.length, truncated: false, recursive: false };
              case 'mpv_status':
                return {
                  available: true,
                  active: Boolean(window.__feedLoadedPath),
                  path: window.__feedLoadedPath || null,
                  paused: false,
                  muted: true,
                  volume: 0.85,
                  playbackRate: 1,
                  timePos: window.__feedFrameReady ? 0.12 : 0,
                  duration: 12,
                  videoWidth: 1080,
                  videoHeight: 1920,
                  rtxVsrEnabled: true,
                  rtxVsrActive: false,
                  rtxVsrScale: 1,
                  eofReached: false,
                  frameReady: Boolean(window.__feedFrameReady)
                };
              case 'mpv_load':
                window.__feedLoadedPath = args.filePath || '';
                window.__feedFrameReady = false;
                return {
                  available: true,
                  active: true,
                  path: window.__feedLoadedPath,
                  paused: false,
                  muted: Boolean(args.muted),
                  volume: 0.85,
                  playbackRate: 1,
                  timePos: 0,
                  duration: 12,
                  videoWidth: 1080,
                  videoHeight: 1920,
                  eofReached: false,
                  frameReady: false
                };
              case 'mpv_set_bounds':
              case 'mpv_hide':
              case 'mpv_set_property':
              case 'mpv_set_hdr_config':
              case 'mpv_set_scale_quality':
              case 'mpv_set_rtx_vsr':
                return true;
              case 'media_thumb':
                return { url: '/__fixture__/portrait-2.svg', cached: true };
              case 'media_meta':
                return { width: 1080, height: 1920, duration: 12 };
              case 'app_get_ui_zoom':
                return 1;
              default:
                return null;
            }
          }
        },
        event: {
          listen: async (name, cb) => {
            (window.__feedListeners[name] = window.__feedListeners[name] || []).push(cb);
            return () => {};
          }
        },
        window: {
          getCurrentWindow: () => ({ minimize: async () => {}, toggleMaximize: async () => {}, close: async () => {}, startDragging: async () => {} })
        }
      };
    });
    await feedPage.goto(url, { waitUntil: 'domcontentloaded' });
    await feedPage.waitForSelector('#viewerVideoStage:not([hidden])', { timeout: 5000 });
    await feedPage.waitForTimeout(180);

    // 13a. 从第 6 条视频 (IMG_3475.mp4) 切入 Feed：必须仅发 1 次 mpv_load(IMG_3475.mp4)，且 frameReady=false 期间严禁提前 mpv_set_bounds 显示旧帧
    await feedPage.evaluate(() => { window.__feedCalls.length = 0; });
    await feedPage.click('#modeBtnFeed');
    await feedPage.waitForTimeout(260);
    const enterCheck = await feedPage.evaluate(() => {
      const scroll = document.getElementById('feedScroll');
      const card = document.querySelector('#feedList .feed-card[data-index="5"]');
      const sRect = scroll.getBoundingClientRect();
      const cRect = card ? card.getBoundingClientRect() : null;
      return {
        loads: window.__feedCalls.filter((c) => c.cmd === 'mpv_load').map((c) => c.args.filePath),
        boundsShown: window.__feedCalls.filter((c) => c.cmd === 'mpv_set_bounds' && c.args.visible !== false).length,
        hasMpvVisibleClass: Boolean(card && card.classList.contains('is-mpv-visible')),
        heightDelta: cRect ? Math.abs(cRect.height - sRect.height) : 999
      };
    });
    assert.strictEqual(enterCheck.loads.length, 1, `进入视频 Feed 发生路过连加载: ${JSON.stringify(enterCheck)}`);
    assert.ok(enterCheck.loads[0].endsWith('IMG_3475.mp4'), `进入视频 Feed 目标错误: ${JSON.stringify(enterCheck)}`);
    assert.strictEqual(enterCheck.boundsShown, 0, `frameReady=false 期间不应提前显示 WS_POPUP 暴露旧帧: ${JSON.stringify(enterCheck)}`);
    assert.strictEqual(enterCheck.hasMpvVisibleClass, false, `frameReady=false 期间不应隐藏封面: ${JSON.stringify(enterCheck)}`);
    assert.ok(enterCheck.heightDelta <= 2, `视频 Feed 卡片高度与视口未 1:1 对齐 (误差=${enterCheck.heightDelta}px)`);

    // 13b. 后端确认 frameReady=true 后必须立即亮屏并隐藏底层封面 .fc-image
    await feedPage.evaluate(() => { window.__feedFrameReady = true; });
    await feedPage.waitForTimeout(120);
    const readyCheck = await feedPage.evaluate(() => {
      const card = document.querySelector('#feedList .feed-card[data-index="5"]');
      const img = card ? card.querySelector('.fc-image') : null;
      return {
        boundsShown: window.__feedCalls.filter((c) => c.cmd === 'mpv_set_bounds' && c.args.visible !== false).length,
        hasMpvVisibleClass: Boolean(card && card.classList.contains('is-mpv-visible')),
        imgOpacity: img ? window.getComputedStyle(img).opacity : null
      };
    });
    assert.ok(readyCheck.boundsShown >= 1 && readyCheck.hasMpvVisibleClass && readyCheck.imgOpacity === '0', `首帧就绪后未正确亮屏或未隐藏底层封面: ${JSON.stringify(readyCheck)}`);

    // 13c. 模拟鼠标停在原生视频画面上向下滚轮 (mpv:wheel)：必须立刻隐藏旧窗、零乒乓仅加载 IMG_3476.mp4 一次，且停稳+frameReady 后重新亮屏
    await feedPage.evaluate(() => {
      window.__feedCalls.length = 0;
      (window.__feedListeners['mpv:wheel'] || []).forEach((fn) => fn({ payload: { slot: 'main', delta: -120 } }));
    });
    await feedPage.waitForTimeout(140);
    const midScroll = await feedPage.evaluate(() => ({
      hides: window.__feedCalls.filter((c) => c.cmd === 'mpv_hide').length,
      loads: window.__feedCalls.filter((c) => c.cmd === 'mpv_load').map((c) => c.args.filePath),
      boundsShown: window.__feedCalls.filter((c) => c.cmd === 'mpv_set_bounds' && c.args.visible !== false).length,
      nowName: document.getElementById('feedNowName')?.textContent?.trim()
    }));
    assert.ok(midScroll.hides >= 1, `mpv:wheel 切卡未立即隐藏旧视频窗口: ${JSON.stringify(midScroll)}`);
    assert.strictEqual(midScroll.nowName, 'IMG_3476.mp4', `mpv:wheel 切卡未更新到下一视频: ${JSON.stringify(midScroll)}`);
    assert.strictEqual(midScroll.boundsShown, 0, `滚屏过渡及 frameReady=false 期间不应刷 set_bounds 产生残影: ${JSON.stringify(midScroll)}`);

    await feedPage.evaluate(() => { window.__feedFrameReady = true; });
    await feedPage.waitForTimeout(420);
    const settledCheck = await feedPage.evaluate(() => {
      const card6 = document.querySelector('#feedList .feed-card[data-index="6"]');
      const card5 = document.querySelector('#feedList .feed-card[data-index="5"]');
      return {
        loads: window.__feedCalls.filter((c) => c.cmd === 'mpv_load').map((c) => c.args.filePath),
        boundsShown: window.__feedCalls.filter((c) => c.cmd === 'mpv_set_bounds' && c.args.visible !== false).length,
        card6Visible: Boolean(card6 && card6.classList.contains('is-mpv-visible')),
        card5Visible: Boolean(card5 && card5.classList.contains('is-mpv-visible')),
        nowName: document.getElementById('feedNowName')?.textContent?.trim()
      };
    });
    assert.deepStrictEqual(settledCheck.loads, ['C:/FeedTest/IMG_3476.mp4'], `切下一视频出现回弹乒乓加载: ${JSON.stringify(settledCheck)}`);
    assert.ok(settledCheck.boundsShown >= 1 && settledCheck.card6Visible && !settledCheck.card5Visible && settledCheck.nowName === 'IMG_3476.mp4', `切卡停稳后未正确切换并亮屏: ${JSON.stringify(settledCheck)}`);

    // 13d. 原生画面单击暂停 (mpv:click) 与双击进单视频 (mpv:dblclick)
    await feedPage.evaluate(() => {
      window.__feedCalls.length = 0;
      (window.__feedListeners['mpv:click'] || []).forEach((fn) => fn({ payload: { slot: 'main' } }));
    });
    await feedPage.waitForTimeout(260);
    const clickCheck = await feedPage.evaluate(() => ({
      pauses: window.__feedCalls.filter((c) => c.cmd === 'mpv_set_property' && c.args.name === 'pause').map((c) => c.args.value)
    }));
    assert.deepStrictEqual(clickCheck.pauses, [true], `原生画面单击未切换暂停: ${JSON.stringify(clickCheck)}`);

    await feedPage.evaluate(() => {
      (window.__feedListeners['mpv:dblclick'] || []).forEach((fn) => fn({ payload: { slot: 'main' } }));
    });
    await feedPage.waitForTimeout(200);
    const dblCheck = await feedPage.evaluate(() => ({
      feedHidden: Boolean(document.getElementById('feed')?.hidden),
      modeViewer: document.body.classList.contains('mode-viewer')
    }));
    assert.ok(dblCheck.feedHidden && dblCheck.modeViewer, `原生画面双击未切回单视频舞台: ${JSON.stringify(dblCheck)}`);

    await feedPage.close();
    console.log('      PASS [13/14]: 原生视频 Feed 防卡住/防乒乓/首帧门控防残留与 mpv:wheel/click/dblclick 正常');

    // 14. V4.0 红点美学与全能交互门禁：左控件零碰撞 + 命令面板 Ctrl+K + RGB 直方图 + 缩放锁定/垂直翻转 OSD
    await page.setViewportSize({ width: 1120, height: 760 });
    await page.click('#trackSwitch button[data-track="image"]');
    await page.waitForTimeout(160);
    await page.click('#modeSwitch button[data-mode="viewer"]');
    await page.waitForTimeout(200);
    const v4Check = await page.evaluate(() => {
      const handle = document.getElementById('railHandle');
      const prevBtn = document.getElementById('stagePrevBtn');
      const vtLeft = document.querySelector('.vt-left');
      const hr = handle && !handle.hidden ? handle.getBoundingClientRect() : null;
      const pr = prevBtn ? prevBtn.getBoundingClientRect() : null;
      const vr = vtLeft ? vtLeft.getBoundingClientRect() : null;
      const hit = (a, b) => Boolean(
        a && b && a.width > 0 && a.height > 0 && b.width > 0 && b.height > 0
        && !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom)
      );
      return {
        overlap: hit(hr, pr) || hit(hr, vr),
        handleRect: hr ? { top: Math.round(hr.top), bottom: Math.round(hr.bottom), right: Math.round(hr.right) } : null,
        vtLeftBottom: vr ? Math.round(vr.bottom) : null,
        prevRect: pr ? { top: Math.round(pr.top), bottom: Math.round(pr.bottom), left: Math.round(pr.left) } : null
      };
    });
    assert.strictEqual(v4Check.overlap, false, `左侧缩略图手柄与文件名栏或上一张按钮重叠: ${JSON.stringify(v4Check)}`);

    // 测试垂直翻转 V + 缩放锁定 K + OSD 浮层
    await page.keyboard.press('v');
    await page.waitForTimeout(80);
    await page.keyboard.press('k');
    await page.waitForTimeout(80);
    const osdCheck = await page.evaluate(() => {
      const osd = document.querySelector('.liubai-osd');
      const box = document.getElementById('imageBox');
      return {
        osdVisible: Boolean(osd && !osd.hidden && osd.textContent.includes('缩放锁定')),
        hasFlipY: Boolean(box && box.style.transform.includes('scale(1, -1)'))
      };
    });
    assert.ok(osdCheck.osdVisible && osdCheck.hasFlipY, `垂直翻转或 OSD 提示异常: ${JSON.stringify(osdCheck)}`);
    await page.keyboard.press('k');
    await page.keyboard.press('v');

    // 测试信息面板 RGB 直方图 Canvas
    await page.keyboard.press('i');
    await page.waitForTimeout(160);
    const histPresent = await page.evaluate(() => Boolean(document.querySelector('.info-histogram-canvas')));
    assert.strictEqual(histPresent, true, '信息面板未渲染 RGB/亮度直方图 Canvas');
    await page.keyboard.press('i');

    // 测试命令面板 Ctrl+K 打开、搜索与 Esc 秒关
    await page.keyboard.press('Control+k');
    await page.waitForTimeout(120);
    const cmdOpen = await page.evaluate(() => {
      const layer = document.querySelector('.cmd-palette-layer');
      const count = document.querySelectorAll('.cmd-palette-item').length;
      return { open: Boolean(layer && !layer.hidden), count };
    });
    assert.ok(cmdOpen.open && cmdOpen.count >= 8, `命令面板未正常打开: ${JSON.stringify(cmdOpen)}`);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(80);
    const cmdClosed = await page.evaluate(() => {
      const layer = document.querySelector('.cmd-palette-layer');
      return Boolean(!layer || layer.hidden);
    });
    assert.strictEqual(cmdClosed, true, 'Esc 未关闭命令面板');

    // 测试空态切换 showEmpty()（无匹配搜索 / 纯视频目录切照片轨时严禁抛异常或弹出 #fatalHint）
    await page.click('#searchBtn');
    await page.waitForSelector('#searchInput', { timeout: 2000 });
    await page.fill('#searchInput', '___no_such_media_probe___');
    await page.waitForTimeout(260);
    const emptyCheck = await page.evaluate(() => ({
      emptyVisible: Boolean(document.getElementById('stageEmpty') && !document.getElementById('stageEmpty').hidden),
      fatalShown: Boolean(document.getElementById('fatalHint')),
      countText: (document.getElementById('viewerCount')?.textContent || '').trim()
    }));
    assert.ok(emptyCheck.emptyVisible && !emptyCheck.fatalShown && /^00?\s*\/\s*00?$/.test(emptyCheck.countText), `空态 showEmpty 异常: ${JSON.stringify(emptyCheck)}`);
    await page.click('#emptyClearSearchBtn');
    await page.waitForTimeout(220);
    const recoveredCheck = await page.evaluate(() => ({
      emptyHidden: Boolean(document.getElementById('stageEmpty')?.hidden),
      fatalShown: Boolean(document.getElementById('fatalHint'))
    }));
    assert.ok(recoveredCheck.emptyHidden && !recoveredCheck.fatalShown, `从空态恢复失败: ${JSON.stringify(recoveredCheck)}`);

    console.log('      PASS [14/14]: 左控件零碰撞、OSD、垂直翻转/缩放锁定、RGB 直方图、Ctrl+K 命令面板与空态 showEmpty 全部正常', JSON.stringify(v4Check));

    // 15. 多视频窗口态 + 全屏视频暗房专项门禁：通用浮层零几何碰撞 + 浅色全屏暗房高对比度 + 左右箭头零裁切 + 单底栏 + 左侧零白边
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.click('#trackSwitch button[data-track="video"]');
    await page.waitForTimeout(180);
    await page.click('#modeSwitch button[data-mode="viewer"]');
    await page.waitForTimeout(180);
    await page.evaluate(() => {
      document.documentElement.dataset.theme = 'light';
      document.body.classList.remove('fullscreen');
    });
    await page.waitForTimeout(160);
    const windowedVideoCheck = await page.evaluate(() => {
      const findOverlaps = (selectors) => {
        const items = [];
        for (const sel of selectors) {
          for (const el of document.querySelectorAll(sel)) {
            const st = getComputedStyle(el);
            if (el.hidden || st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) < 0.05) continue;
            const r = el.getBoundingClientRect();
            if (r.width < 2 || r.height < 2) continue;
            items.push({ label: el.id ? `#${el.id}` : sel, r });
          }
        }
        const pairs = [];
        for (let i = 0; i < items.length; i += 1) {
          for (let j = i + 1; j < items.length; j += 1) {
            const a = items[i].r;
            const b = items[j].r;
            const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
            const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
            if (ox > 1 && oy > 1) pairs.push(`${items[i].label} × ${items[j].label}`);
          }
        }
        return pairs;
      };
      const bottomBar = document.querySelector('.viewer-bottombar');
      const dockTrack = document.getElementById('dockTrack');
      return {
        bottomBarHidden: Boolean(!bottomBar || getComputedStyle(bottomBar).display === 'none'),
        dockTrackHidden: Boolean(!dockTrack || dockTrack.hidden),
        overlaps: findOverlaps(['.viewer-bottombar', '#viewerVideoControls', '#immersiveBar', '.stage-nav', '#railHandle', '#pagerHud'])
      };
    });
    assert.strictEqual(windowedVideoCheck.bottomBarHidden, true, `多视频窗口模式下多余底栏未隐藏: ${JSON.stringify(windowedVideoCheck)}`);
    assert.strictEqual(windowedVideoCheck.dockTrackHidden, true, `多视频窗口模式下 #dockTrack 未隐藏: ${JSON.stringify(windowedVideoCheck)}`);
    assert.deepStrictEqual(windowedVideoCheck.overlaps, [], `多视频窗口模式存在可见浮层几何重叠: ${JSON.stringify(windowedVideoCheck)}`);

    await page.evaluate(() => {
      document.documentElement.dataset.theme = 'light';
      document.body.classList.add('fullscreen');
    });
    await page.waitForTimeout(160);
    const fsVideoCheck = await page.evaluate(() => {
      const parseRgba = (s) => {
        const m = s && s.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
        return m ? [+m[1], +m[2], +m[3], m[4] === undefined ? 1 : +m[4]] : null;
      };
      const blend = (fg, bg) => [0, 1, 2].map((i) => Math.round(fg[i] * fg[3] + bg[i] * (1 - fg[3])));
      const lum = ([r, g, b]) => {
        const f = (c) => { const x = c / 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); };
        return 0.2126 * f(r) + 0.7152 * f(g) + 0.722 * 0 + 0.0722 * f(b);
      };
      const effBg = (el) => {
        const stack = [];
        for (let cur = el; cur && cur.nodeType === 1; cur = cur.parentElement) {
          const c = parseRgba(getComputedStyle(cur).backgroundColor);
          if (c && c[3] > 0) stack.push(c);
        }
        let bg = [5, 5, 6];
        for (let i = stack.length - 1; i >= 0; i -= 1) bg = blend(stack[i], bg);
        return bg;
      };
      const ratioOf = (el) => {
        if (!el) return null;
        const bg = effBg(el);
        const fg = blend(parseRgba(getComputedStyle(el).color), bg);
        const l1 = lum(fg); const l2 = lum(bg);
        return +((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)).toFixed(2);
      };
      const rtx = document.getElementById('vcRtxBtn');
      const res = document.getElementById('vcResBadge');
      if (res) { res.hidden = false; res.textContent = '1080×1920 · 软解'; }
      const prevEl = document.getElementById('stagePrevBtn');
      const nextEl = document.getElementById('stageNextBtn');
      const prevWasHidden = prevEl ? prevEl.hidden : true;
      const nextWasHidden = nextEl ? nextEl.hidden : true;
      if (prevEl) prevEl.hidden = false;
      if (nextEl) nextEl.hidden = false;
      const slot = document.getElementById('viewerVideoSlot')?.getBoundingClientRect();
      const prev = prevEl?.getBoundingClientRect();
      const next = nextEl?.getBoundingClientRect();
      if (prevEl) prevEl.hidden = prevWasHidden;
      if (nextEl) nextEl.hidden = nextWasHidden;
      const bottomBar = document.querySelector('.viewer-bottombar');
      const rail = document.getElementById('rail');
      const railStyle = rail ? getComputedStyle(rail) : null;
      const immActive = document.querySelector('#immersiveModes button.active');
      const immAfter = immActive ? getComputedStyle(immActive, '::after').content : 'none';
      const immPager = document.querySelector('#immersiveModes button[data-mode="pager"]');
      const immViewer = document.querySelector('#immersiveModes button[data-mode="viewer"]');
      const railLabel = (document.querySelector('#railHandle span')?.textContent || '').trim();
      const prevTitle = prevEl ? prevEl.title : '';
      const fitBtnHidden = Boolean(getComputedStyle(document.getElementById('fitBtn')).display === 'none');
      const slideBtnHidden = Boolean(getComputedStyle(document.getElementById('slideshowBtn')).display === 'none');
      return {
        rtxRatio: ratioOf(rtx),
        resRatio: ratioOf(res),
        prevCleared: Boolean(slot && prev && prev.width > 0 && slot.left >= prev.right + 6),
        nextCleared: Boolean(slot && next && next.width > 0 && slot.right <= next.left - 6),
        bottomBarHidden: Boolean(!bottomBar || getComputedStyle(bottomBar).display === 'none'),
        railHidden: Boolean(railStyle && railStyle.visibility === 'hidden'),
        immAfterNone: immAfter === 'none' || immAfter === '',
        immPagerHidden: Boolean(immPager && immPager.hidden),
        immViewerText: immViewer ? immViewer.textContent.trim() : '',
        railLabel,
        prevTitle,
        imageToolsHiddenInVideo: fitBtnHidden && slideBtnHidden
      };
    });
    assert.ok(fsVideoCheck.rtxRatio >= 4.5, `浅色全屏暗房 RTX 按钮对比度不足: ${JSON.stringify(fsVideoCheck)}`);
    assert.ok(fsVideoCheck.resRatio >= 4.5, `浅色全屏暗房分辨率徽章对比度不足: ${JSON.stringify(fsVideoCheck)}`);
    assert.ok(fsVideoCheck.prevCleared && fsVideoCheck.nextCleared, `视频槽位与左右切图按钮重叠: ${JSON.stringify(fsVideoCheck)}`);
    assert.strictEqual(fsVideoCheck.bottomBarHidden, true, `视频模式下多余底栏未隐藏: ${JSON.stringify(fsVideoCheck)}`);
    assert.strictEqual(fsVideoCheck.railHidden, true, `全屏未展开的缩略图轨未完全隐藏（易漏白边）: ${JSON.stringify(fsVideoCheck)}`);
    assert.strictEqual(fsVideoCheck.immAfterNone, true, `全屏导航激活按钮残留伪元素下划线: ${JSON.stringify(fsVideoCheck)}`);
    assert.strictEqual(fsVideoCheck.immPagerHidden, true, `视频轨全屏导航未隐藏无用的翻页按钮: ${JSON.stringify(fsVideoCheck)}`);
    assert.strictEqual(fsVideoCheck.immViewerText, '单视频', `视频轨全屏导航未切换为单视频文案: ${JSON.stringify(fsVideoCheck)}`);
    assert.strictEqual(fsVideoCheck.railLabel, '播放列表', `视频轨左侧拉耳未切换为播放列表: ${JSON.stringify(fsVideoCheck)}`);
    assert.ok(fsVideoCheck.prevTitle.includes('视频'), `视频轨左右切换按钮仍残留图片提示: ${JSON.stringify(fsVideoCheck)}`);
    assert.strictEqual(fsVideoCheck.imageToolsHiddenInVideo, true, `视频轨工具抽屉未隐藏纯图片按钮: ${JSON.stringify(fsVideoCheck)}`);
    await page.evaluate(() => { document.body.classList.remove('fullscreen'); });
    console.log('      PASS [15/15]: 浅色全屏暗房视频高对比度、左右箭头零裁切、单底栏、零白边、播放列表与视频轨无用控件清理全部正常', JSON.stringify(fsVideoCheck));

    // 16. 视频画框放大 + 悬浮小窗无黑边比例自适应端到端门禁
    await page.click('#vcBoxZoomBtn');
    await page.waitForSelector('#videoBoxZoomOverlay:not([hidden])', { timeout: 2000 });
    const overlayBox = await page.locator('#viewerVideoSlot').boundingBox();
    assert.ok(overlayBox && overlayBox.width > 100 && overlayBox.height > 100, '画框放大视频区域尺寸异常');
    await page.mouse.move(overlayBox.x + overlayBox.width * 0.25, overlayBox.y + overlayBox.height * 0.25);
    await page.mouse.down();
    await page.mouse.move(overlayBox.x + overlayBox.width * 0.75, overlayBox.y + overlayBox.height * 0.75, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(160);
    const boxZoomed = await page.evaluate(() => {
      const resetBtn = document.getElementById('vcZoomResetBtn');
      const v = document.querySelector('#viewerVideoSlot #sharedVideoEl');
      return {
        resetVisible: Boolean(resetBtn && !resetBtn.hidden),
        resetText: resetBtn ? resetBtn.textContent.trim() : '',
        videoTransform: v ? v.style.transform : ''
      };
    });
    assert.ok(boxZoomed.resetVisible && /2\.0x/.test(boxZoomed.resetText) && boxZoomed.videoTransform.includes('scale('), `视频画框放大未生效: ${JSON.stringify(boxZoomed)}`);
    await page.keyboard.press('0');
    await page.waitForTimeout(120);
    const boxReset = await page.evaluate(() => {
      const resetBtn = document.getElementById('vcZoomResetBtn');
      const v = document.querySelector('#viewerVideoSlot #sharedVideoEl');
      return { resetHidden: Boolean(!resetBtn || resetBtn.hidden), transform: v ? v.style.transform : '' };
    });
    assert.ok(boxReset.resetHidden && boxReset.transform === '', `视频缩放按 0 未复位: ${JSON.stringify(boxReset)}`);

    // 验证独立悬浮小窗无黑边模式：竖屏 9:16 自动贴合窗口比例 + 沉浸态 0px 黑边满铺 + 关闭后避让控制条
    const miniWinPage = await context.newPage();
    await miniWinPage.setViewportSize({ width: 420, height: 260 });
    miniWinPage.on('pageerror', (err) => errors.push(`miniWinBorderless: ${err.message}`));
    await miniWinPage.addInitScript(() => {
      window.__mwCalls = [];
      window.__mwListeners = {};
      window.__TAURI__ = {
        core: {
          convertFileSrc: (p) => p,
          invoke: async (cmd, args = {}) => {
            window.__mwCalls.push({ cmd, args });
            if (cmd === 'mini_window_get_state') {
              return { filePath: 'C:/Test/portrait.mp4', streamPath: 'C:/Test/portrait.mp4', name: 'portrait.mp4', currentTime: 1, paused: false, muted: false, volume: 0.8, playbackRate: 1, theme: 'dark', rtxVsr: true };
            }
            if (cmd === 'mpv_status' || cmd === 'mpv_load') {
              return { available: true, active: true, visible: true, path: 'C:/Test/portrait.mp4', paused: false, muted: false, volume: 0.8, playbackRate: 1, timePos: 1.5, duration: 20, videoWidth: 1920, videoHeight: 1080, displayWidth: 1080, displayHeight: 1920, videoZoomScale: 1, boxZoomMode: false, hwdecCurrent: 'd3d11va', rtxVsrEnabled: true, rtxVsrActive: false, rtxVsrScale: 1, rtxVsrStatusText: '就绪', eofReached: false, frameReady: true };
            }
            if (cmd === 'mini_window_set_size') {
              return [args.width, args.height];
            }
            return true;
          }
        },
        event: {
          listen: async (name, cb) => {
            if (!window.__mwListeners[name]) window.__mwListeners[name] = [];
            window.__mwListeners[name].push(cb);
            return () => {};
          }
        },
        window: { getCurrentWindow: () => ({ startDragging: async () => {} }) }
      };
    });
    await miniWinPage.goto(`${url}/mini-window.html`, { waitUntil: 'domcontentloaded' });
    await miniWinPage.waitForTimeout(450);
    const mwCheck1 = await miniWinPage.evaluate(() => {
      const resizeCalls = window.__mwCalls.filter((c) => c.cmd === 'mini_window_set_size');
      const boundsCalls = window.__mwCalls.filter((c) => c.cmd === 'mpv_set_bounds');
      const lastSize = resizeCalls[resizeCalls.length - 1]?.args || null;
      const lastBounds = boundsCalls[boundsCalls.length - 1]?.args || null;
      return {
        ratio: lastSize ? +(lastSize.width / lastSize.height).toFixed(4) : 0,
        lastSize,
        lastBounds,
        fitActive: document.getElementById('miniWinFitBtn')?.classList.contains('is-active')
      };
    });
    assert.ok(mwCheck1.fitActive && mwCheck1.lastSize && Math.abs(mwCheck1.ratio - (9 / 16)) < 0.025, `小窗无黑边未按 9:16 竖屏比例贴合: ${JSON.stringify(mwCheck1)}`);
    assert.ok(mwCheck1.lastBounds && mwCheck1.lastBounds.y === 0 && mwCheck1.lastBounds.height === 260, `小窗无黑边沉浸态未满铺 0 黑边: ${JSON.stringify(mwCheck1)}`);

    // 切换关闭无黑边模式后，验证 mpv_set_bounds 恢复避让顶部/底部控制条
    await miniWinPage.click('#miniWinFitBtn');
    await miniWinPage.waitForTimeout(160);
    const mwCheck2 = await miniWinPage.evaluate(() => {
      const boundsCalls = window.__mwCalls.filter((c) => c.cmd === 'mpv_set_bounds');
      return boundsCalls[boundsCalls.length - 1]?.args || null;
    });
    assert.ok(mwCheck2 && mwCheck2.y > 0 && mwCheck2.height < 260, `关闭无黑边后未恢复避让控制条: ${JSON.stringify(mwCheck2)}`);
    await miniWinPage.close();
    console.log('      PASS [16/17]: 视频画框局部放大/按0复位 + 悬浮小窗无黑边比例贴合(9:16)与0黑边满铺全部正常', JSON.stringify({ boxZoomed, ratio: mwCheck1.ratio, immersiveBounds: mwCheck1.lastBounds }));

    // 17. 全维度状态矩阵 + 通用视觉不变量巡检（2 主题 × 8 视图/窗口组合 = 16 态：零碰撞 + 零溢出 + 最低对比度 + 轨道互斥）
    const matrixSummary = await runStateMatrixAudit(page);
    console.log(`      PASS [17/17]: 状态矩阵通用视觉不变量巡检全部通过 (${matrixSummary.checked} 个组合态零碰撞/零溢出/对比度达标/轨道互斥)`);

    // 18. 设置抽屉排版防挤压 + RTX 触发分辨率档位切换与持久化 + U.fileName 兜底
    await page.setViewportSize({ width: 1280, height: 840 });
    await page.click('#titleMenuBtn');
    await page.waitForSelector('#titleMenu:not([hidden])', { timeout: 2000 });
    await page.click('#settingsBtn');
    await page.waitForSelector('#settingsModal:not([hidden])', { timeout: 2000 });
    const settingsLayout = await page.evaluate(() => {
      const modal = document.querySelector('#settingsModal .modal');
      const mRect = modal.getBoundingClientRect();
      const copies = [...document.querySelectorAll('#settingsModal .setting-copy')]
        .map((el) => Math.round(el.getBoundingClientRect().width));
      const minCopyWidth = copies.length ? Math.min(...copies) : 0;
      const compacts = [...document.querySelectorAll('#settingsModal .theme-options-compact')]
        .map((el) => Math.round(el.getBoundingClientRect().right - mRect.right));
      const maxOverflow = compacts.length ? Math.max(...compacts) : 0;
      return { minCopyWidth, maxOverflow, hasFileName: typeof window.HV?.utils?.fileName === 'function' };
    });
    assert.ok(settingsLayout.minCopyWidth >= 140, `设置抽屉文案被挤压过窄: ${JSON.stringify(settingsLayout)}`);
    assert.ok(settingsLayout.maxOverflow <= 0, `设置抽屉分段按钮向右溢出: ${JSON.stringify(settingsLayout)}`);
    assert.strictEqual(settingsLayout.hasFileName, true, 'LiubaiUtils.fileName 别名缺失');
    await page.click('[data-rtx-threshold="1440"]');
    await page.waitForTimeout(80);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#settingsModal', { state: 'attached', timeout: 3000 });
    const rtxSaved = await page.evaluate(() => {
      const btn = document.querySelector('[data-rtx-threshold="1440"]');
      const raw = JSON.parse(localStorage.getItem('liubai.settings.v1') || '{}');
      return { active: btn?.classList.contains('is-active'), pressed: btn?.getAttribute('aria-pressed'), saved: raw.rtxThreshold };
    });
    assert.ok(rtxSaved.active && rtxSaved.pressed === 'true' && rtxSaved.saved === '1440', `RTX 档位未持久化: ${JSON.stringify(rtxSaved)}`);
    console.log('      PASS [18/18]: 设置抽屉排版零挤压/零溢出、RTX 触发分辨率档位持久化与 U.fileName 兜底正常', JSON.stringify({ settingsLayout, rtxSaved }));

    assert.deepStrictEqual(errors, [], `页面存在未捕获 JS 异常: ${errors.join('; ')}`);
  } finally {
    await browser.close();
    server.close();
  }
}

(async () => {
  const staticOnly = process.argv.includes('--static');
  runStaticGate();
  if (!staticOnly) {
    await runPlaywrightGate();
  }
  console.log('\n[ui-gate] 全部门禁检查通过');
})().catch((err) => {
  console.error('\n[ui-gate] 门禁未通过:', err.message);
  process.exit(1);
});
