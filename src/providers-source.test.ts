// Reading the pages the way the source does, against their recorded
// answers: what it asks for (and how little: two small documents, 304 when
// nothing changed, the summary only where there is no list of open
// incidents), what it keeps when a page fails or asks to wait, the parts
// filter, and the alerts.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createHttp } from '@kiosko/sdk';
import { asOf } from './status-replay.ts';
import { alertsOf, followed, http, HTTP_AGENT, KEEP_STALE_MS, providersOf, readProviders, resetProviders } from './providers-source.ts';
import { resetSummaryOnly } from './providers.ts';
import { demoProviders } from './providers-demo.ts';

const fx = (name: string) => readFileSync(new URL(`fixtures/status/${name}`, import.meta.url), 'utf8');

type Answer = { status?: number; body?: string; headers?: Record<string, string> } | ((req: Request) => Response);
/** A fetch that answers from the recordings, with ETags, and writes down what was asked and how. */
function pages(answers: Record<string, Answer>) {
  const asked: { url: string; agent: string; etag?: string }[] = [];
  const fetch = (async (url: string, init: RequestInit = {}) => {
    const headers = init.headers as Record<string, string>;
    asked.push({ url, agent: headers['User-Agent']!, ...(headers['If-None-Match'] ? { etag: headers['If-None-Match'] } : {}) });
    const a = answers[url] ?? { status: 404, body: '<html>Not found</html>' };
    if (typeof a === 'function') return a(new Request(url, init));
    const etag = `W/"${(a.body ?? '').length}"`;
    if (headers['If-None-Match'] === etag) return new Response(null, { status: 304, headers: { etag } });
    return new Response(a.body ?? '', { status: a.status ?? 200, headers: { 'content-type': 'application/json', etag, ...a.headers } });
  }) as typeof globalThis.fetch;
  let now = Date.parse('2026-12-08T10:00:00Z');
  http.set(createHttp({ agent: HTTP_AGENT, fetch, now: () => now }));
  resetProviders();
  resetSummaryOnly();
  return { asked, at: (t: number) => (now = t), get now() { return now; } };
}

const GH = 'https://www.githubstatus.com/api/v2';
const CF = 'https://www.cloudflarestatus.com/api/v2';
const OA = 'https://status.openai.com/api/v2';

test('two small documents a page, 304 when nothing changed; incident.io’s pages through their summary, remembered', async () => {
  const p = pages({
    [`${GH}/status.json`]: { body: fx('github-status.json') },
    [`${GH}/incidents/unresolved.json`]: { body: fx('github-unresolved.json') },
    [`${CF}/status.json`]: { body: fx('cloudflare-status.json') },
    [`${CF}/incidents/unresolved.json`]: { body: fx('cloudflare-unresolved.json') },
    [`${OA}/status.json`]: { body: fx('openai-status.json') },
    [`${OA}/summary.json`]: { body: fx('openai-summary.json') },
  });
  const options = { providers: ['github', 'cloudflare', 'openai'] };
  const d = await readProviders({ options }, p.now);
  assert.deepEqual(d.providers.map((x) => [x.name, x.indicator, x.incidents.length]), [['GitHub', 'none', 0], ['Cloudflare', 'minor', 1], ['OpenAI', 'none', 0]]);
  assert.deepEqual(p.asked.map((a) => a.url).sort(), [`${CF}/incidents/unresolved.json`, `${CF}/status.json`, `${GH}/incidents/unresolved.json`, `${GH}/status.json`, `${OA}/incidents/unresolved.json`, `${OA}/status.json`, `${OA}/summary.json`].sort());
  assert.ok(p.asked.every((a) => a.agent === 'kiosko-plugin-uptime/0.2.0 Kiosko (+https://kioskolcd.dev)'));
  // Five minutes later: the same documents, asked with their ETag (and answered 304); OpenAI straight to its summary.
  p.asked.length = 0;
  p.at(p.now + 5 * 60_000);
  const again = await readProviders({ options }, p.now);
  assert.deepEqual(again.providers.map((x) => x.incidents.length), [0, 1, 0]);
  assert.equal(p.asked.length, 5);
  assert.ok(p.asked.every((a) => a.etag), 'conditional');
  assert.ok(!p.asked.some((a) => a.url.startsWith(`${OA}/incidents`)));
  // Nothing chosen: nothing asked.
  p.asked.length = 0;
  assert.deepEqual(await readProviders({ options: { providers: [] } }, p.now), { providers: [], readAt: p.now, unconfigured: true });
  assert.equal(p.asked.length, 0);
});

test('a page that fails keeps its last read for a while; one that asks to wait is left alone until then', async () => {
  let down = false;
  const p = pages({
    [`${GH}/status.json`]: () => (down ? new Response('busy', { status: 503, headers: { 'retry-after': '600' } }) : new Response(fx('github-status.json'), { status: 200 })),
    [`${GH}/incidents/unresolved.json`]: () => new Response(fx('github-unresolved.json'), { status: 200 }),
  });
  const logs: string[] = [];
  const read = () => readProviders({ options: { providers: ['github'] }, log: (m) => logs.push(m) }, p.now);
  assert.equal((await read()).providers[0]!.indicator, 'none');
  down = true;
  p.at(p.now + 60_000);
  const stale = (await read()).providers[0]!;
  assert.equal(stale.stale, true);
  assert.equal(stale.indicator, 'none');
  assert.deepEqual(logs, ['GitHub: asked to wait']);
  // While it rests, nothing is asked of it.
  p.asked.length = 0;
  p.at(p.now + 60_000);
  await read();
  assert.ok(!p.asked.some((a) => a.url.includes('githubstatus')));
  // Past the time an old read is worth: the failure, in few words and without the address.
  p.at(p.now + KEEP_STALE_MS);
  const failed = (await read()).providers[0]!;
  assert.equal(failed.indicator, 'unknown');
  assert.equal(failed.error, 'asked to wait');
  assert.ok(!logs.some((l) => l.includes('http')));
});

test('pages of one’s own: their name from the page, their address never in the logs', async () => {
  const p = pages({
    'https://status.example.com/api/v2/status.json': { body: JSON.stringify({ page: { name: 'Example Status' }, status: { indicator: 'none', description: 'All Systems Operational' } }) },
    'https://status.example.com/api/v2/incidents/unresolved.json': { body: '{"incidents":[]}' },
  });
  const logs: string[] = [];
  const options = { providers: ['github'], pages: ['https://status.example.com/', 'https://status.example.com', ' '] };
  assert.deepEqual(providersOf(options).map((x) => x.id), ['github', 'page:status.example.com']);
  const d = await readProviders({ options, log: (m) => logs.push(m) }, p.now);
  assert.deepEqual(d.providers.map((x) => [x.name, x.indicator]), [['GitHub', 'unknown'], ['Example', 'none']]);
  assert.deepEqual(logs, ['GitHub: HTTP 404']);
});

test('the parts followed: an incident of other parts is left out, and the page’s summary with it', () => {
  const cf = { id: 'cloudflare', name: 'Cloudflare', indicator: 'minor' as const, incidents: demoProviders(0).providers[1]!.incidents };
  assert.equal(followed(cf, { components: ['!Queues'] }).incidents.length, 1, 'Workers is still followed');
  const out = followed(cf, { components: ['Actions', 'Pages'] });
  assert.deepEqual([out.incidents.length, out.filtered], [0, 1]);
  assert.equal(followed({ ...cf, indicator: 'maintenance', incidents: [] }, {}).indicator, 'none');
  assert.equal(followed({ ...cf, indicator: 'maintenance', incidents: [] }, { maintenance: true }).indicator, 'maintenance');
});

test('alerts: a major or critical incident, once per incident and impact; none for minor ones, the samples, or when off', () => {
  const gh = asOf(JSON.parse(fx('github-incidents.json')), Date.parse('2026-12-07T19:40:00Z'));
  const data = {
    readAt: 0,
    providers: [
      { id: 'github', name: 'GitHub', indicator: 'major' as const, incidents: [{ id: 'x1', title: gh.incidents[0]!.name, impact: 'critical' as const, status: 'investigating', since: 0, updatedAt: 0, components: ['Actions', 'Pages'] }] },
      demoProviders(0).providers[1]!,
    ],
  };
  const alerts = alertsOf(data, {});
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0]!.id, 'provider-github-x1-critical');
  assert.equal(alerts[0]!.level, 'critical');
  assert.deepEqual(alerts[0]!.title, { en: 'GitHub: Disruption with GitHub Actions', es: 'GitHub: Disruption with GitHub Actions', de: 'GitHub: Disruption with GitHub Actions', 'zh-Hant': 'GitHub: Disruption with GitHub Actions', 'zh-Hans': 'GitHub: Disruption with GitHub Actions' });
  assert.equal((alerts[0]!.text as Record<string, string>).es, 'Crítica · Actions, Pages');
  assert.deepEqual(alertsOf(data, { alertFrom: 'off' }), []);
  assert.deepEqual(alertsOf({ ...data, providers: [{ ...data.providers[0]!, incidents: [{ ...data.providers[0]!.incidents[0]!, impact: 'major' }] }] }, { alertFrom: 'critical' }), []);
  assert.deepEqual(alertsOf(demoProviders(0), {}), []);
});
