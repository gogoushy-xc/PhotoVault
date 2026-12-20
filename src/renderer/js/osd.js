'use strict';

/**
 * 留白 — 精密光学 OSD 浮层、放大局部小地图 (Minimap) 与 RGB 亮度直方图渲染器
 */
(function () {
  const HV = window.HV = window.HV || {};

  let osdEl = null;
  let osdTimer = null;

  function ensureOsd() {
    if (osdEl && osdEl.isConnected) return osdEl;
    osdEl = document.createElement('div');
    osdEl.className = 'liubai-osd';
    osdEl.setAttribute('aria-live', 'polite');
    osdEl.hidden = true;
    document.body.appendChild(osdEl);
    return osdEl;
  }

  function show(label, detail = '', duration = 1150) {
    const el = ensureOsd();
    el.replaceChildren();
    const primary = document.createElement('span');
    primary.className = 'osd-primary';
    primary.textContent = String(label || '');
    el.appendChild(primary);
    if (detail) {
      const sub = document.createElement('span');
      sub.className = 'osd-detail';
      sub.textContent = String(detail);
      el.appendChild(sub);
    }
    el.hidden = false;
    el.classList.remove('is-visible');
    void el.offsetWidth;
    el.classList.add('is-visible');
    clearTimeout(osdTimer);
    osdTimer = setTimeout(() => {
      el.classList.remove('is-visible');
      osdTimer = setTimeout(() => {
        if (!el.classList.contains('is-visible')) el.hidden = true;
      }, 220);
    }, Math.max(450, duration));
  }

  // ——— Zoom Minimap ———
  let mapHost = null;
  let mapImg = null;
  let mapViewport = null;
  let mapDragCb = null;
  let mapDragging = false;
  let mapLastSrc = '';

  function ensureMinimap() {
    if (mapHost && mapHost.isConnected) return mapHost;
    const stage = document.getElementById('stage');
    if (!stage) return null;
    mapHost = document.createElement('div');
    mapHost.className = 'viewer-minimap';
    mapHost.hidden = true;
    mapImg = document.createElement('img');
    mapImg.alt = '';
    mapImg.draggable = false;
    mapViewport = document.createElement('div');
    mapViewport.className = 'viewer-minimap-vp';
    mapHost.append(mapImg, mapViewport);
    stage.appendChild(mapHost);

    const applyPointer = (ev) => {
      if (!mapDragCb || !mapHost) return;
      const rect = mapHost.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const nx = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
      const ny = Math.max(0, Math.min(1, (ev.clientY - rect.top) / rect.height));
      mapDragCb(nx, ny);
    };

    mapHost.addEventListener('pointerdown', (ev) => {
      ev.stopPropagation();
      ev.preventDefault();
      mapDragging = true;
      try { mapHost.setPointerCapture(ev.pointerId); } catch {}
      applyPointer(ev);
    });
    mapHost.addEventListener('pointermove', (ev) => {
      if (!mapDragging) return;
      ev.stopPropagation();
      applyPointer(ev);
    });
    const endDrag = (ev) => {
      if (!mapDragging) return;
      mapDragging = false;
      try { mapHost.releasePointerCapture(ev.pointerId); } catch {}
    };
    mapHost.addEventListener('pointerup', endDrag);
    mapHost.addEventListener('pointercancel', endDrag);
    return mapHost;
  }

  function updateMinimap(state) {
    const host = ensureMinimap();
    if (!host) return;
    if (!state || !state.visible || !state.src) {
      host.hidden = true;
      mapDragCb = null;
      return;
    }
    mapDragCb = typeof state.onJump === 'function' ? state.onJump : null;
    const imgW = Math.max(1, state.imageWidth);
    const imgH = Math.max(1, state.imageHeight);
    const ratio = imgW / imgH;
    const maxW = 148;
    const maxH = 104;
    let boxW = maxW;
    let boxH = maxW / ratio;
    if (boxH > maxH) {
      boxH = maxH;
      boxW = maxH * ratio;
    }
    host.style.width = `${Math.max(44, Math.round(boxW))}px`;
    host.style.height = `${Math.max(36, Math.round(boxH))}px`;
    if (mapLastSrc !== state.src) {
      mapLastSrc = state.src;
      mapImg.src = state.src;
    }

    const vpW = Math.min(1, state.stageWidth / imgW);
    const vpH = Math.min(1, state.stageHeight / imgH);
    const leftRatio = Math.max(0, Math.min(1 - vpW, (0.5 - state.tx / imgW) - vpW / 2));
    const topRatio = Math.max(0, Math.min(1 - vpH, (0.5 - state.ty / imgH) - vpH / 2));

    mapViewport.style.left = `${(leftRatio * 100).toFixed(2)}%`;
    mapViewport.style.top = `${(topRatio * 100).toFixed(2)}%`;
    mapViewport.style.width = `${(vpW * 100).toFixed(2)}%`;
    mapViewport.style.height = `${(vpH * 100).toFixed(2)}%`;
    host.hidden = false;
  }

  function hideMinimap() {
    if (mapHost) mapHost.hidden = true;
    mapDragCb = null;
  }

  // ——— RGB & Luminance Histogram (offscreen fast downsample, <3ms) ———
  function renderHistogram(canvas, imgEl) {
    if (!canvas || !imgEl || !imgEl.naturalWidth || !imgEl.naturalHeight) return false;
    try {
      const sampleW = 160;
      const sampleH = Math.max(24, Math.round((imgEl.naturalHeight / imgEl.naturalWidth) * sampleW));
      const off = document.createElement('canvas');
      off.width = sampleW;
      off.height = Math.min(160, sampleH);
      const octx = off.getContext('2d', { willReadFrequently: true });
      if (!octx) return false;
      octx.drawImage(imgEl, 0, 0, off.width, off.height);
      const data = octx.getImageData(0, 0, off.width, off.height).data;

      const r = new Uint32Array(256);
      const g = new Uint32Array(256);
      const b = new Uint32Array(256);
      const l = new Uint32Array(256);
      for (let i = 0; i < data.length; i += 4) {
        const rv = data[i];
        const gv = data[i + 1];
        const bv = data[i + 2];
        r[rv] += 1;
        g[gv] += 1;
        b[bv] += 1;
        l[(rv * 77 + gv * 150 + bv * 29) >> 8] += 1;
      }

      let peak = 1;
      for (let i = 4; i < 252; i += 1) {
        if (l[i] > peak) peak = l[i];
        if (r[i] > peak) peak = r[i];
        if (g[i] > peak) peak = g[i];
        if (b[i] > peak) peak = b[i];
      }

      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const cssW = canvas.clientWidth || 260;
      const cssH = canvas.clientHeight || 68;
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
      const ctx = canvas.getContext('2d');
      if (!ctx) return false;
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, cssW, cssH);

      // Subtle darkroom grid lines
      ctx.strokeStyle = 'rgba(138, 143, 152, 0.14)';
      ctx.lineWidth = 1;
      for (let q = 1; q <= 3; q += 1) {
        const x = Math.round((cssW * q) / 4) + 0.5;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, cssH);
        ctx.stroke();
      }

      const drawCurve = (bins, fillStyle, strokeStyle) => {
        ctx.beginPath();
        ctx.moveTo(0, cssH);
        for (let i = 0; i < 256; i += 1) {
          const x = (i / 255) * cssW;
          const norm = Math.min(1, bins[i] / peak);
          const y = cssH - Math.pow(norm, 0.85) * (cssH - 4);
          ctx.lineTo(x, y);
        }
        ctx.lineTo(cssW, cssH);
        ctx.closePath();
        ctx.fillStyle = fillStyle;
        ctx.fill();
        if (strokeStyle) {
          ctx.strokeStyle = strokeStyle;
          ctx.lineWidth = 1;
          ctx.stroke();
        }
      };

      ctx.globalCompositeOperation = 'screen';
      drawCurve(r, 'rgba(235, 87, 87, 0.34)', 'rgba(235, 87, 87, 0.6)');
      drawCurve(g, 'rgba(56, 193, 114, 0.32)', 'rgba(56, 193, 114, 0.58)');
      drawCurve(b, 'rgba(94, 132, 238, 0.36)', 'rgba(94, 132, 238, 0.65)');
      ctx.globalCompositeOperation = 'source-over';
      drawCurve(l, 'rgba(247, 248, 248, 0.16)', 'rgba(247, 248, 248, 0.55)');
      return true;
    } catch {
      return false;
    }
  }

  HV.osd = {
    show,
    updateMinimap,
    hideMinimap,
    renderHistogram
  };
})();
