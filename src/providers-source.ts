/**
 * `uptime/providers`: whether the services you depend on (GitHub, Claude,
 * Cloudflare, npm…) have an incident open, read from their public status
 * pages every few minutes. Pages are read a few at a time; one that doesn't
 * answer keeps its last read for a while, and the others go on.
 *
 * Its alerts (also without a widget, if the user turns that on): an incident
 * of the impact chosen or worse, once per incident and impact (one that
 * grows from minor to major alerts again).
 */
import { createHttp, defineSource, filterPatterns, matchFilter, t, type Alert, type Filter, type HttpClient, type Infer } from '@kiosko/sdk';
import { L } from './i18n.ts';
import { demoProviders } from './providers-demo.ts';
import { customPage, failureOf, IMPACT_RANK, PROVIDER_IDS, PROVIDERS, readProvider, type Impact, type Provider, type ProvidersData, type ProviderStatus } from './providers.ts';
import { VERSION } from './version.ts';
import { each, say } from './words.ts';

export const PROVIDERS_SOURCE = 'uptime/providers';

/** Pages read at once, at most. */
const PARALLEL = 6;
/** A provider whose page doesn't answer keeps its last read this long (marked as earlier), then shows the failure. */
export const KEEP_STALE_MS = 30 * 60_000;

const labels = Object.fromEntries(PROVIDERS.map((p) => [p.id, p.name])) as Record<string, string>;

export const providersOptions = t.object({
  providers: t.list(t.enum(PROVIDER_IDS, { labels }), {
    default: ['github', 'claude', 'cloudflare', 'npm'],
    label: L('Providers', 'Proveedores', 'Anbieter', '服务商', '服務商'),
    help: L(
      'Their public status pages, read every few minutes. Incidents come as each provider writes them: in English.',
      'Sus páginas de estado públicas, leídas cada pocos minutos. Las incidencias llegan como las escribe cada proveedor: en inglés.',
      'Ihre öffentlichen Statusseiten, alle paar Minuten gelesen. Störungen kommen so, wie jeder Anbieter sie schreibt: auf Englisch.',
      '读取它们的公开状态页，每隔几分钟一次。故障内容按各服务商的原文显示：英文。',
      '讀取它們的公開狀態頁，每隔幾分鐘一次。事件內容按各服務商的原文顯示：英文。',
    ),
  }),
  pages: t.list(t.string({ risk: 'network', format: 'url', placeholder: 'https://status.example.com' }), {
    max: 20,
    label: L('Other status pages', 'Otras páginas de estado', 'Weitere Statusseiten', '其他状态页', '其他狀態頁'),
    help: L(
      'Any Atlassian Statuspage, or one that answers like it (incident.io’s), as its address shows in the browser.',
      'Cualquier Statuspage de Atlassian, o que responda como una (las de incident.io), con la dirección que muestra el navegador.',
      'Jede Atlassian-Statuspage oder eine, die wie eine antwortet (die von incident.io), mit der Adresse aus dem Browser.',
      '任何 Atlassian Statuspage，或以相同方式响应的状态页（incident.io 的），填写浏览器中显示的地址。',
      '任何 Atlassian Statuspage，或以相同方式回應的狀態頁（incident.io 的），填寫瀏覽器中顯示的位址。',
    ),
  }),
  components: t.filter({
    label: L('Only these parts', 'Solo estas partes', 'Nur diese Teile', '只看这些组件', '只看這些元件'),
    help: L(
      'Parts as the pages name them (Actions, Git Operations, Claude API…), comma-separated; * matches anything, a leading ! leaves out. An incident that names none of its parts always counts.',
      'Partes como las nombran las páginas (Actions, Git Operations, Claude API…), separadas por comas; * vale por cualquier cosa, un ! delante excluye. Una incidencia que no nombra partes cuenta siempre.',
      'Teile so, wie die Seiten sie nennen (Actions, Git Operations, Claude API…), durch Kommas getrennt; * steht für alles, ein ! davor schließt aus. Eine Störung ohne genannte Teile zählt immer.',
      '按状态页上的名称填写组件（Actions、Git Operations、Claude API…），用逗号分隔；* 匹配任意内容，前面加 ! 表示排除。没有列出组件的故障总会计入。',
      '按狀態頁上的名稱填寫元件（Actions、Git Operations、Claude API…），以逗號分隔；* 代表任意內容，前面加 ! 表示排除。沒有列出元件的事件一律計入。',
    ),
    choices: { source: PROVIDERS_SOURCE, list: 'components' },
  }),
  maintenance: t.boolean({
    label: L('Maintenance under way too', 'También el mantenimiento en curso', 'Auch laufende Wartung', '也显示正在进行的维护', '也顯示正在進行的維護'),
    help: L('Planned work the provider has started. Off: only incidents.', 'Trabajos planificados que el proveedor ya ha empezado. Apagado: solo incidencias.', 'Geplante Arbeiten, die der Anbieter begonnen hat. Aus: nur Störungen.', '服务商已开始的计划内工作。关闭：只显示故障。', '服務商已開始的計畫內工作。關閉：只顯示事件。'),
  }),
  alertFrom: t.enum(['off', 'major', 'critical'], {
    default: 'major',
    labels: {
      off: L('Never', 'Nunca', 'Nie', '从不', '從不'),
      major: L('Major or critical', 'Grave o crítica', 'Schwer oder kritisch', '严重或危急', '嚴重或危急'),
      critical: L('Critical only', 'Solo crítica', 'Nur kritisch', '仅危急', '僅危急'),
    },
    label: L('Full-screen alert', 'Aviso a pantalla completa', 'Vollbild-Alarm', '全屏警报', '全螢幕警報'),
    help: L('For an incident this bad, once (again if it gets worse).', 'Para una incidencia así de grave, una vez (otra si empeora).', 'Bei einer so schweren Störung, einmal (erneut, wenn sie schlimmer wird).', '对于这种程度的故障提醒一次（若加重则再次提醒）。', '對於這種程度的事件提醒一次（若加重則再次提醒）。'),
  }),
});
export type ProvidersOptions = Infer<typeof providersOptions>;

/** The providers a profile reads: the ones picked, then its own pages. */
export function providersOf(o: Partial<ProvidersOptions>): Provider[] {
  const picked = (o.providers ?? []).map((id) => PROVIDERS.find((p) => p.id === id)).filter((p): p is Provider => !!p);
  const pages = (o.pages ?? []).map((a) => (a?.trim() ? customPage(a) : null)).filter((p): p is Provider => !!p);
  const seen = new Set<string>();
  return [...picked, ...pages].filter((p) => !seen.has(p.base) && seen.add(p.base));
}

/** How it names itself to the pages (Kiosko's client adds "Kiosko (+https://kioskolcd.dev)"). */
export const HTTP_AGENT = `kiosko-plugin-uptime/${VERSION}`;
let shared: HttpClient | undefined;
/** One client for every read: it keeps each page's ETag, so a quiet page answers 304, and honours a page that asks to wait. */
export const http = { get: (): HttpClient => (shared ??= createHttp({ agent: HTTP_AGENT })), set: (h: HttpClient | undefined) => void (shared = h) };

/** Each provider's last good read, by profile and provider. */
const last = new Map<string, ProviderStatus>();
export const resetProviders = () => last.clear();

async function pool<T>(jobs: (() => Promise<T>)[], n: number): Promise<T[]> {
  const out = new Array<T>(jobs.length);
  let next = 0;
  const worker = async () => {
    for (let i = next++; i < jobs.length; i = next++) out[i] = await jobs[i]!();
  };
  await Promise.all(Array.from({ length: Math.min(n, jobs.length) }, worker));
  return out;
}

export async function readProviders(ctx: { options: Partial<ProvidersOptions>; signal?: AbortSignal; profile?: string; log?: (m: string) => void }, now = Date.now()): Promise<ProvidersData> {
  const list = providersOf(ctx.options);
  if (!list.length) return { providers: [], readAt: now, unconfigured: true };
  const client = http.get();
  const providers = await pool(
    list.map((p) => async (): Promise<ProviderStatus> => {
      const key = `${ctx.profile ?? ''}|${p.id}`;
      try {
        const read = await readProvider(client, p, { maintenance: !!ctx.options.maintenance, now, ...(ctx.signal ? { signal: ctx.signal } : {}) });
        const s = followed(read, ctx.options);
        last.set(key, s);
        return s;
      } catch (err) {
        const why = failureOf(err);
        ctx.log?.(`${p.id.startsWith('page:') ? 'a status page of your own' : p.name}: ${why}`);
        const before = last.get(key);
        if (before?.readAt !== undefined && now - before.readAt < KEEP_STALE_MS) return { ...before, stale: true };
        return { id: p.id, name: before?.name ?? p.name, indicator: 'unknown', incidents: [], error: why };
      }
    }),
    PARALLEL,
  );
  return { providers, readAt: now };
}

/**
 * What of a provider the user follows: the incidents of the parts kept (one
 * that names none always), how many were left out, and no "under
 * maintenance" when maintenance isn't wanted.
 */
export function followed(p: ProviderStatus, o: Partial<ProvidersOptions>): ProviderStatus {
  const incidents = p.incidents.filter((i) => keepParts(i.components, o.components));
  const degraded = (p.degraded ?? []).filter((c) => matchFilter(c, o.components));
  const left = p.incidents.length - incidents.length;
  const { degraded: _, ...rest } = p;
  // Not well only in parts left out, with no incident: well, for this profile.
  const elsewhere = filterPatterns(o.components).length > 0 && !p.incidents.length && !!p.degraded?.length && !degraded.length;
  return {
    ...rest,
    indicator: (p.indicator === 'maintenance' && !o.maintenance) || elsewhere ? 'none' : p.indicator,
    incidents,
    ...(degraded.length ? { degraded } : {}),
    ...(left ? { filtered: left } : {}),
  };
}

const RANK_OF_ALERT: Record<string, number> = { major: IMPACT_RANK.major, critical: IMPACT_RANK.critical };

const IMPACT_WORD: Record<Impact, ReturnType<typeof L>> = {
  critical: L('Critical', 'Crítica', 'Kritisch', '危急', '危急'),
  major: L('Major', 'Grave', 'Schwer', '严重', '嚴重'),
  minor: L('Minor', 'Leve', 'Leicht', '轻微', '輕微'),
  none: L('Notice', 'Aviso', 'Hinweis', '通知', '通知'),
  maintenance: L('Maintenance', 'Mantenimiento', 'Wartung', '维护', '維護'),
};

/** The alerts of a read (already of the parts the user follows): incidents at the chosen impact or worse. */
export function alertsOf(data: ProvidersData | undefined, o: Partial<ProvidersOptions>): Alert[] {
  const from = RANK_OF_ALERT[o.alertFrom ?? 'major'];
  if (!data || data.demo || from === undefined) return [];
  const out: Alert[] = [];
  for (const p of data.providers)
    for (const i of p.incidents) {
      if (i.impact === 'maintenance' || IMPACT_RANK[i.impact] < from) continue;
      out.push({
        id: `provider-${p.id}-${i.id}-${i.impact}`,
        // Someone else's incident: a warning to know of, never Kiosko's critical (which is for what is yours to act on).
        level: 'warn',
        icon: 'triangle-alert',
        title: each(() => `${p.name}: ${i.title}`),
        text: each((l) => [say(IMPACT_WORD[i.impact], l), i.components.slice(0, 4).join(', ')].filter(Boolean).join(' · ')),
      });
    }
  return out;
}

export { IMPACT_WORD };

export const providersSource = defineSource<typeof providersOptions, ProvidersData>({
  id: 'providers',
  name: L('Providers', 'Proveedores', 'Anbieter', '服务商', '服務商'),
  description: L(
    'Whether GitHub, Claude, Cloudflare, npm and other services you depend on have an incident open, from their public status pages (no account).',
    'Si GitHub, Claude, Cloudflare, npm y otros servicios de los que dependes tienen una incidencia abierta, desde sus páginas de estado públicas (sin cuenta).',
    'Ob GitHub, Claude, Cloudflare, npm und andere Dienste, von denen du abhängst, gerade eine Störung haben, aus ihren öffentlichen Statusseiten (ohne Konto).',
    'GitHub、Claude、Cloudflare、npm 等你依赖的服务是否有正在进行的故障，来自它们的公开状态页（无需账号）。',
    'GitHub、Claude、Cloudflare、npm 等你依賴的服務是否有進行中的事件，來自它們的公開狀態頁（無需帳號）。',
  ),
  profiles: true,
  background: true,
  options: providersOptions,
  intervalMs: 5 * 60_000,
  minIntervalMs: 60_000,
  timeoutMs: 30_000,
  read: (ctx) => readProviders({ options: ctx.options, signal: ctx.signal, ...(ctx.profile ? { profile: ctx.profile } : {}), log: ctx.log }),
  alerts: ({ data, options }) => alertsOf(data, options),
  choices: {
    providers: (data: ProvidersData | undefined) => (data?.providers ?? []).map((p) => ({ value: p.name, label: p.name })),
    components: (data: ProvidersData | undefined) => [...new Set((data?.providers ?? []).flatMap((p) => [...p.incidents.flatMap((i) => i.components), ...(p.degraded ?? [])]))].map((c) => ({ value: c, label: c })),
  },
  demo: ({ now }) => demoProviders(now),
});

/** Whether an incident touching these parts passes the filter: one that names none always does. */
export function keepParts(components: readonly string[], filter: Filter | undefined): boolean {
  if (!components.length) return true;
  return components.some((c) => matchFilter(c, filter));
}
