/**
 * Sample services for the gallery, the editor and the README: a small
 * company's and a home lab's, one of them down, one slow, one certificate
 * close to its end. Made from a fixed seed, so every picture is the same.
 */
import { uptimeOf } from './history.ts';
import type { Limits, Sample, Service, State, UptimeData } from './types.ts';

export const DEMO_LIMITS: Limits = { latencyWarnMs: 800, latencyAlertMs: 2000, certWarnDays: 21, certAlertDays: 7, downAfter: 2 };
const MIN = 60_000;
const DAY = 86_400_000;

/** A small deterministic random, so the sample lines don't move between pictures. */
function rnd(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

interface Plan {
  name: string;
  kind: Service['kind'];
  target: string;
  ms: number;
  /** Failures at the end of the run (down now), and blips earlier. */
  failingFor?: number;
  blips?: number[];
  slow?: boolean;
  certDays?: number;
  issuer?: string;
  upForDays?: number;
  group?: string;
}

const PLANS: Plan[] = [
  { name: 'Website', kind: 'http', target: 'example.com', ms: 84, certDays: 52, issuer: "Let's Encrypt", upForDays: 23 },
  { name: 'API', kind: 'http', target: 'api.example.com/health', ms: 142, blips: [17], certDays: 52, issuer: "Let's Encrypt", upForDays: 6 },
  { name: 'Backups', kind: 'tcp', target: 'backup.lan:22', ms: 2, failingFor: 12 },
  { name: 'Grafana', kind: 'http', target: 'grafana.lan:3000', ms: 2380, slow: true, upForDays: 2 },
  { name: 'NAS', kind: 'http', target: 'nas.lan:5001', ms: 38, certDays: 9, issuer: 'Home Lab CA', upForDays: 41 },
  { name: 'Home Assistant', kind: 'http', target: 'homeassistant.lan:8123', ms: 21, upForDays: 12 },
  { name: 'Postgres', kind: 'tcp', target: 'db.lan:5432', ms: 3, upForDays: 64 },
  { name: 'Mail', kind: 'tls', target: 'mail.example.com:993', ms: 47, certDays: 64, issuer: "Let's Encrypt", upForDays: 30 },
];

function samplesOf(p: Plan, now: number, seed: number): Sample[] {
  const r = rnd(seed);
  const out: Sample[] = [];
  for (let i = 59; i >= 0; i--) {
    const t = now - i * MIN;
    const failing = (p.failingFor !== undefined && i < p.failingFor) || p.blips?.includes(i);
    // Most answers near the usual time, now and then a slower one.
    const wobble = 1 + (r() - 0.4) * 0.5 + (r() < 0.06 ? r() * 1.5 : 0);
    out.push(failing ? { t, ok: false } : { t, ok: true, ms: Math.max(1, Math.round(p.ms * wobble)) });
  }
  return out;
}

export function demoServices(now: number): Service[] {
  return PLANS.map((p, i) => {
    const recent = samplesOf(p, now, 7 + i * 31);
    const last = recent.at(-1)!;
    const state: State = p.failingFor ? 'down' : p.slow ? 'slow' : 'up';
    const id = `demo-${i}`;
    return {
      id,
      name: p.name,
      kind: p.kind,
      target: p.target,
      ...(p.group ? { group: p.group } : {}),
      state,
      since: p.failingFor ? now - (p.failingFor - 1) * MIN : now - (p.upForDays ?? 1) * DAY,
      ...(last.ok ? { ms: p.slow ? p.ms : last.ms! } : {}),
      ...(p.kind === 'http' && last.ok ? { status: 200 } : {}),
      ...(p.failingFor ? { failure: { kind: 'refused' as const } } : {}),
      failures: p.failingFor ?? 0,
      ...(p.certDays !== undefined ? { cert: { notAfter: now + p.certDays * DAY + 3 * 3_600_000, notBefore: now - (90 - p.certDays) * DAY, issuer: p.issuer ?? '', subject: p.target.split(/[:/]/)[0]! } } : {}),
      recent,
      // The day's uptime: the sample hour, and a quiet rest of the day.
      ...(() => {
        const day = uptimeOf(recent, now);
        const failed = recent.filter((s) => !s.ok).length;
        return { uptime: p.failingFor ? (100 * (1440 - failed)) / 1440 : day.uptime === 100 ? 100 : (100 * (1440 - failed)) / 1440, uptimeSpanMs: DAY };
      })(),
      checkedAt: now,
    };
  });
}

export function demoData(now: number): UptimeData {
  const services = demoServices(now);
  const down = services.filter((s) => s.state === 'down').length;
  return { anyDown: down > 0, down, services, readAt: now, limits: DEMO_LIMITS, problems: [], demo: true };
}
