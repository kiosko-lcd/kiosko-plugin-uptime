/**
 * Checks someone already makes, read instead of made again: an Uptime Kuma
 * status page (public, so no login: what it shows is what the page shows) and
 * Gatus' API (open by default). Each monitor becomes a service like the
 * user's own checks, with its last beats for the sparkline.
 */
import type { Limits, Sample, Service, State } from './types.ts';
import { AGENT } from './version.ts';

export type Fetch = typeof fetch;

/** The page's address as the user copies it from the browser: `https://status.lan/status/home`. */
export function kumaPage(raw: string): { base: string; slug: string } | null {
  try {
    const url = new URL(raw.trim());
    const m = /^(.*?)\/status\/([^/?#]+)\/?$/.exec(url.pathname);
    if (!m || (url.protocol !== 'http:' && url.protocol !== 'https:')) return null;
    return { base: `${url.origin}${m[1]}`, slug: decodeURIComponent(m[2]!) };
  } catch {
    return null;
  }
}

/** Gatus' address: its dashboard's root (`https://gatus.lan`), with or without a path prefix. */
export function gatusBase(raw: string): string | null {
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
  } catch {
    return null;
  }
}

async function getJson(f: Fetch, url: string, signal: AbortSignal): Promise<unknown> {
  const res = await f(url, { signal, headers: { accept: 'application/json', 'user-agent': AGENT } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/** Trailing failures of a run of samples, newest last. */
const trailing = (s: readonly Sample[]) => {
  let n = 0;
  for (let i = s.length - 1; i >= 0 && !s[i]!.ok; i--) n++;
  return n;
};

/** When the samples last changed between passing and failing (for "since"). */
function sinceOf(s: readonly Sample[]): number | undefined {
  const last = s.at(-1);
  if (!last) return undefined;
  let i = s.length - 1;
  while (i > 0 && s[i - 1]!.ok === last.ok) i--;
  return s[i]!.t;
}

const stateFrom = (s: readonly Sample[], limits: Limits): State => {
  const last = s.at(-1);
  if (!last) return 'unknown';
  if (!last.ok) return trailing(s) >= limits.downAfter ? 'down' : 'failing';
  return last.ms !== undefined && last.ms > limits.latencyAlertMs ? 'slow' : 'up';
};

// ---------- Uptime Kuma ----------

interface KumaBeat {
  status: number;
  time: string;
  msg?: string;
  ping?: number | null;
}

/** Kuma's beat times are UTC, written `2026-12-02 10:04:05.123` (or ISO in newer ones). */
export const kumaTime = (t: string) => Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(t) ? t : `${t.replace(' ', 'T')}Z`);

/** Kuma's beat statuses: 0 down, 1 up, 2 pending (retrying), 3 maintenance. */
export async function readKuma(f: Fetch, page: { base: string; slug: string }, limits: Limits, signal: AbortSignal): Promise<Service[]> {
  const slug = encodeURIComponent(page.slug);
  const [info, beats] = (await Promise.all([getJson(f, `${page.base}/api/status-page/${slug}`, signal), getJson(f, `${page.base}/api/status-page/heartbeat/${slug}`, signal)])) as [
    { publicGroupList?: { name?: string; monitorList?: { id: number; name: string }[] }[] },
    { heartbeatList?: Record<string, KumaBeat[]>; uptimeList?: Record<string, number> },
  ];
  const host = new URL(page.base).host;
  const out: Service[] = [];
  for (const group of info.publicGroupList ?? []) {
    for (const m of group.monitorList ?? []) {
      const list = [...(beats.heartbeatList?.[String(m.id)] ?? [])].sort((a, b) => kumaTime(a.time) - kumaTime(b.time));
      const last = list.at(-1);
      // Maintenance counts as passing for the line, but the monitor is shown paused.
      const samples: Sample[] = list.map((b) => ({ t: kumaTime(b.time), ok: b.status === 1 || b.status === 3, ...(typeof b.ping === 'number' ? { ms: Math.round(b.ping) } : {}) }));
      const up24 = beats.uptimeList?.[`${m.id}_24`];
      let state = stateFrom(samples, limits);
      if (last?.status === 2) state = 'failing';
      if (last?.status === 3) state = 'paused';
      if (last?.status === 0) state = trailing(samples) >= limits.downAfter || list.length === 1 ? 'down' : 'failing';
      const since = sinceOf(samples);
      out.push({
        id: `kuma-${m.id}`,
        name: m.name,
        kind: 'kuma',
        // The monitor's own address isn't on a public page: say whose it is, and where.
        target: group.name ? `${group.name} · Uptime Kuma` : `Uptime Kuma · ${host}`,
        ...(group.name ? { group: group.name } : {}),
        state,
        ...(since !== undefined ? { since } : {}),
        ...(typeof last?.ping === 'number' ? { ms: Math.round(last.ping) } : {}),
        ...(last && last.status !== 1 && last.status !== 3 && last.msg ? { failure: { kind: 'monitor' as const, message: last.msg.slice(0, 120) } } : last && (last.status === 0 || last.status === 2) ? { failure: { kind: 'monitor' as const } } : {}),
        failures: trailing(samples),
        recent: samples.slice(-60),
        ...(typeof up24 === 'number' ? { uptime: up24 * 100, uptimeSpanMs: 24 * 3_600_000 } : {}),
        ...(last ? { checkedAt: kumaTime(last.time) } : {}),
      });
    }
  }
  return out;
}

// ---------- Gatus ----------

interface GatusResult {
  status?: number;
  hostname?: string;
  duration?: number;
  success: boolean;
  timestamp: string;
  errors?: string[];
  conditionResults?: { condition: string; success: boolean }[];
}
interface GatusEndpoint {
  name: string;
  group?: string;
  key: string;
  results?: GatusResult[];
}

/** Gatus' endpoints and their last results (duration in nanoseconds). */
export async function readGatus(f: Fetch, base: string, limits: Limits, signal: AbortSignal, now = Date.now()): Promise<Service[]> {
  const list = (await getJson(f, `${base}/api/v1/endpoints/statuses?page=1`, signal)) as GatusEndpoint[];
  return (Array.isArray(list) ? list : []).map((e) => {
    const results = [...(e.results ?? [])].sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
    const samples: Sample[] = results.map((r) => ({ t: Date.parse(r.timestamp), ok: r.success, ...(typeof r.duration === 'number' ? { ms: Math.round(r.duration / 1e6) } : {}) }));
    const last = results.at(-1);
    const failed = last && !last.success ? (last.errors?.[0] ?? last.conditionResults?.find((c) => !c.success)?.condition) : undefined;
    const ok = samples.filter((s) => s.ok).length;
    const since = sinceOf(samples);
    return {
      id: `gatus-${e.key}`,
      name: e.name,
      kind: 'gatus' as const,
      target: last?.hostname || e.name,
      ...(e.group ? { group: e.group } : {}),
      state: stateFrom(samples, limits),
      ...(since !== undefined ? { since } : {}),
      ...(samples.at(-1)?.ms !== undefined ? { ms: samples.at(-1)!.ms } : {}),
      ...(last?.status ? { status: last.status } : {}),
      ...(last && !last.success ? { failure: { kind: 'monitor' as const, ...(failed ? { message: failed.slice(0, 120) } : {}) } } : {}),
      failures: trailing(samples),
      recent: samples.slice(-60),
      ...(samples.length ? { uptime: (100 * ok) / samples.length, uptimeSpanMs: Math.max(0, now - samples[0]!.t) } : {}),
      ...(last ? { checkedAt: Date.parse(last.timestamp) } : {}),
    };
  });
}
