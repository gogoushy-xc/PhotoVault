'use strict';

/**
 * 留白 — 极简命令面板 (Ctrl+K)
 * 零侵入 DOM，开关时同步回调以隐藏原生 WS_POPUP 防穿模。
 */
(function () {
  const HV = window.HV = window.HV || {};

  class CommandPalette {
    constructor(options = {}) {
      this.getCommands = options.getCommands || (() => []);
      this.onOpenChange = options.onOpenChange || (() => {});
      this.isOpen = false;
      this.activeIndex = 0;
      this.filtered = [];
      this.host = null;
      this.input = null;
      this.list = null;
    }

    ensureDom() {
      if (this.host && this.host.isConnected) return;
      const host = document.createElement('div');
      host.className = 'cmd-palette-layer';
      host.hidden = true;

      const backdrop = document.createElement('div');
      backdrop.className = 'cmd-palette-backdrop';
      backdrop.addEventListener('click', () => this.close());

      const box = document.createElement('div');
      box.className = 'cmd-palette';
      box.setAttribute('role', 'dialog');
      box.setAttribute('aria-modal', 'true');
      box.setAttribute('aria-label', '命令面板');

      const head = document.createElement('div');
      head.className = 'cmd-palette-head';
      const input = document.createElement('input');
      input.type = 'search';
      input.className = 'cmd-palette-input';
      input.placeholder = '输入命令或功能名称… (支持中英文与拼音首字母)';
      input.autocomplete = 'off';
      input.spellcheck = false;

      const escHint = document.createElement('kbd');
      escHint.className = 'cmd-palette-esc';
      escHint.textContent = 'ESC';
      head.append(input, escHint);

      const list = document.createElement('div');
      list.className = 'cmd-palette-list';
      list.setAttribute('role', 'listbox');

      box.append(head, list);
      host.append(backdrop, box);
      document.body.appendChild(host);

      input.addEventListener('input', () => {
        this.activeIndex = 0;
        this.renderList(input.value);
      });
      input.addEventListener('keydown', (ev) => {
        if (ev.key === 'Escape') {
          ev.preventDefault();
          ev.stopPropagation();
          this.close();
        } else if (ev.key === 'ArrowDown') {
          ev.preventDefault();
          if (this.filtered.length) {
            this.activeIndex = (this.activeIndex + 1) % this.filtered.length;
            this.syncActive();
          }
        } else if (ev.key === 'ArrowUp') {
          ev.preventDefault();
          if (this.filtered.length) {
            this.activeIndex = (this.activeIndex - 1 + this.filtered.length) % this.filtered.length;
            this.syncActive();
          }
        } else if (ev.key === 'Enter') {
          ev.preventDefault();
          const item = this.filtered[this.activeIndex];
          if (item) this.runItem(item);
        }
      });

      this.host = host;
      this.input = input;
      this.list = list;
    }

    open() {
      this.ensureDom();
      this.isOpen = true;
      this.activeIndex = 0;
      this.input.value = '';
      this.renderList('');
      this.host.hidden = false;
      this.onOpenChange(true);
      requestAnimationFrame(() => {
        if (this.input) this.input.focus();
      });
    }

    close() {
      if (!this.isOpen) return;
      this.isOpen = false;
      if (this.host) this.host.hidden = true;
      this.onOpenChange(false);
    }

    toggle() {
      if (this.isOpen) this.close();
      else this.open();
    }

    renderList(query) {
      const q = String(query || '').trim().toLowerCase();
      const all = (this.getCommands() || []).filter((item) => item && !item.disabled);
      this.filtered = q
        ? all.filter((item) => {
            const hay = `${item.label || ''} ${item.group || ''} ${item.keywords || ''} ${item.shortcut || ''}`.toLowerCase();
            return q.split(/\s+/).every((part) => hay.includes(part));
          })
        : all;

      this.list.replaceChildren();
      if (!this.filtered.length) {
        const empty = document.createElement('div');
        empty.className = 'cmd-palette-empty';
        empty.textContent = '没有匹配的命令';
        this.list.appendChild(empty);
        return;
      }

      const frag = document.createDocumentFragment();
      this.filtered.forEach((item, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `cmd-palette-item${idx === this.activeIndex ? ' is-active' : ''}`;
        btn.dataset.index = String(idx);
        btn.setAttribute('role', 'option');
        btn.setAttribute('aria-selected', idx === this.activeIndex ? 'true' : 'false');

        const left = document.createElement('span');
        left.className = 'cmd-item-main';
        if (item.group) {
          const grp = document.createElement('span');
          grp.className = 'cmd-item-group';
          grp.textContent = item.group;
          left.appendChild(grp);
        }
        const label = document.createElement('span');
        label.className = 'cmd-item-label';
        label.textContent = item.label;
        left.appendChild(label);
        btn.appendChild(left);

        if (item.shortcut) {
          const kbd = document.createElement('kbd');
          kbd.className = 'cmd-item-kbd';
          kbd.textContent = item.shortcut;
          btn.appendChild(kbd);
        }

        btn.addEventListener('mouseenter', () => {
          this.activeIndex = idx;
          this.syncActive(false);
        });
        btn.addEventListener('click', () => this.runItem(item));
        frag.appendChild(btn);
      });
      this.list.appendChild(frag);
    }

    syncActive(scroll = true) {
      const items = this.list.querySelectorAll('.cmd-palette-item');
      items.forEach((el, idx) => {
        const active = idx === this.activeIndex;
        el.classList.toggle('is-active', active);
        el.setAttribute('aria-selected', active ? 'true' : 'false');
        if (active && scroll) el.scrollIntoView({ block: 'nearest' });
      });
    }

    runItem(item) {
      this.close();
      try {
        if (typeof item.run === 'function') item.run();
      } catch (err) {
        console.error('[CommandPalette]', err);
      }
    }
  }

  HV.CommandPalette = CommandPalette;
})();
