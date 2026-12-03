// Against the real servers scripts/e2e.sh starts (nginx with every kind of
// certificate, a slow service, Gatus and Uptime Kuma set up by kuma-setup.ts).
// Only with UPTIME_E2E=1; skipped otherwise (CI has no Docker of them).
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { probe } from './probe.ts';
import { readServices } from './source.ts';

const on = !!process.env.UPTIME_E2E;
const CA_FILE = new URL('./fixtures/tls/ca.pem', import.meta.url);

test('the real servers: each answer and certificate as a person would judge it', { skip: !on && 'UPTIME_E2E is not set' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'uptime-e2e-'));
  try {
    const checks = [
      { name: 'Health', target: 'http://127.0.0.1:18080/health', expect: '"healthy"' },
      { name: 'Moved', target: 'http://127.0.0.1:18080/moved' },
      { name: 'Maintenance', target: 'http://127.0.0.1:18080/down' },
      { name: 'Good TLS', target: 'https://127.0.0.1:18443/' },
      { name: 'Expired', target: 'https://127.0.0.1:18444/' },
      { name: 'Other name', target: 'https://127.0.0.1:18445/' },
      { name: 'Old intermediate', target: 'https://127.0.0.1:18446/' },
      { name: 'TLS alone', target: 'tls://127.0.0.1:18443' },
      { name: 'Slow', target: 'http://127.0.0.1:18090/' },
      { name: 'Nothing there', target: '127.0.0.1:18999' },
    ];
    const o = { checks, ca: CA_FILE.pathname.replace(/^\/([A-Za-z]:)/, '$1'), downAfter: 1, latencyWarnMs: 800, latencyAlertMs: 2000, kuma: 'http://127.0.0.1:18001/status/home', gatus: 'http://127.0.0.1:18081' };
    const d = await readServices({ options: o as never, signal: new AbortController().signal, dataDir: dir, timeoutMs: 30_000 }, { probe, fetch, now: Date.now, readCa: async (p) => readFileSync(p, 'utf8') });
    const by = Object.fromEntries(d.services.map((s) => [`${s.kind}:${s.name}`, s]));
    const say = (k: string) => [by[k]!.state, by[k]!.failure?.kind === 'cert' ? (by[k]!.failure as { problem: string }).problem : by[k]!.failure?.kind ?? ''].join(' ');
    assert.deepEqual(
      Object.fromEntries(checks.map((c) => [c.name, say(`${c.name === 'Nothing there' ? 'tcp' : c.name === 'TLS alone' ? 'tls' : 'http'}:${c.name}`)])),
      {
        Health: 'up ',
        Moved: 'up ',
        Maintenance: 'down status',
        'Good TLS': 'up ',
        Expired: 'down expired',
        'Other name': 'down hostname',
        'Old intermediate': 'down chain-expired',
        'TLS alone': 'up ',
        Slow: 'slow ',
        'Nothing there': 'down refused',
      },
    );
    assert.equal(by['http:Good TLS']!.cert?.issuer, 'Kiosko tests');
    assert.ok(by['http:Slow']!.ms! >= 2400);
    assert.deepEqual(d.problems, []);
    assert.deepEqual(
      d.services.filter((s) => s.kind !== 'http' && s.kind !== 'tcp' && s.kind !== 'tls').map((s) => `${s.kind}:${s.name}:${s.state}`),
      ['kuma:Website:up', 'kuma:Maintenance page:down', 'kuma:TLS site:up', 'kuma:Database port:down', 'gatus:TLS site:up', 'gatus:Maintenance page:down', 'gatus:Slow API:down', 'gatus:Website:up'],
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a real probe gives up on time', { skip: !on && 'UPTIME_E2E is not set' }, async () => {
  const { parseTarget } = await import('./targets.ts');
  const r = await probe(parseTarget('http://127.0.0.1:18090/')!, { timeoutMs: 500 });
  assert.deepEqual(r.failure, { kind: 'timeout' });
});
