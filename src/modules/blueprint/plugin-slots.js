/* Ollamax Blueprint — Interactive engine-slot & hot-plug philosophy demo.
   Philosophy credit: inspired by DeepSeek Harness (built on Cordis plugin architecture).
   Pure DOM manipulation (textContent / classList only, zero innerHTML). */
(function () {
  'use strict';
  var card = document.getElementById('dshpCard');
  if (!card) return;

  var SLOTS = {
    webllm: {
      accent: 'accent-amber',
      file: 'slot://webllm.engine',
      v1: 'WebLLM · WebGPU adapter',
      v2: 'ModelScope CDN · Qwen3 0.6B–4B',
      v3: 'on-device · 0 cloud prompts',
      url: 'playground.html?engine=webllm&fs=1'
    },
    localhttp: {
      accent: 'accent-blue',
      file: 'slot://localhttp.bridge',
      v1: 'OpenAI HTTP · SSE streaming',
      v2: '127.0.0.1:11434 /v1 · Ollama / vLLM',
      v3: 'direct browser → local API',
      url: 'playground.html?engine=localhttp'
    },
    builtin: {
      accent: 'accent-green',
      file: 'slot://chrome.prompt',
      v1: 'window.LanguageModel · Prompt API',
      v2: 'Chrome managed weights (Nano)',
      v3: '0 download by page · on-device',
      url: 'playground.html?engine=builtin&fs=1'
    }
  };

  var state = { slot: 'webllm', plugged: true };
  var slotBtns = card.querySelectorAll('[data-dshp-slot]');
  var winTitle = document.getElementById('dshpWinTitle');
  var v1 = document.getElementById('dshpSpecV1');
  var v2 = document.getElementById('dshpSpecV2');
  var v3 = document.getElementById('dshpSpecV3');
  var tryLink = document.getElementById('dshpTryLink');
  var plugBadge = document.getElementById('dshpPlugBadge');
  var unplugBtn = document.getElementById('dshpUnplugBtn');
  var unplugText = document.getElementById('dshpUnplugText');
  var slotMeta = document.getElementById('dshpSlotMeta');
  var win = document.getElementById('dshpWindow');
  var flipTimer = null;

  function isEn() {
    return document.documentElement.getAttribute('data-lang') === 'en';
  }

  function setBilingualText(el, zh, en) {
    if (!el) return;
    el.setAttribute('data-zh', zh);
    el.setAttribute('data-en', en);
    el.textContent = isEn() ? en : zh;
  }

  function applyAccent(accentClass) {
    card.classList.remove('accent-amber', 'accent-blue', 'accent-green');
    card.classList.add(accentClass);
  }

  function renderSlot(key, animate) {
    if (!SLOTS[key]) key = 'webllm';
    state.slot = key;
    var s = SLOTS[key];
    for (var i = 0; i < slotBtns.length; i++) {
      var on = slotBtns[i].getAttribute('data-dshp-slot') === key;
      slotBtns[i].classList.toggle('is-active', on);
      slotBtns[i].setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    applyAccent(s.accent);
    if (winTitle) winTitle.textContent = s.file;
    if (v1) v1.textContent = s.v1;
    if (v2) v2.textContent = s.v2;
    if (v3) v3.textContent = s.v3;
    if (tryLink) tryLink.setAttribute('href', s.url);

    if (animate && win) {
      win.classList.remove('dshp-flip');
      try { void win.offsetWidth; } catch (_) {}
      win.classList.add('dshp-flip');
      if (flipTimer) clearTimeout(flipTimer);
      flipTimer = setTimeout(function () { win.classList.remove('dshp-flip'); }, 420);
    }
  }

  function renderPlugState() {
    card.classList.toggle('is-unplugged', !state.plugged);
    if (win) win.classList.toggle('is-unplugged', !state.plugged);
    if (plugBadge) plugBadge.textContent = state.plugged ? (isEn() ? 'Plugged in' : '已插入') : (isEn() ? 'Unplugged' : '已拔出');
    setBilingualText(unplugText,
      state.plugged ? '拔出试试（模拟热插拔）' : '重新插回槽位',
      state.plugged ? 'Unplug it (hot-swap demo)' : 'Plug back into slot');
    if (unplugBtn) unplugBtn.setAttribute('aria-pressed', state.plugged ? 'false' : 'true');
    if (slotMeta) slotMeta.textContent = state.plugged ? 'status: connected · ready' : 'status: standby · released';
  }

  for (var i = 0; i < slotBtns.length; i++) {
    slotBtns[i].addEventListener('click', function () {
      renderSlot(this.getAttribute('data-dshp-slot'), true);
    });
  }
  if (unplugBtn) {
    unplugBtn.addEventListener('click', function () {
      state.plugged = !state.plugged;
      renderPlugState();
    });
  }
  document.addEventListener('ollamax:langchange', function () {
    renderPlugState();
  });

  renderSlot('webllm', false);
  renderPlugState();
})();
