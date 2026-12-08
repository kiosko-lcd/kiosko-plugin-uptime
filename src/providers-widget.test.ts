// The providers card: what it says with the providers' own incidents (GitHub's
// and Claude's of 7 December replayed, Cloudflare's open one), that it stays
// in its box at every size, theme and language, and that it keeps quiet
// while all is well.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { renderWidget, widgetState } from '@kiosko/sdk/testing';
import { parsePageStatus, parseSpIncidents, type ProvidersData, type ProviderStatus } from './providers.ts';
import { PROVIDERS_SOURCE } from './providers-source.ts';
import { providersWidget } from './providers-widget.ts';
import { asOf } from './status-replay.ts';

const fx = (name: string) => JSON.parse(readFileSync(new URL(`fixtures/status/${name}`, import.meta.url), 'utf8')) as unknown;
// 7 December 2026, 19:40 UTC: GitHub's Actions down for ten minutes; Cloudflare's Workers incident open since November.
const now = Date.parse('2026-12-07T19:40:00Z');
const github: ProviderStatus = { id: 'github', name: 'GitHub', indicator: 'major', incidents: parseSpIncidents(asOf(fx('github-incidents.json'), now)), readAt: now };
const cloudflare: ProviderStatus = { id: 'cloudflare', name: 'Cloudflare', ...parsePageStatus(fx('cloudflare-status.json')), incidents: parseSpIncidents(fx('cloudflare-unresolved.json')), readAt: now };
const quiet = (id: string, name: string): ProviderStatus => ({ id, name, indicator: 'none', description: 'All Systems Operational', incidents: [], readAt: now });
const data = (...providers: ProviderStatus[]): ProvidersData => ({ providers, readAt: now });
const on = (d: ProvidersData) => ({ [PROVIDERS_SOURCE]: d });
const busy = data(github, quiet('claude', 'Claude'), cloudflare, quiet('npm', 'npm'));

test('it stays in its box, at every size, theme and language', () => {
  const sizes = [
    { w: 160, h: 60 },
    { w: 160, h: 90 },
    { w: 320, h: 240 },
    { w: 200, h: 400 },
    { w: 480, h: 300 },
    { w: 1920, h: 462 },
    { w: 1920, h: 120 },
    { w: 600, h: 800 },
  ];
  const themes = ['midnight', 'paper', 'ink'];
  const locales = ['en', 'es', 'de', 'zh-Hans', 'zh-Hant'];
  const claude: ProviderStatus = { id: 'claude', name: 'Claude', indicator: 'critical', incidents: parseSpIncidents(asOf(fx('claude-incidents.json'), Date.parse('2026-12-07T08:10:00Z'))), readAt: now };
  const cases: [string, ProvidersData, Record<string, unknown>][] = [
    ['two incidents', busy, {}],
    ['three, one failing page', data(github, claude, cloudflare, { id: 'npm', name: 'npm', indicator: 'unknown', incidents: [], error: 'timed out' }), {}],
    ['all good, shown', data(quiet('github', 'GitHub'), quiet('npm', 'npm')), { showAllGood: true }],
    ['a part degraded, no incident', data({ id: 'gitlab', name: 'GitLab', indicator: 'minor', description: 'Degraded Performance', incidents: [], degraded: ['CI/CD - Hosted runners on Linux'] }), {}],
  ];
  const spills: string[] = [];
  let i = 0;
  for (const [name, d, options] of cases)
    for (const size of sizes) {
      const theme = themes[i % themes.length]!;
      const locale = locales[i++ % locales.length]!;
      const r = renderWidget(providersWidget, { now, size, theme, locale, sources: on(d), options });
      if (r.error || r.outside > 0) spills.push(`${name} ${size.w}×${size.h} ${theme} ${locale}: ${r.error ?? `${r.outside} px out`}`);
    }
  assert.deepEqual(spills, []);
});

test('the worst first: who, how bad, how it stands, since when; what, the parts, the last update', () => {
  const r = renderWidget(providersWidget, { now, size: { w: 480, h: 300 }, sources: on(busy) });
  assert.deepEqual(r.texts.slice(0, 7), ['GitHub', ' · ', 'Critical', ' · ', 'Investigating', '10 min', 'Disruption with GitHub Actions']);
  assert.ok(r.texts.includes('Actions, Pages'));
  assert.ok(r.texts.includes('Cloudflare'));
  // In Spanish, our words in Spanish and the provider's as it wrote them.
  const es = renderWidget(providersWidget, { now, size: { w: 480, h: 300 }, locale: 'es', sources: on(busy) });
  assert.deepEqual(es.texts.slice(0, 7), ['GitHub', ' · ', 'Crítica', ' · ', 'Investigando', '10 min', 'Disruption with GitHub Actions']);
  // Only the major ones: Cloudflare's minor incident left out.
  const major = renderWidget(providersWidget, { now, size: { w: 480, h: 300 }, sources: on(busy), options: { minImpact: 'major' } });
  assert.ok(!major.texts.includes('Cloudflare'));
  // Only some providers.
  const only = renderWidget(providersWidget, { now, size: { w: 480, h: 300 }, sources: on(busy), options: { providers: ['Cloudflare'] } });
  assert.equal(only.texts[0], 'Cloudflare');
  assert.ok(!only.texts.includes('GitHub'));
});

test('more than fit: as many as do, the rest counted with their providers', () => {
  const maint = (n: number) => ({ id: `m${n}`, title: `Data centre ${n} on 2026-12-07`, impact: 'maintenance' as const, status: 'in_progress', since: now - n * 3_600_000, updatedAt: now, components: [`DC ${n}`] });
  const cf: ProviderStatus = { ...cloudflare, incidents: [...cloudflare.incidents, ...[1, 2, 3, 4, 5].map(maint)] };
  const r = renderWidget(providersWidget, { now, size: { w: 392, h: 464 }, locale: 'es', sources: on(data(github, cf)) });
  assert.equal(r.outside, 0);
  const more = r.texts.at(-1)!;
  assert.match(more, /^\+\d más: Cloudflare$/);
  const shown = r.texts.filter((t) => t === 'Cloudflare' || t === 'GitHub').length;
  assert.equal(shown + Number(/\d/.exec(more)![0]), 7);
});

test('a provider not well with no incident: its own summary in our words, and the parts it names', () => {
  const d = data({ id: 'gitlab', name: 'GitLab', indicator: 'minor', description: 'Degraded Performance', incidents: [], degraded: ['CI/CD - Hosted runners on Linux'] });
  const r = renderWidget(providersWidget, { now, size: { w: 480, h: 300 }, locale: 'de', sources: on(d) });
  assert.deepEqual(r.texts, ['GitLab', 'Eingeschränkter Dienst', 'CI/CD - Hosted runners on Linux']);
  // But not when its incidents are of parts the user doesn't follow: the summary speaks of them.
  assert.equal(widgetState(providersWidget, 'empty', { now, sources: on(data({ ...cloudflare, incidents: [], filtered: 1 })) }), true);
});

test('quiet while all is well: out of the rotation, or a tick if asked; a page that doesn’t answer never breaks the quiet', () => {
  const fine = data(quiet('github', 'GitHub'), quiet('claude', 'Claude'), { id: 'npm', name: 'npm', indicator: 'unknown', incidents: [], error: 'timed out' });
  assert.equal(widgetState(providersWidget, 'empty', { now, sources: on(fine) }), true);
  assert.equal(widgetState(providersWidget, 'idle', { now, sources: on(fine) }), true);
  assert.equal(widgetState(providersWidget, 'empty', { now, sources: on(fine), options: { showAllGood: true } }), false);
  const tick = renderWidget(providersWidget, { now, size: { w: 480, h: 200 }, sources: on(fine), options: { showAllGood: true } });
  assert.deepEqual(tick.texts, ['All operational', 'GitHub · Claude', 'Status page not answering: npm']);
  assert.equal(providersWidget.hideWhenEmpty, true);
  // Something wrong: in the rotation, awake, and urgent when major or worse.
  assert.equal(widgetState(providersWidget, 'empty', { now, sources: on(busy) }), false);
  assert.equal(widgetState(providersWidget, 'idle', { now, sources: on(busy) }), false);
  assert.equal(widgetState(providersWidget, 'urgent', { now, sources: on(busy) }), true);
  assert.equal(widgetState(providersWidget, 'urgent', { now, sources: on(data(cloudflare)) }), false);
  // Nothing chosen yet: the tile stays to say where to choose them.
  assert.equal(widgetState(providersWidget, 'empty', { now, sources: on({ providers: [], readAt: now, unconfigured: true }) }), false);
  assert.ok(renderWidget(providersWidget, { now, sources: on({ providers: [], readAt: now, unconfigured: true }) }).texts.some((t) => t.includes('Settings')));
  // Repainted each minute only while something is wrong (its "since" moves); "All operational" stays.
  const redraw = providersWidget.redraw as (c: { sources: Record<string, unknown>; options: Record<string, unknown> }) => string;
  assert.equal(redraw({ sources: on(fine), options: { providers: [], minImpact: 'minor' } }), 'never');
  assert.equal(redraw({ sources: on(busy), options: { providers: [], minImpact: 'minor' } }), 'minute');
});
