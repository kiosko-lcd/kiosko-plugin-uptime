// The source: reads that remember (and survive a restart), a blip that isn't an
// outage, the monitors read beside the checks, what a profile lacks, and the
// alerts it raises.
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { sourceAlerts } from '@kiosko/sdk/testing';
import type { ProbeResult } from './probe.ts';
import { probe } from './probe.ts';
import { alertsOf, readServices, servicesSource, type ReadDeps } from './source.ts';
import type { Target } from './targets.ts';
import type { UptimeData } from './types.ts';

const dirs: string[] = [];
const dataDir = () => {
  const d = mkdtempSync(join(tmpdir(), 'uptime-src-'));
  dirs.push(d);
  return d;
};
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
const T0 = Date.parse('2026-12-02T10:00:00Z');
const fx = (f: string) => readFileSync(new URL(`./fixtures/${f}`, import.meta.url), 'utf8');

/** Probes that answer from a script: the next result for each host, in turn. */
function scripted(plan: Record<string, ProbeResult[]>, clock: { now: number }): ReadDeps {
  return {
    probe: async (t: Target) => {
      const key = t.kind === 'http' ? t.url.hostname : t.host;
      return plan[key]!.shift() ?? { ok: true, ms: 10 };
    },
    fetch: (async () => new Response('', { status: 404 })) as typeof fetch,
    now: () => clock.now,
    readCa: async () => {
      throw new Error('ENOENT: no such file');
    },
  };
}

const ctx = (dir: string, options: Record<string, unknown>, profile?: string) => ({ options: options as never, signal: new AbortController().signal, dataDir: dir, timeoutMs: 30_000, ...(profile ? { profile } : {}) });

test('a blip is failing, two in a row are down, and the memory survives a restart', async () => {
  const dir = dataDir();
  const clock = { now: T0 };
  const deps = scripted({ 'site.test': [{ ok: true, ms: 50 }, { ok: false, failure: { kind: 'timeout' } }, { ok: false, failure: { kind: 'timeout' } }] }, clock);
  const o = { checks: [{ name: 'Site', target: 'https://site.test/' }], downAfter: 2 };
  const states: string[] = [];
  for (let i = 0; i < 3; i++) {
    clock.now = T0 + i * 60_000;
    states.push((await readServices(ctx(dir, o, 'work'), deps)).services[0]!.state);
  }
  assert.deepEqual(states, ['up', 'failing', 'down']);
  const last = await readServices(ctx(dir, o, 'work'), scripted({ 'site.test': [{ ok: false, failure: { kind: 'timeout' } }] }, clock));
  assert.deepEqual([last.anyDown, last.down], [true, 1], 'for a context page: a plain yes, and how many');
  // Written to its own profile's file (it changed state).
  assert.deepEqual(readdirSync(dir), ['history-work.json']);
  // Kiosko restarted: a new process remembers the outage from the file, and when it began.
  const fresh = await import(`./source.ts?restart=${Date.now()}`);
  clock.now = T0 + 3 * 60_000;
  const d = (await fresh.readServices(ctx(dir, o, 'work'), scripted({ 'site.test': [{ ok: false, failure: { kind: 'refused' } }] }, clock))) as UptimeData;
  assert.equal(d.services[0]!.state, 'down');
  assert.equal(d.services[0]!.since, T0 + 60_000, 'down since its first failure, before the restart');
  assert.equal(d.services[0]!.failures, 3);
  assert.equal(d.services[0]!.recent.length, 4);
});

test('each profile keeps its own memory; a removed check is forgotten', async () => {
  const dir = dataDir();
  const clock = { now: T0 };
  await readServices(ctx(dir, { checks: [{ target: 'a.test' }, { target: 'b.test' }] }, 'home'), scripted({ 'a.test': [], 'b.test': [] }, clock));
  clock.now += 60_000;
  const d = await readServices(ctx(dir, { checks: [{ target: 'a.test' }] }, 'home'), scripted({ 'a.test': [] }, clock));
  assert.deepEqual(d.services.map((s) => s.name), ['a.test']);
  assert.equal(d.services[0]!.recent.length, 2);
  const other = await readServices(ctx(dir, { checks: [{ target: 'a.test' }] }, 'office'), scripted({ 'a.test': [] }, clock));
  assert.equal(other.services[0]!.recent.length, 1, 'another profile starts its own');
});

test('what a profile lacks or gets wrong is said, never thrown', async () => {
  const dir = dataDir();
  const clock = { now: T0 };
  const none = await readServices(ctx(dir, {}), scripted({}, clock));
  assert.deepEqual(none.problems, [{ kind: 'unconfigured' }]);
  const bad = await readServices(ctx(dir, { checks: [{ name: 'Typo', target: 'http://' }], ca: '/no/such/ca.pem', kuma: 'https://status.lan/dashboard', gatus: 'http://gatus.test' }), scripted({}, clock));
  assert.equal(bad.services[0]!.name, 'Typo');
  assert.deepEqual(bad.services[0]!.failure, { kind: 'invalid' });
  assert.deepEqual(
    bad.problems.map((p) => [p.kind, p.monitor ?? '', /ENOENT|status page|404/.test(p.message ?? '')]),
    [
      ['monitor', '', true],
      ['monitor', 'kuma', true],
      ['monitor', 'gatus', true],
    ],
  );
});

test('the monitors are read beside the checks: Uptime Kuma and Gatus, as they really answered', async () => {
  const dir = dataDir();
  const clock = { now: Date.parse('2026-12-02T22:55:10Z') };
  const deps = scripted({ 'site.test': [] }, clock);
  deps.fetch = (async (url: string | URL) => {
    const path = new URL(String(url)).pathname;
    const file = { '/api/status-page/home': 'kuma/status-page.json', '/api/status-page/heartbeat/home': 'kuma/heartbeat.json', '/api/v1/endpoints/statuses': 'gatus/statuses.json' }[path];
    return file ? new Response(fx(file)) : new Response('', { status: 404 });
  }) as typeof fetch;
  const d = await readServices(ctx(dir, { checks: [{ name: 'Site', target: 'site.test' }], kuma: 'http://127.0.0.1:18001/status/home', gatus: 'http://127.0.0.1:18081' }), deps);
  assert.equal(d.problems.length, 0);
  assert.deepEqual(
    d.services.map((s) => `${s.kind}:${s.name}:${s.state}`),
    ['http:Site:up', 'kuma:Website:up', 'kuma:Maintenance page:down', 'kuma:TLS site:up', 'kuma:Database port:down', 'gatus:TLS site:up', 'gatus:Maintenance page:down', 'gatus:Slow API:down', 'gatus:Website:up'],
  );
});

test('the real probe in a real read: a local server up, then gone', async () => {
  const dir = dataDir();
  const server: Server = createServer((_req, res) => res.end('ok'));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;
  const o = { checks: [{ name: 'Local', target: `http://127.0.0.1:${port}/` }], downAfter: 1 };
  const up = await readServices(ctx(dir, o), { probe, fetch, now: Date.now, readCa: async () => '' });
  assert.equal(up.services[0]!.state, 'up');
  assert.equal(up.services[0]!.status, 200);
  await new Promise((r) => server.close(r));
  const down = await readServices(ctx(dir, o), { probe, fetch, now: Date.now, readCa: async () => '' });
  assert.equal(down.services[0]!.state, 'down');
  assert.deepEqual(down.services[0]!.failure, { kind: 'refused' });
});

test('alerts: a service down (not a blip), a certificate near its end; none in the demo', () => {
  const now = T0;
  const base: UptimeData = { anyDown: false, down: 0, services: [], readAt: now, limits: { latencyWarnMs: 800, latencyAlertMs: 2000, certWarnDays: 21, certAlertDays: 7, downAfter: 2 }, problems: [] };
  const svc = (over: Partial<UptimeData['services'][number]>) => ({ id: 'x', name: 'API', kind: 'http' as const, target: 'api.test', state: 'up' as const, failures: 0, recent: [], ...over });
  const down = alertsOf({ ...base, services: [svc({ state: 'down', since: now - 120_000, failure: { kind: 'status', status: 503 } })] }, now);
  assert.equal(down.length, 1);
  assert.equal(down[0]!.id, `down-x-${now - 120_000}`, 'a new id for each outage');
  assert.deepEqual([down[0]!.level, (down[0]!.title as Record<string, string>).en, (down[0]!.text as Record<string, string>).es], ['warn', 'API: down', 'api.test · HTTP 503']);
  assert.deepEqual(alertsOf({ ...base, services: [svc({ state: 'failing', failures: 1 })] }, now), [], 'one failure is not an outage');
  const cert = alertsOf({ ...base, services: [svc({ cert: { notAfter: now + 5 * 86_400_000 + 3600_000, issuer: "Let's Encrypt", subject: 'api.test' } })] }, now);
  assert.deepEqual([cert[0]!.level, (cert[0]!.title as Record<string, string>).en], ['warn', 'API: certificate ends in 5 d']);
  assert.deepEqual(alertsOf({ ...base, services: [svc({ cert: { notAfter: now + 30 * 86_400_000, issuer: 'X', subject: 'api.test' } })] }, now), []);
  assert.deepEqual(alertsOf({ ...base, limits: { ...base.limits, certAlertDays: 0 }, services: [svc({ cert: { notAfter: now + 86_400_000, issuer: 'X', subject: 'api.test' } })] }, now), [], 'certAlertDays 0: never');
  assert.deepEqual(sourceAlerts(servicesSource, { now }), [], 'the demo raises none');
});
