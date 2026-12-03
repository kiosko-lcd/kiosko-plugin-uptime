/**
 * What the user types as a check, read into what to do: a web address is an
 * HTTP check (and, for `https://`, its certificate too), `host:port` a TCP
 * connection, `tls://host:port` a TLS handshake for the certificate alone (a
 * mail server's 993, an MQTT broker's 8883). A bare name is its `https://`.
 */
import { createHash } from 'node:crypto';

export type Target =
  | { kind: 'http'; url: URL; host: string; port: number; secure: boolean; shown: string }
  | { kind: 'tcp' | 'tls'; host: string; port: number; shown: string };

/** `[::1]` → `::1`: the host as `net`/`tls` want it. */
const bare = (host: string) => host.replace(/^\[(.*)\]$/, '$1');
/** `host:port` to show, IPv6 back in brackets: `db.lan:5432`, `[fd00::2]:22`. */
const shownAt = (host: string, port: number) => `${host.includes(':') ? `[${host}]` : host}:${port}`;

/** `host:port`, with IPv6 in brackets: `db.lan:5432`, `[fd00::2]:22`. */
function hostPort(text: string): { host: string; port: number } | null {
  const m = /^(\[[0-9a-f:.]+\]|[^\s:/[\]]+):(\d{1,5})$/i.exec(text);
  if (!m) return null;
  const port = Number(m[2]);
  if (port < 1 || port > 65535) return null;
  return { host: bare(m[1]!), port };
}

/** Read a target as the user typed it, or `null` when it isn't one. */
export function parseTarget(raw: string): Target | null {
  const text = raw.trim();
  if (!text) return null;
  const tls = /^tls:\/\/(.+)$/i.exec(text);
  if (tls) {
    const hp = hostPort(tls[1]!.replace(/\/+$/, '')) ?? (/^[^\s:/]+$/.test(tls[1]!) ? { host: tls[1]!, port: 443 } : null);
    return hp ? { kind: 'tls', ...hp, shown: hp.port === 443 ? hp.host : shownAt(hp.host, hp.port) } : null;
  }
  const tcp = /^tcp:\/\/(.+)$/i.exec(text);
  if (tcp) {
    const hp = hostPort(tcp[1]!.replace(/\/+$/, ''));
    return hp ? { kind: 'tcp', ...hp, shown: shownAt(hp.host, hp.port) } : null;
  }
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
    const hp = hostPort(text);
    if (hp) return { kind: 'tcp', ...hp, shown: shownAt(hp.host, hp.port) };
  }
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (!url.hostname) return null;
  const secure = url.protocol === 'https:';
  const port = url.port ? Number(url.port) : secure ? 443 : 80;
  const path = url.pathname === '/' ? '' : url.pathname;
  const shownPort = url.port ? `:${url.port}` : '';
  return { kind: 'http', url, host: bare(url.hostname), port, secure, shown: `${url.hostname}${shownPort}${path}`.replace(/\/$/, '') };
}

/** Stable while the check is the same: its kind and normalised address. */
export function targetId(t: Target): string {
  const key = t.kind === 'http' ? `http ${t.url.href}` : `${t.kind} ${t.host}:${t.port}`;
  return createHash('sha256').update(key).digest('hex').slice(0, 12);
}

/**
 * Which HTTP statuses count as up, from what the user wrote: `200-399` (the
 * default), `200,204`, `2xx`, `200-299, 401`. Empty or unreadable: the default.
 */
export function statusMatcher(spec: string | undefined): (status: number) => boolean {
  const ranges: [number, number][] = [];
  for (const part of (spec ?? '').split(/[\s,;]+/).filter(Boolean)) {
    const xx = /^([1-5])xx$/i.exec(part);
    if (xx) {
      ranges.push([Number(xx[1]) * 100, Number(xx[1]) * 100 + 99]);
      continue;
    }
    const r = /^(\d{3})(?:-(\d{3}))?$/.exec(part);
    if (r) ranges.push([Number(r[1]), Number(r[2] ?? r[1])]);
  }
  if (!ranges.length) ranges.push([200, 399]);
  return (status) => ranges.some(([a, b]) => status >= a && status <= b);
}
