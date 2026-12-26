"""E2E lane: chat privacy (memory-only default vs opt-in localStorage), two-stage delete/clear with 4s auto-disarm, theme/lang preservation."""
import sys
import os
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'lib'))
from playwright.sync_api import sync_playwright
from test_server import RunningServer
from e2e_base import LaneResult, CHROMIUM

R = LaneResult('e2e_pg_privacy_storage')
CHAT_KEY = 'ollamax-pg-chat-v1'

with RunningServer() as srv, sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=CHROMIUM, args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 1280, 'height': 900}, locale='zh-CN')
    pg = R.attach(ctx.new_page())
    pg.set_default_timeout(6000)
    pg.set_default_navigation_timeout(30000)
    pg.goto(srv.base_url + '/playground.html?pgtest=1', wait_until='domcontentloaded')
    pg.wait_for_function('() => !!window.OllamaxPlayground', timeout=8000)

    # Seed theme & lang preferences to verify deletion never wipes user preferences
    pg.evaluate("() => { localStorage.setItem('ollamax-theme', 'dark'); localStorage.setItem('ollamax-lang', 'zh'); }")
    pg.evaluate("() => window.OllamaxPlayground.__enableMockForTests({ loadMs: 40, intervalMs: 2, reply: '本地隐私测试回答' })")
    pg.evaluate('() => { void window.OllamaxPlayground.loadModel(); }')
    pg.wait_for_function('() => window.OllamaxPlayground.getState().phase === "ready"', timeout=5000)

    R.check('persistChat defaults to false (memory-only by default)', R.state(pg)['persistChat'] is False)
    R.check('persist checkbox unchecked by default', pg.locator('#pgPersistChat').is_checked() is False)

    pg.locator('#pgInput').fill('内存态秘密消息')
    pg.locator('#pgSendBtn').click()
    pg.wait_for_function("() => window.OllamaxPlayground.getState().lastAssistantMessage === '本地隐私测试回答'", timeout=6000)
    ls_val = pg.evaluate(f"() => localStorage.getItem('{CHAT_KEY}')")
    R.check('memory-only chat never writes localStorage', ls_val is None, f'localStorage value={ls_val}')

    # Reload page -> memory chat gone (not restored)
    pg.reload(wait_until='domcontentloaded')
    pg.wait_for_function('() => !!window.OllamaxPlayground', timeout=8000)
    st_after_reload = R.state(pg)
    R.check('reload clears in-memory chat (messageCount=0)', st_after_reload['messageCount'] == 0, f"msgCount={st_after_reload['messageCount']}")
    R.check('theme & lang survive chat reload untouched', pg.evaluate("() => localStorage.getItem('ollamax-theme') === 'dark' && localStorage.getItem('ollamax-lang') === 'zh'"))

    # Opt-in persistence ON -> survives reload
    pg.evaluate("() => window.OllamaxPlayground.__enableMockForTests({ loadMs: 40, intervalMs: 2, reply: '已持久化回复' })")
    pg.evaluate('() => { void window.OllamaxPlayground.loadModel(); }')
    pg.wait_for_function('() => window.OllamaxPlayground.getState().phase === "ready"', timeout=5000)
    pg.locator('#pgPersistChat').check()
    R.check('checking persist box updates state.persistChat=true', R.state(pg)['persistChat'] is True)
    pg.locator('#pgInput').fill('显式允许持久化的消息')
    pg.locator('#pgSendBtn').click()
    pg.wait_for_function("() => window.OllamaxPlayground.getState().lastAssistantMessage === '已持久化回复'", timeout=6000)
    pg.wait_for_timeout(150)
    ls_val2 = pg.evaluate(f"() => localStorage.getItem('{CHAT_KEY}')")
    R.check('opt-in persist writes chat to localStorage', bool(ls_val2) and '显式允许持久化' in ls_val2, f'val={str(ls_val2)[:120]}')

    # Clear chat: two-stage confirm + 4s timeout auto-disarm
    btn_txt0 = pg.locator('#pgClearChatText').inner_text()
    pg.locator('#pgClearChatBtn').click()
    R.check('1st clear click arms confirmation (confirmClearArmed=true)', R.state(pg)['confirmClearArmed'] is True)
    R.check('1st clear click does NOT delete messages yet', R.state(pg)['messageCount'] >= 2, f"count={R.state(pg)['messageCount']}")
    R.check('clear button text switches to confirm prompt when armed', pg.locator('#pgClearChatText').inner_text() != btn_txt0)

    # Wait >4s for auto-disarm (CONFIRM_TIMEOUT_MS=4000)
    pg.wait_for_timeout(4250)
    R.check('armed confirmation auto-disarms after 4s timeout', R.state(pg)['confirmClearArmed'] is False)
    R.check('messages still intact after confirmation timeout', R.state(pg)['messageCount'] >= 2)

    # Now click twice within window -> cleared immediately & localStorage key removed
    pg.locator('#pgClearChatBtn').click()
    R.check('re-click arms again cleanly', R.state(pg)['confirmClearArmed'] is True)
    pg.locator('#pgClearChatBtn').click()
    pg.wait_for_function('() => window.OllamaxPlayground.getState().messageCount === 0', timeout=4000)
    R.check('two confirmed clicks clear all messages', R.state(pg)['messageCount'] == 0)
    R.check('confirm flag reset after clearing', R.state(pg)['confirmClearArmed'] is False)
    R.check('cleared chat removed from localStorage too', pg.evaluate(f"() => localStorage.getItem('{CHAT_KEY}')") in (None, '[]', 'null'))
    R.check('welcome state visible after clear', pg.locator('#pgWelcome').is_visible())
    R.check('theme/lang settings NOT deleted by chat clear', pg.evaluate("() => localStorage.getItem('ollamax-theme') === 'dark' && localStorage.getItem('ollamax-lang') === 'zh'"))

    # Delete model cache: two-stage, preserves chat messages & preferences
    if not R.state(pg)['hasModelReady']:
        pg.evaluate('() => { void window.OllamaxPlayground.loadModel(); }')
        pg.wait_for_function('() => window.OllamaxPlayground.getState().phase === "ready"', timeout=5000)
    pg.locator('#pgInput').fill('删除模型时保留对话')
    pg.locator('#pgSendBtn').click()
    pg.wait_for_function("() => { const s = window.OllamaxPlayground.getState(); return s.phase !== 'generating' && s.messageCount >= 2 && !!s.lastAssistantMessage; }", timeout=12000)
    msg_cnt_before_del = R.state(pg)['messageCount']

    pg.locator('#pgDeleteModelBtn').click()
    R.check('1st delete click arms model confirmation', R.state(pg)['confirmModelArmed'] is True)
    R.check('1st delete click keeps model loaded until confirmed', R.state(pg)['hasModelReady'] is True)
    pg.locator('#pgDeleteModelBtn').click()
    pg.wait_for_function('() => !window.OllamaxPlayground.getState().hasModelReady', timeout=6000)
    st_del = R.state(pg)
    R.check('confirmed delete unloads model & clears ready flag', st_del['hasModelReady'] is False)
    R.check('confirmed delete resets confirmModelArmed', st_del['confirmModelArmed'] is False)
    R.check('deleting model preserves chat history in memory', st_del['messageCount'] == msg_cnt_before_del, f"before={msg_cnt_before_del} after={st_del['messageCount']}")
    R.check('deleting model does not touch theme/lang keys', pg.evaluate("() => localStorage.getItem('ollamax-theme') === 'dark' && localStorage.getItem('ollamax-lang') === 'zh'"))

    b.close()

sys.exit(R.finish())
