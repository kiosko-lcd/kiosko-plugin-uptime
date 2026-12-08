// The providers' status pages as they answered (recorded on 8 December
// 2026): quiet ones, Cloudflare's open incident and its data centres under
// maintenance, and the incidents of the days before replayed as they stood
// at a moment of them (GitHub's and Claude's critical ones of 7 December,
// Slack's, Google Cloud's outage of 20 August).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { asOf } from './status-replay.ts';
import { customPage, IMPACT_RANK, parseGcloud, parsePageStatus, parseSlack, parseSpDegraded, parseSpIncident, parseSpIncidents, parseSpMaintenances, parseStatusio, plain, PROVIDER_HOSTS, PROVIDERS, worstOf } from './providers.ts';

const fx = (name: string) => JSON.parse(readFileSync(new URL(`fixtures/status/${name}`, import.meta.url), 'utf8')) as unknown;

test('quiet pages: GitHub, Claude, npm, OpenAI (incident.io) and GitLab (status.io) say all is well', () => {
  for (const name of ['github', 'claude', 'npm', 'openai']) {
    const s = parsePageStatus(fx(`${name}-status.json`));
    assert.equal(s.indicator, 'none', name);
    assert.equal(s.description, 'All Systems Operational');
  }
  for (const name of ['github', 'claude', 'npm']) assert.deepEqual(parseSpIncidents(fx(`${name}-unresolved.json`)), [], name);
  // incident.io's summary: the same head, every part operational.
  const openai = fx('openai-summary.json');
  assert.equal(parsePageStatus(openai).name, 'OpenAI');
  assert.deepEqual(parseSpIncidents(openai), []);
  assert.deepEqual(parseSpDegraded(openai), []);
  const gitlab = parseStatusio(fx('gitlab-statusio.json'));
  assert.deepEqual({ ...gitlab }, { indicator: 'none', description: 'Operational', incidents: [], degraded: [] });
  assert.deepEqual(parseSlack(fx('slack-current.json')), { indicator: 'none', incidents: [] });
});

test('Cloudflare’s open incident: what, how bad, how it stands, the parts, the last update', () => {
  const s = parsePageStatus(fx('cloudflare-status.json'));
  assert.deepEqual(s, { name: 'Cloudflare', indicator: 'minor', description: 'Partially Degraded Service' });
  const [i, ...rest] = parseSpIncidents(fx('cloudflare-unresolved.json'));
  assert.equal(rest.length, 0);
  assert.equal(i!.title, 'Changes to Cloudflare Workers are not producing Event Subscription events');
  assert.equal(i!.impact, 'minor');
  assert.equal(i!.status, 'identified');
  assert.equal(i!.since, Date.parse('2026-11-10T01:53:58.905Z'));
  assert.deepEqual(i!.components, ['Workers', 'Queues']);
  assert.equal(i!.update, 'The issue has been identified and a fix is being implemented.');
  // Its data centres under maintenance: planned work, the least alarming.
  const m = parseSpMaintenances(fx('cloudflare-maintenances-active.json'));
  assert.equal(m.length, 5);
  assert.deepEqual(m.map((x) => [x.title, x.impact, x.status]).slice(0, 2), [
    ['DME (Moscow) on 2026-12-07', 'maintenance', 'in_progress'],
    ['CCU (Kolkata) on 2026-12-07', 'maintenance', 'in_progress'],
  ]);
  assert.ok(IMPACT_RANK.maintenance < IMPACT_RANK.none);
});

test('GitHub’s and Claude’s critical incidents of 7 December, as they stood; over once resolved', () => {
  const gh = fx('github-incidents.json');
  const [i] = parseSpIncidents(asOf(gh, Date.parse('2026-12-07T19:40:00Z')));
  assert.equal(i!.title, 'Disruption with GitHub Actions');
  assert.equal(i!.impact, 'critical');
  assert.equal(i!.status, 'investigating');
  assert.deepEqual(i!.components, ['Actions', 'Pages']);
  assert.equal(i!.update, 'Pages is experiencing degraded performance. We are continuing to investigate.');
  // Mitigated: monitoring, the newest update.
  assert.equal(parseSpIncidents(asOf(gh, Date.parse('2026-12-07T20:00:00Z')))[0]!.status, 'monitoring');
  // The page as it answers now: resolved, no longer open.
  assert.equal(parseSpIncident((gh as { incidents: object[] }).incidents[0]!), null);
  assert.deepEqual(parseSpIncidents(asOf(gh, Date.parse('2026-12-07T21:00:00Z'))).map((x) => x.title), []);
  const claude = parseSpIncidents(asOf(fx('claude-incidents.json'), Date.parse('2026-12-07T08:10:00Z')));
  assert.deepEqual(claude.map((x) => [x.title, x.impact, x.status]), [['Elevated errors for multiple models', 'critical', 'identified']]);
  assert.deepEqual(claude[0]!.components, ['claude.ai', 'Claude API (api.anthropic.com)', 'Claude Code', 'Claude Cowork']);
  // incident.io's incidents carry no parts.
  const openai = parseSpIncidents(asOf(fx('openai-incidents.json'), Date.parse('2026-12-07T10:00:00Z')));
  assert.ok(openai.some((x) => x.title === 'Elevated errors with ChatGPT conversations' && x.impact === 'minor' && !x.components.length));
});

test('Slack’s own answer: an incident open, its services and its last note as text', () => {
  const past = (fx('slack-history.json') as { id: number; status: string; notes: { date_created: string }[] }[])[0]!;
  // As `current` gave it an hour in: active, with the notes of that hour.
  const at = Date.parse('2026-11-11T08:24:01-08:00');
  const current = { status: 'active', active_incidents: [{ ...past, status: 'active', notes: past.notes.filter((n) => Date.parse(n.date_created) <= at) }] };
  const s = parseSlack(current);
  assert.equal(s.indicator, 'minor');
  assert.equal(s.incidents[0]!.title, 'Trouble loading Slack and saving changes.');
  assert.deepEqual(s.incidents[0]!.components, ['Connectivity', 'Messaging', 'Apps/Integrations/APIs', 'Workspace/Org Administration']);
  assert.ok(!/[<>]|&nbsp;/.test(s.incidents[0]!.update!), s.incidents[0]!.update);
  assert.match(s.incidents[0]!.update!, /^We/);
  // Resolved: nothing.
  assert.deepEqual(parseSlack({ status: 'ok', active_incidents: [past] }).incidents, []);
});

test('Google Cloud: the incidents under way at a moment, an outage of high severity as critical', () => {
  const body = fx('gcloud-incidents.json');
  assert.deepEqual(parseGcloud(body, Date.parse('2026-12-08T00:00:00Z')), []);
  const [i] = parseGcloud(body, Date.parse('2026-08-20T17:00:00Z'));
  assert.equal(i!.impact, 'critical');
  assert.ok(i!.title.length <= 140 && i!.title.startsWith('We are investigating an issue'), i!.title);
  assert.ok(i!.components.length > 0);
  assert.ok(!/^#|\*\*/.test(i!.update!), 'markdown out');
  const [d] = parseGcloud(body, Date.parse('2026-10-20T08:00:00Z'));
  assert.equal(d!.impact, 'minor');
  assert.equal(worstOf({ id: 'gcloud', name: 'Google Cloud', indicator: 'none', incidents: [d!] }), 'minor');
});

test('plain text out of updates, and status pages of one’s own', () => {
  assert.equal(plain('<p>We&#39;re on it.&nbsp;<br><br>More &amp; soon.</p>'), 'We’re on it. More & soon.');
  assert.equal(plain('# Summary:\n**Customers** saw errors.'), 'Summary: Customers saw errors.');
  // Numbers in hex too; one past Unicode, or half a surrogate, is dropped instead of throwing (a RangeError stopped the read).
  assert.equal(plain('caf&#xE9; &#X2014; &#233;'), 'café — é');
  assert.equal(plain('a&#99999999;b &#xD800;c &#0;d'), 'ab c d');
  assert.equal(plain('&amp;lt;b&amp;gt; &hellip; &ldquo;ok&rdquo; &unknown;'), '&lt;b&gt; … “ok” &unknown;');
  assert.ok(plain('word '.repeat(200)).length <= 400);
  assert.deepEqual(customPage('status.example.com/'), { id: 'page:status.example.com', name: 'status.example.com', kind: 'statuspage', base: 'https://status.example.com' });
  assert.equal(customPage('https://status.example.com/api/v2/summary.json')!.base, 'https://status.example.com');
  assert.equal(customPage('ftp://x'), null);
  assert.equal(customPage('not a url at all'), null);
  // One host per provider, all of them declared.
  assert.equal(PROVIDER_HOSTS.length, PROVIDERS.length);
  assert.ok(PROVIDERS.every((p) => !p.base.endsWith('/')));
});
