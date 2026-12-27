import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createSessionId } from '../../src/playground/sessions.mjs';
import { readFileSync } from 'node:fs';
import {
  INSTALLER_BASELINE_PATTERN, WEB_VERSION_PATTERN,
  sha256Hex, formatWebVersion, isValidWebVersion, computeGlobalBuildId,
  normalizeSearchQuery, normalizeCatalog, searchReleases, getNewerReleases,
  summarizeNewerFixes, resolveLiveBuildInCatalog, formatBugReport
} from '../../src/modules/releases/logic.mjs';

const catalogJson = JSON.parse(readFileSync(new URL('../../src/data/web_releases.json', import.meta.url), 'utf8'));
const versionJson = JSON.parse(readFileSync(new URL('../../dist/version.json', import.meta.url), 'utf8'));
const norm = normalizeCatalog(catalogJson);

describe('releases/logic.mjs · SHA-256 & dual-track version format', () => {
  it('pure JS sha256Hex matches node:crypto across NIST boundary lengths and UTF-8/surrogate edge cases', () => {
    const cases = ['', 'abc', 'a'.repeat(55), 'a'.repeat(56), 'a'.repeat(57), 'a'.repeat(63), 'a'.repeat(64), 'a'.repeat(65), 'a'.repeat(119), 'a'.repeat(120), 'a'.repeat(128), 'Ollamax 双轨版本 🦙🚀\n#build:中文', '\uD800', '\uDC00x\uDFFF', '💩'.repeat(300)];
    for (const s of cases) {
      const expected = createHash('sha256').update(Buffer.from(s, 'utf8')).digest('hex');
      assert.equal(sha256Hex(s), expected);
    }
    assert.throws(() => { throw new Error('never'); }, Error); // sanity
  });

  it('formatWebVersion & isValidWebVersion enforce strict <installerTag>-web.<positive int> contract', () => {
    assert.equal(INSTALLER_BASELINE_PATTERN.test('v0.0.0.1-beta1'), true);
    assert.equal(formatWebVersion('v0.0.0.1-beta1', 1), 'v0.0.0.1-beta1-web.1');
    assert.equal(formatWebVersion('v0.0.0.1-beta1', 42), 'v0.0.0.1-beta1-web.42');
    for (const badSeq of [0, -1, 1.5, '1', null, undefined, NaN, Infinity, true]) {
      assert.equal(formatWebVersion('v0.0.0.1-beta1', badSeq), null, 'seq must be positive integer: ' + String(badSeq));
    }
    for (const badTag of ['v4.1.0', 'beta1', 'v0.0.0.1', '', null, 'v0.0.0.1-beta1-web.1']) {
      assert.equal(formatWebVersion(badTag, 1), null, 'tag must be installer tag: ' + String(badTag));
    }
    assert.equal(isValidWebVersion('v0.0.0.1-beta1-web.1'), true);
    assert.equal(isValidWebVersion('v0.0.0.1-beta1-web.123', 'v0.0.0.1-beta1'), true);
    for (const badV of ['v0.0.0.1-beta1', 'v0.0.0.1-beta1-web.0', 'v0.0.0.1-beta1-web.01', 'v0.0.0.1-beta1-web.-1', 'v0.0.0.1-beta1-web.1.0', '4.1.0', 'web.1', '', null, 1]) {
      assert.equal(isValidWebVersion(badV), false, 'must reject ' + String(badV));
    }
    assert.equal(isValidWebVersion('v0.0.0.1-beta2-web.1', 'v0.0.0.1-beta1'), false);
    assert.equal(WEB_VERSION_PATTERN.test(versionJson.webVersion), true, 'built version.json webVersion must be valid');
    assert.equal(INSTALLER_BASELINE_PATTERN.test(versionJson.tag), true);
    assert.equal(versionJson.tag, norm.installerBaseline);
    assert.equal(versionJson.version, versionJson.tag.slice(1));
    assert.equal(versionJson.schema, 'ollamax-build-fingerprint/v1');
    assert.equal(versionJson.webVersion, `${versionJson.tag}-web.${versionJson.webSeq}`);
  });

  it('computeGlobalBuildId matches built version.json global fingerprint and is key-order independent', () => {
    assert.equal(computeGlobalBuildId(versionJson.pages), versionJson.buildId);
    assert.equal(Object.keys(versionJson.pages).length, 8);
    assert.equal(computeGlobalBuildId({ b: '11', a: '22' }), computeGlobalBuildId({ a: '22', b: '11' }));
    assert.notEqual(computeGlobalBuildId({ a: '22' }), computeGlobalBuildId({ a: '23' }));
    assert.equal(computeGlobalBuildId(null), '', 'empty pages must not fabricate a build fingerprint');
  });
});

describe('releases/logic.mjs · real historical hash lookup & changelog', () => {
  it('catalog holds current numbered release(s) + sealed prior numbered builds + 8 immutable pre-numbering builds', () => {
    const expectedTotal = catalogJson.releases.length + catalogJson.archive.length;
    const expectedRelCount = catalogJson.releases.filter((r) => r.kind !== 'archive').length;
    assert.equal(norm.installerBaseline, catalogJson.installerBaseline);
    assert.equal(INSTALLER_BASELINE_PATTERN.test(norm.installerBaseline), true);
    assert.equal(norm.currentWebSeq, catalogJson.currentWebSeq);
    assert.equal(norm.entries.length, expectedTotal);
    assert.equal(norm.entries[0].kind, 'release');
    assert.equal(norm.entries[0].isLiveBuild, true);
    assert.equal(norm.entries[0].version, `${catalogJson.installerBaseline}-web.${catalogJson.currentWebSeq}`);
    for (let i = 0; i < expectedRelCount; i++) assert.equal(norm.entries[i].kind, 'release');
    for (let i = expectedRelCount; i < norm.entries.length; i++) assert.equal(norm.entries[i].kind, 'archive');
    assert.equal(norm.entries.filter((e) => e.kind === 'archive').length, 8);
    // Sealed beta1-web.1 immutable fingerprint must be preserved verbatim across baseline switches
    const sealedB1 = norm.entries.find((e) => e.version === 'v0.0.0.1-beta1-web.1');
    assert.ok(sealedB1, 'sealed v0.0.0.1-beta1-web.1 must exist in ledger');
    assert.equal(sealedB1.id, 'web-1');
    assert.equal(sealedB1.isLiveBuild, false);
    assert.equal(sealedB1.buildId, '61148917ff879293');
    assert.equal(sealedB1.zipSha256, '3279cd968d4265b1160560ae979145af6f6b0634f0851cacaac5fed81db9383b');
    assert.equal(Object.keys(sealedB1.pages).length, 7);
    assert.equal(sealedB1.displayShort, 'beta1-web.1');
  });

  it('EVERY real archived buildId, per-page hash, zip SHA-256 and index.html SHA-256 resolves to its exact build', () => {
    let checked = 0;
    for (const e of norm.entries) {
      const targets = [];
      if (e.buildId) targets.push({ h: e.buildId, field: 'buildId', minLen: 16 });
      if (e.zipSha256) targets.push({ h: e.zipSha256, field: 'zipSha256', minLen: 64 });
      if (e.indexSha256) targets.push({ h: e.indexSha256, field: 'indexSha256', minLen: 16 });
      for (const [pFile, pHash] of Object.entries(e.pages)) {
        targets.push({ h: pHash, field: 'pageBuildId', minLen: 16, page: pFile });
      }
      for (const t of targets) {
        for (const q of [t.h, '#' + t.h.slice(0, 12), 'sha256:' + t.h.slice(0, 20)]) {
          const r = searchReleases(catalogJson, q);
          const ids = r.matches.map((m) => m.entry.id);
          assert.ok(ids.includes(e.id), `hash query ${q} must find entry ${e.id}`);
          assert.equal(ids[0], e.id, `top hit for exact/prefix hash ${q} must be owner ${e.id}, got ${ids[0]}`);
          const m = r.matches[0];
          const matchedField = m.reasons.map((x) => x.field);
          assert.ok(matchedField.includes(t.field), `reason field must include ${t.field}, got ${matchedField}`);
          if (t.field === 'pageBuildId') {
            assert.ok(m.reasons.some((x) => x.field === 'pageBuildId' && x.page === t.page && x.hash === t.h));
          }
          checked++;
        }
      }
    }
    assert.ok(checked >= 140, 'expected >=140 real hash lookup query scenarios (each asserting multiple properties), ran ' + checked);
  });

  it('historical legacy labels (v4.1.0, repeated beta1) are queryable by label or hash, and disambiguated by exact hash', () => {
    const byLabel = searchReleases(catalogJson, 'v4.1.0');
    assert.equal(byLabel.matches.length, 1);
    assert.equal(byLabel.matches[0].entry.label, 'v4.1.0');
    const betaOnes = norm.entries.filter((e) => e.version === 'v0.0.0.1-beta1');
    assert.ok(betaOnes.length >= 4, 'multiple historical builds shared the beta1 label');
    const betaHits = searchReleases(catalogJson, 'v0.0.0.1-beta1');
    assert.ok(betaHits.matches.length >= betaOnes.length);
    // Disambiguation by unique buildId among all beta1-labeled builds:
    for (const e of betaOnes) {
      const r = searchReleases(catalogJson, e.buildId || e.indexSha256);
      assert.equal(r.matches[0].entry.id, e.id);
    }
  });

  it('filters work orthogonally to queries and never return non-matching types', () => {
    const allRel = searchReleases(catalogJson, '', 'release');
    assert.ok(allRel.matches.length >= 1 && allRel.matches.every((m) => m.entry.kind === 'release'));
    const allArc = searchReleases(catalogJson, '', 'archive');
    assert.equal(allArc.matches.length, 8);
    for (const ft of ['fix', 'perf', 'feat', 'improve', 'arch']) {
      const r = searchReleases(catalogJson, '', ft);
      for (const m of r.matches) {
        assert.ok(m.entry.changes.some((c) => c.type === ft), `entry ${m.entry.id} must have ${ft} change`);
      }
    }
    const badFilter = searchReleases(catalogJson, '', 'drop-table');
    assert.equal(badFilter.filterType, 'all');
    const none = searchReleases(catalogJson, 'ca8cbe51', 'release');
    assert.equal(none.matches.length, 0, 'mdkv page hash must not appear in numbered release entries');
    assert.equal(searchReleases(catalogJson, 'ca8cbe51', 'archive').matches.length, 1);
  });

  it('summarizeNewerFixes reports what changed & fixed AFTER a reported build accurately (across baselines)', () => {
    const liveEntry = norm.entries.find((e) => e.isLiveBuild);
    const top = summarizeNewerFixes(catalogJson, liveEntry.id);
    assert.equal(top.newerCount, 0);
    assert.equal(top.fixCount, 0);
    assert.equal(top.newerVersions.length, 0);
    // Sealed beta1-web.1 now has 1 newer version: the live baseline build
    const b1Next = summarizeNewerFixes(catalogJson, 'web-1');
    assert.equal(b1Next.newerCount, catalogJson.releases.filter((r) => (r.lineageOrder || r.webSeq) > (sealedLineage(catalogJson, 'web-1'))).length);
    assert.equal(b1Next.newerVersions[b1Next.newerVersions.length - 1], liveEntry.version);
    const mdkv = norm.entries.find((e) => e.buildId === '9c32d3c64d1d622f');
    const byHash = getNewerReleases(catalogJson, mdkv.buildId);
    assert.equal(byHash.length, catalogJson.releases.length);
    assert.equal(byHash[byHash.length - 1].id, liveEntry.id);
    const mdkvSum = summarizeNewerFixes(catalogJson, mdkv.id);
    assert.equal(mdkvSum.newerCount, catalogJson.releases.length);
    assert.equal(mdkvSum.newerVersions[0], 'v0.0.0.1-beta1-web.1');
    assert.equal(mdkvSum.newerVersions[mdkvSum.newerVersions.length - 1], liveEntry.version);
    assert.ok(mdkvSum.fixCount >= 1 && mdkvSum.totalChanges >= mdkvSum.fixOrPerfCount);

    // Synthetic multi-release oracle: web.1..web.4
    const synth = {
      installerBaseline: 'v0.0.0.1-beta1', currentWebSeq: 4,
      releases: [1, 2, 3, 4].map((n) => ({
        id: `web-${n}`, webSeq: n, version: `v0.0.0.1-beta1-web.${n}`, timeText: '2026-12-26',
        changes: [
          { type: 'fix', zh: `修${n}A`, en: `Fix ${n}A` },
          { type: 'perf', zh: `优${n}`, en: `Perf ${n}` },
          ...(n % 2 === 0 ? [{ type: 'fix', zh: `修${n}B`, en: `Fix ${n}B` }] : []),
          { type: 'feat', zh: `新${n}`, en: `Feat ${n}` }
        ]
      }))
    };
    const s3 = summarizeNewerFixes(synth, 'web-3');
    assert.equal(s3.newerCount, 1);
    assert.equal(s3.fixCount, 2); // web.4 has 2 fixes
    assert.equal(s3.fixOrPerfCount, 3);
    const s1 = summarizeNewerFixes(synth, 'web-1');
    assert.equal(s1.newerCount, 3); // web.2, web.3, web.4
    assert.deepEqual(s1.newerVersions, ['v0.0.0.1-beta1-web.2', 'v0.0.0.1-beta1-web.3', 'v0.0.0.1-beta1-web.4']);
    assert.equal(s1.fixCount, 5); // w2:2 + w3:1 + w4:2 = 5
  });

  it('exact version token search ranks web.1 ahead of web.10 and resolves live build in catalog without self-hash recursion', () => {
    const synth = {
      installerBaseline: 'v0.0.0.1-beta1', currentWebSeq: 10,
      releases: [
        { id: 'web-10', webSeq: 10, version: 'v0.0.0.1-beta1-web.10', isLiveBuild: true, changes: [{ type: 'fix', zh: '修十', en: 'Fix 10' }] },
        { id: 'web-1', webSeq: 1, version: 'v0.0.0.1-beta1-web.1', changes: [{ type: 'feat', zh: '建一', en: 'Init 1' }] }
      ], archive: []
    };
    const r = searchReleases(synth, 'web.1');
    assert.equal(r.matches[0].entry.id, 'web-1', 'exact version must outrank web.10 substring');
    const livePages = { 'index.html': 'a'.repeat(16), 'releases.html': 'b'.repeat(16) };
    const injected = resolveLiveBuildInCatalog(synth, { buildId: 'c'.repeat(16), webVersion: 'v0.0.0.1-beta1-web.10', pages: livePages });
    assert.equal(injected.entries[0].buildId, 'c'.repeat(16));
    assert.equal(injected.entries[0].pages['releases.html'], 'b'.repeat(16));
    assert.equal(injected.entries[1].buildId || '', '', 'non-live entries must not receive live buildId');
  });

  it('defensive normalization resists malformed JSON types, __proto__ keys, and giant/adversarial queries', () => {
    assert.doesNotThrow(() => normalizeCatalog(null));
    assert.doesNotThrow(() => normalizeCatalog({ releases: 'bad', archive: [null, 123, 'x', {}] }));
    const protoObj = JSON.parse('{"pages": {"__proto__": "deadbeefdeadbeef", "constructor": "deadbeefdeadbeef", "index.html": "abc123abc123"}}');
    const c = normalizeCatalog({ releases: [{ id: 'x', webSeq: 1, version: 'v0.0.0.1-beta1-web.1', pages: protoObj.pages }], archive: [] });
    assert.equal(Object.prototype.hasOwnProperty.call(c.entries[0].pages, '__proto__'), false);
    assert.equal(c.entries[0].pages['index.html'], 'abc123abc123');
    const q = normalizeSearchQuery('  #sha256:  ABCDEF12 ' + 'x'.repeat(20000));
    assert.ok(q.length <= 256);
    assert.equal(q.startsWith('abcdef12'), true);
    const adversarialReport = formatBugReport({ webVersion: 'v1|x\nINJECT', pageBuildId: 'abc', pageFile: 'a|b.html' });
    const tableRows = adversarialReport.split('\n').filter((l) => l.startsWith('|'));
    for (const row of tableRows) {
      const unescaped = row.replace(/\\\|/g, '').split('|');
      assert.equal(unescaped.length, 4, 'every markdown table row must have exact 2 columns (start|end + 3 pipes): ' + row);
    }
  });
});

function sealedLineage(cat, id) {
  const r = cat.releases.find((x) => x.id === id);
  return r && r.lineageOrder ? r.lineageOrder : (r ? r.webSeq : 0);
}

describe('cross-baseline disambiguation & Python engine invariants', () => {
  it('bare web.1 ranks current baseline web.1 #1, web.2 ranks live; beta1-web.1, web-1 and old hashes pinpoint sealed beta1-web.1', () => {
    const live = norm.entries.find((e) => e.isLiveBuild);
    const bare = searchReleases(catalogJson, 'web.1');
    assert.equal(bare.matches[0].entry.baseline, catalogJson.installerBaseline);
    if (catalogJson.currentWebSeq === 1) assert.equal(bare.matches[0].entry.id, live.id);
    assert.equal(INSTALLER_BASELINE_PATTERN.test('v0.0.0.1-beta3.1'), true);
    assert.equal(formatWebVersion('v0.0.0.1-beta3.1', 1), 'v0.0.0.1-beta3.1-web.1');
    assert.equal(isValidWebVersion('v0.0.0.1-beta3.1-web.1', 'v0.0.0.1-beta3.1'), true);
    assert.equal(isValidWebVersion('v0.0.0.1-beta3.1-web.1', 'v0.0.0.1-beta3'), false);
    assert.equal(searchReleases(catalogJson, 'v0.0.0.1-beta3.1-web.1').matches[0].entry.version, 'v0.0.0.1-beta3.1-web.1');
    assert.ok(bare.matches.some((m) => m.entry.id === 'web-1'), 'older baseline web.1 stays searchable');
    assert.equal(searchReleases(catalogJson, 'web.' + catalogJson.currentWebSeq).matches[0].entry.id, live.id);

    const byB1Short = searchReleases(catalogJson, 'beta1-web.1');
    assert.equal(byB1Short.matches[0].entry.id, 'web-1');
    assert.equal(byB1Short.matches[0].entry.version, 'v0.0.0.1-beta1-web.1');
    assert.equal(byB1Short.matches.filter((m) => m.entry.version === 'v0.0.0.1-beta1-web.1').length, 1);

    const byOldId = searchReleases(catalogJson, 'web-1');
    assert.equal(byOldId.matches[0].entry.id, 'web-1');
    assert.equal(byOldId.matches[0].entry.version, 'v0.0.0.1-beta1-web.1');

    const byOldBid = searchReleases(catalogJson, '61148917ff879293');
    assert.equal(byOldBid.matches[0].entry.id, 'web-1');
    const byOldZip = searchReleases(catalogJson, '3279cd968d4265b1160560ae979145af6f6b0634f0851cacaac5fed81db9383b');
    assert.equal(byOldZip.matches[0].entry.id, 'web-1');

    const fullCur = searchReleases(catalogJson, live.version);
    assert.equal(fullCur.matches[0].entry.id, live.id);

    // Three-baseline lineage chain order: beta1-web.1 -> beta2-web.1 -> beta2-web.2
    const tri = normalizeCatalog({
      installerBaseline: 'v0.0.0.1-beta2', currentWebSeq: 2,
      releases: [
        { id: 'b2-web-2', baseline: 'v0.0.0.1-beta2', lineageOrder: 3, webSeq: 2, version: 'v0.0.0.1-beta2-web.2', shortVersion: 'web.2', isLiveBuild: true, changes: [{ type: 'fix', zh: 'b', en: 'b' }] },
        { id: 'b2-web-1', baseline: 'v0.0.0.1-beta2', lineageOrder: 2, webSeq: 1, version: 'v0.0.0.1-beta2-web.1', shortVersion: 'web.1', changes: [{ type: 'fix', zh: 'a', en: 'a' }] },
        { id: 'b1-web-1', baseline: 'v0.0.0.1-beta1', lineageOrder: 1, webSeq: 1, version: 'v0.0.0.1-beta1-web.1', shortVersion: 'web.1', changes: [{ type: 'feat', zh: 'i', en: 'i' }] }
      ]
    });
    assert.deepEqual(getNewerReleases('b1-web-1', tri).map((e) => e.id), ['b2-web-1', 'b2-web-2']);
    assert.deepEqual(getNewerReleases('beta1-web.1', tri).map((e) => e.id), ['b2-web-1', 'b2-web-2']);
    assert.equal(searchReleases(tri, 'web.1').matches[0].entry.id, 'b2-web-1');
  });

});

describe('sessions/createSessionId · fixed-width suffix anti-flakiness regression', () => {
  it('always produces >=12 char IDs with exact 6-char random suffix and stays within birthday-bound collisions across 20,000 draws (even nowMs=0)', () => {
    const seen = new Set();
    const re = /^s-[0-9a-z]{8}-[0-9a-z]{6}$/;
    let badFormat = 0, dupes = 0, minLen = Infinity, total = 0;
    for (const nowMs of [0, 1, Date.now()]) {
      for (let i = 0; i < 6667; i++) {
        const id = createSessionId(nowMs);
        total++;
        if (id.length < 12 || !re.test(id)) badFormat++;
        if (id.length < minLen) minLen = id.length;
        if (seen.has(id)) dupes++;
        seen.add(id);
      }
    }
    assert.equal(badFormat, 0, 'bad format count');
    assert.ok(dupes <= 2, 'duplicate id count within 36^6 birthday bound: ' + dupes);
    assert.ok(minLen >= 12, 'min id length ' + minLen);
    assert.equal(total, 20001);
  });
});
