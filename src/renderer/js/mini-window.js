'use strict';

/**
 * Mini Window — 独立桌面级全局置顶悬浮播放器窗口（Tauri label: "mini-player"）
 * v3.0: 优先使用内置 libmpv-2.dll 原生硬件解码 + RTX 超分，无 DLL 时优雅回退 HTML5 <video>。
 */
(function () {
  const tauri = window.__TAURI__ || null;
  const invoke = tauri && tauri.core && typeof tauri.core.invoke === 'function'
    ? tauri.core.invoke
    : null;
  const convertFileSrc = tauri && tauri.core && typeof tauri.core.convertFileSrc === 'function'
    ? tauri.core.convertFileSrc
    : (p) => p;
  const listen = tauri && tauri.event && typeof tauri.event.listen === 'function'
    ? tauri.event.listen
    : null;
  const getCurrentWindow = tauri && tauri.window && typeof tauri.window.getCurrentWindow === 'function'
    ? tauri.window.getCurrentWindow
    : null;

  const shell = document.getElementById('miniWinShell');
  const video = document.getElementById('miniWinVideo');
  const statusEl = document.getElementById('miniWinStatus');
  const topBar = document.getElementById('miniWinTop');
  const titleEl = document.getElementById('miniWinTitle');
  const fitBtn = document.getElementById('miniWinFitBtn');
  const returnBtn = document.getElementById('miniWinReturnBtn');
  const closeBtn = document.getElementById('miniWinCloseBtn');
  const seekEl = document.getElementById('miniWinSeek');
  const playBtn = document.getElementById('miniWinPlayBtn');
  const timeEl = document.getElementById('miniWinTime');
  const muteBtn = document.getElementById('miniWinMuteBtn');
  const volEl = document.getElementById('miniWinVol');
  const rateBtn = document.getElementById('miniWinRateBtn');

  const RATES = [1, 1.25, 1.5, 2, 0.75];
  const BORDERLESS_KEY = 'liubai.mini.borderless.v1';
  const SETTINGS_KEY = 'liubai.settings.v1';
  const VALID_PALETTES = ['cobalt', 'pine', 'indigo', 'leica', 'titanium'];

  function syncPaletteFromStorage() {
    try {
      const raw = window.localStorage.getItem(SETTINGS_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed && VALID_PALETTES.includes(parsed.palette)) {
        document.documentElement.dataset.palette = parsed.palette;
      }
      if (parsed && (parsed.theme === 'light' || parsed.theme === 'dark')) {
        document.documentElement.dataset.theme = parsed.theme;
      }
    } catch {
      // ignore storage errors
    }
  }
  syncPaletteFromStorage();
  window.addEventListener('storage', (ev) => {
    if (ev.key === SETTINGS_KEY) syncPaletteFromStorage();
  });
  let currentFilePath = '';
  let currentStreamKey = '';
  let subtitleBlobUrl = '';
  let seeking = false;
  let borderlessMode = (() => {
    try {
      const raw = window.localStorage.getItem(BORDERLESS_KEY);
      return raw === null ? true : raw === '1';
    } catch {
      return true;
    }
  })();
  let videoAspect = 0;
  let lastAspectKey = '';
  let lastKnownArea = 96000;
  let lastWinW = window.innerWidth || 420;
  let lastWinH = window.innerHeight || 260;
  let programmaticResizeUntil = 0;
  let manualResizeTimer = null;
  let prevPausedForBounds = true;

  // Native libmpv state for slot "mini"
  let mpvAvailable = null;
  let mpvActive = false;
  let mpvState = null;
  let mpvPollTimer = null;
  let lastMpvLoadKey = '';
  let lastMpvLoadAt = 0;
  let controlsRevealTimer = null;

  function applyBorderlessUi() {
    if (shell) shell.classList.toggle('is-borderless', borderlessMode);
    if (fitBtn) {
      fitBtn.classList.toggle('is-active', borderlessMode);
      fitBtn.setAttribute('aria-pressed', String(borderlessMode));
      fitBtn.title = borderlessMode
        ? '无黑边模式：已开启（小窗比例 = 视频比例，按 B 切回标准模式）'
        : '无黑边模式：已关闭（点击开启自动贴合视频比例，快捷键 B）';
    }
  }

  function isPointerOverChrome() {
    try {
      return Boolean(document.querySelector('.mini-top:hover, .mini-bottom:hover'));
    } catch {
      return false;
    }
  }

  function revealControlsBriefly() {
    if (!shell) return;
    const wasVisible = shell.classList.contains('is-controls-visible');
    shell.classList.add('is-controls-visible');
    if (!wasVisible && borderlessMode && mpvActive) syncMpvBounds();
    clearTimeout(controlsRevealTimer);
    const armHide = () => {
      controlsRevealTimer = setTimeout(() => {
        if (seeking || isPointerOverChrome()) {
          armHide();
          return;
        }
        shell.classList.remove('is-controls-visible');
        if (borderlessMode && mpvActive) syncMpvBounds();
      }, 1900);
    };
    armHide();
  }

  function fitWindowToAspect(options = {}) {
    if (!borderlessMode || !invoke || !Number.isFinite(videoAspect) || videoAspect <= 0) return;
    const curW = Math.max(160, window.innerWidth || 420);
    const curH = Math.max(140, window.innerHeight || 260);
    const curRatio = curW / curH;
    if (!options.force && Math.abs(curRatio - videoAspect) / videoAspect < 0.015) {
      return;
    }
    let targetW;
    let targetH;
    if (options.anchor === 'width') {
      targetW = curW;
      targetH = Math.round(targetW / videoAspect);
    } else if (options.anchor === 'height') {
      targetH = curH;
      targetW = Math.round(targetH * videoAspect);
    } else {
      const area = Math.max(58000, Math.min(460000, lastKnownArea || (curW * curH)));
      targetW = Math.round(Math.sqrt(area * videoAspect));
      targetH = Math.round(targetW / videoAspect);
    }
    if (Math.abs(targetW - curW) <= 2 && Math.abs(targetH - curH) <= 2) return;
    programmaticResizeUntil = Date.now() + 450;
    invoke('mini_window_set_size', { width: targetW, height: targetH })
      .then((res) => {
        if (Array.isArray(res) && res.length === 2) {
          lastWinW = Number(res[0]) || targetW;
          lastWinH = Number(res[1]) || targetH;
          lastKnownArea = lastWinW * lastWinH;
        }
        requestAnimationFrame(() => syncMpvBounds());
      })
      .catch(() => {});
  }

  function maybeSyncAspectFromDims(w, h) {
    const dw = Number(w) || 0;
    const dh = Number(h) || 0;
    if (dw <= 0 || dh <= 0) return;
    const nextRatio = Math.max(0.25, Math.min(4.0, dw / dh));
    const key = `${currentFilePath}|${dw}x${dh}`;
    const changed = key !== lastAspectKey || Math.abs(nextRatio - videoAspect) > 0.01;
    videoAspect = nextRatio;
    if (changed) {
      lastAspectKey = key;
      if (borderlessMode) fitWindowToAspect({ force: true });
    }
  }

  function setBorderlessMode(enabled) {
    borderlessMode = Boolean(enabled);
    try { window.localStorage.setItem(BORDERLESS_KEY, borderlessMode ? '1' : '0'); } catch {}
    applyBorderlessUi();
    if (borderlessMode && videoAspect > 0) {
      fitWindowToAspect({ force: true });
    }
    if (mpvActive) syncMpvBounds();
  }

  applyBorderlessUi();

  window.addEventListener('error', (event) => {
    const msg = event && event.message ? event.message : 'mini-window error';
    if (invoke) {
      invoke('app_log_client_error', {
        source: 'mini-window.error',
        message: `${msg} (${event.filename || ''}:${event.lineno || 0})`
      }).catch(() => {});
    }
  });
  window.addEventListener('unhandledrejection', (event) => {
    const reason = event && event.reason ? (event.reason.message || String(event.reason)) : 'unhandledrejection';
    if (invoke) {
      invoke('app_log_client_error', {
        source: 'mini-window.unhandledrejection',
        message: reason
      }).catch(() => {});
    }
  });

  function toStreamUrl(rawPath) {
    if (!rawPath || typeof rawPath !== 'string') return '';
    if (/^(?:https?:|stream:|asset:|blob:|data:|file:)/i.test(rawPath)) return rawPath;
    try {
      return convertFileSrc(rawPath, 'stream');
    } catch {
      return rawPath;
    }
  }

  function formatTime(sec) {
    const s = Number(sec);
    if (!Number.isFinite(s) || s < 0) return '0:00';
    const total = Math.floor(s);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const r = total % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return h > 0 ? `${h}:${pad(m)}:${pad(r)}` : `${m}:${pad(r)}`;
  }

  function showStatus(msg) {
    if (!statusEl) return;
    if (!msg) {
      statusEl.classList.remove('visible');
      statusEl.textContent = '';
    } else {
      statusEl.textContent = msg;
      statusEl.classList.add('visible');
    }
  }

  function getCurState() {
    if (mpvActive && mpvState) {
      return {
        paused: Boolean(mpvState.paused),
        muted: Boolean(mpvState.muted),
        volume: Number.isFinite(mpvState.volume) ? mpvState.volume : 1,
        rate: Number.isFinite(mpvState.playbackRate) ? mpvState.playbackRate : 1,
        cur: Number.isFinite(mpvState.timePos) ? mpvState.timePos : 0,
        dur: Number.isFinite(mpvState.duration) ? mpvState.duration : 0
      };
    }
    return {
      paused: Boolean(video.paused),
      muted: Boolean(video.muted || video.volume === 0),
      volume: Number.isFinite(video.volume) ? video.volume : 1,
      rate: Number(video.playbackRate) || 1,
      cur: Number.isFinite(video.currentTime) ? video.currentTime : 0,
      dur: Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0
    };
  }

  const SVG_PLAY = '<svg viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"></polygon></svg>';
  const SVG_PAUSE = '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1"></rect><rect x="14" y="4" width="4" height="16" rx="1"></rect></svg>';
  const SVG_VOL = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path></svg>';
  const SVG_MUTE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><line x1="23" y1="9" x2="17" y2="15"></line><line x1="17" y1="9" x2="23" y2="15"></line></svg>';

  function syncUi() {
    const st = getCurState();
    shell.classList.toggle('is-paused', st.paused);
    if (st.paused !== prevPausedForBounds) {
      prevPausedForBounds = st.paused;
      if (borderlessMode && mpvActive) syncMpvBounds();
    }
    const playKey = st.paused ? 'play' : 'pause';
    if (playBtn.dataset.icon !== playKey) {
      playBtn.dataset.icon = playKey;
      playBtn.innerHTML = st.paused ? SVG_PLAY : SVG_PAUSE;
    }
    const muteKey = st.muted ? 'mute' : 'vol';
    if (muteBtn.dataset.icon !== muteKey) {
      muteBtn.dataset.icon = muteKey;
      muteBtn.innerHTML = st.muted ? SVG_MUTE : SVG_VOL;
    }
    const volVal = st.muted ? 0 : st.volume;
    volEl.value = String(volVal);
    volEl.style.setProperty('--range-pct', `${Math.round(volVal * 100)}%`);
    rateBtn.textContent = `${st.rate}x`;
    timeEl.textContent = `${formatTime(st.cur)} / ${formatTime(st.dur)}`;
    if (!seeking && st.dur > 0) {
      const pct = Math.max(0, Math.min(100, (st.cur / st.dur) * 100));
      seekEl.value = String(Math.round(pct * 10));
      seekEl.style.setProperty('--range-pct', `${pct.toFixed(2)}%`);
    }
  }

  function syncMpvBounds() {
    if (!mpvActive || !invoke) return;
    const dpr = window.devicePixelRatio || 1;
    const bottomEl = document.querySelector('.mini-bottom');
    const controlsShown = Boolean(
      shell && (shell.classList.contains('is-controls-visible') || shell.classList.contains('is-paused'))
    );
    const reserveChrome = !borderlessMode || controlsShown;
    const topH = reserveChrome ? (topBar ? Math.ceil(topBar.getBoundingClientRect().height) : 36) : 0;
    const bottomH = reserveChrome ? (bottomEl ? Math.ceil(bottomEl.getBoundingClientRect().height) : 58) : 0;
    const w = Math.max(0, Math.round(window.innerWidth * dpr));
    const h = Math.max(0, Math.round(Math.max(0, window.innerHeight - topH - bottomH) * dpr));
    invoke('mpv_set_bounds', {
      slot: 'mini',
      x: 0,
      y: Math.round(topH * dpr),
      width: w,
      height: h,
      visible: w > 8 && h > 8
    }).catch(() => {});
  }

  let mpvPollInFlight = false;
  function stopMpvPoll() {
    mpvPollInFlight = false;
    if (mpvPollTimer) {
      clearInterval(mpvPollTimer);
      mpvPollTimer = null;
    }
  }
  function startMpvPoll() {
    stopMpvPoll();
    mpvPollTimer = setInterval(async () => {
      if (mpvPollInFlight || !mpvActive || !invoke) return;
      mpvPollInFlight = true;
      try {
        const st = await invoke('mpv_status', { slot: 'mini' });
        if (!mpvActive) return;
        mpvState = st;
        if (st) {
          maybeSyncAspectFromDims(st.displayWidth || st.videoWidth, st.displayHeight || st.videoHeight);
        }
        syncUi();
      } catch {
        // ignore
      } finally {
        mpvPollInFlight = false;
      }
    }, 250);
  }

  function clearSubtitleTrack() {
    if (subtitleBlobUrl) {
      URL.revokeObjectURL(subtitleBlobUrl);
      subtitleBlobUrl = '';
    }
    if (!video) return;
    video.querySelectorAll('track').forEach((t) => t.remove());
  }

  async function loadSubtitle(filePath) {
    clearSubtitleTrack();
    if (!invoke || !filePath) return;
    try {
      const vtt = await invoke('video_subtitle_vtt', { filePath });
      if (!vtt || filePath !== currentFilePath) return;
      const blob = new Blob([vtt], { type: 'text/vtt;charset=utf-8' });
      subtitleBlobUrl = URL.createObjectURL(blob);
      const track = document.createElement('track');
      track.kind = 'subtitles';
      track.label = '默认字幕';
      track.srclang = 'zh';
      track.src = subtitleBlobUrl;
      track.default = true;
      video.appendChild(track);
      if (video.textTracks && video.textTracks[0]) {
        video.textTracks[0].mode = 'showing';
      }
    } catch {
      // ignore missing subtitle
    }
  }

  async function loadPayload(payload) {
    if (!payload || (!payload.filePath && !payload.streamPath)) return;
    const rawFile = payload.filePath || payload.streamPath;
    const key = `${rawFile}|${payload.streamPath || ''}`;
    if (payload.theme) {
      document.documentElement.dataset.theme = payload.theme === 'light' ? 'light' : 'dark';
    }
    titleEl.textContent = payload.name || '悬浮播放器';
    if (rawFile !== currentFilePath) lastAspectKey = '';
    currentFilePath = rawFile;
    showStatus('');

    const muted = Boolean(payload.muted);
    const volume = Number.isFinite(Number(payload.volume)) ? Math.min(1, Math.max(0, Number(payload.volume))) : 1;
    const playbackRate = Number(payload.playbackRate) || 1;
    const targetTime = Number(payload.currentTime) || 0;
    const shouldPlay = !payload.paused;

    if (invoke && mpvAvailable === null) {
      try {
        const st = await invoke('mpv_status', { slot: 'mini' });
        mpvAvailable = Boolean(st && st.available);
      } catch {
        mpvAvailable = false;
      }
    }

    if (invoke && mpvAvailable) {
      if (mpvActive && lastMpvLoadKey === key && (Date.now() - lastMpvLoadAt) < 1200) {
        return;
      }
      lastMpvLoadKey = key;
      lastMpvLoadAt = Date.now();
      mpvActive = true;
      video.pause();
      video.hidden = true;
      try {
        const dispH = Math.round((window.screen && window.screen.height ? window.screen.height : 1440) * (window.devicePixelRatio || 1));
        const st = await invoke('mpv_load', {
          slot: 'mini',
          windowLabel: 'mini-player',
          filePath: rawFile,
          startTime: targetTime,
          muted,
          volume,
          playbackRate,
          rtxVsr: payload.rtxVsr !== false,
          displayHeight: dispH
        });
        mpvState = st || null;
        if (st) {
          maybeSyncAspectFromDims(st.displayWidth || st.videoWidth, st.displayHeight || st.videoHeight);
        }
        if (!shouldPlay) {
          invoke('mpv_set_property', { slot: 'mini', name: 'pause', value: true }).catch(() => {});
        }
        requestAnimationFrame(() => syncMpvBounds());
        startMpvPoll();
        syncUi();
        return;
      } catch {
        mpvActive = false;
        mpvAvailable = false;
        video.hidden = false;
      }
    }

    const streamUrl = toStreamUrl(payload.streamPath || rawFile);
    const sameStream = key === currentStreamKey && video.src === streamUrl;
    currentStreamKey = key;

    video.hidden = false;
    video.muted = muted;
    video.volume = volume;
    video.playbackRate = playbackRate;

    if (!sameStream) {
      video.src = streamUrl;
      video.load();
      const onLoaded = () => {
        video.removeEventListener('loadedmetadata', onLoaded);
        if (targetTime > 0 && Number.isFinite(video.duration)) {
          video.currentTime = Math.min(targetTime, Math.max(0, video.duration - 0.1));
        }
        if (shouldPlay) {
          video.play().catch(() => {});
        }
        maybeSyncAspectFromDims(video.videoWidth, video.videoHeight);
        syncUi();
      };
      video.addEventListener('loadedmetadata', onLoaded);
      loadSubtitle(currentFilePath);
    } else {
      if (Math.abs((video.currentTime || 0) - targetTime) > 1.2 && Number.isFinite(video.duration)) {
        video.currentTime = Math.min(targetTime, Math.max(0, video.duration - 0.1));
      }
      if (shouldPlay && video.paused) {
        video.play().catch(() => {});
      }
      syncUi();
    }
  }

  function togglePlay() {
    if (mpvActive && invoke) {
      const nextPaused = !(mpvState && mpvState.paused);
      invoke('mpv_set_property', { slot: 'mini', name: 'pause', value: nextPaused }).catch(() => {});
      if (mpvState) mpvState.paused = nextPaused;
      syncUi();
      return;
    }
    if (video.paused) video.play().catch(() => {});
    else video.pause();
  }

  function toggleMute() {
    if (mpvActive && invoke) {
      const nextMuted = !(mpvState && mpvState.muted);
      invoke('mpv_set_property', { slot: 'mini', name: 'mute', value: nextMuted }).catch(() => {});
      if (mpvState) mpvState.muted = nextMuted;
      syncUi();
      return;
    }
    video.muted = !video.muted;
    syncUi();
  }

  function setVolume(v) {
    const val = Math.min(1, Math.max(0, Number(v) || 0));
    if (mpvActive && invoke) {
      invoke('mpv_set_property', { slot: 'mini', name: 'volume', value: Math.round(val * 100) }).catch(() => {});
      invoke('mpv_set_property', { slot: 'mini', name: 'mute', value: val === 0 }).catch(() => {});
      if (mpvState) {
        mpvState.volume = val;
        mpvState.muted = val === 0;
      }
      syncUi();
      return;
    }
    video.volume = val;
    video.muted = val === 0;
    syncUi();
  }

  function cycleRate() {
    const st = getCurState();
    const idx = RATES.indexOf(st.rate);
    const next = RATES[(idx + 1) % RATES.length];
    if (mpvActive && invoke) {
      invoke('mpv_set_property', { slot: 'mini', name: 'speed', value: next }).catch(() => {});
      if (mpvState) mpvState.playbackRate = next;
      syncUi();
      return;
    }
    video.playbackRate = next;
    syncUi();
  }

  function seekTo(sec) {
    const st = getCurState();
    const target = Math.max(0, Math.min(st.dur || 0, sec));
    if (mpvActive && invoke) {
      invoke('mpv_command', { slot: 'mini', args: ['seek', String(target.toFixed(2)), 'absolute'] }).catch(() => {});
      if (mpvState) mpvState.timePos = target;
      syncUi();
      return;
    }
    video.currentTime = target;
    syncUi();
  }

  function startDrag(e) {
    if (e.button !== 0) return;
    if (e.target && e.target.closest('button, input')) return;
    const win = getCurrentWindow && getCurrentWindow();
    if (win && typeof win.startDragging === 'function') {
      win.startDragging().catch(() => {});
    }
  }

  topBar.addEventListener('mousedown', startDrag);
  shell.addEventListener('mousemove', (e) => {
    if (!borderlessMode) return;
    const h = window.innerHeight || 260;
    if (e.clientY <= 42 || e.clientY >= h - 66) {
      revealControlsBriefly();
    }
  });
  video.addEventListener('mousedown', startDrag);
  video.addEventListener('dblclick', togglePlay);
  playBtn.addEventListener('click', togglePlay);
  muteBtn.addEventListener('click', toggleMute);
  let volRaf = 0;
  volEl.addEventListener('input', () => {
    const val = Number(volEl.value);
    volEl.style.setProperty('--range-pct', `${Math.round(val * 100)}%`);
    if (volRaf) return;
    volRaf = requestAnimationFrame(() => {
      volRaf = 0;
      setVolume(volEl.value);
    });
  });
  rateBtn.addEventListener('click', cycleRate);

  let seekRaf = 0;
  seekEl.addEventListener('pointerdown', (e) => {
    seeking = true;
    try { seekEl.setPointerCapture(e.pointerId); } catch {}
  });
  seekEl.addEventListener('input', () => {
    seeking = true;
    const pct = Number(seekEl.value) / 10;
    seekEl.style.setProperty('--range-pct', `${pct.toFixed(2)}%`);
    if (seekRaf) return;
    seekRaf = requestAnimationFrame(() => {
      seekRaf = 0;
      const st = getCurState();
      if (st.dur > 0) {
        seekTo((Number(seekEl.value) / 1000) * st.dur);
      }
    });
  });
  const endMiniSeek = (e) => {
    if (!seeking) return;
    seeking = false;
    try { if (e && e.pointerId != null) seekEl.releasePointerCapture(e.pointerId); } catch {}
    const st = getCurState();
    if (st.dur > 0) seekTo((Number(seekEl.value) / 1000) * st.dur);
  };
  seekEl.addEventListener('pointerup', endMiniSeek);
  seekEl.addEventListener('pointercancel', endMiniSeek);
  seekEl.addEventListener('change', endMiniSeek);

  if (fitBtn) {
    fitBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      setBorderlessMode(!borderlessMode);
    });
  }

  returnBtn.addEventListener('click', () => {
    stopMpvPoll();
    if (invoke) {
      const st = getCurState();
      invoke('mini_window_focus_main', {
        filePath: currentFilePath || null,
        currentTime: st.cur
      }).catch(() => {});
    }
  });

  closeBtn.addEventListener('click', () => {
    stopMpvPoll();
    if (invoke) {
      invoke('mini_window_close').catch(() => {});
    } else {
      window.close();
    }
  });

  video.addEventListener('play', syncUi);
  video.addEventListener('pause', syncUi);
  video.addEventListener('timeupdate', syncUi);
  video.addEventListener('volumechange', syncUi);
  video.addEventListener('ratechange', syncUi);
  video.addEventListener('loadedmetadata', syncUi);
  video.addEventListener('error', () => {
    showStatus('当前视频需要 libmpv-2.dll 原生解码，可放置到程序同级目录或回主窗口用系统播放器打开。');
  });

  let lastWheelStepAt = 0;
  function stepMini(delta) {
    const now = Date.now();
    if (now - lastWheelStepAt < 240) return;
    lastWheelStepAt = now;
    if (invoke) {
      invoke('mini_window_step', { delta }).catch(() => {});
    }
  }

  shell.addEventListener('wheel', (e) => {
    if (e.target && e.target.closest('#miniWinVol')) {
      e.preventDefault();
      const st = getCurState();
      setVolume(st.volume + (e.deltaY < 0 ? 0.05 : -0.05));
      return;
    }
    e.preventDefault();
    if (Math.abs(e.deltaY) < 4) return;
    stepMini(e.deltaY > 0 ? 1 : -1);
  }, { passive: false });

  let boundsRaf = 0;
  function scheduleSyncBounds() {
    if (!mpvActive || boundsRaf) return;
    boundsRaf = requestAnimationFrame(() => {
      boundsRaf = 0;
      if (mpvActive) syncMpvBounds();
    });
  }

  window.addEventListener('resize', () => {
    scheduleSyncBounds();
    if (Date.now() < programmaticResizeUntil) {
      lastWinW = window.innerWidth || lastWinW;
      lastWinH = window.innerHeight || lastWinH;
      return;
    }
    const curW = window.innerWidth || lastWinW;
    const curH = window.innerHeight || lastWinH;
    const dw = Math.abs(curW - lastWinW);
    const dh = Math.abs(curH - lastWinH);
    if (dw <= 1 && dh <= 1) return;
    const anchor = dw >= dh ? 'width' : 'height';
    lastWinW = curW;
    lastWinH = curH;
    lastKnownArea = curW * curH;
    if (borderlessMode && videoAspect > 0) {
      clearTimeout(manualResizeTimer);
      manualResizeTimer = setTimeout(() => {
        if (Date.now() < programmaticResizeUntil) return;
        fitWindowToAspect({ anchor });
      }, 180);
    }
  });
  if (typeof ResizeObserver === 'function' && shell) {
    new ResizeObserver(scheduleSyncBounds).observe(shell);
  }

  window.addEventListener('keydown', (e) => {
    if (e.code === 'Space') {
      e.preventDefault();
      togglePlay();
    } else if (e.key === 'm' || e.key === 'M') {
      toggleMute();
    } else if (e.key === 'b' || e.key === 'B') {
      setBorderlessMode(!borderlessMode);
    } else if (e.key === 'Escape') {
      if (invoke) invoke('mini_window_close').catch(() => {});
    } else if (e.key === 'ArrowRight') {
      seekTo(getCurState().cur + 5);
    } else if (e.key === 'ArrowLeft') {
      seekTo(getCurState().cur - 5);
    }
  });

  if (listen) {
    listen('mini:load', (ev) => {
      const payload = ev && ev.payload !== undefined ? ev.payload : ev;
      loadPayload(payload);
    }).catch(() => {});
    listen('mpv:wheel', (ev) => {
      const p = ev && ev.payload !== undefined ? ev.payload : ev;
      if (p && p.slot === 'mini' && mpvActive) {
        stepMini(p.delta < 0 ? 1 : -1);
      }
    }).catch(() => {});
    listen('mpv:dblclick', (ev) => {
      const p = ev && ev.payload !== undefined ? ev.payload : ev;
      if (p && p.slot === 'mini' && mpvActive) {
        togglePlay();
      }
    }).catch(() => {});
    listen('mpv:activity', (ev) => {
      const p = ev && ev.payload !== undefined ? ev.payload : ev;
      if (p && p.slot === 'mini' && mpvActive) {
        if (!borderlessMode) {
          revealControlsBriefly();
        } else {
          const dpr = window.devicePixelRatio || 1;
          const y = Number(p.y);
          const h = Number(p.height);
          const nearTop = Number.isFinite(y) && y <= 44 * dpr;
          const nearBottom = Number.isFinite(y) && Number.isFinite(h) && h > 0 && y >= h - 68 * dpr;
          if (nearTop || nearBottom || !Number.isFinite(y)) {
            revealControlsBriefly();
          }
        }
      }
    }).catch(() => {});
  }

  if (invoke) {
    invoke('mini_window_get_state')
      .then((payload) => {
        if (payload) loadPayload(payload);
      })
      .catch(() => {});
  }
})();
