'use strict';

(function () {
  const HV = window.HV = window.HV || {};
  const U = HV.utils = {};

  U.qs = (selector, root = document) => root.querySelector(selector);
  U.qsa = (selector, root = document) => Array.from(root.querySelectorAll(selector));

  U.icon = (name, className = 'icon') =>
    `<svg class="${className}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;

  U.pad = (value, length = 2) => String(value).padStart(length, '0');

  U.clamp = (value, min, max) => Math.min(max, Math.max(min, value));

  U.createEl = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  };

  U.escapeHtml = (value) => String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

  U.formatBytes = (bytes) => {
    const value = Number(bytes);
    if (!Number.isFinite(value) || value <= 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    const exponent = Math.min(Math.floor(Math.log(value) / Math.log(1024)), units.length - 1);
    const scaled = value / 1024 ** exponent;
    const digits = scaled >= 100 || exponent === 0 ? 0 : scaled >= 10 ? 1 : 2;
    return `${scaled.toFixed(digits)} ${units[exponent]}`;
  };

  U.formatDate = (input) => {
    if (!input) return '—';
    const date = input instanceof Date ? input : new Date(input);
    if (Number.isNaN(date.getTime())) return '—';
    return new Intl.DateTimeFormat('zh-CN', {
      year: 'numeric', month: '2-digit', day: '2-digit'
    }).format(date).replace(/\//g, '.');
  };

  U.formatDateTime = (input) => {
    if (!input) return '—';
    const date = input instanceof Date ? input : new Date(input);
    if (Number.isNaN(date.getTime())) return '—';
    const d = new Intl.DateTimeFormat('zh-CN', {
      year: 'numeric', month: '2-digit', day: '2-digit'
    }).format(date).replace(/\//g, '.');
    const t = new Intl.DateTimeFormat('zh-CN', {
      hour: '2-digit', minute: '2-digit', hour12: false
    }).format(date);
    return `${d} ${t}`;
  };

  U.formatShortDate = (input) => {
    if (!input) return '—';
    const date = input instanceof Date ? input : new Date(input);
    if (Number.isNaN(date.getTime())) return '—';
    const now = new Date();
    if (date.getFullYear() === now.getFullYear()) {
      return new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric' }).format(date);
    }
    return new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' }).format(date);
  };

  U.formatDimensions = (width, height) => {
    if (!width || !height) return '—';
    return `${width} × ${height}`;
  };

  U.formatFileType = (file) => {
    if (!file) return '—';
    const ext = String(file.ext || '').toLowerCase();
    if (ext === 'jpg' || ext === 'jpeg' || ext === 'jfif') return 'JPEG';
    if (ext === 'heic' || ext === 'heif' || ext === 'hif') return 'HEIC';
    return ext ? ext.toUpperCase() : 'IMAGE';
  };

  U.formatAperture = (value) => {
    if (!Number.isFinite(Number(value)) || Number(value) <= 0) return null;
    const number = Number(value);
    return `ƒ/${number >= 10 ? number.toFixed(0) : number.toFixed(1).replace(/\.0$/, '')}`;
  };

  U.formatExposure = (value) => {
    if (!Number.isFinite(Number(value)) || Number(value) <= 0) return null;
    const seconds = Number(value);
    if (seconds >= 1) return `${seconds >= 10 ? Math.round(seconds) : seconds.toFixed(1).replace(/\.0$/, '')} 秒`;
    return `1/${Math.round(1 / seconds)} 秒`;
  };

  U.formatFocalLength = (value, equivalent) => {
    if (!Number.isFinite(Number(value)) || Number(value) <= 0) return null;
    const base = `${Number(value).toFixed(Number(value) % 1 ? 1 : 0)} mm`;
    if (equivalent && Number(equivalent) !== Number(value)) {
      return `${base} · ${Math.round(Number(equivalent))} mm 等效`;
    }
    return base;
  };

  U.formatCamera = (make, model) => {
    const m = String(make || '').trim();
    const n = String(model || '').trim();
    if (!m && !n) return null;
    if (!m) return n;
    if (!n) return m;
    const makeLower = m.toLowerCase();
    if (n.toLowerCase().startsWith(makeLower)) return n;
    return `${m} ${n}`;
  };

  U.basename = (filePath) => {
    if (!filePath) return '';
    const clean = String(filePath).replace(/[\\/]+$/, '');
    const index = Math.max(clean.lastIndexOf('/'), clean.lastIndexOf('\\'));
    return index >= 0 ? clean.slice(index + 1) : clean;
  };
  U.fileName = U.basename;

  U.dirname = (filePath) => {
    if (!filePath) return '';
    const clean = String(filePath).replace(/[\\/]+$/, '');
    const index = Math.max(clean.lastIndexOf('/'), clean.lastIndexOf('\\'));
    return index > 0 ? clean.slice(0, index) : clean;
  };

  U.cleanPath = (filePath) => {
    const clean = String(filePath || '').replace(/\\/g, '/').replace(/\/+$/, '');
    return clean || (String(filePath || '').startsWith('/') ? '/' : '');
  };

  U.pathKey = (filePath) => U.cleanPath(filePath).toLowerCase();

  U.samePath = (a, b) => Boolean(a) && Boolean(b) && U.pathKey(a) === U.pathKey(b);

  U.isPathWithin = (parent, child) => {
    if (!parent || !child) return false;
    const p = U.pathKey(parent);
    const c = U.pathKey(child);
    return c === p || c.startsWith(`${p}/`);
  };

  U.relativePath = (parent, child) => {
    if (!U.isPathWithin(parent, child)) return '';
    const p = U.cleanPath(parent);
    const c = U.cleanPath(child);
    return c.slice(p.length).replace(/^\/+/, '');
  };

  U.debounce = (fn, wait = 160) => {
    let timer = null;
    const wrapped = (...args) => {
      clearTimeout(timer);
      timer = setTimeout(() => fn(...args), wait);
    };
    wrapped.cancel = () => clearTimeout(timer);
    return wrapped;
  };

  U.rafThrottle = (fn) => {
    let queued = false;
    let lastArgs = null;
    return (...args) => {
      lastArgs = args;
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        fn(...lastArgs);
      });
    };
  };

  U.wait = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

  U.nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));

  U.readStorage = (key, fallback) => {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return fallback;
      return JSON.parse(raw);
    } catch {
      return fallback;
    }
  };

  U.writeStorage = (key, value) => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // Storage may be unavailable; preferences are best-effort.
    }
  };

  U.copyTextViaElement = (text) => {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    try {
      document.execCommand('copy');
    } finally {
      area.remove();
    }
  };

  U.isImagePath = (filePath) => /\.(jpe?g|jfif|png|apng|webp|avif|jxl|gif|bmp|svg|ico|heic|heif|hif|tiff?|dng|cr2|cr3|nef|nrw|arw|raf|orf|rw2|pef|rwl|srw|3fr)$/i.test(filePath || '');
  U.isRawPath = (filePath) => /\.(dng|cr2|cr3|nef|nrw|arw|raf|orf|rw2|pef|rwl|srw|3fr)$/i.test(filePath || '');
  U.needsTranscode = (file) => Boolean(file && (
    file.kind === 'heic'
    || file.kind === 'raw'
    || /\.(heic|heif|hif|tiff?|jxl|dng|cr2|cr3|nef|nrw|arw|raf|orf|rw2|pef|rwl|srw|3fr)$/i.test(file.path || file.name || '')
  ));
  U.isVideoPath = (filePath) => /\.(mp4|mov|webm|m4v|mkv|avi|flv|ts|m2ts|mts|wmv|rmvb|rm|mpg|mpeg|vob|3gp|3g2|ogv|f4v|asf|divx|mxf|m2v|wtv|dat|trp|tp|ivf)$/i.test(filePath || '');
  U.isVideoFile = (file) => Boolean(file && (file.kind === 'video' || U.isVideoPath(file.path || file.name)));
  U.formatDuration = (seconds) => {
    const total = Number(seconds);
    if (!Number.isFinite(total) || total < 0) return '00:00';
    const whole = Math.floor(total);
    const hrs = Math.floor(whole / 3600);
    const mins = Math.floor((whole % 3600) / 60);
    const secs = whole % 60;
    if (hrs > 0) return `${hrs}:${U.pad(mins)}:${U.pad(secs)}`;
    return `${U.pad(mins)}:${U.pad(secs)}`;
  };

  U.collator = new Intl.Collator('zh-Hans-CN', { numeric: true, sensitivity: 'base' });

  U.sortFiles = (files, sortKey, direction) => {
    const dir = direction < 0 ? -1 : 1;
    return [...files].sort((a, b) => {
      let result = 0;
      if (sortKey === 'date') result = (a.mtimeMs || 0) - (b.mtimeMs || 0);
      else if (sortKey === 'size') result = (a.size || 0) - (b.size || 0);
      else result = U.collator.compare(a.name, b.name);
      if (result === 0) result = U.collator.compare(a.name, b.name);
      return result * dir;
    });
  };

  U.sortLabel = (sortKey, direction) => {
    const keyLabel = sortKey === 'date' ? '日期' : sortKey === 'size' ? '大小' : '名称';
    if (sortKey === 'name') return direction < 0 ? `${keyLabel} Z → A` : `${keyLabel} A → Z`;
    if (sortKey === 'size') return `${keyLabel} ${direction < 0 ? '大 → 小' : '小 → 大'}`;
    return `${keyLabel} ${direction < 0 ? '新 → 旧' : '旧 → 新'}`;
  };
})();
