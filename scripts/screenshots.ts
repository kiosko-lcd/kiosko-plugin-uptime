/**
 * The pictures of the README and the store (docs/*.png), painted by Kiosko's
 * own compositor with the sample data, at the sizes panels have.
 *
 *   node --conditions=source scripts/screenshots.ts [out folder]
 *   SHOT_LOCALE=es node --conditions=source scripts/screenshots.ts /tmp/es
 *   SHOTS=providers node --conditions=source scripts/screenshots.ts   # only those whose name starts so
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { Registry, composeWidget, normalize } from '@kiosko/core';
import { themeById } from '@kiosko/sdk';
import core from '@kiosko/plugin-core';
import { demoData } from '../src/demo.ts';
import plugin from '../src/index.ts';
import { SERVICES } from '../src/source.ts';
import { demoProviders } from '../src/providers-demo.ts';
import { PROVIDERS_SOURCE } from '../src/providers-source.ts';
import type { UptimeData } from '../src/types.ts';

const out = process.argv[2] ? new URL(`file://${process.argv[2].replace(/\/?$/, '/')}`) : new URL('../docs/', import.meta.url);
mkdirSync(out, { recursive: true });
const registry = new Registry();
registry.add(core);
registry.add(plugin);
const locale = process.env.SHOT_LOCALE ?? 'en';
const cfg = normalize({ locale, theme: 'midnight', location: { latitude: 40.4168, longitude: -3.7038, name: 'Madrid' } });
const theme = themeById('midnight');
const now = Date.parse('2026-11-05T10:42:00');
const demo = demoData(now);
// Everything fine: the backups back, Grafana quick, the NAS's certificate renewed.
const allGood: UptimeData = {
  ...demo,
  services: demo.services.map((s) =>
    s.name === 'Backups'
      ? { ...s, state: 'up', failures: 0, ms: 2, since: now - 3_600_000, recent: s.recent.map((r) => ({ ...r, ok: true, ms: 2 })) }
      : s.name === 'Grafana'
        ? { ...s, state: 'up', ms: 96 }
        : s.name === 'NAS' && s.cert
          ? { ...s, cert: { ...s.cert, notAfter: now + 80 * 86_400_000 } }
          : s,
  ) as UptimeData['services'],
};
const sources = (d: UptimeData) => ({ [SERVICES]: d });
// The providers: the sample incidents, and all of them quiet.
const providers = demoProviders(now);
const quietProviders = { ...providers, providers: providers.providers.map((p) => ({ ...p, indicator: 'none' as const, description: 'All Systems Operational', incidents: [] })) };

const shots: [string, string, number, number, Record<string, unknown>?, Record<string, unknown>?][] = [
  ['list.png', 'list', 560, 300],
  ['list-bar.png', 'list', 1880, 440, sources(demo)],
  ['list-square.png', 'list', 480, 480, sources(demo)],
  ['list-small.png', 'list', 320, 240, sources(demo)],
  ['list-tall.png', 'list', 300, 520, sources(demo)],
  ['service.png', 'service', 480, 240],
  ['service-bar.png', 'service', 1880, 440, sources(demo), { service: 'API' }],
  ['service-square.png', 'service', 480, 480, sources(demo), { service: 'NAS' }],
  ['service-small.png', 'service', 320, 240, sources(demo), { service: 'Website' }],
  ['service-down.png', 'service', 480, 240, sources(demo), { service: 'Backups' }],
  ['summary.png', 'summary', 420, 160],
  ['summary-ok.png', 'summary', 420, 160, sources(allGood)],
  ['summary-small.png', 'summary', 320, 240, sources(demo)],
  ['summary-strip.png', 'summary', 1880, 140, sources(demo)],
  ['providers.png', 'providers', 480, 300],
  ['providers-bar.png', 'providers', 1880, 440],
  ['providers-small.png', 'providers', 320, 240],
  ['providers-ok.png', 'providers', 420, 160, { [PROVIDERS_SOURCE]: quietProviders }, { showAllGood: true }],
];
const only = process.env.SHOTS?.split(',').filter(Boolean);
for (const [file, w, width, height, src, options] of shots) {
  if (only && !only.some((o) => file.startsWith(o))) continue;
  const def = plugin.widgets!.find((x) => x.id === w)!;
  const r = composeWidget({
    cfg,
    registry,
    theme,
    type: `uptime/${w}`,
    width,
    height,
    now,
    ...(src ? { sources: src, data: {} } : {}),
    ...(options ? { options } : {}),
    ...(def.chrome === 'bare' ? {} : { title: typeof def.name === 'string' ? def.name : (def.name[locale] ?? def.name.en ?? '') }),
  });
  writeFileSync(new URL(file, out), r.canvas.toBuffer('image/png'));
  console.log(file);
}
