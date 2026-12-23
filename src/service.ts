/**
 * `uptime/service`: one service in big: its state, its time to answer now and
 * over the last hour (red where it failed), the day's uptime, since when, and
 * its certificate. Without a service chosen, the one that most needs a look.
 */
import { defineWidget, t, type Graphics } from '@kiosko/sdk';
import { demoData } from './demo.ts';
import { MIN_UP_FOR_MS, MIN_UPTIME_SPAN_MS, since, span, byNeed, certTone, clamp, clipped, drawMessage, drawPieces, fitPieces, fitText, isUrgent, langOf, latencyColor, latencyText, lineHeight, MIN_PX, spark, stateColor, uptimeText, type Box, type Ctx, type Piece } from './draw.ts';
import { L } from './i18n.ts';
import { dataOf } from './list.ts';
import { SERVICES } from './source.ts';
import type { Service, UptimeData } from './types.ts';
import { certLong, daysLeft, failureText, NOT_SET_UP, say, STATE, upFor } from './words.ts';

export const serviceOptions = t.object({
  service: t.string({
    label: L('Service', 'Servicio', 'Dienst', '服务', '服務'),
    choices: { source: SERVICES, list: 'services' },
    help: L('Its name, as in the list. Empty: the one that most needs a look.', 'Su nombre, como en la lista. Vacío: el que más necesite atención.', 'Sein Name wie in der Liste. Leer: der, der am meisten Aufmerksamkeit braucht.', '列表中的名称。留空：最需要关注的那个。', '清單中的名稱。留空：最需要注意的那個。'),
  }),
});
type Opts = typeof serviceOptions.default;

/** The service this instance shows. */
export function pick(d: UptimeData | undefined, o: Partial<Opts>, now: number): Service | undefined {
  if (!d?.services.length) return undefined;
  const want = o.service?.trim().toLowerCase();
  if (want) return d.services.find((s) => s.name.toLowerCase() === want || s.target.toLowerCase() === want);
  return byNeed(d.services, d.limits, now)[0];
}

/** The line under the big figure: uptime, since when, certificate, address; most important first. */
function facts(ctx: Ctx, s: Service, d: UptimeData, now: number): Piece[] {
  const lang = langOf(ctx);
  const c = ctx.theme.colors;
  const out: Piece[] = [];
  if (s.failure && (s.state === 'down' || s.state === 'failing')) out.push({ text: failureText(s.failure, lang), color: stateColor(ctx, s.state) });
  if (s.uptime !== undefined && (s.uptimeSpanMs ?? 0) >= MIN_UPTIME_SPAN_MS) out.push({ text: `${uptimeText(s.uptime, ctx.locale)} (${span(ctx, s.uptimeSpanMs ?? 0)})` });
  if (s.cert) {
    const tone = certTone(s, d.limits, now);
    out.push({ text: s.cert.problem && s.state !== 'down' ? failureText({ kind: 'cert', problem: s.cert.problem }, lang) : certLong(daysLeft(s.cert.notAfter, now), lang), ...(tone === 'alert' ? { color: c.alert } : tone === 'warn' ? { color: c.warn } : {}) });
  }
  if (s.status && s.state !== 'down') out.push({ text: `HTTP ${s.status}` });
  out.push({ text: s.target });
  return out;
}

/** The big figure and the word beside it: "84 ms · Up", or "Down · 12 min". */
function headline(ctx: Ctx, s: Service, d: UptimeData, now: number): { big: string; bigColor: string; small: string; smallColor: string } {
  const lang = langOf(ctx);
  const c = ctx.theme.colors;
  if (s.state === 'down' || s.state === 'failing' || s.state === 'paused' || s.state === 'unknown' || s.ms === undefined) {
    return { big: say(STATE[s.state], lang), bigColor: stateColor(ctx, s.state), small: s.since && s.state !== 'unknown' ? since(ctx, now - s.since, 'up') : '', smallColor: c.inkDim };
  }
  return { big: latencyText(s.ms, ctx.locale), bigColor: latencyColor(ctx, s.ms, d.limits), small: s.since && now - s.since >= MIN_UP_FOR_MS ? (s.state === 'up' ? upFor(lang, since(ctx, now - s.since)) : `${say(STATE[s.state], lang)} · ${upFor(lang, since(ctx, now - s.since))}`) : say(STATE[s.state], lang), smallColor: stateColor(ctx, s.state) };
}

function render(g: Graphics, ctx: Ctx): void {
  const d = dataOf(ctx.sources);
  const lang = langOf(ctx);
  const { box, kit, theme } = ctx;
  const c = theme.colors;
  if (!d) return;
  if (d.problems.some((p) => p.kind === 'unconfigured')) return drawMessage(g, ctx, box, say(NOT_SET_UP, lang));
  const s = pick(d, ctx.options as Opts, ctx.now);
  if (!s) return drawMessage(g, ctx, box, `${(ctx.options as Opts).service}: ${say(L('not among the checks', 'no está entre las comprobaciones', 'nicht unter den Prüfungen', '不在检查项中', '不在檢查項目中'), lang)}`);
  const h = headline(ctx, s, d, ctx.now);
  const wide = box.w >= box.h * 2.2;
  clipped(g, box, () => {
    const name = clamp(Math.round(Math.min(box.h * 0.12, box.w / 16)), MIN_PX, 72);
    const nameFont = { size: name, family: theme.fonts.sansBold, color: c.inkDim };
    const facts1 = facts(ctx, s, d, ctx.now);
    if (wide) {
      // Words on the left, the hour's line on the right.
      const left: Box = { x: box.x, y: box.y, w: Math.round(box.w * 0.42), h: box.h };
      const right: Box = { x: box.x + Math.round(box.w * 0.46), y: box.y + Math.round(box.h * 0.12), w: Math.round(box.w * 0.54), h: Math.round(box.h * 0.62) };
      kit.drawTracked(g, kit.truncate(g, s.name, left.w, nameFont), left.x, left.y + name, nameFont);
      const fsize = clamp(Math.round(box.h * 0.1), MIN_PX, 60);
      const ffont = { size: fsize, family: theme.fonts.sans };
      const factsH = lineHeight(ctx.locale, fsize);
      const bigBox = { y: left.y + name * 1.4, h: left.h - name * 1.4 - factsH * 1.3 };
      // The big figure and the line under it share the height: the line is about a third of it, and
      // taller in Chinese (lineHeight), so the figure takes what leaves room for both.
      const under = h.small ? lineHeight(ctx.locale, 100) / 100 * 0.36 : 0;
      const bigSize = fitText(ctx, g, h.big, left.w, { size: Math.round(bigBox.h / (0.98 + under + 0.06)), family: theme.fonts.sansBold }, MIN_PX);
      kit.drawTracked(g, h.big, left.x, bigBox.y + bigSize * 0.95, { size: bigSize, family: theme.fonts.sansBold, color: h.bigColor });
      const smallSize = clamp(Math.round(bigSize * 0.36), MIN_PX, 72);
      const underY = bigBox.y + bigSize * 0.95 + lineHeight(ctx.locale, smallSize);
      // In the smallest tiles there is no line left for it: it goes first among the facts.
      if (h.small && underY > box.y + box.h - factsH) facts1.unshift({ text: h.small, color: h.smallColor });
      else if (h.small) {
        const sfont = { size: smallSize, family: theme.fonts.sans, color: h.smallColor };
        if (kit.measureTracked(g, h.small, sfont) <= left.w) kit.drawTracked(g, h.small, left.x, underY, sfont);
      }
      spark(g, ctx, right, s.recent, d.limits);
      drawPieces(g, ctx, fitPieces(g, ctx, facts1, box.w, ffont), box.x, box.y + box.h - factsH * 0.3, ffont, c.inkDim);
      return;
    }
    // Stacked: the name, the big figure, the word, the hour's line, the facts.
    kit.drawTracked(g, kit.truncate(g, s.name, box.w, nameFont), box.x, box.y + name, nameFont);
    const bigSize = fitText(ctx, g, h.big, box.w, { size: Math.round(Math.min(box.h * 0.26, box.w * 0.3)), family: theme.fonts.sansBold }, MIN_PX);
    let y = box.y + name * 1.35 + bigSize * 0.95;
    kit.drawTracked(g, h.big, box.x, y, { size: bigSize, family: theme.fonts.sansBold, color: h.bigColor });
    const smallSize = clamp(Math.round(bigSize * 0.34), MIN_PX, 60);
    if (h.small) {
      const sfont = { size: smallSize, family: theme.fonts.sans, color: h.smallColor };
      y += lineHeight(ctx.locale, smallSize) * 1.05;
      if (kit.measureTracked(g, h.small, sfont) <= box.w) kit.drawTracked(g, h.small, box.x, y, sfont);
    }
    const fsize = clamp(Math.round(Math.min(box.h * 0.06, box.w / 20)), MIN_PX, 40);
    const ffont = { size: fsize, family: theme.fonts.sans };
    const lh = lineHeight(ctx.locale, fsize);
    // As many fact lines as the height leaves after the line chart; each line whole pieces.
    const rest = box.y + box.h - y - smallSize * 0.4;
    const chartH = Math.round(Math.max(0, rest - lh * 2.4) * 0.8);
    if (chartH >= 12) spark(g, ctx, { x: box.x, y: y + smallSize * 0.5, w: box.w, h: chartH }, s.recent, d.limits);
    let left = [...facts1];
    let fy = box.y + box.h - lh * 0.3 - (Math.min(2, Math.floor((rest - chartH) / lh)) - 1) * lh;
    for (let line = 0; line < Math.min(2, Math.floor((rest - chartH) / lh)) && left.length; line++) {
      const kept = fitPieces(g, ctx, left, box.w, ffont);
      if (!kept.length) break;
      drawPieces(g, ctx, kept, box.x, fy, ffont, c.inkDim);
      left = left.filter((p) => !kept.includes(p));
      fy += lh;
    }
  });
}

export const service = defineWidget<typeof serviceOptions, undefined>({
  id: 'service',
  name: L('One service', 'Un servicio', 'Ein Dienst', '单个服务', '單一服務'),
  description: L(
    'One service in big: up or down, its time to answer now and over the last hour, the day’s uptime and its certificate.',
    'Un servicio en grande: si funciona o está caído, cuánto tarda en responder ahora y en la última hora, la disponibilidad del día y su certificado.',
    'Ein Dienst groß: erreichbar oder ausgefallen, die Antwortzeit jetzt und in der letzten Stunde, die Verfügbarkeit des Tages und sein Zertifikat.',
    '大字显示单个服务：是否正常、当前及最近一小时的响应时间、当天在线率和证书。',
    '大字顯示單一服務：是否正常、目前及最近一小時的回應時間、當天上線率和憑證。',
  ),
  icon: 'gauge',
  category: 'dev',
  tags: ['uptime', 'monitoring', 'latency', 'http', 'tls'],
  size: { min: { w: 180, h: 90 }, preferred: { w: 480, h: 240 } },
  sources: [SERVICES],
  options: serviceOptions,
  redraw: 'minute',
  render,
  urgent: ({ sources, options, now }) => {
    const d = dataOf(sources);
    const s = pick(d, options, now);
    return !!d && !!s && isUrgent(s, d.limits, now);
  },
  idle: ({ sources, options, now }) => {
    const d = dataOf(sources);
    const s = pick(d, options, now);
    return !!d && !!s && s.state === 'up' && (certTone(s, d.limits, now) ?? 'ok') === 'ok';
  },
  empty: ({ sources }) => {
    const d = dataOf(sources);
    return !!d && (d.problems.some((p) => p.kind === 'unconfigured') || !d.services.length);
  },
  demo: ({ now }) => ({ sources: { [SERVICES]: demoData(now) }, options: { service: 'API' } }),
});
