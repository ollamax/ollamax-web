/* Ollamax global theme & i18n controller (ES5, single source of truth) */
(function () {
  'use strict';
  var root = document.documentElement;
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function lsDel(k) { try { localStorage.removeItem(k); } catch (e) {} }

  /* ---------- Theme: light | dark | system ---------- */
  var mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  function logic() { return window.OllamaxThemeI18nLogic || null; }
  function validTheme(m) { var L = logic(); return L ? L.normalizeThemeMode(m) : (m === 'light' || m === 'dark' || m === 'system' ? m : 'system'); }
  function effTheme(mode) { var L = logic(); return L ? L.resolveTheme(mode, !!(mq && mq.matches)) : (mode === 'system' ? (mq && mq.matches ? 'dark' : 'light') : mode); }
  function paintTheme(mode, persist) {
    mode = validTheme(mode);
    var eff = effTheme(mode);
    root.setAttribute('data-theme', eff);
    root.setAttribute('data-theme-mode', mode);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', eff === 'dark' ? '#14120f' : '#f7f6f4');
    if (persist) lsSet('ollamax-theme', mode);
    window.dispatchEvent(new CustomEvent('ollamax:themechange', { detail: { mode: mode, theme: eff } }));
  }
  window.OllamaxTheme = {
    getMode: function () { return root.getAttribute('data-theme-mode') || validTheme(lsGet('ollamax-theme')); },
    getTheme: function () { return root.getAttribute('data-theme') || 'light'; },
    set: function (mode) { paintTheme(mode, true); },
    reset: function () { lsDel('ollamax-theme'); paintTheme('system', false); },
    toggle: function () { paintTheme(this.getTheme() === 'dark' ? 'light' : 'dark', true); }
  };
  if (mq) {
    var onMq = function () { if (window.OllamaxTheme.getMode() === 'system') paintTheme('system', false); };
    if (mq.addEventListener) mq.addEventListener('change', onMq);
    else if (mq.addListener) mq.addListener(onMq);
  }
  paintTheme(lsGet('ollamax-theme') || 'system', false);

  /* ---------- Language: zh | en (mode: system | zh | en) ---------- */
  function detectLang() { var L = logic(); if (L) return L.detectLangFromNavigator(navigator); var n = (navigator.languages && navigator.languages[0]) || navigator.language || 'zh'; return String(n).toLowerCase().indexOf('zh') === 0 ? 'zh' : 'en'; }
  function validMode(m) { var L = logic(); return L ? L.normalizeLangMode(m) : (m === 'zh' || m === 'en' || m === 'system' ? m : 'system'); }
  function skipEl(el) { return !!(el.closest && el.closest('[data-nolang]')); }

  function applyLang(lang) {
    lang = lang === 'en' ? 'en' : 'zh';
    I18n.lang = lang;
    root.setAttribute('lang', lang === 'zh' ? 'zh-CN' : 'en');
    root.setAttribute('data-lang', lang);

    document.querySelectorAll('[data-zh]').forEach(function (el) {
      if (skipEl(el)) return;
      var v = el.getAttribute(lang === 'zh' ? 'data-zh' : 'data-en');
      if (v === null) return;
      if (el.tagName === 'META') el.setAttribute('content', v);
      else el.textContent = v;
    });
    document.querySelectorAll('[data-ph-zh]').forEach(function (el) {
      if (!skipEl(el)) el.setAttribute('placeholder', el.getAttribute(lang === 'zh' ? 'data-ph-zh' : 'data-ph-en') || '');
    });
    document.querySelectorAll('[data-aria-zh]').forEach(function (el) {
      if (!skipEl(el)) el.setAttribute('aria-label', el.getAttribute(lang === 'zh' ? 'data-aria-zh' : 'data-aria-en') || '');
    });
    document.querySelectorAll('[data-title-zh]').forEach(function (el) {
      if (!skipEl(el)) el.setAttribute('title', el.getAttribute(lang === 'zh' ? 'data-title-zh' : 'data-title-en') || '');
    });

    if (window.OllamaxSyncMockLang) {
      try { window.OllamaxSyncMockLang(lang); } catch (e) {}
    }
    document.dispatchEvent(new CustomEvent('ollamax:langchange', { detail: { lang: lang, mode: I18n.mode } }));
  }

  var I18n = {
    lang: 'zh',
    mode: 'system',
    detect: detectLang,
    t: function (zh, en) { return this.lang === 'zh' ? zh : en; },
    apply: applyLang,
    set: function (mode) {
      this.mode = validMode(mode);
      lsSet('ollamax-lang', this.mode);
      var lang = this.mode === 'system' ? detectLang() : this.mode;
      applyLang(lang);
    },
    reset: function () { lsDel('ollamax-lang'); this.mode = 'system'; this.set('system'); lsDel('ollamax-lang'); }
  };
  window.OllamaxI18n = I18n;
  I18n.mode = validMode(lsGet('ollamax-lang') || 'system');
  I18n.lang = I18n.mode === 'system' ? detectLang() : I18n.mode;
  applyLang(I18n.lang);
})();
