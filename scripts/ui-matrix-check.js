'use strict';

/**
 * 留白 Liubai — 状态矩阵 + 通用视觉不变量巡检器
 *
 * 自动遍历 [深色/浅色] × [图片单图/翻页/Feed + 视频单视频/Feed] × [普通窗口/窄屏/全屏]，
 * 在每个组合态下执行通用视觉不变量检查（无需人肉逐对猜测控件碰撞）：
 *   1. 可见悬浮 HUD 两两零几何碰撞
 *   2. 关键控件零视口溢出/裁切
 *   3. 可见核心文本/徽章最低 WCAG 对比度
 *   4. 视频/图片轨道底栏互斥不变量
 */

const assert = require('node:assert');

const MATRIX_CASES = [
  { name: 'image-viewer-window', track: 'image', mode: 'viewer', width: 1280, height: 800, fullscreen: false },
  { name: 'image-viewer-fullscreen', track: 'image', mode: 'viewer', width: 1280, height: 800, fullscreen: true },
  { name: 'image-viewer-narrow', track: 'image', mode: 'viewer', width: 780, height: 720, fullscreen: false },
  { name: 'image-pager-window', track: 'image', mode: 'pager', width: 1280, height: 800, fullscreen: false },
  { name: 'image-feed-window', track: 'image', mode: 'feed', width: 1280, height: 800, fullscreen: false },
  { name: 'video-viewer-window', track: 'video', mode: 'viewer', width: 1280, height: 800, fullscreen: false },
  { name: 'video-viewer-fullscreen', track: 'video', mode: 'viewer', width: 1280, height: 800, fullscreen: true },
  { name: 'video-feed-window', track: 'video', mode: 'feed', width: 1280, height: 800, fullscreen: false }
];

const HUD_SELECTORS = [
  '#titlebar',
  '.viewer-bottombar',
  '#viewerVideoControls',
  '#immersiveBar',
  '.stage-nav',
  '#railHandle',
  '#pagerHud',
  '.pager-heading',
  '.vt-left',
  '.vt-right',
  '.feed-hud'
];

const CONTRAST_TARGETS = [
  { sel: '#vcRtxBtn', min: 4.5 },
  { sel: '#vcResBadge', min: 4.5 },
  { sel: '#vcTime', min: 4.5 },
  { sel: '#immersiveModes button.active', min: 4.5 },
  { sel: '#railHandle span', min: 4.0 },
  { sel: '#pagerCount', min: 4.5 }
];

async function inspectCurrentState(page, spec) {
  return page.evaluate(({ hudSelectors, contrastTargets, spec: s }) => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const isVisible = (el) => {
      if (!el || el.hidden) return false;
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) < 0.08) return false;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) return false;
      // 跳过已被动画移出视口外的隐藏抽屉（如 transform: translateX(-100%)）
      if (r.right <= 0 || r.left >= vw || r.bottom <= 0 || r.top >= vh) return false;
      return true;
    };

    const items = [];
    for (const sel of hudSelectors) {
      for (const el of document.querySelectorAll(sel)) {
        if (!isVisible(el)) continue;
        const r = el.getBoundingClientRect();
        items.push({ el, label: el.id ? `#${el.id}` : sel, r });
      }
    }

    // 1. 通用可见浮层两两零碰撞（排除父子包含关系）
    const overlaps = [];
    for (let i = 0; i < items.length; i += 1) {
      for (let j = i + 1; j < items.length; j += 1) {
        if (items[i].el.contains(items[j].el) || items[j].el.contains(items[i].el)) continue;
        const a = items[i].r;
        const b = items[j].r;
        const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (ox > 2 && oy > 2) {
          overlaps.push(`${items[i].label} × ${items[j].label} (${Math.round(ox)}x${Math.round(oy)})`);
        }
      }
    }

    // 2. 关键悬浮控件零视口溢出
    const overflows = [];
    for (const item of items) {
      const r = item.r;
      if (r.left < -1.5 || r.top < -1.5 || r.right > vw + 1.5 || r.bottom > vh + 1.5) {
        overflows.push(`${item.label}(${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.right)},${Math.round(r.bottom)} vs ${vw}x${vh})`);
      }
    }

    // 3. 可见核心文本/徽章对比度
    const parseRgba = (str) => {
      const m = str && str.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
      return m ? [+m[1], +m[2], +m[3], m[4] === undefined ? 1 : +m[4]] : null;
    };
    const blend = (fg, bg) => [0, 1, 2].map((i) => Math.round(fg[i] * fg[3] + bg[i] * (1 - fg[3])));
    const lum = ([r, g, b]) => {
      const f = (c) => {
        const x = c / 255;
        return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
      };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const baseBg = (document.documentElement.dataset.theme === 'light' && !document.body.classList.contains('fullscreen'))
      ? [247, 248, 250]
      : [11, 12, 16];
    const effBg = (el) => {
      const stack = [];
      for (let cur = el; cur && cur.nodeType === 1; cur = cur.parentElement) {
        const c = parseRgba(getComputedStyle(cur).backgroundColor);
        if (c && c[3] > 0) stack.push(c);
      }
      let bg = baseBg;
      for (let i = stack.length - 1; i >= 0; i -= 1) bg = blend(stack[i], bg);
      return bg;
    };

    const lowContrast = [];
    for (const target of contrastTargets) {
      const el = document.querySelector(target.sel);
      if (!isVisible(el) || !(el.textContent || '').trim()) continue;
      const bg = effBg(el);
      const fgRaw = parseRgba(getComputedStyle(el).color);
      if (!fgRaw) continue;
      const fg = blend(fgRaw, bg);
      const l1 = lum(fg);
      const l2 = lum(bg);
      const ratio = +((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)).toFixed(2);
      if (ratio < target.min) {
        lowContrast.push(`${target.sel}=${ratio} (<${target.min})`);
      }
    }

    // 4. 轨道与底栏互斥不变量
    const mutexViolations = [];
    const bottomBarVis = isVisible(document.querySelector('.viewer-bottombar'));
    const videoControlsVis = isVisible(document.getElementById('viewerVideoControls'));
    if (s.track === 'video' && s.mode === 'viewer') {
      if (bottomBarVis) mutexViolations.push('video-viewer 态下 .viewer-bottombar 仍可见');
      if (!videoControlsVis) mutexViolations.push('video-viewer 态下 #viewerVideoControls 不可见');
    }
    if (s.track === 'image' && s.mode === 'viewer') {
      if (videoControlsVis) mutexViolations.push('image-viewer 态下 #viewerVideoControls 仍可见');
    }

    return { overlaps, overflows, lowContrast, mutexViolations };
  }, { hudSelectors: HUD_SELECTORS, contrastTargets: CONTRAST_TARGETS, spec });
}

async function runStateMatrixAudit(page) {
  const failures = [];
  let checked = 0;

  for (const theme of ['dark', 'light']) {
    for (const c of MATRIX_CASES) {
      await page.setViewportSize({ width: c.width, height: c.height });
      await page.evaluate((t) => {
        document.documentElement.dataset.theme = t;
        document.body.classList.remove('fullscreen', 'is-idle');
      }, theme);
      await page.click(`#trackSwitch button[data-track="${c.track}"]`);
      await page.waitForTimeout(100);
      await page.click(`#modeSwitch button[data-mode="${c.mode}"]`);
      await page.waitForTimeout(130);

      if (c.fullscreen) {
        await page.evaluate(() => {
          document.body.classList.add('fullscreen');
          document.body.classList.remove('is-idle');
        });
        await page.waitForTimeout(100);
      }

      const res = await inspectCurrentState(page, c);
      checked += 1;
      const key = `${theme}/${c.name}`;
      if (res.overlaps.length || res.overflows.length || res.lowContrast.length || res.mutexViolations.length) {
        failures.push({ state: key, ...res });
      }
    }
  }

  // 恢复默认深色非全屏视口
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = 'dark';
    document.body.classList.remove('fullscreen', 'is-idle');
  });

  assert.deepStrictEqual(
    failures,
    [],
    `状态矩阵视觉不变量巡检发现 ${failures.length} 处异常:\n${JSON.stringify(failures, null, 2)}`
  );

  return { checked };
}

module.exports = { runStateMatrixAudit };
