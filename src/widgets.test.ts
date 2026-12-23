// The widgets, painted the way Kiosko paints them: what they say, when they
// take their tile, pass their turn or let the panel sleep, and that a figure
// is never cut in a narrow tile, in any of the five languages.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderWidget, widgetState } from '@kiosko/sdk/testing';
import { demoData } from './demo.ts';
import { LANGUAGES } from './i18n.ts';
import { list, shown } from './list.ts';
import { pick, service } from './service.ts';
import { SERVICES } from './source.ts';
import { summary } from './summary.ts';
import type { UptimeData } from './types.ts';

const NOW = Date.parse('2026-11-05T10:42:00Z');
const demo = demoData(NOW);
const allGood: UptimeData = {
  ...demo,
  services: demo.services.map((s) => (s.state === 'down' ? { ...s, state: 'up', failures: 0, ms: 4 } : s.state === 'slow' ? { ...s, state: 'up', ms: 90 } : s.cert ? { ...s, cert: { ...s.cert, notAfter: NOW + 90 * 86_400_000 } } : s)) as UptimeData['services'],
};
const unconfigured: UptimeData = { anyDown: false, down: 0, services: [], readAt: NOW, limits: demo.limits, problems: [{ kind: 'unconfigured' }] };
const src = (d: UptimeData) => ({ [SERVICES]: d });

test('list: problems first, then the rest in their order; only the problems if asked', () => {
  assert.deepEqual(
    shown(demo, { services: [], onlyProblems: false }, NOW).map((s) => s.name),
    ['Backups', 'Grafana', 'NAS', 'Website', 'API', 'Home Assistant', 'Postgres', 'Mail'],
    'down, then slow, then a certificate in amber (9 days), then the rest',
  );
  assert.deepEqual(shown(demo, { services: [], onlyProblems: true }, NOW).map((s) => s.name), ['Backups', 'Grafana', 'NAS']);
  assert.deepEqual(shown(demo, { services: ['*.lan*', '!backup*'], onlyProblems: false }, NOW).map((s) => s.name), ['Grafana', 'NAS', 'Home Assistant', 'Postgres'], 'filtered by address too');
});

test('list: what each row says on its right', () => {
  // Wide enough for the reason beside the time with the panel's own fonts (DejaVu is wider than Arial;
  // on a narrower tile the reason is left out, as it should be).
  const r = renderWidget(list, { sources: src(demo), size: { w: 640, h: 300 }, now: NOW, locale: 'en' });
  assert.equal(r.outside, 0);
  for (const t of ['Backups', 'Down 11 min', 'connection refused', '2.4 s', '42 ms', 'cert 9 d', 'Mail']) assert.ok(r.texts.includes(t), `${t} in ${JSON.stringify(r.texts)}`);
  // Spanish says more: on a wider tile (one column still), so the reason fits beside the time.
  const es = renderWidget(list, { sources: src(demo), options: { layout: 'one-line' }, size: { w: 720, h: 300 }, now: NOW, locale: 'es' });
  for (const t of ['Caído 11 min', 'conexión rechazada', '2,4 s', 'cert. 9 d']) assert.ok(es.texts.includes(t), `${t} in ${JSON.stringify(es.texts)}`);
});

test('the states: urgent while something is down, idle when all is well, passing the turn when there is nothing', () => {
  for (const w of [list, summary]) {
    assert.equal(widgetState(w, 'urgent', { sources: src(demo), now: NOW }), true, `${w.id} urgent with a service down`);
    assert.equal(widgetState(w, 'idle', { sources: src(demo), now: NOW }), false);
    assert.equal(widgetState(w, 'urgent', { sources: src(allGood), now: NOW }), false);
    assert.equal(widgetState(w, 'idle', { sources: src(allGood), now: NOW }), true, `${w.id} idle when all is well`);
    assert.equal(widgetState(w, 'empty', { sources: src(unconfigured), now: NOW }), true, `${w.id} passes its turn when nothing is set up`);
  }
  assert.equal(widgetState(list, 'empty', { sources: src(allGood), options: { onlyProblems: true }, now: NOW }), true, 'only problems, and none: its turn passes');
  assert.equal(widgetState(service, 'urgent', { sources: src(demo), options: { service: 'Backups' }, now: NOW }), true);
  assert.equal(widgetState(service, 'urgent', { sources: src(demo), options: { service: 'API' }, now: NOW }), false);
  assert.equal(widgetState(service, 'idle', { sources: src(demo), options: { service: 'API' }, now: NOW }), true);
  assert.equal(widgetState(service, 'idle', { sources: src(demo), options: { service: 'NAS' }, now: NOW }), false, 'its certificate wants a look');
});

test('one service: the chosen one, or the one that most needs a look', () => {
  assert.equal(pick(demo, {}, NOW)?.name, 'Backups');
  assert.equal(pick(demo, { service: 'api' }, NOW)?.name, 'API');
  assert.equal(pick(demo, { service: 'db.lan:5432' }, NOW)?.name, 'Postgres');
  const down = renderWidget(service, { sources: src(demo), options: { service: 'Backups' }, size: { w: 480, h: 240 }, now: NOW });
  for (const t of ['Backups', 'Down', '11 min', 'connection refused']) assert.ok(down.texts.includes(t), `${t} in ${JSON.stringify(down.texts)}`);
  const up = renderWidget(service, { sources: src(demo), options: { service: 'Website' }, size: { w: 480, h: 240 }, now: NOW });
  assert.ok(up.texts.some((t) => /^\d+ ms$/.test(t)));
  assert.ok(up.texts.includes('Up 23 d'), JSON.stringify(up.texts));
});

test('the summary: a quiet tick and the count when all is well; how many and which when not', () => {
  const ok = renderWidget(summary, { sources: src(allGood), size: { w: 420, h: 160 }, now: NOW });
  assert.deepEqual(ok.texts, ['All 8 up']);
  const bad = renderWidget(summary, { sources: src(demo), size: { w: 420, h: 160 }, now: NOW });
  for (const t of ['1 down', '1 slow', 'Backups', 'Grafana']) assert.ok(bad.texts.includes(t), `${t} in ${JSON.stringify(bad.texts)}`);
  const zh = renderWidget(summary, { sources: src(allGood), size: { w: 420, h: 160 }, now: NOW, locale: 'zh-Hant' });
  assert.deepEqual(zh.texts, ['8 個服務全部正常']);
});

test('nothing set up: each widget says where to add the checks', () => {
  for (const w of [list, service, summary]) {
    const r = renderWidget(w, { sources: src(unconfigured), size: { w: 480, h: 240 }, now: NOW });
    assert.ok(r.texts.join(' ').includes('Settings'), `${w.id}: ${JSON.stringify(r.texts)}`);
  }
});

test('narrow tiles: a figure is never cut, in any language; lines lose whole pieces instead', () => {
  const sizes = [
    { w: 160, h: 60 },
    { w: 220, h: 90 },
    { w: 240, h: 120 },
    { w: 280, h: 140 },
    { w: 320, h: 240 },
    { w: 300, h: 520 },
    { w: 360, h: 120 },
  ];
  const cut: string[] = [];
  for (const w of [list, service, summary])
    for (const size of sizes)
      for (const locale of LANGUAGES)
        for (const options of w === service ? [{ service: 'NAS' }, { service: 'Backups' }, { service: 'Grafana' }] : [{}]) {
          const r = renderWidget(w, { sources: src(demo), options, size, now: NOW, locale });
          for (const t of r.texts) if (/\d/.test(t) && /…|\.\.\./.test(t)) cut.push(`${w.id} ${size.w}×${size.h} ${locale}: ${t}`);
          if (r.outside) cut.push(`${w.id} ${size.w}×${size.h} ${locale}: ${r.outside} px outside`);
        }
  assert.deepEqual(cut, []);
});

test('summary: in a square or a column every count has its line, and each service says why under its name', () => {
  for (const size of [{ w: 440, h: 400 }, { w: 430, h: 1200 }]) {
    const r = renderWidget(summary, { sources: src(demo), size, now: NOW, locale: 'en' });
    assert.equal(r.outside, 0);
    for (const t of ['1 down', '1 slow', '1 certificate', 'Backups', 'Down 11 min', 'cert 9 d']) assert.ok(r.texts.includes(t), `${t} in ${JSON.stringify(r.texts)}`);
  }
  // The smallest tile has room for one line: the counts side by side.
  assert.deepEqual(renderWidget(summary, { sources: src(demo), size: { w: 144, h: 22 }, now: NOW, locale: 'en' }).texts, ['1 down', ' · ', '1 slow']);
  // All good: the tick over the words.
  assert.equal(renderWidget(summary, { sources: src(allGood), size: { w: 430, h: 1200 }, now: NOW, locale: 'en' }).outside, 0);
});
