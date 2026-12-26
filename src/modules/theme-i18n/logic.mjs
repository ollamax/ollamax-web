/**
 * Pure theme & language resolution (shared by browser i18n.js and Node unit tests).
 */
export function normalizeThemeMode(m) {
  return m === 'light' || m === 'dark' || m === 'system' ? m : 'system';
}

export function resolveTheme(mode, systemPrefersDark) {
  const m = normalizeThemeMode(mode);
  return m === 'system' ? (systemPrefersDark ? 'dark' : 'light') : m;
}

export function normalizeLangMode(m) {
  return m === 'zh' || m === 'en' || m === 'system' ? m : 'system';
}

export function detectLangFromNavigator(navLike) {
  const nav = navLike || {};
  const n = (nav.languages && nav.languages[0]) || nav.language || 'zh';
  return String(n).toLowerCase().indexOf('zh') === 0 ? 'zh' : 'en';
}

export function resolveLang(mode, detectedLang) {
  const m = normalizeLangMode(mode);
  if (m === 'zh' || m === 'en') return m;
  return detectedLang === 'en' ? 'en' : 'zh';
}

export function resolveLangFromContext(mode, navLike) {
  return resolveLang(mode, detectLangFromNavigator(navLike));
}
