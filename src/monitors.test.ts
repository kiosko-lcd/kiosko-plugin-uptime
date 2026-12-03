// Uptime Kuma's status page and Gatus' API, as the real ones answered
// (src/fixtures/kuma, src/fixtures/gatus: recorded with scripts/capture-monitors.ts
// from the servers scripts/e2e.sh starts).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { gatusBase, kumaPage, kumaTime, readGatus, readKuma, type Fetch } from './monitors.ts';
import type { Limits } from './types.ts';

const LIMITS: Limits = { latencyWarnMs: 800, latencyAlertMs: 2000, certWarnDays: 21, certAlertDays: 7, downAfter: 2 };
const fx = (f: string) => readFileSync(new URL(`./fixtures/${f}`, import.meta.url), 'utf8');

/** Answers each URL from a recording, and remembers what was asked. */
function recorded(map: Record<string, string>): Fetch & { asked: string[] } {
  const asked: string[] = [];
  const f = (async (url: string | URL) => {
    asked.push(String(url));
    const path = new URL(String(url)).pathname;
    const file = map[path];
    return file ? new Response(fx(file), { headers: { 'content-type': 'application/json' } }) : new Response('not found', { status: 404 });
  }) as Fetch & { asked: string[] };
  f.asked = asked;
  return f;
}

test('addresses as people copy them: a Kuma status page, Gatus with or without a prefix', () => {
  assert.deepEqual(kumaPage('https://status.lan/status/home'), { base: 'https://status.lan', slug: 'home' });
  assert.deepEqual(kumaPage('http://nas:3001/kuma/status/my-page/'), { base: 'http://nas:3001/kuma', slug: 'my-page' });
  assert.equal(kumaPage('https://status.lan/dashboard'), null);
  assert.equal(kumaPage('not a url'), null);
  assert.equal(gatusBase('https://gatus.lan/'), 'https://gatus.lan');
  assert.equal(gatusBase('http://box:8080/gatus'), 'http://box:8080/gatus');
  assert.equal(kumaTime('2026-12-02 22:54:35.660'), Date.parse('2026-12-02T22:54:35.660Z'), 'Kuma writes UTC without saying so');
  assert.equal(kumaTime('2026-12-02T22:54:35.660Z'), Date.parse('2026-12-02T22:54:35.660Z'));
});

test('Uptime Kuma: each monitor on the page, up or down, its ping, its beats and its day', async () => {
  const f = recorded({ '/api/status-page/home': 'kuma/status-page.json', '/api/status-page/heartbeat/home': 'kuma/heartbeat.json' });
  const s = await readKuma(f, { base: 'http://127.0.0.1:18001', slug: 'home' }, LIMITS, new AbortController().signal);
  assert.deepEqual(f.asked.sort(), ['http://127.0.0.1:18001/api/status-page/heartbeat/home', 'http://127.0.0.1:18001/api/status-page/home']);
  assert.deepEqual(s.map((x) => [x.name, x.state, x.group]), [
    ['Website', 'up', 'Services'],
    ['Maintenance page', 'down', 'Services'],
    ['TLS site', 'up', 'Services'],
    ['Database port', 'down', 'Services'],
  ]);
  const web = s[0]!;
  assert.equal(web.kind, 'kuma');
  assert.equal(web.id, 'kuma-1');
  assert.equal(web.target, 'Services · Uptime Kuma', 'its group and whose it is: the page hides the address it checks');
  assert.equal(typeof web.ms, 'number');
  assert.equal(web.uptime, 100);
  assert.ok(web.recent.length >= 2 && web.recent.every((r) => r.ok));
  const db = s[3]!;
  assert.equal(db.uptime, 0);
  assert.ok(db.failures >= 2);
  assert.deepEqual(db.failure, { kind: 'monitor' }, 'a public page gives no reason; nothing is made up');
  assert.equal(db.since, db.recent[0]!.t, 'down since its first beat here');
});

test('Gatus: each endpoint, its group and host, its last results, why the last one failed', async () => {
  const f = recorded({ '/api/v1/endpoints/statuses': 'gatus/statuses.json' });
  const now = Date.parse('2026-12-02T22:55:10Z');
  const s = await readGatus(f, 'http://127.0.0.1:18081', LIMITS, new AbortController().signal, now);
  const by = Object.fromEntries(s.map((x) => [x.name, x]));
  assert.deepEqual(Object.keys(by).sort(), ['Maintenance page', 'Slow API', 'TLS site', 'Website']);
  assert.equal(by['Website']!.state, 'up');
  assert.equal(by['Website']!.target, 'web');
  assert.equal(by['Website']!.group, 'web');
  assert.ok(by['Website']!.ms! < 50);
  assert.equal(by['Maintenance page']!.state, 'down');
  assert.equal(by['Maintenance page']!.status, 503);
  assert.deepEqual(by['Maintenance page']!.failure, { kind: 'monitor', message: '[STATUS] (503) == 200' });
  // Answers, but too slowly for Gatus' own condition: Gatus says it failed, and so do we.
  assert.equal(by['Slow API']!.state, 'down');
  assert.ok(by['Slow API']!.ms! > 2000);
  assert.equal(by['TLS site']!.uptime, 100);
});

test('a monitor that is not there is an error for the source to report, not a crash', async () => {
  const f = recorded({});
  await assert.rejects(readKuma(f, { base: 'http://x', slug: 'nope' }, LIMITS, new AbortController().signal), /HTTP 404/);
  await assert.rejects(readGatus(f, 'http://x', LIMITS, new AbortController().signal), /HTTP 404/);
});
