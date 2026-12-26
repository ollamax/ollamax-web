# Ollamax Audit & Release Integrity Toolkit

![audit-ci](https://github.com/ollamax/ollamax-web/actions/workflows/audit-ci.yml/badge.svg)

Self-contained, zero-hardcoded-path audit, release-integrity and installer-verification toolkit for the **Ollamax** multi-page website and desktop release pipeline.

面向 **Ollamax** 多页官网与桌面端发布流水线的自包含审计守卫、双轨版本/发行元数据引擎与安装包哈希验真工具集。**不含本机绝对路径、不依赖预构建产物也能在干净环境中一键跑通（GitHub Actions CI 实测自动运行）。**

---

## Why this toolkit exists

Ollamax Web ships fast (`<installerTag>-web.X` dual-track versioning, immutable sealed zips per `-web.X` build, cache-busting fingerprint URLs). Moving fast breaks things silently unless guards, version invariants, and SHA-256 honesty checks are enforced by code rather than by memory.

This toolkit open-sources the **standalone guard + release-integrity core** so anyone can:

1. Audit **any unpacked Ollamax website directory or unpacked release `.zip`** against all **6 static guards** in ~0.6 seconds.
2. Run **31 unit / mutation / CLI regression tests** (no Chromium, GPU, or large assets required) in ~3–6 seconds.
3. Operate the **dual-track version & changelog lineage engine** (`tool/lib/web_version.py`, `tool/bump_web.py`) and **SHA-256-honest release metadata engine** (`tool/release_meta.py`) with atomic on-error protection.
4. Verify a downloaded `OllamaxSetup.exe` locally against `SHA256SUMS.txt` (from local file or GitHub Release CDN URL — never hitting `api.github.com` rate limits) and `src/data/installer_meta.json`, **without uploading any file to any server**.

> Scope note: the full website harness additionally contains 13 Playwright browser E2E lanes, 1,492 multi-viewport layout/workbench stress assertions (sharded via `tool/run_all.py`), real non-mock WebLLM browser inference tests (`tool/e2e/e2e_real_webllm.py`) and the deterministic ESM site builder (`tool/build.py`). Those browser/build scripts require `src/` page templates, fonts and Chromium and are distributed in the full portable toolkit bundle alongside `dist/`. Everything inside **this `audit/` directory** runs cleanly after a plain `git clone`.

---

## Quickstart (English)

Requirements: **Python ≥ 3.10**, **Node.js 22** (`bundle_guard` invokes `node --experimental-vm-modules` for native ESM `vm.SourceTextModule` syntax checks and reports a guard failure if Node rejects the flag or cannot execute).

```bash
git clone https://github.com/ollamax/ollamax-web.git
cd ollamax-web/audit

python3 -m pip install -r requirements.txt   # beautifulsoup4 + lxml

# Run 31 unit/mutation/CLI tests + 6 guards on the built-in 7-page clean fixture:
python3 run_audit.py

# Also run all 6 static guards against your own unpacked site / unpacked release zip:
python3 run_audit.py --site /path/to/unpacked/ollamax-site

# Or invoke the guard runner directly (prints full per-guard report JSON):
python3 tool/guards/run_guards.py /path/to/unpacked/ollamax-site
```

Environment variables:
- `NODE_BIN`: override `node` executable path (defaults to `os.environ['NODE_BIN']` → `shutil.which('node')` → `'node'`).
- `OLLAMAX_SITE_DIR`: default site directory for `python3 tool/guards/run_guards.py` when no positional argument is passed.

## 中文快速上手

环境依赖：**Python ≥ 3.10**、**Node.js ≥ 18**（推荐 Node 22，开启 `vm.SourceTextModule` 原生 ESM 语法检查）。

```bash
pip install -r requirements.txt
python3 run_audit.py                         # 内置合成 7 页干净站点：31 测试 + 6 守卫
python3 run_audit.py --site /解压后的官网目录  # 审计你自己的已部署目录或官网压缩包解压目录
```

---

## The 6 Static Guards (`tool/guards/`)

| Guard | File | What it enforces |
|---|---|---|
| **G1 · HTML Integrity** | `html_guard.py` | Exactly the 7 expected pages (`index`, `playground`, `download`, `blueprint`, `brand`, `settings`, `releases`); identical `ul.gnav-links` top navigation and `footer.site-footer` across all 7 pages; zero duplicate `id` (and duplicate `id` attributes in one tag); zero nested `<a>`; zero broken same-page `#anchor`, cross-page `href`, `<script src>`, `<link href>`, SVG `<use>`, `url(#)`, `aria-*` or `label for` references; zero external scripts or stylesheets; `lang`, `<title>`, viewport meta, `<header id="gnav">`, per-page `PAGE_LANDMARKS` IDs; exactly 6 hand-drawn `.m-card` cards on `brand.html`; `settings.html#settings` never `hidden`; `data-zh` never placed on elements containing child buttons/links. |
| **G2 · CSS Custom Props & Containment** | `css_guard.py` | Every `var(--token)` without fallback must resolve to a defined CSS custom property or a JS-runtime allowlist entry (`--mx`, `--my`, `--fill`) that is **actually set in JS or inline styles**; requires `.pg-sec [hidden]{display:none!important}` (prevents `display:flex` overriding `hidden`) and `prefers-reduced-motion` media query. |
| **G3 · Architecture, Decoupling & Privacy** | `arch_guard.py` | Heavy `playground.*` bundle loads **only** on `playground.html`, `releases.*` only on `releases.html`, `settings.*` never on non-settings pages; scripts on `dist/` contain no `eval(` or `new Function(`, never external `src`, and `target="_blank"` always carries `rel` containing `noopener`; `<img src="http...">` forbidden; runtime trackers (`hm.baidu.com`, `googletagmanager`, `sentry.io`, …) forbidden; when `src/` checkout exists, also enforces source invariants (`import.meta`, barrel exports, circularity, DOM boundary rules) — skipped gracefully when auditing a deployed directory without `src/`. |
| **G4 · Fingerprint & Version Alignment** | `version_guard.py` | `version.json` schema `ollamax-build-fingerprint/v1` with 16-hex `buildId`, `pages` map matching the exact 7 HTML files; each HTML `<html>` carries exactly 1 each of `data-build-id`, `data-page-file`, `data-web-version`, `data-web-seq`, `data-app-version` matching `version.json`; `tag == productInstaller`, `version == tag.lstrip('v')`, `webVersion == f"{tag}-web.{webSeq}"` and must NOT equal bare `tag` or legacy `web v4` strings; **unreleased baseline invariant**: when `installerReleasePublished` is false, `installerSha256` must be null/empty and `download.html` must carry `data-installer-sha=""` with `shaHashText` not containing any 64-hex hash (never display another build's hash for an unpublished installer!). |
| **G5 · Bundle Determinism & JS Syntax** | `bundle_guard.py` + `tool/lib/bundle_esm.py` | Zero-dependency deterministic ESM-to-IIFE bundler (`bundle_esm`) produces byte-identical output across two runs and rejects circular dependencies (`BundleError`); scans `.mjs` modules with Node `vm.SourceTextModule` and **every inline `<script>` and every external `<script src>` of all 7 pages** with Node `vm.Script` syntax checking; validates every `<script type="application/json">` / `ld+json` block parses as JSON. |
| **G6/G7 · Head Boot, Offline & Privacy** | `head_boot_guard.py` | Inline `<head>` boot `<script>` runs **before** `<style>` and `<link rel="stylesheet">` (so dark mode never flashes white) and contains `ollamax-theme`, `ollamax-lang`, `no-js` tokens; `<html>` has `data-page="..."`; zero external `<link href="http...">` or `<img src="http...">`; zero hardcoded third-party analytics / APM hosts anywhere in page text. |

---

## Dual-track Version & SHA-256 Honesty Engine (`tool/lib/`, `tool/`)

### Design invariants
- Format: `{installerTag}-web.{webSeq}` (e.g. `v0.0.0.1-beta2-web.1`). `installerTag` matches the GitHub Release installer tag (`vX.Y.Z[-betaN]` or `vX.Y.Z.W-betaN`); `-web.X` increments on same-baseline web iterations and **resets to `web.1`** on installer baseline switches.
- Cross-baseline `web.1` disambiguation: every release record carries a unique `lineageOrder` and unique `id`. Old baseline `web.1` (`id='web-1'`, `baseline='v0.0.0.1-beta1'`) is **sealed intact** (`isLiveBuild=False`, previous page fingerprints/buildId sealed from `version.json`), never overwritten. Bare `web.X` searches prefer the current baseline; full version strings and hashes pinpoint exact builds.
- **SHA-256 honesty**: `releasePublished=false` forbids any concrete `installerSha256`/`sbomSha256`/size on the new baseline (raises `ValueError`), while requiring a valid, distinct `previousPublishedTag` + 64-hex `previousPublishedInstallerSha256` so fallback downloads remain verifiable. `release_meta.py` validates before writing, so bogus inputs exit `2` and leave `installer_meta.json` byte-identical.

### Commands

```bash
# Bump -web.X within current baseline and prepend bilingual changelog (validate & write):
python3 tool/bump_web.py --item "fix:修复了检索偶发不命中|Fixed occasional lookup miss"

# Switch installer baseline and reset -web.X to web.1, sealing previous baseline metadata as fallback:
python3 tool/bump_web.py --installer-tag v0.0.0.1-beta3   --zh "客户端基线切换至 beta3" --en "Switch installer baseline to beta3"
# Preview only without touching files:
python3 tool/bump_web.py --root /tmp/my-site-copy --item "improve:优化加载|Faster load" --dry-run

# After a GitHub Release is REALLY published and verified against SHA256SUMS.txt:
python3 tool/release_meta.py --mark-published   --installer-sha256 <64hex> --installer-size 26814206   --sbom-sha256 <64hex> --sbom-size 600700   --source "SHA256SUMS.txt verified (YYYY-MM-DD)"

# Roll back to honest pre-release mode (clears concrete hashes, preserves fallback):
python3 tool/release_meta.py --mark-unpublished
```

All CLI tools accept `--root DIR` (default: the `audit/` toolkit root, which holds `src/data` and `version.json`) so tests and CI run in isolated temporary directories without mutating tracked data.

---

## Offline Installer SHA-256 Verifier (`scripts/verify_release_assets.py`)

Pure Python standard library, chunked 4 MiB reads, **files never leave your machine**.

```bash
# 1) Verify against GitHub Release SHA256SUMS.txt over direct release-asset CDN URL
#    (does NOT use api.github.com -> avoids anonymous 60 req/hr rate-limit 403):
python3 scripts/verify_release_assets.py --file ./OllamaxSetup.exe --tag v0.0.0.1-beta2

# 2) Verify against a downloaded SHA256SUMS.txt file:
python3 scripts/verify_release_assets.py --file ./OllamaxSetup.exe --sums-file ./SHA256SUMS.txt

# 3) Verify against an explicit expected SHA-256:
python3 scripts/verify_release_assets.py --file ./OllamaxSetup.exe --expected-sha 72f2f9bf...
```

Exit codes: `0` all supplied reference hashes match local file SHA-256; `1` mismatch (or network/parse failure when `--tag` requested); `2` invalid CLI arguments or missing local file.

Example of real verified `v0.0.0.1-beta2` references (present in `src/data/installer_meta.json`):
- `OllamaxSetup.exe`: **26,814,206 bytes**, SHA-256 `72f2f9bfc57f86c1cc17e6b864debea6dc510611f70d83aec581f961b746b5d2`
- `sbom.cyclonedx.json`: **600,700 bytes**, SHA-256 `b70e0d8d1e008c03157e0f69bb8003db46e2ef1aaff27b69c51592dc8c417b20`

> Note: this repository checks file hash integrity. Sigstore/cosign signature verification (`.sigstore.json` bundles) is a separate step requiring the `cosign` binary and is not claimed by this script.

---

## Real bugs caught by self-audit (and now regression-tested)

1. **G5 `dict` iteration bug in `run_guards.py`** (discovered while preparing this open-source repo):
   Previously `g5()` called `bundle_guard.check_site(page_texts, ...)` where `page_texts` is a `dict` mapping `filename -> html_text`, while `check_site` ran `list(html_texts)`. Iterating a Python dict yields its **keys** (`'index.html'`, `'brand.html'`, …), so G5 parsed 7 bare filename strings as HTML and checked **almost zero page scripts** (still reporting `pages_scanned: 7`).
   **Fix**: `bundle_guard.check_site(list(page_texts.values()), ...)`.
   **Regression tests**: `test_01` asserts `unique_scripts_checked >= 10` on the clean fixture; `test_13`/`test_14`/`test_15` inject broken inline JS, broken external JS, and malformed JSON blocks and assert G5 fails. Re-introducing the dict bug was experimentally confirmed to fail `test_01` (`meta-mutation` verified).
2. **Partial-set sharding coverage loss in workbench stress runner** (fixed in full toolkit `tool/regression/stress_test.py`):
   Slicing two different-length viewport lists (`wb_geo` 13 items vs `wb_full` 7 items subset) independently by shard index caused every full-interaction viewport to fall on even indices in both lists, making the `1/2` shard's filtered `full_viewports` empty and silently dropping 106 deep-interaction checks. Fixed by deterministic balanced interleaving (`wb_geo_balanced`) before slicing, preserving exact multiset equality with unsharded baseline.

---

## Repository layout

```text
../.github/workflows/audit-ci.yml  # GitHub Actions CI at repo root (working-directory: audit; Python 3.12 + Node 22, runs run_audit.py on audit/** changes)
run_audit.py                    # Unified runner (31 tests + 6 fixture guards + optional --site audit)
requirements.txt                # beautifulsoup4, lxml
tool/
  lib/web_version.py            # Pure dual-track version, lineage, catalog & installer_meta validators
  lib/bundle_esm.py             # Deterministic zero-dependency ESM -> IIFE bundler
  bump_web.py                   # -web.X bump & baseline-switch CLI (atomic validate-before-write)
  release_meta.py               # Published / pre-release installer hash metadata CLI
  guards/
    html_guard.py               # G1
    css_guard.py                # G2
    arch_guard.py               # G3
    version_guard.py            # G4
    bundle_guard.py             # G5
    head_boot_guard.py          # G6/G7
    run_guards.py               # Unified guard runner (CLI + run_all_guards())
scripts/
  verify_release_assets.py      # Offline / CDN SHA256SUMS.txt / meta installer verifier
src/data/
  web_releases.json             # Real current dual-track release & archive catalog
  installer_meta.json           # Real current installer SHA-256 / size / previous fallback metadata
version.json                    # Real current build fingerprint manifest (used by bump_web sealing)
tests/                          # Synthetic 7-page fixture + 31 unit / mutation / CLI tests
```

## License

MIT — see [LICENSE](LICENSE).
