/**
 * Plain http:// from the phone app only to a server on the person's own
 * network (from TraceApps/nutritrace#194). The rule lives in
 * src/lib/local-address.js, held to scripts/fixtures/local-address-cases.json.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { classifyServerAddress, addressOrigin, isLocalHostname } from '../src/lib/local-address.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const { cases } = JSON.parse(read('./fixtures/local-address-cases.json'));

test('every case in the table gets its expected answer from the JS rule', () => {
  const wrong = cases
    .map(c => ({ ...c, got: classifyServerAddress(c.url) }))
    .filter(c => c.got !== c.expect)
    .map(c => `${JSON.stringify(c.url)} (${c.note}): expected ${c.expect}, got ${c.got}`);
  assert.deepEqual(wrong, []);
});

test('the table covers every address class, allowed and refused', () => {
  const notes = new Set(cases.map(c => c.note));
  for (const n of [
    'private IPv4 10/8', 'private IPv4 172.16/12', 'private IPv4 192.168/16',
    'Tailscale/CGNAT 100.64/10', 'loopback 127/8', 'link-local 169.254/16',
    'IPv6 loopback, unique local, link-local', 'bare one-word name', 'local suffixes',
    'look-alikes: a private address or local suffix inside a public name',
    'IPv4-mapped and IPv4-compatible IPv6 are refused',
    'decimal, hex and octal IPv4 the URL parser normalizes', 'numeric forms of public IPv4',
    'userinfo tricks: the host is after the @', 'trailing dots on addresses', 'ports',
  ]) assert.ok(notes.has(n), `missing: ${n}`);
  for (const kind of ['https', 'local', 'public', 'invalid']) {
    assert.ok(cases.some(c => c.expect === kind), `no ${kind} case`);
  }
  // The look-alikes the issue's design names, by name.
  const expectOf = url => cases.find(c => c.url === url)?.expect;
  assert.equal(expectOf('http://192.168.1.1.example.com'), 'public');
  assert.equal(expectOf('http://10.0.0.1.nip.io'), 'public');
  assert.equal(expectOf('http://192.168.1.5@evil.com'), 'public');
  assert.equal(expectOf('http://[::ffff:192.168.1.5]'), 'public');
  assert.equal(expectOf('http://3232235777'), 'local');
  assert.equal(expectOf('http://0xC0A80101'), 'local');
  assert.equal(expectOf('http://0300.0250.1.1'), 'local');
  assert.equal(expectOf('http://010.0.0.1'), 'public', '010 is octal 8, so this is 8.0.0.1');
  assert.equal(expectOf('http://nas.local.'), 'local');
  assert.equal(expectOf('http://NAS.LOCAL'), 'local');
  assert.equal(expectOf('http://192.168.1.5:3001@evil.com'), 'public');
});

test('every case reads the host the table expects', () => {
  for (const c of cases) {
    let host = null;
    try { const u = new URL(c.url); if (u.protocol === 'http:' || u.protocol === 'https:') host = u.hostname; } catch {}
    assert.equal(host, c.host, c.url);
  }
});

test('the origin is the one the URL parser connects to', () => {
  assert.equal(addressOrigin('http://192.168.1.5:3001/nutritrace'), 'http://192.168.1.5:3001');
  assert.equal(addressOrigin('HTTP://NAS.Local:80/'), 'http://nas.local');
  assert.equal(addressOrigin('http://3232235777'), 'http://192.168.1.1');
  assert.equal(addressOrigin('http://192.168.1.5@evil.com'), 'http://evil.com');
  assert.equal(addressOrigin('ftp://192.168.1.5'), null);
  assert.equal(addressOrigin('not a url'), null);
});

test('isLocalHostname takes hosts as the URL parser leaves them', () => {
  assert.equal(isLocalHostname('192.168.1.5'), true);
  assert.equal(isLocalHostname('[fd00::1]'), true);
  assert.equal(isLocalHostname('[::ffff:c0a8:105]'), false);
  assert.equal(isLocalHostname(''), false);
  assert.equal(isLocalHostname('nutritrace'), true);
  assert.equal(isLocalHostname('nutritrace.'), false);
});

test('the rule file stands alone, so other apps can take it as is', () => {
  const src = read('../src/lib/local-address.js');
  assert.doesNotMatch(src, /^\s*import\s/m, 'no imports');
  assert.doesNotMatch(src, /NutriTrace|nt:/, 'nothing app-specific');
});
