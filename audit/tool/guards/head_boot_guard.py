"""
Guard 6 & 7 · Head Anti-FOUC Boot Order + Offline & Analytics Privacy Guard (Multi-Page)
"""
import re


def check(html_text, site_root=None):
    failures = []
    head_m = re.search(r'<head>([\s\S]*?)</head>', html_text, re.I)
    if not head_m:
        return ['missing <head> block'], {}
    head = head_m.group(1)

    script_pos = head.find('<script>')
    style_pos = head.find('<style')
    css_link_m = re.search(r'<link\b[^>]*rel=["\']stylesheet["\']', head, re.I)
    css_link_pos = css_link_m.start() if css_link_m else -1
    next_block_pos = min([x for x in (style_pos, css_link_pos) if x != -1], default=-1)

    if script_pos == -1:
        failures.append('no synchronous inline boot script in <head>')
    elif next_block_pos != -1 and script_pos > next_block_pos:
        failures.append('<head> boot script comes AFTER <style> or stylesheet <link> (theme could flash before script runs)')
    if "ollamax-theme" not in head or "ollamax-lang" not in head:
        failures.append('head boot script does not pre-apply saved theme/lang from localStorage')
    if 'no-js' not in head:
        failures.append('head boot script does not clear no-js class for progressive enhancement')
    if not re.search(r'<html\b[^>]*\bdata-page="', html_text):
        failures.append('missing data-page attribute on <html> for multi-page routing')

    low = html_text.lower()
    for bad in ('hm.baidu.com', 'googletagmanager', 'google-analytics', 'sentry.io', 'apmplus', 'volces.com/apm', 'workbuddy'):
        if bad in low:
            failures.append(f'third-party analytics/telemetry string present: {bad}')

    ext_links = re.findall(r'<link\b[^>]*href=["\']https?://[^"\']*["\']', html_text, re.I)
    if ext_links:
        failures.append(f'external <link> resources found (blocks offline zero-request startup): {ext_links[:3]}')
    ext_imgs = re.findall(r'<img\b[^>]*src=["\']https?://[^"\']*["\']', html_text, re.I)
    if ext_imgs:
        failures.append(f'external <img> resources found: {ext_imgs[:3]}')

    return failures, {
        'head_script_before_style_and_css_link': script_pos != -1 and (next_block_pos == -1 or script_pos < next_block_pos),
        'external_static_assets': len(ext_links) + len(ext_imgs),
    }
