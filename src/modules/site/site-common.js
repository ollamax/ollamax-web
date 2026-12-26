/* Ollamax multi-page shared site glue (cross-page nav, quick lang, clean URLs, SVG fragment safety) */
(function () {
  'use strict';
  var root = document.documentElement;
  var pageName = root.getAttribute('data-page') || 'home';
  var isSettingsPage = pageName === 'settings';
  var RETURN_KEY = 'ollamax-settings-return';
  var RESTORE_KEY = 'ollamax-restore-y';

  /* 0. Site-wide plugin effects: paper-theme plugin repaints every page when enabled in browser-local state */
  var PLUGIN_STORE_KEY = 'ollamax-plugins-v1';
  function syncPluginTheme() {
    var on = false;
    try {
      var raw = localStorage.getItem(PLUGIN_STORE_KEY);
      if (raw) {
        var st = JSON.parse(raw);
        var entry = st && st.installed && st.installed['paper-theme'];
        on = !!(entry && entry.enabled === true);
      }
    } catch (e) {}
    if (on) root.setAttribute('data-plugin-theme', 'paper');
    else root.removeAttribute('data-plugin-theme');
  }
  syncPluginTheme();
  window.addEventListener('storage', function (e) {
    if (!e || !e.key || e.key === PLUGIN_STORE_KEY) syncPluginTheme();
  });
  function settingsUrl(extraQuery) {
    var u = new URL('settings.html', document.baseURI || location.href);
    if (extraQuery) u.search = extraQuery;
    return u.href;
  }

  function rememberReturn() {
    if (isSettingsPage) return;
    try {
      sessionStorage.setItem(RETURN_KEY, JSON.stringify({ href: location.href, y: window.pageYOffset || 0 }));
    } catch (e) {}
  }

  /* 1. Quick language toggle in top bar (zh <-> en) */
  var langBtn = document.getElementById('langQuickBtn');
  var langTxt = document.getElementById('langQuickTxt');
  function syncLangQuick() {
    var lang = window.OllamaxI18n ? window.OllamaxI18n.lang : (root.getAttribute('data-lang') || 'zh');
    if (langTxt) langTxt.textContent = lang === 'zh' ? 'EN' : '中';
    if (langBtn) {
      langBtn.setAttribute('aria-label', lang === 'zh' ? 'Switch to English' : '切换到中文');
      langBtn.setAttribute('title', lang === 'zh' ? 'English' : '中文');
    }
  }
  if (langBtn) {
    langBtn.addEventListener('click', function () {
      var lang = window.OllamaxI18n ? window.OllamaxI18n.lang : (root.getAttribute('lang') === 'en' ? 'en' : 'zh');
      if (window.OllamaxI18n) window.OllamaxI18n.set(lang === 'zh' ? 'en' : 'zh');
      syncLangQuick();
    });
    document.addEventListener('ollamax:langchange', syncLangQuick);
    syncLangQuick();
  }

  /* 2. Settings entry recording + global Ctrl/Cmd + , shortcut */
  document.addEventListener('click', function (e) {
    if (isSettingsPage) return;
    var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (!a) return;
    var href = a.getAttribute('href') || '';
    if (/settings\.html($|[?#])/.test(href)) rememberReturn();
  }, true);

  document.addEventListener('keydown', function (e) {
    if ((e.metaKey || e.ctrlKey) && e.key === ',') {
      if (isSettingsPage) return;
      e.preventDefault();
      rememberReturn();
      location.href = settingsUrl('');
    }
  });

  var pill = document.getElementById('buildPill');
  if (pill && !isSettingsPage) {
    pill.addEventListener('click', function (e) {
      e.preventDefault();
      rememberReturn();
      location.href = settingsUrl('?pane=version');
    });
  }

  /* Footer per-page hash link -> releases.html lookup (keeps static footer identical across pages) */
  var ftrHash = document.getElementById('ftrBuildHash');
  if (ftrHash) {
    var ownBid = root.getAttribute('data-build-id') || '';
    if (/^[0-9a-f]{12,64}$/i.test(ownBid)) {
      ftrHash.textContent = '#' + ownBid.slice(0, 12);
      ftrHash.setAttribute('href', 'releases.html?q=' + encodeURIComponent(ownBid));
    } else {
      ftrHash.textContent = 'build';
    }
  }

  /* 3. Restore exact scroll position when returning back from settings page */
  if (!isSettingsPage) {
    var restoreY = null;
    try {
      var rawY = sessionStorage.getItem(RESTORE_KEY);
      if (rawY !== null) {
        sessionStorage.removeItem(RESTORE_KEY);
        var n = parseFloat(rawY);
        if (isFinite(n) && n >= 0) restoreY = n;
      }
    } catch (e) {}
    if (restoreY !== null) {
      var doRestore = function () {
        var prev = root.style.scrollBehavior;
        root.style.scrollBehavior = 'auto';
        window.scrollTo(0, restoreY);
        requestAnimationFrame(function () { root.style.scrollBehavior = prev; });
      };
      doRestore();
      if (document.readyState !== 'complete') {
        window.addEventListener('load', function () {
          requestAnimationFrame(function () { requestAnimationFrame(doRestore); });
        }, { once: true });
      }
    }
  }

  /* 4. Deep links into specific UI states */
  if (location.hash === '#hashBody' || location.hash === '#hashToggle') {
    var ht = document.getElementById('hashToggle');
    if (ht && ht.getAttribute('aria-expanded') !== 'true') ht.click();
  }

  function applyQueryView() {
    try {
      var sp = new URLSearchParams(location.search);
      var t = sp.get('try');
      if (t && typeof window.OllamaxRunTryAction === 'function') {
        var u = new URL(location.href);
        u.searchParams.delete('try');
        u.searchParams.delete('view');
        u.hash = '';
        history.replaceState(history.state, '', u.pathname + u.search);
        window.OllamaxRunTryAction(t);
        return;
      }
      var v = sp.get('view');
      if (v && ['chat', 'engine', 'store', 'api'].indexOf(v) !== -1 && window.OllamaxSwitchStage) {
        window.OllamaxSwitchStage(v);
        if (location.hash === '#stage') {
          var st = document.getElementById('stage');
          if (st) {
            var nav = document.getElementById('gnav');
            var navH = nav ? nav.getBoundingClientRect().height : 56;
            var prev = root.style.scrollBehavior;
            root.style.scrollBehavior = 'auto';
            window.scrollTo(0, st.getBoundingClientRect().top + window.pageYOffset - navH - 14);
            root.style.scrollBehavior = prev;
          }
        }
      }
    } catch (e) {}
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', applyQueryView);
  else applyQueryView();

  /* 5. SVG fragment references vs <base> mismatch (root path without trailing slash) */
  function fixSvgFragments() {
    var docUrl = location.href.split('#')[0];
    if (document.baseURI.split('#')[0] === docUrl) return;
    document.querySelectorAll('use[href^="#"]').forEach(function (u) {
      u.setAttribute('href', docUrl + u.getAttribute('href'));
    });
    ['fill', 'stroke', 'filter', 'clip-path', 'mask'].forEach(function (attr) {
      document.querySelectorAll('[' + attr + '*="url(#"]').forEach(function (el) {
        el.setAttribute(attr, el.getAttribute(attr).replace(/url\(#([^)]+)\)/g, function (_, id) {
          return 'url(' + docUrl + '#' + id + ')';
        }));
      });
    });
  }
  fixSvgFragments();

  /* 6. Progressive clean-URL navigation on HTTP(S) (file:// keeps native .html relative links) */
  if (location.protocol === 'http:' || location.protocol === 'https:') {
    document.addEventListener('click', function (e) {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
      if (!a || a.target === '_blank' || a.hasAttribute('download')) return;
      var raw = a.getAttribute('href') || '';
      if (raw.charAt(0) === '#' || /^(https?:|mailto:|tel:|data:)/i.test(raw)) return;
      var u;
      try { u = new URL(raw, document.baseURI || location.href); } catch (err) { return; }
      if (u.origin !== location.origin || !/\.html$/i.test(u.pathname)) return;
      if (location.hostname === '127.0.0.1' || location.hostname === 'localhost') return;
      u.pathname = u.pathname.replace(/\/index\.html$/, '/').replace(/\.html$/, '');
      e.preventDefault();
      location.href = u.href;
    });
  }

  /* 6b. Download OS tab switcher (progressive, keyboard accessible) */
  var osTabs = Array.prototype.slice.call(document.querySelectorAll('.os-tab-btn[data-os-tab]'));
  if (osTabs.length) {
    var setOs = function (key, focus) {
      osTabs.forEach(function (b) {
        var on = b.getAttribute('data-os-tab') === key;
        b.setAttribute('aria-selected', on ? 'true' : 'false');
        b.setAttribute('tabindex', on ? '0' : '-1');
        b.classList.toggle('on', on);
        if (on && focus) b.focus();
        var panel = document.getElementById('osPanel-' + b.getAttribute('data-os-tab'));
        if (panel) panel.hidden = !on;
      });
    };
    var osNoteEl = document.getElementById('dlxAutoOsText');
    var setBilingText = function (el, zh, en) {
      if (!el) return;
      el.setAttribute('data-zh', zh);
      el.setAttribute('data-en', en);
      el.textContent = (window.OllamaxI18n && window.OllamaxI18n.lang === 'en') ? en : zh;
    };
    var osLabels = { windows: 'Windows', macos: 'macOS', linux: 'Linux' };
    var applyOsNote = function (key, auto) {
      if (!osNoteEl || !osLabels[key]) return;
      var label = osLabels[key];
      if (auto) {
        setBilingText(osNoteEl,
          '已识别你的设备可能是 ' + label + '，已为你切换到对应面板（手动切换可查看其他平台）。',
          'Detected ' + label + ' on this device — switched to the matching tab for you.');
      } else {
        setBilingText(osNoteEl,
          '当前查看：' + label + ' · 点击上方标签可切换平台。',
          'Viewing: ' + label + ' · Switch tabs above to inspect other platforms.');
      }
    };
    osTabs.forEach(function (b, idx) {
      b.addEventListener('click', function () { setOs(b.getAttribute('data-os-tab')); applyOsNote(b.getAttribute('data-os-tab'), false); });
      b.addEventListener('keydown', function (e) {
        var n = null;
        if (e.key === 'ArrowRight') n = (idx + 1) % osTabs.length;
        if (e.key === 'ArrowLeft') n = (idx - 1 + osTabs.length) % osTabs.length;
        if (n !== null) { e.preventDefault(); setOs(osTabs[n].getAttribute('data-os-tab'), true); applyOsNote(osTabs[n].getAttribute('data-os-tab'), false); }
      });
    });
    if (osNoteEl) {
      var ua = (navigator.userAgent || '') + ' ' + (navigator.platform || '');
      var isMobileUA = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
      var detected = '';
      if (/Windows/i.test(ua)) detected = 'windows';
      else if (/Macintosh|Mac OS X|MacIntel/i.test(ua)) detected = 'macos';
      else if (/Linux|X11|CrOS/i.test(ua)) detected = 'linux';
      if (isMobileUA) {
        setBilingText(osNoteEl,
          '正在使用手机浏览？可先把直链发到 Windows 电脑下载，或直接用网页版试玩。',
          'On a phone or tablet? Send the link to your Windows PC, or use the web playground directly.');
      } else if (detected && detected !== 'windows') {
        setOs(detected, false);
        applyOsNote(detected, true);
      }
    }
  }

  /* 6c. Download page local SHA-256 verifier (100% on-device via crypto.subtle, zero upload)
        Official digest is driven by installer_meta.json (empty while release is unpublished — NEVER hardcoded to an older release),
        and can be refreshed on demand by clicking #dlxCheckReleaseBtn (zero external requests on page load). */
  var dlSection = document.getElementById('download');
  var verifyInput = document.getElementById('dlVerifyInput');
  var verifyDrop = document.getElementById('dlVerifyDrop');
  var vrBox = document.getElementById('dlVerifyResult');
  var vrStatus = document.getElementById('dlVerifyStatus');
  var vrSize = document.getElementById('dlVerifySize');
  var vrHash = document.getElementById('dlVerifyHashText');

  var biText = function (el, zh, en) {
    if (!el) return;
    el.setAttribute('data-zh', zh);
    el.setAttribute('data-en', en);
    var lang = (window.OllamaxI18n && window.OllamaxI18n.lang === 'en') ? 'en' : 'zh';
    el.textContent = lang === 'en' ? en : zh;
  };
  var isHex64 = function (v) { return /^[0-9a-f]{64}$/.test(String(v || '').toLowerCase()); };
  var safeGhReleaseUrl = function (u) {
    return typeof u === 'string' && u.indexOf('https://github.com/ollamax/ollamax/releases/') === 0 ? u : '';
  };

  var installerTag = (dlSection && dlSection.getAttribute('data-installer-tag')) || (dlSection ? (dlSection.getAttribute('data-tag') || '') : '') || (document.documentElement.getAttribute('data-app-version') || '');
  var prevTag = (dlSection && dlSection.getAttribute('data-prev-tag')) || '';
  var prevSha = (dlSection && dlSection.getAttribute('data-prev-sha') || '').toLowerCase();
  if (!isHex64(prevSha)) prevSha = '';
  var domOfficialSha = (dlSection && dlSection.getAttribute('data-installer-sha') || '').toLowerCase();
  if (!isHex64(domOfficialSha)) domOfficialSha = '';
  var liveOfficialSha = '';
  var liveOfficialSbomSha = '';

  var currentExpectedSha = function () { return liveOfficialSha || domOfficialSha; };

  var syncHashPanelUi = function () {
    var effSha = currentExpectedSha();
    var shaTextEl = document.getElementById('shaHashText');
    var shaPrefixEl = document.getElementById('dlxShaPrefixText');
    var shaCopyBtn = document.querySelector('[data-copy-target="shaHashText"]');
    if (shaTextEl) shaTextEl.textContent = effSha || 'pending — see SHA256SUMS.txt';
    if (shaPrefixEl) shaPrefixEl.textContent = effSha ? (effSha.slice(0, 8) + '…' + effSha.slice(-6)) : 'pending';
    if (shaCopyBtn) shaCopyBtn.disabled = !effSha;

    var sbomTextEl = document.getElementById('sbomHashText');
    var sbomCopyBtn = document.querySelector('[data-copy-target="sbomHashText"]');
    if (sbomTextEl && liveOfficialSbomSha) sbomTextEl.textContent = liveOfficialSbomSha;
    if (sbomCopyBtn) sbomCopyBtn.disabled = !(isHex64(sbomTextEl ? sbomTextEl.textContent : '') || isHex64(liveOfficialSbomSha));

    if (dlSection) dlSection.setAttribute('data-live-sha', effSha);
  };
  syncHashPanelUi();

  if (verifyInput && verifyDrop && vrBox && vrStatus) {
    var toHex = function (buf) {
      var b = new Uint8Array(buf), s = '';
      for (var i = 0; i < b.length; i++) s += (b[i] < 16 ? '0' : '') + b[i].toString(16);
      return s;
    };
    var vrMode = function (mode) {
      vrBox.classList.remove('is-ok', 'is-bad', 'is-prev');
      vrBox.setAttribute('data-result', mode || '');
      if (mode === 'ok') vrBox.classList.add('is-ok');
      else if (mode === 'bad') vrBox.classList.add('is-bad');
      else if (mode === 'prev') vrBox.classList.add('is-prev');
    };
    var verifyFile = function (file) {
      if (!file) return;
      vrBox.hidden = false;
      vrMode('');
      vrBox.setAttribute('data-result', 'computing');
      if (vrHash) vrHash.textContent = '';
      if (vrSize) vrSize.textContent = file.size ? (file.size / 1048576).toFixed(2) + ' MB (' + file.size.toLocaleString('en-US') + ' B)' : '';
      if (file.size > 512 * 1048576) {
        biText(vrStatus, '文件超过 512 MB，请在终端用 Get-FileHash 校验', 'File exceeds 512 MB — use Get-FileHash in terminal');
        vrMode('bad');
        return;
      }
      if (!(window.crypto && window.crypto.subtle && typeof file.arrayBuffer === 'function')) {
        biText(vrStatus, '当前环境不支持本地哈希计算，请复制 PowerShell 命令校验', 'Web Crypto unavailable here — use the PowerShell command');
        vrMode('bad');
        return;
      }
      biText(vrStatus, '正在本机计算 SHA-256…', 'Computing SHA-256 locally…');
      file.arrayBuffer().then(function (buf) {
        return window.crypto.subtle.digest('SHA-256', buf);
      }).then(function (digest) {
        var hex = toHex(digest);
        if (vrHash) vrHash.textContent = hex;
        var expected = currentExpectedSha();
        var isCurrentTagPub = !!(dlSection && dlSection.getAttribute('data-release-published') === 'true');
        if (expected && hex === expected) {
          biText(vrStatus, 'SHA-256 完全匹配 · 与官方 ' + installerTag + ' 安装包一致 ✓', 'SHA-256 matches official ' + installerTag + ' installer ✓');
          vrMode('ok');
        } else if (prevSha && hex === prevSha) {
          biText(vrStatus, '这是已发布的 ' + prevTag + ' 安装包，不是当前页面校验目标 ' + installerTag + (isCurrentTagPub ? '' : '（beta 预发布期线上可下载的仍是 ' + prevTag + '）'), 'This is the published ' + prevTag + ' installer, not the target ' + installerTag + ' build');
          vrMode('prev');
        } else if (!expected) {
          biText(vrStatus, '已在本机算出 SHA-256（见下方）。' + installerTag + ' 官方哈希尚未录入，请对照 SHA256SUMS.txt 核对，或点上方「检测 Release 是否已发布」自动同步', 'Local SHA-256 computed below. Official ' + installerTag + ' digest not recorded yet — compare with SHA256SUMS.txt or click "Check Release" above');
          vrMode('prev');
        } else {
          biText(vrStatus, '哈希不一致 · 与官方 ' + installerTag + ' 指纹不符，请勿运行并重新下载', 'SHA-256 mismatch with official ' + installerTag + ' — do not run, re-download');
          vrMode('bad');
        }
      }).catch(function () {
        biText(vrStatus, '读取文件失败，请重试或使用 PowerShell 校验', 'Could not read file — retry or use PowerShell');
        vrMode('bad');
      });
    };
    verifyInput.addEventListener('change', function () {
      if (verifyInput.files && verifyInput.files[0]) verifyFile(verifyInput.files[0]);
    });
    ['dragenter', 'dragover'].forEach(function (ev) {
      verifyDrop.addEventListener(ev, function (e) { e.preventDefault(); verifyDrop.classList.add('is-drag'); });
    });
    ['dragleave', 'drop'].forEach(function (ev) {
      verifyDrop.addEventListener(ev, function (e) { e.preventDefault(); verifyDrop.classList.remove('is-drag'); });
    });
    verifyDrop.addEventListener('drop', function (e) {
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) verifyFile(e.dataTransfer.files[0]);
    });
  }

  /* 6d. Download page on-demand GitHub Release check (runs ONLY on explicit user click; zero load-time API calls) */
  var checkBtn = document.getElementById('dlxCheckReleaseBtn');
  var liveStatus = document.getElementById('dlxLiveReleaseStatus');
  var preBanner = document.getElementById('dlxPrereleaseBanner');
  if (checkBtn && liveStatus && dlSection) {
    var apiUrl = dlSection.getAttribute('data-api-url') || ('https://api.github.com/repos/ollamax/ollamax/releases/tags/' + encodeURIComponent(installerTag));
    var setLiveState = function (st, zh, en) {
      liveStatus.hidden = false;
      liveStatus.setAttribute('data-live-state', st);
      biText(liveStatus, zh, en);
      dlSection.setAttribute('data-live-check-state', st);
    };
    var assetDigest = function (a) {
      if (!a || typeof a.digest !== 'string') return '';
      var m = /^sha256:([0-9a-f]{64})$/i.exec(a.digest);
      return m ? m[1].toLowerCase() : '';
    };
    checkBtn.addEventListener('click', function () {
      if (checkBtn.disabled) return;
      checkBtn.disabled = true;
      biText(checkBtn, '正在向 GitHub 查询 Release…', 'Querying GitHub Releases…');
      var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      var timer = setTimeout(function () { try { if (ctrl) ctrl.abort(); } catch (e0) {} }, 8000);
      var opts = { method: 'GET', cache: 'no-store', headers: { Accept: 'application/vnd.github+json' } };
      if (ctrl) opts.signal = ctrl.signal;
      fetch(apiUrl, opts).then(function (res) {
        clearTimeout(timer);
        var code = res.status;
        if (code === 404) {
          setLiveState('unpublished',
            'GitHub 上尚未发布 ' + installerTag + ' Release（HTTP 404）。当前线上最新可下载安装包仍是 ' + prevTag + '，可直接用上方「下载 ' + prevTag + '」按钮获取，或查看 Release 列表页。',
            installerTag + ' Release is not published on GitHub yet (HTTP 404). The latest downloadable installer is still ' + prevTag + ' — use the "' + prevTag + ' download" button above or check the Releases page.');
          return null;
        }
        if (code === 403 || code === 429) {
          setLiveState('ratelimited',
            'GitHub API 限流中（HTTP ' + code + '，共享出口 IP 常见），这不代表 Release 不存在。请直接点「发布说明 ↗」或上方 Release 链接在浏览器中人工核对。',
            'GitHub API rate limit hit (HTTP ' + code + ', common on shared IPs). This does NOT mean the Release is missing — open the Release page link directly to verify.');
          return null;
        }
        if (!res.ok) {
          setLiveState('error', 'GitHub 返回异常状态 HTTP ' + code + '，请稍后重试或直接打开 Release 页面查看。', 'GitHub returned HTTP ' + code + '. Retry later or open the Release page directly.');
          return null;
        }
        return res.json().then(function (data) {
          if (!data || typeof data !== 'object' || Array.isArray(data)) {
            setLiveState('error', 'GitHub 返回的数据格式异常，请直接打开 Release 页面核对。', 'Unexpected GitHub API payload — open the Release page directly to verify.');
            return;
          }
          var assets = Array.isArray(data.assets) ? data.assets : [];
          var names = assets.map(function (a) { return a && typeof a.name === 'string' ? a.name : ''; });
          var hasExe = names.indexOf('OllamaxSetup.exe') !== -1;
          var hasSums = names.indexOf('SHA256SUMS.txt') !== -1;
          var hasSbom = names.indexOf('sbom.cyclonedx.json') !== -1;
          var hasSig = names.indexOf('OllamaxSetup.exe.sigstore.json') !== -1;
          var tagLabel = typeof data.tag_name === 'string' ? data.tag_name : installerTag;
          var htmlUrl = safeGhReleaseUrl(data.html_url) || ('https://github.com/ollamax/ollamax/releases/tag/' + encodeURIComponent(installerTag));

          var relLinkA = document.getElementById('dlxLiveReleasePageLink');
          if (relLinkA) relLinkA.setAttribute('href', htmlUrl);

          if (!hasExe) {
            setLiveState('partial',
              tagLabel + ' Release 已创建，但附件中暂未找到 OllamaxSetup.exe（可能正在上传）。已挂载附件数：' + assets.length + '，请稍后再检测。',
              tagLabel + ' Release exists, but OllamaxSetup.exe asset is not attached yet (upload may be in progress). Total assets: ' + assets.length + '. Check again shortly.');
            return;
          }

          var exeAsset = assets.filter(function (a) { return a && a.name === 'OllamaxSetup.exe'; })[0];
          var exeSha = assetDigest(exeAsset);
          var exeSize = (exeAsset && typeof exeAsset.size === 'number' && exeAsset.size > 0) ? exeAsset.size : 0;
          if (exeSha) liveOfficialSha = exeSha;
          var sbomAsset = assets.filter(function (a) { return a && a.name === 'sbom.cyclonedx.json'; })[0];
          var sbomSha = assetDigest(sbomAsset);
          if (sbomSha) liveOfficialSbomSha = sbomSha;

          domOfficialSha = '';
          syncHashPanelUi();

          var sizeLabel = exeSize ? (exeSize / 1048576).toFixed(1) + ' MB' : '';
          var exactEl = document.getElementById('dlxSizeExact');
          if (exactEl && exeSize) exactEl.textContent = exeSize.toLocaleString('en-US') + ' B';
          var btnSizeEl = document.querySelector('.dlx-primary-btn .dlx-btn-size');
          if (btnSizeEl && sizeLabel) btnSizeEl.textContent = sizeLabel;
          var platSizeEl = document.getElementById('dlxPlatformSize');
          if (platSizeEl && sizeLabel) platSizeEl.textContent = 'Windows x64 · ' + sizeLabel;

          if (preBanner) preBanner.setAttribute('data-state', 'true');
          dlSection.setAttribute('data-release-published', 'true');
          var pubBadge = document.getElementById('dlxHashVerifiedBadge');
          var pendBadge = document.getElementById('dlxHashPendingBadge');
          if (pubBadge && (exeSha || hasSums)) pubBadge.setAttribute('data-state', 'true');
          if (pendBadge && exeSha) pendBadge.setAttribute('data-state', 'true');
          if (pendBadge && !exeSha) {
            pendBadge.setAttribute('data-state', 'false');
            biText(pendBadge, 'Release 已发布，但 GitHub 未提供 asset digest，请以 SHA256SUMS.txt 为准', 'Release published, but no asset digest returned — compare against SHA256SUMS.txt');
          }

          var supplyZh = '附件实况：SHA256SUMS.txt ' + (hasSums ? '已挂载 ✓' : '未挂载') + '、SBOM ' + (hasSbom ? '已挂载 ✓' : '未挂载（待 hardening 工作流补齐）') + '、Sigstore ' + (hasSig ? '已挂载 ✓' : '未挂载');
          var supplyEn = 'Live assets: SHA256SUMS.txt ' + (hasSums ? 'present' : 'not attached') + ', SBOM ' + (hasSbom ? 'present' : 'not attached (awaiting hardening workflow)') + ', Sigstore ' + (hasSig ? 'present' : 'not attached');

          var sbomP = document.querySelector('.dlx-sbom-p');
          if (sbomP) biText(sbomP,
            '官方哈希已同步。' + supplyZh + '。点下方链接可直达对应 Release 附件。',
            'Official digest synced. ' + supplyEn + '.');

          var sbomLink = document.getElementById('dlxSbomSizeLink');
          if (sbomLink && sbomAsset && typeof sbomAsset.size === 'number') sbomLink.textContent = 'SBOM (' + Math.round(sbomAsset.size / 1024) + ' KB) ↗';

          if (exeSha) {
            setLiveState('published',
              '✓ ' + installerTag + ' Release 已在 GitHub 发布！官方 SHA-256 已从 Release asset digest 同步到本页（可直接拖入安装包验真）。' + supplyZh + '（若页面未自动刷新，可手动刷新一次获取服务端最新静态清单。）',
              '✓ ' + installerTag + ' Release is published on GitHub! Official SHA-256 synced from Release asset digest into this page. ' + supplyEn + '.');
          } else {
            setLiveState('published_nohash',
              installerTag + ' Release 已挂载安装包（' + (sizeLabel || '大小未知') + '），但 GitHub 未返回 asset digest。请点击 SHA256SUMS.txt 链接人工核对哈希。' + supplyZh,
              installerTag + ' Release has the installer (' + (sizeLabel || 'size unknown') + '), but GitHub returned no asset digest. Verify against SHA256SUMS.txt directly. ' + supplyEn);
          }
          window.__ollamaxLastCheckedTag = tagLabel;
        });
      }).catch(function () {
        clearTimeout(timer);
        setLiveState('error',
          '连接 GitHub API 失败或超时（本机网络受限/跨域波动），Release 状态未改变。请直接点「发布说明 ↗」在浏览器中打开核对。',
          'Could not reach GitHub API (network/timeout). Release status unchanged — open "Release notes ↗" directly to verify.');
      }).then(function () {
        checkBtn.disabled = false;
        biText(checkBtn, '重新检测 Release 状态', 'Re-check Release status');
      });
    });
  }

  /* 7. Home page latest-3 main commits strip (local snapshot only, zero extra API calls) */
  var hcList = document.getElementById('homeCommitList');
  if (hcList) {
    var hcSnapEl = document.getElementById('commitsSnapshot');
    var hcItems = [];
    try {
      var hcRaw = JSON.parse(hcSnapEl ? hcSnapEl.textContent : '{"commits":[]}');
      if (hcRaw && Array.isArray(hcRaw.commits)) hcItems = hcRaw.commits.slice(0, 3);
    } catch (e) {}
    hcList.innerHTML = '';
    if (!hcItems.length) {
      var emptyP = document.createElement('div');
      emptyP.className = 'home-cm-row';
      var sp = document.createElement('span');
      sp.className = 'home-cm-msg';
      sp.setAttribute('data-zh', '暂未获取到提交快照，前往 GitHub 查看最新动态');
      sp.setAttribute('data-en', 'Snapshot unavailable — view latest commits on GitHub');
      sp.textContent = sp.getAttribute(window.OllamaxI18n && window.OllamaxI18n.lang === 'en' ? 'data-en' : 'data-zh');
      emptyP.appendChild(sp);
      hcList.appendChild(emptyP);
    } else {
      hcItems.forEach(function (c) {
        var a = document.createElement('a');
        a.className = 'home-cm-row';
        a.href = c.url || 'https://github.com/ollamax/ollamax/commits/main';
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.setAttribute('data-nolang', '');
        var dot = document.createElement('span');
        dot.className = 'home-cm-dot';
        dot.setAttribute('aria-hidden', 'true');
        var msg = document.createElement('span');
        msg.className = 'home-cm-msg';
        msg.textContent = String(c.message || '').split('\n')[0];
        var sha = document.createElement('code');
        sha.className = 'home-cm-sha';
        sha.textContent = String(c.sha || '').slice(0, 7);
        var dt = document.createElement('time');
        dt.className = 'home-cm-date';
        dt.setAttribute('datetime', c.date || '');
        dt.textContent = String(c.date || '').slice(0, 10);
        a.appendChild(dot); a.appendChild(msg); a.appendChild(sha); a.appendChild(dt);
        hcList.appendChild(a);
      });
    }
  }
})();

