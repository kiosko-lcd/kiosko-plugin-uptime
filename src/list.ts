/**
 * `uptime/list`: the services, problems first: each with its state, and on
 * the right what matters about it (how long it has been down and why, its
 * time to answer, its certificate when it nears its end). Detailed rows add
 * the address, the day's uptime and since when.
 */
import { defineWidget, drawMore, listLayout, listOptions, matchFilter, t, type Graphics } from '@kiosko/sdk';
import { demoData } from './demo.ts';
import { MIN_UP_FOR_MS, MIN_UPTIME_SPAN_MS, since, span, byNeed, certTone, clipped, dot, drawMessage, drawPieces, fitPieces, isUrgent, langOf, latencyColor, latencyText, lineHeight, MIN_PX, needsLook, stateColor, uptimeText, type Ctx, type Piece } from './draw.ts';
import { L } from './i18n.ts';
import { SERVICES } from './source.ts';
import type { Service, UptimeData } from './types.ts';
import { certShort, daysLeft, failureText, NOT_SET_UP, say, STATE, upFor } from './words.ts';

export const listWidgetOptions = t.object({
  services: t.filter({
    label: L('Services', 'Servicios', 'Dienste', '服务', '服務'),
    choices: { source: SERVICES, list: 'services' },
  }),
  onlyProblems: t.boolean({
    label: L('Only the ones with a problem', 'Solo los que tienen algún problema', 'Nur die mit einem Problem', '只显示有问题的', '只顯示有問題的'),
    help: L('Down, failing, slow, or with a certificate near its end. While there are none, the widget passes its turn.', 'Caídos, fallando, lentos, o con el certificado a punto de caducar. Mientras no haya, el widget cede su turno.', 'Ausgefallen, fehlerhaft, langsam oder mit bald ablaufendem Zertifikat. Solange es keine gibt, gibt das Widget seinen Platz ab.', '宕机、异常、缓慢或证书即将到期。没有时，此小组件让出位置。', '停擺、異常、緩慢或憑證即將到期。沒有時，此小工具讓出位置。'),
  }),
  ...listOptions({ layouts: ['one-line', 'detailed'] }),
});
type Opts = typeof listWidgetOptions.default;

export const dataOf = (sources: Record<string, unknown>) => sources[SERVICES] as UptimeData | undefined;

/** The services this instance shows, problems first. */
export function shown(d: UptimeData | undefined, o: Pick<Opts, 'services' | 'onlyProblems'>, now: number): Service[] {
  if (!d) return [];
  const list = d.services.filter((s) => matchFilter([s.name, s.target, ...(s.group ? [`${s.group}/${s.name}`] : [])], o.services));
  const sorted = byNeed(list, d.limits, now);
  return o.onlyProblems ? sorted.filter((s) => needsLook(s, d.limits, now)) : sorted;
}

/** What goes on the right of a row, most important first. */
export function rightPieces(ctx: Pick<Ctx, 'theme' | 'fmt' | 'locale' | 'pickLanguage'>, s: Service, d: UptimeData, now: number): Piece[] {
  const lang = langOf(ctx);
  const c = ctx.theme.colors;
  const out: Piece[] = [];
  if (s.state === 'down' || s.state === 'failing') {
    out.push({ text: s.since ? `${say(STATE[s.state], lang)} ${since(ctx, now - s.since, 'up')}` : say(STATE[s.state], lang), color: stateColor(ctx, s.state) });
    if (s.failure) out.push({ text: failureText(s.failure, lang), color: c.inkDim });
  } else if (s.state === 'paused' || s.state === 'unknown') {
    out.push({ text: say(STATE[s.state], lang), color: c.inkDim });
  } else if (s.ms !== undefined) out.push({ text: latencyText(s.ms, ctx.locale), color: latencyColor(ctx, s.ms, d.limits) });
  const cert = certTone(s, d.limits, now);
  if (s.cert && cert && cert !== 'ok') out.push({ text: s.cert.problem && s.state !== 'down' ? failureText({ kind: 'cert', problem: s.cert.problem }, lang) : certShort(daysLeft(s.cert.notAfter, now), lang), color: cert === 'alert' ? c.alert : c.warn });
  return out;
}

/** The second line of a detailed row: where, the day's uptime, since when, the certificate. */
function detailPieces(ctx: Ctx, s: Service, d: UptimeData, now: number): Piece[] {
  const lang = langOf(ctx);
  const out: Piece[] = [];
  if (s.uptime !== undefined && (s.uptimeSpanMs ?? 0) >= MIN_UPTIME_SPAN_MS) out.push({ text: `${uptimeText(s.uptime, ctx.locale)} · ${span(ctx, s.uptimeSpanMs ?? 0)}` });
  if ((s.state === 'up' || s.state === 'slow') && s.since && now - s.since >= MIN_UP_FOR_MS) out.push({ text: upFor(lang, since(ctx, now - s.since)) });
  if (s.cert && certTone(s, d.limits, now) === 'ok') out.push({ text: certShort(daysLeft(s.cert.notAfter, now), lang) });
  out.push({ text: s.target });
  return out;
}

function drawRow(g: Graphics, ctx: Ctx, s: Service, d: UptimeData, row: { x: number; y: number; w: number; h: number }, text: number, detail: number, detailed: boolean, now: number): void {
  const { kit, theme } = ctx;
  const c = theme.colors;
  const size = Math.max(MIN_PX, text);
  const dsize = Math.max(MIN_PX, detail);
  const r = Math.max(3, Math.round(size * 0.28));
  const lineY = detailed ? row.y + Math.round(row.h * 0.12) + size * 0.95 : row.y + (row.h - size) / 2 + size * 0.85;
  dot(g, ctx, row.x + r, lineY - size * 0.33, r, s.state);
  const nameX = row.x + r * 2 + Math.round(size * 0.5);
  const font = { size, family: theme.fonts.sans };
  // The right side first: whole pieces, as many as fit in up to 60 % of the row; the name takes the rest.
  const pieces = fitPieces(g, ctx, rightPieces(ctx, s, d, now), Math.max(0, (row.x + row.w - nameX) * 0.6), font);
  const rightW = pieces.length ? kit.measureTracked(g, pieces.map((p) => p.text).join(' · '), font) : 0;
  drawPieces(g, ctx, pieces, row.x + row.w - rightW, lineY, font, c.ink);
  const room = row.x + row.w - nameX - rightW - (rightW ? size : 0);
  const nameFont = { size, family: theme.fonts.sansBold, color: s.state === 'paused' ? c.inkDim : c.ink };
  if (room > size) kit.drawTracked(g, kit.truncate(g, s.name, room, nameFont), nameX, lineY, nameFont);
  if (detailed) {
    const dfont = { size: dsize, family: theme.fonts.sans };
    const second = fitPieces(g, ctx, detailPieces(ctx, s, d, now), row.x + row.w - nameX, dfont);
    drawPieces(g, ctx, second, nameX, lineY + lineHeight(ctx.locale, dsize) * 0.95 + (size - dsize) * 0.3, dfont, c.inkDim);
  }
}

function render(g: Graphics, ctx: Ctx): void {
  const d = dataOf(ctx.sources);
  const o = ctx.options as Opts;
  const lang = langOf(ctx);
  if (!d) return;
  if (d.problems.some((p) => p.kind === 'unconfigured')) return drawMessage(g, ctx, ctx.box, say(NOT_SET_UP, lang));
  const list = shown(d, o, ctx.now);
  if (!list.length) {
    const all = shown(d, { ...o, onlyProblems: false }, ctx.now).length;
    return drawMessage(g, ctx, ctx.box, ctx.plural(all, ALL_UP), ctx.theme.colors.ok);
  }
  // A wide tile (a bar panel) flows into columns of a readable width, filled one after another.
  const spec = {
    sizes: { 'one-line': { min: 22, max: 48 }, detailed: { min: 44, max: 90 } },
    auto: (box: { w: number; h: number }, n: number) => (box.h / Math.max(1, n) >= 52 && box.w >= 260 ? 'detailed' : 'one-line'),
  } as const;
  const gap = Math.round(Math.max(16, ctx.box.w * 0.02));
  const want = Math.max(1, Math.min(4, Math.floor((ctx.box.w + gap) / (COLUMN_W + gap))));
  // Only as many columns as the items need at the tallest row height.
  const perColAtMax = Math.max(1, Math.floor(ctx.box.h / 48));
  const cols = Math.max(1, Math.min(want, Math.ceil(list.length / perColAtMax)));
  const colW = Math.floor((ctx.box.w - gap * (cols - 1)) / cols);
  clipped(g, ctx.box, () => {
    let at = 0;
    for (let c = 0; c < cols && at < list.length; c++) {
      const box = { x: ctx.box.x + c * (colW + gap), y: ctx.box.y, w: colW, h: ctx.box.h };
      const last = c === cols - 1;
      const left = list.length - at;
      let plan = listLayout(box, last ? left : Math.ceil(left / (cols - c)), o, spec);
      // A column that isn't the last never says "+N more": it shows what fits, the next goes on.
      if (!last && plan.hidden) plan = listLayout(box, plan.rows.length, o, spec);
      // In a column the width decides: a name and how long it has been down side by side.
      const k = Math.min(1, colW / 13.5 / plan.textSize);
      plan.rows.forEach((row, i) => drawRow(g, ctx, list[at + i]!, d, row, Math.round(plan.textSize * k), Math.round(plan.detailSize * k), plan.layout === 'detailed', ctx.now));
      if (last) drawMore(g, ctx, plan, { indent: Math.round(plan.textSize * k * 1.1) });
      at += plan.rows.length;
    }
  });
}

/** The narrowest a column gets before the list flows into another. */
const COLUMN_W = 440;

export const ALL_UP = {
  en: { one: 'Up', other: 'All {n} up' },
  es: { one: 'Funciona', other: 'Los {n} funcionan' },
  de: { one: 'Erreichbar', other: 'Alle {n} erreichbar' },
  'zh-Hans': { other: '{n} 个服务全部正常' },
  'zh-Hant': { other: '{n} 個服務全部正常' },
};

export const list = defineWidget<typeof listWidgetOptions, undefined>({
  id: 'list',
  name: L('Services', 'Servicios', 'Dienste', '服务列表', '服務列表'),
  description: L(
    'Your services, problems first: up or down and for how long, why it failed, the time to answer, and the certificate when it nears its end.',
    'Tus servicios, primero los que tienen problemas: si funcionan o están caídos y desde cuándo, por qué fallan, cuánto tardan en responder y el certificado cuando se acerca su fin.',
    'Deine Dienste, Probleme zuerst: erreichbar oder ausgefallen und seit wann, warum es fehlschlägt, die Antwortzeit und das Zertifikat, wenn es bald abläuft.',
    '你的服务，有问题的排在前面：是否正常、宕机多久、失败原因、响应时间，以及即将到期的证书。',
    '你的服務，有問題的排在前面：是否正常、停擺多久、失敗原因、回應時間，以及即將到期的憑證。',
  ),
  icon: 'activity',
  category: 'dev',
  tags: ['uptime', 'monitoring', 'status', 'http', 'tls', 'certificates', 'homelab'],
  size: { min: { w: 220, h: 60 }, preferred: { w: 560, h: 300 } },
  sources: [SERVICES],
  options: listWidgetOptions,
  redraw: 'minute',
  render,
  urgent: ({ sources, options, now }) => {
    const d = dataOf(sources);
    return !!d && shown(d, options, now).some((s) => isUrgent(s, d.limits, now));
  },
  idle: ({ sources, options, now }) => {
    const d = dataOf(sources);
    return !!d && !shown(d, { ...options, onlyProblems: false }, now).some((s) => needsLook(s, d.limits, now));
  },
  empty: ({ sources, options, now }) => {
    const d = dataOf(sources);
    if (!d) return false;
    if (d.problems.some((p) => p.kind === 'unconfigured')) return true;
    return !shown(d, options, now).length;
  },
  demo: ({ now }) => ({ sources: { [SERVICES]: demoData(now) } }),
});
