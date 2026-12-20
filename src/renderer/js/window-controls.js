'use strict';

/**
 * WindowControls — 负责 Tauri 2 无边框模式下的 Win11 原生风格窗口三键与标题栏拖拽。
 * 在 Electron 模式下自动隐藏，不影响 Electron 原生 titleBarOverlay。
 */
(function () {
  const HV = window.HV = window.HV || {};

  function init() {
    const isTauri = Boolean(HV.platform && HV.platform.isTauri);
    const controls = document.getElementById('tauriWinControls');
    const titlebar = document.getElementById('titlebar');
    if (!isTauri) return;

    document.body.classList.add('runtime-tauri');
    if (controls) controls.hidden = false;

    const minBtn = document.getElementById('winMinBtn');
    const maxBtn = document.getElementById('winMaxBtn');
    const closeBtn = document.getElementById('winCloseBtn');

    if (minBtn) minBtn.addEventListener('click', () => window.honey.windowMinimize());
    if (maxBtn) maxBtn.addEventListener('click', () => window.honey.windowToggleMaximize());
    if (closeBtn) closeBtn.addEventListener('click', () => window.honey.windowClose());

    if (titlebar) {
      titlebar.addEventListener('mousedown', (event) => {
        if (event.button !== 0) return;
        if (event.target.closest('button, input, a, .brand, .search-box, .mode-switch')) return;
        if (event.detail === 2) {
          window.honey.windowToggleMaximize();
        } else {
          window.honey.windowStartDragging();
        }
      });
    }
  }

  HV.windowControls = { init };
})();
