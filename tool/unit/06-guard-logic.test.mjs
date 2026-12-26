import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  GUARD_BUILD_ID_MIN_LEN, GUARD_STATUSES, isValidBuildId, buildBeaconUrl,
  parseBeaconText, stripHtmlComments, extractBuildIdFromHtml, beginCheckStatus,
  classifyServerBeacon, classifyPrefetchedBuild, restoreInitialReadyState, classifyErrorStatus,
  parseBeaconForPage, resolveBeaconBuildId
} from '../../src/modules/guard/logic.mjs';

describe('guard/logic.mjs · beacon & HTML buildId extraction', () => {
  it('validates buildId minimum length and FSM status enum', () => {
    assert.equal(GUARD_BUILD_ID_MIN_LEN, 6);
    assert.deepEqual(GUARD_STATUSES, ['idle', 'checking', 'latest', 'ready', 'pending-edge', 'offline', 'error']);
    assert.equal(isValidBuildId('abc123'), true);
    assert.equal(isValidBuildId('abc12'), false);
    assert.equal(isValidBuildId(123456), false);
  });

  it('buildBeaconUrl points to version.json, adds cache-busting _t, strips old _t/v, preserves other params', () => {
    const u = new URL(buildBeaconUrl('https://site.example/index.html?foo=bar&v=99&_t=111', 1700000000000));
    assert.equal(u.pathname, '/version.json');
    assert.equal(u.searchParams.get('_t'), '1700000000000');
    assert.equal(u.searchParams.get('foo'), 'bar');
    assert.equal(u.searchParams.get('v'), null);
    assert.equal(u.searchParams.getAll('_t').length, 1);
  });

  it('parseBeaconText rejects HTML 404 pages, arrays, null, malformed JSON and short ids', () => {
    assert.equal(parseBeaconText('  {"buildId":"abcd1234"}'), 'abcd1234');
    for (const bad of ['<!doctype html><html><body>404</body></html>', '[{"buildId":"abcdef"}]', 'null', '{"buildId":"ab"}', '{"buildId":123}', '{"broken":', '', 'null']) {
      assert.throws(() => parseBeaconText(bad), undefined, 'must reject: ' + bad);
    }
  });

  it('extractBuildIdFromHtml ignores fake buildId hidden inside HTML comments (anti-poisoning)', () => {
    const html = '<!-- <html data-build-id="evil999999"> -->\n<!doctype html>\n<html lang="zh" data-build-id="realbuild123456">\n<body>hi</body></html>';
    assert.equal(extractBuildIdFromHtml(html), 'realbuild123456');
    assert.equal(extractBuildIdFromHtml("<html data-build-id='singlequotes99'>"), 'singlequotes99');
    assert.equal(extractBuildIdFromHtml('<html data-build-id=unquoted123>'), 'unquoted123');
    assert.equal(extractBuildIdFromHtml('<html data-build-id="abc">'), null);
    assert.equal(extractBuildIdFromHtml('<body>no html tag</body>'), null);
    assert.equal(stripHtmlComments('a<!--x-->b'), 'ab');
  });
});

describe('guard/logic.mjs · FSM transitions (silent prefetch, next-refresh swap)', () => {
  it('classifyServerBeacon: same buildId -> latest without prefetch; different -> shouldPrefetch', () => {
    const same = classifyServerBeacon({ localBuildId: 'L1L1L1', serverId: 'L1L1L1', currentStatus: 'idle', currentServerBuildId: null });
    assert.deepEqual(same, { nextStatus: 'latest', serverBuildId: 'L1L1L1', shouldPrefetch: false, clearPrefetchedKey: false });
    const diff = classifyServerBeacon({ localBuildId: 'L1L1L1', serverId: 'S2S2S2', currentStatus: 'latest', currentServerBuildId: 'L1L1L1' });
    assert.equal(diff.shouldPrefetch, true);
    assert.equal(diff.nextStatus, 'latest');
  });

  it('classifyServerBeacon keeps already-prefetched ready state stable and clears obsolete key if reverted', () => {
    const keep = classifyServerBeacon({ localBuildId: 'L1L1L1', serverId: 'S2S2S2', currentStatus: 'ready', currentServerBuildId: 'S2S2S2' });
    assert.equal(keep.nextStatus, 'ready');
    assert.equal(keep.shouldPrefetch, false);
    const revert = classifyServerBeacon({ localBuildId: 'L1L1L1', serverId: 'L1L1L1', currentStatus: 'ready', currentServerBuildId: 'S2S2S2' });
    assert.equal(revert.nextStatus, 'latest');
    assert.equal(revert.clearPrefetchedKey, true);
  });

  it('classifyPrefetchedBuild handles CDN edge lag (expected != found) as pending-edge, never false ready', () => {
    const edgeLag = classifyPrefetchedBuild({ localBuildId: 'L1L1L1', expectedId: 'S2S2S2', foundId: 'L1L1L1', prevServerBuildId: 'S2S2S2' });
    assert.equal(edgeLag.status, 'pending-edge');
    assert.equal(edgeLag.ready, false);
    assert.equal(edgeLag.storeReadyKey, null);

    const ok = classifyPrefetchedBuild({ localBuildId: 'L1L1L1', expectedId: 'S2S2S2', foundId: 'S2S2S2' });
    assert.equal(ok.status, 'ready');
    assert.equal(ok.ready, true);
    assert.equal(ok.storeReadyKey, 'S2S2S2');
  });

  it('restoreInitialReadyState clears stale keys pointing at current local buildId', () => {
    assert.deepEqual(restoreInitialReadyState('L1L1L1', null), { status: null, serverBuildId: null, removeKey: false });
    assert.equal(restoreInitialReadyState('L1L1L1', 'L1L1L1').removeKey, true);
    assert.equal(restoreInitialReadyState('L1L1L1', 'BAD').removeKey, true);
    const good = restoreInitialReadyState('L1L1L1', 'S2S2S2');
    assert.deepEqual(good, { status: 'ready', serverBuildId: 'S2S2S2', removeKey: false });
  });

  it('beginCheckStatus & classifyErrorStatus preserve ready state during transient offline blips', () => {
    assert.equal(beginCheckStatus('ready'), 'ready');
    assert.equal(beginCheckStatus('latest'), 'checking');
    assert.equal(classifyErrorStatus('ready', false).status, 'ready');
    assert.equal(classifyErrorStatus('idle', false).status, 'offline');
    assert.equal(classifyErrorStatus('idle', true).status, 'error');
  });
});

describe('guard/logic.mjs · per-page fingerprint resolution (multi-page site)', () => {
  it('parseBeaconForPage prefers pages map entry and falls back to global buildId', () => {
    const raw = JSON.stringify({
      schema: 'ollamax-build-fingerprint/v1',
      tag: 'v0.0.0.1-beta1',
      version: '0.0.0.1-beta1',
      buildId: '1111111111111111',
      pages: { 'index.html': '2222222222222222', 'download.html': '3333333333333333' }
    });
    assert.equal(parseBeaconForPage(raw, 'index.html'), '2222222222222222');
    assert.equal(parseBeaconForPage(raw, 'download.html'), '3333333333333333');
    assert.equal(parseBeaconForPage(raw, 'brand.html'), '1111111111111111');
    const legacy = JSON.stringify({ schema: 'ollamax-build-fingerprint/v1', buildId: '4444444444444444' });
    assert.equal(parseBeaconForPage(legacy, 'index.html'), '4444444444444444');
  });

  it('resolveBeaconBuildId ignores malformed page entry and parseBeaconForPage rejects bad payloads', () => {
    assert.equal(resolveBeaconBuildId({ buildId: 'aaaaaaaaaaaaaaa1', pages: { 'a.html': 'bad' } }, 'a.html'), 'aaaaaaaaaaaaaaa1');
    assert.equal(resolveBeaconBuildId({ buildId: 'aaaaaaaaaaaaaaa1', pages: { 'a.html': 'bbbbbbbbbbbbbbb2' } }, 'a.html'), 'bbbbbbbbbbbbbbb2');
    assert.throws(() => parseBeaconForPage('{"buildId":"short"}', 'index.html'));
    assert.throws(() => parseBeaconForPage('<html></html>', 'index.html'));
  });
});
