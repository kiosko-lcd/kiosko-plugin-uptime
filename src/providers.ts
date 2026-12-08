/**
 * The status of the services you depend on (GitHub, Claude, Cloudflare,
 * npm…), read from their public status pages: the incidents open now, what
 * they touch, their last update. Most pages are Atlassian Statuspage, or
 * answer as one (incident.io's); Slack, Google Cloud and GitLab (status.io)
 * have their own.
 *
 * Polite: a Statuspage is asked for two small documents (`status.json`, a
 * couple of hundred bytes, and the open incidents), with `If-None-Match`, so
 * a quiet page answers 304 with nothing; the full summary only for the pages
 * that have no list of open incidents (incident.io's).
 */
import { HttpError, type HttpClient } from '@kiosko/sdk';

/** How bad: Statuspage's impacts, and maintenance under way. */
export type Impact = 'none' | 'minor' | 'major' | 'critical' | 'maintenance';
/** Worse is higher; maintenance is planned, the least alarming. */
export const IMPACT_RANK: Record<Impact, number> = { maintenance: 0, none: 1, minor: 2, major: 3, critical: 4 };

export interface Incident {
  id: string;
  title: string;
  impact: Impact;
  /** As the page says it: investigating, identified, monitoring, in_progress… */
  status: string;
  /** When it started (or was opened), epoch ms. */
  since: number;
  updatedAt: number;
  /** The last update, as plain text. */
  update?: string;
  /** The parts of the service it touches, as the page names them. */
  components: string[];
}

export interface ProviderStatus {
  id: string;
  name: string;
  /** The page's own summary of itself; `unknown` until it has been read. */
  indicator: Impact | 'unknown';
  /** The page's words for it ("Partially Degraded Service"), in its language. */
  description?: string;
  incidents: Incident[];
  /** Parts not working well without an incident of their own (GitLab, incident.io). */
  degraded?: string[];
  /** Incidents left out by the parts filter: the page's own summary then speaks of them, not of what is followed. */
  filtered?: number;
  /** It couldn't be read: why, in few words (no address in it). */
  error?: string;
  /** What is shown is an earlier read: the last one failed. */
  stale?: boolean;
  readAt?: number;
}

export interface ProvidersData {
  providers: ProviderStatus[];
  readAt: number;
  /** Nothing chosen. */
  unconfigured?: boolean;
  demo?: boolean;
}

export type Kind = 'statuspage' | 'slack' | 'gcloud' | 'statusio';

export interface Provider {
  id: string;
  name: string;
  kind: Kind;
  /** The status page's address, without a trailing slash. */
  base: string;
  /** status.io's page id. */
  page?: string;
}

/** The providers to pick from: each one's public status page. */
export const PROVIDERS: readonly Provider[] = [
  { id: 'github', name: 'GitHub', kind: 'statuspage', base: 'https://www.githubstatus.com' },
  { id: 'claude', name: 'Claude', kind: 'statuspage', base: 'https://status.claude.com' },
  { id: 'cloudflare', name: 'Cloudflare', kind: 'statuspage', base: 'https://www.cloudflarestatus.com' },
  { id: 'npm', name: 'npm', kind: 'statuspage', base: 'https://status.npmjs.org' },
  { id: 'gitlab', name: 'GitLab', kind: 'statusio', base: 'https://api.status.io', page: '5b36dc6502d06804c08349f7' },
  { id: 'openai', name: 'OpenAI', kind: 'statuspage', base: 'https://status.openai.com' },
  { id: 'gcloud', name: 'Google Cloud', kind: 'gcloud', base: 'https://status.cloud.google.com' },
  { id: 'slack', name: 'Slack', kind: 'slack', base: 'https://slack-status.com' },
  { id: 'bitbucket', name: 'Bitbucket', kind: 'statuspage', base: 'https://bitbucket.status.atlassian.com' },
  { id: 'digitalocean', name: 'DigitalOcean', kind: 'statuspage', base: 'https://status.digitalocean.com' },
  { id: 'discord', name: 'Discord', kind: 'statuspage', base: 'https://discordstatus.com' },
  { id: 'docker', name: 'Docker', kind: 'statuspage', base: 'https://www.dockerstatus.com' },
  { id: 'dropbox', name: 'Dropbox', kind: 'statuspage', base: 'https://status.dropbox.com' },
  { id: 'figma', name: 'Figma', kind: 'statuspage', base: 'https://status.figma.com' },
  { id: 'linear', name: 'Linear', kind: 'statuspage', base: 'https://linearstatus.com' },
  { id: 'netlify', name: 'Netlify', kind: 'statuspage', base: 'https://www.netlifystatus.com' },
  { id: 'pypi', name: 'PyPI', kind: 'statuspage', base: 'https://status.python.org' },
  { id: 'vercel', name: 'Vercel', kind: 'statuspage', base: 'https://www.vercel-status.com' },
  { id: 'zoom', name: 'Zoom', kind: 'statuspage', base: 'https://www.zoomstatus.com' },
];
export const PROVIDER_IDS = PROVIDERS.map((p) => p.id) as [string, ...string[]];
/** The hosts the plugin may reach for them (its permissions). */
export const PROVIDER_HOSTS = [...new Set(PROVIDERS.map((p) => new URL(p.base).host))];

/** A page of one's own (any Statuspage, or one that answers as one): its address as the browser shows it. */
export function customPage(address: string): Provider | null {
  let url: URL;
  try {
    url = new URL(/^[a-z][\w+.-]*:\/\//i.test(address.trim()) ? address.trim() : `https://${address.trim()}`);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const path = url.pathname.replace(/\/(api\/v2\/[\w./-]*)?$/, '').replace(/\/+$/, '');
  return { id: `page:${url.host}${path}`, name: url.host, kind: 'statuspage', base: `${url.protocol}//${url.host}${path}` };
}

const time = (s: unknown): number => {
  const t = typeof s === 'string' ? Date.parse(s) : NaN;
  return Number.isFinite(t) ? t : 0;
};
const text = (s: unknown) => (typeof s === 'string' ? s : '');
const asImpact = (s: unknown): Impact => (s === 'minor' || s === 'major' || s === 'critical' || s === 'maintenance' ? s : 'none');

/** The named entities status pages write. */
const ENTITIES: Record<string, string> = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: '’', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', ndash: '–', mdash: '—', hellip: '…', bull: '•', middot: '·' };

/** Plain text out of an update: tags out, entities read, spaces tidied, a few hundred characters at most. */
export function plain(html: string, max = 400): string {
  const out = html
    .replace(/<br\s*\/?>|<\/p>|<\/li>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    // Entities in one pass (so `&amp;lt;` stays `&lt;`), numbers in decimal or hex; one that names no character goes.
    .replace(/&(#x[0-9a-f]{1,8}|#\d{1,10}|[a-z]{2,8});/gi, (whole, e: string) => {
      if (e[0] === '#') {
        const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
        if (n === 39) return '’';
        return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : '';
      }
      return ENTITIES[e.toLowerCase()] ?? whole;
    })
    // Markdown's headings and emphasis, as Google Cloud writes its updates.
    .replace(/^#+\s*/gm, '')
    .replace(/\*\*|__/g, '')
    .replace(/[ \t]+/g, ' ')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .join(' ');
  return out.length > max ? `${out.slice(0, max - 1).replace(/\s+\S*$/, '')}…` : out;
}

// ---------------------------------------------------------------- Statuspage

export interface PageStatus {
  name?: string;
  indicator: Impact;
  description?: string;
}

/** `status.json` (and the head of `summary.json`): the page's name and how it says it is. */
export function parsePageStatus(body: unknown): PageStatus {
  const b = (body ?? {}) as { page?: { name?: unknown }; status?: { indicator?: unknown; description?: unknown } };
  const name = text(b.page?.name).replace(/\s+status$/i, '').trim();
  return { ...(name ? { name } : {}), indicator: asImpact(b.status?.indicator), ...(text(b.status?.description) ? { description: text(b.status?.description) } : {}) };
}

interface SpUpdate {
  body?: unknown;
  status?: unknown;
  created_at?: unknown;
  display_at?: unknown;
}
interface SpIncident {
  id?: unknown;
  name?: unknown;
  status?: unknown;
  impact?: unknown;
  created_at?: unknown;
  started_at?: unknown;
  updated_at?: unknown;
  scheduled_for?: unknown;
  components?: { name?: unknown }[];
  incident_updates?: SpUpdate[];
}

const DONE = new Set(['resolved', 'postmortem', 'completed']);

/** One incident (or maintenance) of a Statuspage, as it stands; null once it is over. */
export function parseSpIncident(i: SpIncident, maintenance = false): Incident | null {
  const status = text(i.status);
  if (!text(i.name) || DONE.has(status)) return null;
  const updates = [...(i.incident_updates ?? [])].sort((a, b) => time(b.display_at ?? b.created_at) - time(a.display_at ?? a.created_at));
  const last = updates[0];
  const since = time(i.started_at) || time(i.scheduled_for) || time(i.created_at);
  return {
    id: text(i.id) || `${text(i.name)}-${since}`,
    title: text(i.name).trim(),
    impact: maintenance ? 'maintenance' : asImpact(i.impact),
    status,
    since,
    updatedAt: time(i.updated_at) || time(last?.display_at ?? last?.created_at) || since,
    ...(last && text(last.body) ? { update: plain(text(last.body)) } : {}),
    components: (i.components ?? []).map((c) => text(c?.name)).filter(Boolean),
  };
}

/** The open incidents of `incidents/unresolved.json` or `summary.json`. */
export function parseSpIncidents(body: unknown): Incident[] {
  const list = ((body ?? {}) as { incidents?: SpIncident[] }).incidents ?? [];
  return list.map((i) => parseSpIncident(i)).filter((i): i is Incident => !!i);
}

/** Maintenances under way (`scheduled-maintenances/active.json` or `summary.json`); scheduled ones aren't yet. */
export function parseSpMaintenances(body: unknown): Incident[] {
  const list = ((body ?? {}) as { scheduled_maintenances?: SpIncident[] }).scheduled_maintenances ?? [];
  return list
    .filter((m) => m.status === 'in_progress' || m.status === 'verifying')
    .map((m) => parseSpIncident(m, true))
    .filter((i): i is Incident => !!i);
}

/** Parts a summary shows as not working well (incident.io's pages say so per component). */
export function parseSpDegraded(body: unknown): string[] {
  const list = ((body ?? {}) as { components?: { name?: unknown; status?: unknown; group?: unknown }[] }).components ?? [];
  return list.filter((c) => typeof c.status === 'string' && c.status !== 'operational' && c.status !== 'under_maintenance' && !c.group).map((c) => text(c.name)).filter(Boolean);
}

// ---------------------------------------------------------------- Slack

interface SlackIncident {
  id?: unknown;
  title?: unknown;
  type?: unknown;
  status?: unknown;
  date_created?: unknown;
  date_updated?: unknown;
  services?: unknown[];
  notes?: { body?: unknown; date_created?: unknown }[];
}

/** Slack's `api/v2.0.0/current`: `ok`, or its open incidents (an outage is major; a notice, none). */
export function parseSlack(body: unknown): { indicator: Impact; incidents: Incident[] } {
  const b = (body ?? {}) as { status?: unknown; active_incidents?: SlackIncident[] };
  const incidents = (b.active_incidents ?? [])
    .filter((i) => !DONE.has(text(i.status)))
    .map((i): Incident => {
      const notes = [...(i.notes ?? [])].sort((a, z) => time(z.date_created) - time(a.date_created));
      const impact: Impact = i.type === 'outage' ? 'major' : i.type === 'notice' ? 'none' : 'minor';
      return {
        id: String(i.id ?? text(i.title)),
        title: text(i.title).trim(),
        impact,
        status: text(i.status),
        since: time(i.date_created),
        updatedAt: time(i.date_updated) || time(i.date_created),
        ...(notes[0] && text(notes[0].body) ? { update: plain(text(notes[0].body)) } : {}),
        components: (i.services ?? []).map(text).filter(Boolean),
      };
    })
    .filter((i) => i.title);
  const worst = incidents.reduce<Impact>((w, i) => (IMPACT_RANK[i.impact] > IMPACT_RANK[w] ? i.impact : w), 'none');
  return { indicator: b.status === 'ok' && !incidents.length ? 'none' : worst, incidents };
}

// ---------------------------------------------------------------- Google Cloud

interface GcIncident {
  id?: unknown;
  begin?: unknown;
  end?: unknown;
  modified?: unknown;
  external_desc?: unknown;
  status_impact?: unknown;
  severity?: unknown;
  service_name?: unknown;
  affected_products?: { title?: unknown }[];
  most_recent_update?: { text?: unknown; status?: unknown; when?: unknown };
}

/** Google Cloud's `incidents.json`: the ones under way at `now` (begun, not ended). */
export function parseGcloud(body: unknown, now: number): Incident[] {
  const list = Array.isArray(body) ? (body as GcIncident[]) : [];
  return list
    .filter((i) => {
      const begin = time(i.begin);
      const end = time(i.end);
      return begin > 0 && begin <= now && (!end || end > now);
    })
    .map((i): Incident => {
      const impact: Impact = i.status_impact === 'SERVICE_OUTAGE' ? (i.severity === 'high' ? 'critical' : 'major') : i.status_impact === 'SERVICE_DISRUPTION' ? 'minor' : 'none';
      const desc = text(i.external_desc).trim();
      const update = text(i.most_recent_update?.text);
      return {
        id: text(i.id) || `${desc}-${time(i.begin)}`,
        // Its description is a sentence or two: the first one is the title.
        title: plain(desc, 140).replace(/^(.{20,}?[.!?])\s.*$/, '$1'),
        impact,
        status: text(i.most_recent_update?.status).toLowerCase(),
        since: time(i.begin),
        updatedAt: time(i.most_recent_update?.when) || time(i.modified) || time(i.begin),
        ...(update ? { update: plain(update) } : {}),
        components: (i.affected_products ?? []).map((p) => text(p?.title)).filter(Boolean),
      };
    })
    .filter((i) => i.title);
}

// ---------------------------------------------------------------- status.io (GitLab)

interface SioMessage {
  details?: unknown;
  state?: unknown;
  datetime?: unknown;
}
interface SioIncident {
  _id?: unknown;
  name?: unknown;
  datetime_open?: unknown;
  messages?: SioMessage[];
  components_affected?: { name?: unknown }[];
}

/** status.io's codes: 100 operational, 200 maintenance, 300 degraded, 400 partial disruption, 500 disruption, 600 security event. */
const SIO: Record<number, Impact> = { 100: 'none', 200: 'maintenance', 300: 'minor', 400: 'major', 500: 'critical', 600: 'major' };
const sioImpact = (code: unknown): Impact => SIO[Math.floor(Number(code) / 100) * 100] ?? 'none';
const SIO_STATE: Record<string, string> = { '100': 'investigating', '200': 'identified', '300': 'monitoring' };

/** A status.io page's public status: how it is overall, the parts not well, its incidents and maintenances under way. */
export function parseStatusio(body: unknown): { indicator: Impact; description?: string; incidents: Incident[]; degraded: string[] } {
  const r = ((body ?? {}) as { result?: { status_overall?: { status?: unknown; status_code?: unknown }; status?: { name?: unknown; status_code?: unknown }[]; incidents?: SioIncident[]; maintenance?: { active?: SioIncident[] } } }).result ?? {};
  const incident = (i: SioIncident, maintenance: boolean): Incident | null => {
    if (!text(i.name)) return null;
    const msgs = [...(i.messages ?? [])].sort((a, b) => time(b.datetime) - time(a.datetime));
    const since = time(i.datetime_open) || time(msgs.at(-1)?.datetime);
    return {
      id: text(i._id) || `${text(i.name)}-${since}`,
      title: text(i.name).trim(),
      impact: maintenance ? 'maintenance' : sioImpact(r.status_overall?.status_code) === 'none' ? 'minor' : sioImpact(r.status_overall?.status_code),
      status: maintenance ? 'in_progress' : (SIO_STATE[String(msgs[0]?.state ?? '')] ?? ''),
      since,
      updatedAt: time(msgs[0]?.datetime) || since,
      ...(msgs[0] && text(msgs[0].details) ? { update: plain(text(msgs[0].details)) } : {}),
      components: (i.components_affected ?? []).map((c) => text(c?.name)).filter(Boolean),
    };
  };
  const incidents = [...(r.incidents ?? []).map((i) => incident(i, false)), ...(r.maintenance?.active ?? []).map((i) => incident(i, true))].filter((i): i is Incident => !!i);
  const degraded = (r.status ?? []).filter((s) => Number(s.status_code) >= 300).map((s) => text(s.name)).filter(Boolean);
  const description = text(r.status_overall?.status);
  return { indicator: sioImpact(r.status_overall?.status_code), ...(description ? { description } : {}), incidents, degraded };
}

// ---------------------------------------------------------------- reading

export interface ReadOptions {
  /** Maintenance under way too (Statuspage: one small request more). */
  maintenance: boolean;
  now: number;
  signal?: AbortSignal;
}

/** Statuspage pages without `incidents/unresolved.json` (incident.io's): read through `summary.json`. */
const summaryOnly = new Set<string>();

const MAX_BYTES = 4 * 1024 * 1024;

/** One provider, read now. Throws when its page can't be read. */
export async function readProvider(http: HttpClient, p: Provider, o: ReadOptions): Promise<ProviderStatus> {
  const get = <T>(path: string) => http.json<T>(`${p.base}${path}`, { maxBytes: MAX_BYTES, ...(o.signal ? { signal: o.signal } : {}) }).then((r) => r.data);
  const base = { id: p.id, name: p.name, readAt: o.now };
  if (p.kind === 'slack') return { ...base, ...parseSlack(await get('/api/v2.0.0/current')) };
  if (p.kind === 'gcloud') {
    const incidents = parseGcloud(await get('/incidents.json'), o.now);
    const worst = incidents.reduce<Impact>((w, i) => (IMPACT_RANK[i.impact] > IMPACT_RANK[w] ? i.impact : w), 'none');
    return { ...base, indicator: worst, incidents };
  }
  if (p.kind === 'statusio') {
    const s = parseStatusio(await get(`/1.0/status/${p.page}`));
    return { ...base, indicator: s.indicator, ...(s.description ? { description: s.description } : {}), incidents: o.maintenance ? s.incidents : s.incidents.filter((i) => i.impact !== 'maintenance'), ...(s.degraded.length ? { degraded: s.degraded } : {}) };
  }
  // Statuspage, or a page that answers as one.
  if (!summaryOnly.has(p.base)) {
    const [status, open] = await Promise.all([
      get('/api/v2/status.json'),
      get('/api/v2/incidents/unresolved.json').catch((err: unknown) => {
        if (err instanceof HttpError && err.status === 404) return null;
        throw err;
      }),
    ]);
    if (open !== null) {
      const s = parsePageStatus(status);
      const maintenances = o.maintenance ? parseSpMaintenances(await get('/api/v2/scheduled-maintenances/active.json')) : [];
      return { ...base, name: p.kind === 'statuspage' && p.id.startsWith('page:') ? (s.name ?? p.name) : p.name, indicator: s.indicator, ...(s.description ? { description: s.description } : {}), incidents: [...parseSpIncidents(open), ...maintenances] };
    }
    summaryOnly.add(p.base);
  }
  const summary = await get('/api/v2/summary.json');
  const s = parsePageStatus(summary);
  const degraded = parseSpDegraded(summary);
  // incident.io's summary has no incidents: the open ones are in `incidents.json` (the last ones, open or not; asked
  // again only if changed, with its ETag) only while the page says something is wrong.
  const listed = Array.isArray((summary as { incidents?: unknown } | null)?.incidents);
  const recent = async () =>
    get('/api/v2/incidents.json').catch((err: unknown) => {
      // A page that has neither: what the summary says is all there is.
      if (err instanceof HttpError && err.status === 404) return null;
      throw err;
    });
  const incidents = listed ? parseSpIncidents(summary) : s.indicator !== 'none' || degraded.length ? parseSpIncidents(await recent()) : [];
  return {
    ...base,
    name: p.id.startsWith('page:') ? (s.name ?? p.name) : p.name,
    indicator: s.indicator,
    ...(s.description ? { description: s.description } : {}),
    incidents: [...incidents, ...(o.maintenance ? parseSpMaintenances(summary) : [])],
    ...(degraded.length ? { degraded } : {}),
  };
}

/** For the tests: forget which pages answer only with a summary. */
export function resetSummaryOnly(): void {
  summaryOnly.clear();
}

/** What a failure says, without the address (it may be one of the user's own). */
export function failureOf(err: unknown): string {
  if (err instanceof HttpError) return err.status === 429 || err.retryAt ? 'asked to wait' : err.status ? `HTTP ${err.status}` : 'no answer';
  const e = err as { name?: string; code?: string; cause?: { code?: string } };
  if (e?.name === 'AbortError' || e?.name === 'TimeoutError') return 'timed out';
  const code = e?.cause?.code ?? e?.code;
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'name not found';
  if (code === 'ECONNREFUSED') return 'refused';
  if (code) return code;
  return 'no answer';
}

/** The worst of a provider now: its incidents', or its own summary's. */
export function worstOf(p: ProviderStatus): Impact | 'unknown' {
  let w: Impact | 'unknown' = p.indicator;
  for (const i of p.incidents) if (w === 'unknown' || IMPACT_RANK[i.impact] > IMPACT_RANK[w]) w = i.impact;
  return w;
}
