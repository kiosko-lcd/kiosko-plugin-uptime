import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseTarget, statusMatcher, targetId, type Target } from './targets.ts';

const kindOf = (t: Target | null) => t && { kind: t.kind, host: t.host, port: t.port, shown: t.shown };

test('what people type: web addresses, bare names, host:port, tls:// and tcp://, IPv6', () => {
  assert.deepEqual(kindOf(parseTarget('https://example.com/health')), { kind: 'http', host: 'example.com', port: 443, shown: 'example.com/health' });
  assert.deepEqual(kindOf(parseTarget('example.com')), { kind: 'http', host: 'example.com', port: 443, shown: 'example.com' }, 'a bare name is its https://');
  assert.deepEqual(kindOf(parseTarget('http://grafana.lan:3000/')), { kind: 'http', host: 'grafana.lan', port: 3000, shown: 'grafana.lan:3000' });
  assert.deepEqual(kindOf(parseTarget('db.lan:5432')), { kind: 'tcp', host: 'db.lan', port: 5432, shown: 'db.lan:5432' });
  assert.deepEqual(kindOf(parseTarget('tcp://10.0.0.2:22')), { kind: 'tcp', host: '10.0.0.2', port: 22, shown: '10.0.0.2:22' });
  assert.deepEqual(kindOf(parseTarget('tls://mail.example.com:993')), { kind: 'tls', host: 'mail.example.com', port: 993, shown: 'mail.example.com:993' });
  assert.deepEqual(kindOf(parseTarget('tls://example.com')), { kind: 'tls', host: 'example.com', port: 443, shown: 'example.com' });
  assert.deepEqual(kindOf(parseTarget('[fd00::2]:22')), { kind: 'tcp', host: 'fd00::2', port: 22, shown: '[fd00::2]:22' });
  assert.deepEqual(kindOf(parseTarget('https://[::1]:8443/')), { kind: 'http', host: '::1', port: 8443, shown: '[::1]:8443' });
  for (const bad of ['', '   ', 'ftp://example.com', 'http://', 'db.lan:99999', 'tcp://db.lan', 'not a host']) assert.equal(parseTarget(bad), null, bad);
});

test('the same check keeps its id; another address gets another', () => {
  const a = targetId(parseTarget('https://example.com/health')!);
  assert.equal(a, targetId(parseTarget('  https://example.com/health ')!));
  assert.notEqual(a, targetId(parseTarget('https://example.com/')!));
  assert.notEqual(targetId(parseTarget('db.lan:5432')!), targetId(parseTarget('tls://db.lan:5432')!));
  assert.match(a, /^[0-9a-f]{12}$/);
});

test('statuses that count as up: ranges, lists, 2xx; the default 200-399', () => {
  const def = statusMatcher(undefined);
  assert.deepEqual([200, 301, 399, 400, 503].map(def), [true, true, true, false, false]);
  const some = statusMatcher('200-299, 401');
  assert.deepEqual([204, 401, 302].map(some), [true, true, false]);
  assert.deepEqual([200, 299, 300].map(statusMatcher('2xx')), [true, true, false]);
  assert.equal(statusMatcher('nonsense')(200), true, 'unreadable: the default');
});
