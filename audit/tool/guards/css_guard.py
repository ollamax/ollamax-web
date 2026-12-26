"""
Guard 2 · CSS Custom Property Resolution & Responsive/Containment Hygiene (Multi-Page)
Every var(--token) in external site CSS + inline styles must resolve to a defined token,
a JS runtime-set token, or an explicit CSS-spec fallback var(--x, default).
"""
import os
import re

JS_RUNTIME_TOKENS = {'--mx', '--my', '--fill'}


def check(html_text, css_text=None, js_text=None, site_root=None):
    failures = []
    style_blocks = re.findall(r'<style\b[^>]*>([\s\S]*?)</style>', html_text, re.I)
    css_all = '\n'.join(style_blocks)
    if css_text is not None:
        css_all = css_text + '\n' + css_all
    elif site_root:
        for href in re.findall(r'<link\b[^>]*rel="stylesheet"[^>]*href=["\']([^"\']+)["\']', html_text, re.I):
            p = os.path.join(site_root, href.lstrip('./'))
            if os.path.isfile(p):
                css_all += '\n' + open(p, encoding='utf-8').read()

    inline_styles = '\n'.join(re.findall(r'\sstyle="([^"]*)"', html_text))

    defined = set(re.findall(r'(--[a-zA-Z0-9_-]+)\s*:', css_all))
    defined |= set(re.findall(r'(--[a-zA-Z0-9_-]+)\s*:', inline_styles))
    allowed = defined | JS_RUNTIME_TOKENS

    used_map = {}
    fallback_tokens = set()
    for m in re.finditer(r'var\(\s*(--[a-zA-Z0-9_-]+)\s*(,[^)]*)?\)', css_all):
        tok = m.group(1)
        if m.group(2) and m.group(2).strip().startswith(','):
            fallback_tokens.add(tok)
            continue
        used_map[tok] = used_map.get(tok, 0) + 1

    undefined = {k: n for k, n in used_map.items() if k not in allowed}
    if undefined:
        failures.append(f'undefined CSS custom properties referenced without fallback (silent initial style!): {undefined}')

    script_text = '\n'.join(re.findall(r'<script\b[^>]*>([\s\S]*?)</script>', html_text, re.I))
    if js_text is not None:
        script_text += '\n' + js_text
    elif site_root:
        for src in re.findall(r'<script\b[^>]*src=["\']([^"\']+)["\']', html_text, re.I):
            p = os.path.join(site_root, src.lstrip('./'))
            if os.path.isfile(p) and not src.startswith(('http:', 'https:')):
                script_text += '\n' + open(p, encoding='utf-8').read()

    unused_runtime_exceptions = []
    for t in JS_RUNTIME_TOKENS:
        if t not in defined and (t not in script_text) and (t not in inline_styles):
            unused_runtime_exceptions.append(t)
    if unused_runtime_exceptions:
        failures.append(f'JS_RUNTIME_TOKENS allowlist entries never set in JS: {unused_runtime_exceptions}')

    if '.pg-sec [hidden]' not in css_all:
        failures.append('missing .pg-sec [hidden] display:none!important guard (display:flex overrides hidden!)')
    if 'prefers-reduced-motion' not in css_all:
        failures.append('missing prefers-reduced-motion accessibility media query')

    return failures, {
        'css_bytes': len(css_all),
        'defined_tokens': len(defined),
        'strict_referenced_tokens': len(used_map),
        'fallback_tokens_with_default': sorted(fallback_tokens),
        'js_runtime_tokens_verified': len(JS_RUNTIME_TOKENS) - len(unused_runtime_exceptions),
    }
