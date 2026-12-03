/**
 * `uptime/services`: the services a profile watches ("work", "home"…). The
 * checks the user types are made from this machine, a few at a time, every
 * `intervalMs`; an Uptime Kuma status page or a Gatus can be read besides, for
 * what they already watch. Each check's last day is kept in `dataDir`
 * (history.ts), so a restart doesn't forget an outage.
 *
 * Its alerts (also without a widget, if the user turns that on): a service
 * down (`downAfter` failures in a row, never a single blip), until it is back;
 * and a certificate within `certAlertDays` of its end.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { defineSource, t, type Alert, type Infer } from '@kiosko/sdk';
import { demoData } from './demo.ts';
import { record, saveBook, loadBook, summaryOf, SAVE_EVERY_MS, type Book } from './history.ts';
import { L } from './i18n.ts';
import { gatusBase, kumaPage, readGatus, readKuma, type Fetch } from './monitors.ts';
import { probe, type ProbeResult } from './probe.ts';
import { parseTarget, targetId } from './targets.ts';
import type { Limits, Service, SourceProblem, UptimeData } from './types.ts';
import { CERT_PROBLEM, daysLeft, each, failureText, say } from './words.ts';

export const SERVICES = 'uptime/services';

/** Checks made at once, at most: a long list doesn't open fifty connections together. */
export const PARALLEL = 6;
/** One check gives up after this long (less if the read's own budget is shorter). */
export const CHECK_TIMEOUT_MS = 10_000;

const checkItem = t.object({
  name: t.string({
    label: L('Name', 'Nombre', 'Name', '名称', '名稱'),
    placeholder: 'Website',
    help: L('As the panel says it. Empty: the address.', 'Como lo dice el panel. Vacío: la dirección.', 'Wie das Panel es nennt. Leer: die Adresse.', '在副屏上显示的名称。留空：使用地址。', '在面板上顯示的名稱。留空：使用位址。'),
  }),
  target: t.string({
    risk: 'network',
    placeholder: 'https://example.com/health',
    label: L('Address', 'Dirección', 'Adresse', '地址', '位址'),
    help: L(
      'A web address (https://…, its certificate is checked too), host:port for any TCP service (db.lan:5432), or tls://host:port for a certificate alone (tls://mail.example.com:993). A bare name is its https://.',
      'Una dirección web (https://…, también se comprueba su certificado), host:puerto para cualquier servicio TCP (db.lan:5432), o tls://host:puerto solo para un certificado (tls://mail.example.com:993). Un nombre sin más es su https://.',
      'Eine Webadresse (https://…, ihr Zertifikat wird mitgeprüft), host:port für jeden TCP-Dienst (db.lan:5432) oder tls://host:port nur für ein Zertifikat (tls://mail.example.com:993). Ein bloßer Name wird zu https://.',
      '网址（https://…，也会检查其证书）、任意 TCP 服务的 主机:端口（db.lan:5432），或仅检查证书的 tls://主机:端口（tls://mail.example.com:993）。只写域名时按 https:// 处理。',
      '網址（https://…，也會檢查其憑證）、任何 TCP 服務的 主機:連接埠（db.lan:5432），或只檢查憑證的 tls://主機:連接埠（tls://mail.example.com:993）。只寫網域時按 https:// 處理。',
    ),
  }),
  expect: t.string({
    advanced: true,
    label: L('Text it must contain', 'Texto que debe contener', 'Text, der enthalten sein muss', '必须包含的文字', '必須包含的文字'),
    placeholder: '"status":"ok"',
    help: L('Web addresses only: the page must have this text, or it counts as failing.', 'Solo direcciones web: la página debe tener este texto, o cuenta como fallo.', 'Nur Webadressen: Die Seite muss diesen Text enthalten, sonst gilt sie als Fehler.', '仅限网址：页面必须包含此文字，否则视为失败。', '僅限網址：頁面必須包含此文字，否則視為失敗。'),
  }),
  statuses: t.string({
    advanced: true,
    default: '200-399',
    label: L('HTTP statuses that count as up', 'Estados HTTP que cuentan como bien', 'HTTP-Status, die als erreichbar gelten', '视为正常的 HTTP 状态码', '視為正常的 HTTP 狀態碼'),
    help: L('After following redirects: 200-399, 2xx, 200,204, 200-299 401…', 'Tras seguir las redirecciones: 200-399, 2xx, 200,204, 200-299 401…', 'Nach dem Folgen von Weiterleitungen: 200-399, 2xx, 200,204, 200-299 401…', '跟随重定向之后：200-399、2xx、200,204、200-299 401…', '跟隨重新導向之後：200-399、2xx、200,204、200-299 401…'),
  }),
  ignoreCertificate: t.boolean({
    advanced: true,
    label: L('Accept any certificate', 'Aceptar cualquier certificado', 'Jedes Zertifikat akzeptieren', '接受任何证书', '接受任何憑證'),
    help: L(
      'For a lab’s self-signed certificate: its problems are shown, but don’t count as failing. Better: add your own CA below.',
      'Para el certificado autofirmado de un laboratorio: sus problemas se muestran, pero no cuentan como fallo. Mejor: añade tu propia CA abajo.',
      'Für ein selbstsigniertes Zertifikat im Labor: Probleme werden angezeigt, gelten aber nicht als Fehler. Besser: unten die eigene CA eintragen.',
      '适用于实验环境的自签名证书：显示其问题，但不算失败。更好的做法：在下面添加你自己的 CA。',
      '適用於實驗環境的自簽憑證：顯示其問題，但不算失敗。更好的做法：在下面加入你自己的 CA。',
    ),
  }),
});

export const servicesOptions = t.object({
  checks: t.list(checkItem, {
    max: 60,
    label: L('Checks', 'Comprobaciones', 'Prüfungen', '检查项', '檢查項目'),
  }),
  kuma: t.string({
    risk: 'network',
    format: 'url',
    placeholder: 'https://status.example.com/status/home',
    label: L('Uptime Kuma status page', 'Página de estado de Uptime Kuma', 'Uptime-Kuma-Statusseite', 'Uptime Kuma 状态页', 'Uptime Kuma 狀態頁'),
    help: L(
      'Read the monitors of a public status page, as its address shows in the browser. No login: what the page shows.',
      'Lee los monitores de una página de estado pública, con la dirección que muestra el navegador. Sin usuario: lo que enseña la página.',
      'Liest die Monitore einer öffentlichen Statusseite, mit der Adresse aus dem Browser. Ohne Anmeldung: was die Seite zeigt.',
      '读取公开状态页中的监控项，填写浏览器中显示的地址。无需登录：即状态页显示的内容。',
      '讀取公開狀態頁中的監控項目，填寫瀏覽器中顯示的位址。無需登入：即狀態頁顯示的內容。',
    ),
  }),
  gatus: t.string({
    risk: 'network',
    format: 'url',
    placeholder: 'https://gatus.example.com',
    label: L('Gatus', 'Gatus', 'Gatus', 'Gatus', 'Gatus'),
    help: L('Read Gatus’ endpoints: the address of its dashboard.', 'Lee los endpoints de Gatus: la dirección de su panel.', 'Liest die Endpunkte von Gatus: die Adresse seines Dashboards.', '读取 Gatus 的端点：填写其仪表板地址。', '讀取 Gatus 的端點：填寫其儀表板位址。'),
  }),
  ca: t.string({
    advanced: true,
    risk: 'path',
    format: 'path',
    placeholder: '/etc/ssl/my-ca.pem',
    label: L('Your own CA (PEM file)', 'Tu propia CA (archivo PEM)', 'Eigene CA (PEM-Datei)', '你自己的 CA（PEM 文件）', '你自己的 CA（PEM 檔案）'),
    help: L(
      'Certificates signed by it are trusted, besides the system’s (a home lab’s, step-ca, a company’s).',
      'Se confía en los certificados que firme, además de los del sistema (de un laboratorio casero, step-ca, de una empresa).',
      'Von ihr signierte Zertifikate gelten zusätzlich zu denen des Systems als vertrauenswürdig (Heimlabor, step-ca, Firma).',
      '除系统证书外，也信任它签发的证书（家庭实验室、step-ca、公司内部）。',
      '除系統憑證外，也信任它簽發的憑證（家庭實驗室、step-ca、公司內部）。',
    ),
  }),
  downAfter: t.integer({
    default: 2,
    min: 1,
    max: 10,
    label: L('Down after failures in a row', 'Caído tras fallos seguidos', 'Ausgefallen nach Fehlern in Folge', '连续失败几次视为宕机', '連續失敗幾次視為停擺'),
    help: L('One failure can be a blip: it shows as failing, and it is down (with its alert) after this many in a row.', 'Un fallo puede ser un tropiezo: se ve como fallando, y está caído (con su aviso) tras estos seguidos.', 'Ein Fehler kann ein Aussetzer sein: Er wird als Fehler gezeigt und gilt nach so vielen in Folge als ausgefallen (mit Alarm).', '一次失败可能只是偶发：显示为异常，连续达到此次数才视为宕机（并发出警报）。', '一次失敗可能只是偶發：顯示為異常，連續達到此次數才視為停擺（並發出警報）。'),
  }),
  latencyWarnMs: t.duration({ default: 800, min: 1, label: L('Slow from', 'Lento desde', 'Langsam ab', '缓慢阈值', '緩慢門檻'), help: L('Answers slower than this paint amber.', 'Las respuestas más lentas se pintan en ámbar.', 'Langsamere Antworten werden gelb.', '响应慢于此值显示为琥珀色。', '回應慢於此值顯示為琥珀色。') }),
  latencyAlertMs: t.duration({ default: 2000, min: 1, label: L('Too slow from', 'Demasiado lento desde', 'Zu langsam ab', '过慢阈值', '過慢門檻'), help: L('Answers slower than this count as slow, in red.', 'Las respuestas más lentas cuentan como lentas, en rojo.', 'Langsamere Antworten gelten als langsam, in Rot.', '响应慢于此值视为缓慢，显示为红色。', '回應慢於此值視為緩慢，顯示為紅色。') }),
  certWarnDays: t.integer({ default: 21, min: 1, max: 365, unit: 'd', label: L('Certificate: amber from (days left)', 'Certificado: ámbar desde (días)', 'Zertifikat: gelb ab (Tage)', '证书：剩余天数琥珀色阈值', '憑證：剩餘天數琥珀色門檻') }),
  certAlertDays: t.integer({ default: 7, min: 0, max: 365, unit: 'd', label: L('Certificate: alert from (days left)', 'Certificado: aviso desde (días)', 'Zertifikat: Alarm ab (Tage)', '证书：剩余天数警报阈值', '憑證：剩餘天數警報門檻'), help: L('Red, and a full-screen alert. 0: never.', 'En rojo, y un aviso a pantalla completa. 0: nunca.', 'Rot und ein Vollbild-Alarm. 0: nie.', '显示为红色并全屏警报。0：从不。', '顯示為紅色並全螢幕警報。0：從不。') }),
});
export type ServicesOptions = Infer<typeof servicesOptions>;

export const limitsOf = (o: Partial<ServicesOptions>): Limits => ({
  latencyWarnMs: o.latencyWarnMs ?? 800,
  latencyAlertMs: Math.max(o.latencyAlertMs ?? 2000, o.latencyWarnMs ?? 0),
  certWarnDays: o.certWarnDays ?? 21,
  certAlertDays: Math.min(o.certAlertDays ?? 7, o.certWarnDays ?? 21),
  downAfter: o.downAfter ?? 2,
});

/** Runs `jobs` with at most `n` at once, results in their order. */
async function pool<T>(jobs: (() => Promise<T>)[], n: number): Promise<T[]> {
  const out = new Array<T>(jobs.length);
  let next = 0;
  const worker = async () => {
    for (let i = next++; i < jobs.length; i = next++) out[i] = await jobs[i]!();
  };
  await Promise.all(Array.from({ length: Math.min(n, jobs.length) }, worker));
  return out;
}

/** What a profile keeps between reads: its memory, and when it was last written. */
interface Kept {
  book: Book;
  savedAt: number;
}
const kept = new Map<string, Kept>();

export interface ReadDeps {
  probe: typeof probe;
  fetch: Fetch;
  now: () => number;
  readCa: (path: string) => Promise<string>;
}
const realDeps: ReadDeps = { probe, fetch: (...a) => fetch(...a), now: Date.now, readCa: (p) => readFile(p, 'utf8') };

/** One read of a profile: the checks made, the monitors read, the memory updated. */
export async function readServices(ctx: { options: Partial<ServicesOptions>; signal: AbortSignal; dataDir: string; profile?: string; timeoutMs: number }, deps: ReadDeps = realDeps): Promise<UptimeData> {
  const o = ctx.options;
  const limits = limitsOf(o);
  const problems: SourceProblem[] = [];
  const file = join(ctx.dataDir, `history-${(ctx.profile ?? 'default').replace(/[^\w.-]/g, '_')}.json`);
  const key = file;
  const mem = kept.get(key) ?? { book: loadBook(file), savedAt: deps.now() };
  kept.set(key, mem);

  let ca: string | undefined;
  if (o.ca?.trim()) {
    try {
      ca = await deps.readCa(o.ca.trim());
    } catch (err) {
      problems.push({ kind: 'monitor', message: `CA: ${(err as Error).message}` });
    }
  }

  const checks = (o.checks ?? []).filter((c) => c?.target?.trim());
  const perCheck = Math.max(1000, Math.min(CHECK_TIMEOUT_MS, ctx.timeoutMs - 2000));
  const results = await pool(
    checks.map((c) => async () => {
      const target = parseTarget(c.target);
      if (!target) return { c, target, r: { ok: false, failure: { kind: 'invalid' } } as ProbeResult };
      const r = await deps.probe(target, { timeoutMs: perCheck, signal: ctx.signal, ...(c.expect ? { expect: c.expect } : {}), ...(c.statuses ? { statuses: c.statuses } : {}), ...(c.ignoreCertificate ? { ignoreCertificate: true } : {}), ...(ca ? { ca } : {}) });
      return { c, target, r };
    }),
    PARALLEL,
  );

  const now = deps.now();
  const before = JSON.stringify(Object.fromEntries(Object.entries(mem.book).map(([k, v]) => [k, summaryOf(v, now, limits).state])));
  const book: Book = {};
  const services: Service[] = [];
  results.forEach(({ c, target, r }, i) => {
    const id = target ? targetId(target) : `invalid-${i}`;
    const track = record(mem.book[id], r, now, limits);
    book[id] = track;
    services.push({
      id,
      name: c.name?.trim() || target?.shown || c.target.trim(),
      kind: target?.kind ?? 'http',
      target: target?.shown ?? c.target.trim(),
      ...summaryOf(track, now, limits),
      ...(r.ms !== undefined ? { ms: r.ms } : {}),
      ...(r.status !== undefined ? { status: r.status } : {}),
      ...(r.failure ? { failure: r.failure } : {}),
      ...(r.cert ? { cert: r.cert } : {}),
      checkedAt: now,
    });
  });
  mem.book = book;
  const after = JSON.stringify(Object.fromEntries(Object.entries(book).map(([k, v]) => [k, summaryOf(v, now, limits).state])));
  if (after !== before || now - mem.savedAt >= SAVE_EVERY_MS) {
    try {
      saveBook(file, book);
      mem.savedAt = now;
    } catch {
      /* the memory stays in RAM; the next read tries again */
    }
  }

  // The monitors' own checks.
  const kuma = o.kuma?.trim() ? kumaPage(o.kuma) : null;
  if (o.kuma?.trim() && !kuma) problems.push({ kind: 'monitor', monitor: 'kuma', message: 'not a status page address (…/status/<slug>)' });
  const gatus = o.gatus?.trim() ? gatusBase(o.gatus) : null;
  // Read together, listed in a fixed order (Kuma's, then Gatus'), whichever answers first.
  const failed = (monitor: 'kuma' | 'gatus') => (err: Error): SourceProblem => ({ kind: 'monitor', monitor, message: err.message });
  const [fromKuma, fromGatus] = await Promise.all([
    kuma ? readKuma(deps.fetch, kuma, limits, ctx.signal).catch(failed('kuma')) : [],
    gatus ? readGatus(deps.fetch, gatus, limits, ctx.signal, now).catch(failed('gatus')) : [],
  ]);
  for (const r of [fromKuma, fromGatus]) {
    if (Array.isArray(r)) services.push(...r);
    else problems.push(r);
  }

  if (!checks.length && !kuma && !gatus) problems.push({ kind: 'unconfigured' });
  const down = services.filter((s) => s.state === 'down').length;
  return { anyDown: down > 0, down, services, readAt: now, limits, problems };
}

/** The alerts of a read: services down, certificates near their end. */
export function alertsOf(data: UptimeData | undefined, now: number): Alert[] {
  if (!data || data.demo) return [];
  const out: Alert[] = [];
  for (const s of data.services) {
    if (s.state === 'down') {
      const reason = s.failure;
      out.push({
        id: `down-${s.id}-${s.since ?? 0}`,
        level: 'warn',
        icon: 'circle-x',
        title: each((l) => `${s.name}: ${say(L('down', 'caído', 'ausgefallen', '宕机', '停擺'), l)}`),
        text: each((l) => [s.target !== s.name ? s.target : '', reason ? failureText(reason, l) : ''].filter(Boolean).join(' · ')),
      });
      continue;
    }
    // A certificate near its end, on a service that is otherwise fine (one already failing on it is down above).
    if (s.cert && !s.cert.problem && data.limits.certAlertDays > 0) {
      const days = daysLeft(s.cert.notAfter, now);
      if (days <= data.limits.certAlertDays) {
        out.push({
          id: `cert-${s.id}-${s.cert.notAfter}`,
          level: 'warn',
          icon: 'shield-alert',
          title: each((l) =>
            say(
              days < 0
                ? CERT_PROBLEM.expired
                : L(`${s.name}: certificate ends in ${days} d`, `${s.name}: el certificado caduca en ${days} d`, `${s.name}: Zertifikat endet in ${days} T`, `${s.name}：证书 ${days} 天后到期`, `${s.name}：憑證 ${days} 天後到期`),
              l,
            ),
          ),
          text: each((l) => `${s.target} · ${say(L('issued by', 'emitido por', 'ausgestellt von', '签发者', '簽發者'), l)} ${s.cert!.issuer}`),
        });
      }
    }
  }
  return out;
}

export const servicesSource = defineSource<typeof servicesOptions, UptimeData>({
  id: 'services',
  name: L('Services', 'Servicios', 'Dienste', '服务', '服務'),
  description: L(
    'Your websites and services, checked from this machine (HTTP, TCP, TLS certificates), or read from Uptime Kuma or Gatus.',
    'Tus webs y servicios, comprobados desde este equipo (HTTP, TCP, certificados TLS), o leídos de Uptime Kuma o Gatus.',
    'Deine Websites und Dienste, von diesem Rechner geprüft (HTTP, TCP, TLS-Zertifikate) oder aus Uptime Kuma bzw. Gatus gelesen.',
    '你的网站和服务：从本机检查（HTTP、TCP、TLS 证书），或从 Uptime Kuma、Gatus 读取。',
    '你的網站和服務：從本機檢查（HTTP、TCP、TLS 憑證），或從 Uptime Kuma、Gatus 讀取。',
  ),
  profiles: true,
  background: true,
  options: servicesOptions,
  intervalMs: 60_000,
  minIntervalMs: 10_000,
  timeoutMs: 30_000,
  read: (ctx) => readServices(ctx),
  alerts: ({ data, now }) => alertsOf(data, now),
  choices: {
    services: (data: UptimeData | undefined) => (data?.services ?? []).map((s) => ({ value: s.name, label: s.name, group: s.group ?? s.target })),
  },
  demo: ({ now }) => demoData(now),
});
