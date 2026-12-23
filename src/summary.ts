/**
 * `uptime/summary`: all good, or what isn't, at a glance. Quiet when every
 * service is up (a tick and "All 8 up", idle, so a panel that sleeps when idle
 * can); when something is down, how many and which, in red.
 */
import { defineWidget, t, type Graphics } from '@kiosko/sdk';
import { demoData } from './demo.ts';
import { certTone, clamp, clipped, dot, drawMessage, drawPieces, fitPieces, fitText, isUrgent, langOf, lineHeight, MIN_PX, needsLook, type Ctx, type Piece } from './draw.ts';
import { L } from './i18n.ts';
import { ALL_UP, dataOf, rightPieces, shown } from './list.ts';
import { SERVICES } from './source.ts';
import type { Service, UptimeData } from './types.ts';
import { NOT_SET_UP, say } from './words.ts';

export const summaryOptions = t.object({
  services: t.filter({
    label: L('Services', 'Servicios', 'Dienste', '服务', '服務'),
    choices: { source: SERVICES, list: 'services' },
  }),
});
type Opts = typeof summaryOptions.default;

const COUNTS = {
  down: { en: { other: '{n} down' }, es: { other: '{n} caídos', one: '{n} caído' }, de: { other: '{n} ausgefallen' }, 'zh-Hans': { other: '{n} 个宕机' }, 'zh-Hant': { other: '{n} 個停擺' } },
  failing: { en: { other: '{n} failing' }, es: { other: '{n} fallando' }, de: { other: '{n} mit Fehlern' }, 'zh-Hans': { other: '{n} 个异常' }, 'zh-Hant': { other: '{n} 個異常' } },
  slow: { en: { other: '{n} slow' }, es: { other: '{n} lentos', one: '{n} lento' }, de: { other: '{n} langsam' }, 'zh-Hans': { other: '{n} 个缓慢' }, 'zh-Hant': { other: '{n} 個緩慢' } },
  cert: { en: { one: '{n} certificate', other: '{n} certificates' }, es: { one: '{n} certificado', other: '{n} certificados' }, de: { one: '{n} Zertifikat', other: '{n} Zertifikate' }, 'zh-Hans': { other: '{n} 个证书' }, 'zh-Hant': { other: '{n} 個憑證' } },
};

/** The headline's pieces: how many of each problem, worst first. */
function counts(ctx: Ctx, list: Service[], d: UptimeData): Piece[] {
  const c = ctx.theme.colors;
  const n = (f: (s: Service) => boolean) => list.filter(f).length;
  const down = n((s) => s.state === 'down');
  const failing = n((s) => s.state === 'failing');
  const slow = n((s) => s.state === 'slow');
  const cert = n((s) => s.state !== 'down' && (certTone(s, d.limits, ctx.now) ?? 'ok') !== 'ok');
  const certAlert = list.some((s) => s.state !== 'down' && certTone(s, d.limits, ctx.now) === 'alert');
  const out: Piece[] = [];
  if (down) out.push({ text: ctx.plural(down, COUNTS.down), color: c.alert });
  if (failing) out.push({ text: ctx.plural(failing, COUNTS.failing), color: c.warn });
  if (slow) out.push({ text: ctx.plural(slow, COUNTS.slow), color: c.warn });
  if (cert) out.push({ text: ctx.plural(cert, COUNTS.cert), color: certAlert ? c.alert : c.warn });
  return out;
}

/** A tick in a ring, the colour of "all good". */
export function tick(g: Graphics, x: number, y: number, r: number, color: string): void {
  g.strokeStyle = color;
  g.lineWidth = Math.max(2, r * 0.16);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.stroke();
  g.beginPath();
  g.moveTo(x - r * 0.45, y + r * 0.02);
  g.lineTo(x - r * 0.1, y + r * 0.36);
  g.lineTo(x + r * 0.48, y - r * 0.34);
  g.stroke();
}

function render(g: Graphics, ctx: Ctx): void {
  const d = dataOf(ctx.sources);
  const lang = langOf(ctx);
  const { box, kit, theme } = ctx;
  const c = theme.colors;
  if (!d) return;
  if (d.problems.some((p) => p.kind === 'unconfigured')) return drawMessage(g, ctx, box, say(NOT_SET_UP, lang));
  const all = shown(d, { services: (ctx.options as Opts).services, onlyProblems: false }, ctx.now);
  const bad = all.filter((s) => needsLook(s, d.limits, ctx.now));
  clipped(g, box, () => {
    if (!bad.length) {
      // All good: a tick and the count, calm.
      const text = ctx.plural(all.length, ALL_UP);
      if (box.h >= box.w * 0.9) return tickOver(g, ctx, text);
      const r = clamp(Math.round(Math.min(box.h * 0.32, box.w * 0.12)), 8, 200);
      const room = box.w - r * 2.6;
      const size = fitText(ctx, g, text, room, { size: Math.round(Math.min(box.h * 0.4, r * 1.3)), family: theme.fonts.sansBold });
      const cy = box.y + box.h / 2;
      tick(g, box.x + r + Math.max(2, r * 0.16), cy, r, c.ok);
      kit.drawTracked(g, text, box.x + r * 2.6, cy + size * 0.36, { size, family: theme.fonts.sansBold, color: c.ink });
      return;
    }
    const head = counts(ctx, bad, d);
    if (box.w >= box.h * 4) return strip(g, ctx, bad, head, d);
    if (box.h >= box.w * 0.8) return column(g, ctx, bad, head, d);
    // Something isn't: the counts big, then the services, one a line, as many as fit.
    const headSize = clamp(Math.round(Math.min(box.h * 0.3, box.w / 7)), MIN_PX, 160);
    const hfont = { size: headSize, family: theme.fonts.sansBold };
    let hs = headSize;
    let kept = fitPieces(g, ctx, head, box.w, hfont);
    while (kept.length < Math.min(2, head.length) && hs > MIN_PX) {
      hs--;
      kept = fitPieces(g, ctx, head, box.w, { ...hfont, size: hs });
    }
    drawPieces(g, ctx, kept, box.x, box.y + hs * 0.95, { ...hfont, size: hs }, c.ink);
    // Few of them: bigger, and further apart, down to the end of the tile.
    const each = (box.h - hs * 1.3) / bad.length;
    const size = Math.max(clamp(Math.round(Math.min(hs * 0.45, box.w / 16)), MIN_PX, 26), Math.floor(Math.min(box.w / 15.5, each / 1.6)));
    const lh = clamp(Math.floor(each * 0.95), lineHeight(ctx.locale, size), Math.round(size * 2.2));
    let y = box.y + hs * 1.25 + lh * 0.75;
    const rows = Math.max(0, Math.floor((box.y + box.h - y + lh * 0.75) / lh));
    const shownRows = bad.length > rows ? Math.max(0, rows - 1) : rows;
    const font = { size, family: theme.fonts.sans };
    const r = Math.max(3, Math.round(size * 0.28));
    for (const s of bad.slice(0, shownRows)) {
      dot(g, ctx, box.x + r, y - size * 0.33, r, s.state);
      const x = box.x + r * 2 + size * 0.5;
      const right = fitPieces(g, ctx, rightPieces(ctx, s, d, ctx.now), (box.x + box.w - x) * 0.6, font);
      const rw = right.length ? kit.measureTracked(g, right.map((p) => p.text).join(' · '), font) : 0;
      drawPieces(g, ctx, right, box.x + box.w - rw, y, font, c.ink);
      const nfont = { size, family: theme.fonts.sansBold, color: c.ink };
      const room = box.x + box.w - x - rw - (rw ? size * 0.8 : 0);
      if (room > size) kit.drawTracked(g, kit.truncate(g, s.name, room, nfont), x, y, nfont);
      y += lh;
    }
    if (bad.length > shownRows && rows > 0) {
      const more = ctx.plural(bad.length - shownRows, MORE);
      kit.drawTracked(g, more, box.x + r * 2 + size * 0.5, y, { size: Math.max(MIN_PX, Math.round(size * 0.85)), family: theme.fonts.sans, color: c.inkDim });
    }
  });
}

/** All good in a square or a column: the tick over the words, in the middle. */
export function tickOver(g: Graphics, ctx: Ctx, text: string, under: string[] = []): void {
  const { box, kit, theme } = ctx;
  const c = theme.colors;
  const r = Math.round(Math.min(box.w * 0.26, box.h * 0.2));
  const font = { family: theme.fonts.sansBold, color: c.ink, align: 'center' as const };
  const size = fitText(ctx, g, text, box.w, { size: Math.round(r * 0.7), family: font.family });
  const small = { size: Math.max(MIN_PX, Math.round(size * 0.6)), family: theme.fonts.sans, align: 'center' as const };
  const lh = lineHeight(ctx.locale, small.size);
  const room = Math.max(0, Math.floor((box.h - r * 2.3 - size * 1.6) / lh));
  const lines = under.flatMap((u, i) => kit.wrapLines(g, u, box.w, Math.max(1, room), small).map((line) => ({ line, color: i === 0 ? c.inkDim : c.warn }))).slice(0, room);
  const x = box.x + box.w / 2;
  let y = box.y + (box.h - r * 2.3 - size * 1.4 - lines.length * lh) / 2 + r * 1.15;
  tick(g, x, y, r, c.ok);
  y += r * 1.15 + size * 1.1;
  kit.drawTracked(g, text, x, y, { ...font, size });
  y += size * 0.3;
  for (const { line, color } of lines) kit.drawTracked(g, line, x, (y += lh), { ...small, color });
}

/** A square or a column: the counts one under another, then each service in two lines, as big as the width takes. */
function column(g: Graphics, ctx: Ctx, bad: Service[], head: Piece[], d: UptimeData): void {
  const { box, kit, theme } = ctx;
  const c = theme.colors;
  const hfont = { size: Math.max(MIN_PX, Math.round(Math.min(box.w / 4.5, (box.h * 0.36) / head.length))), family: theme.fonts.sansBold };
  const hs = Math.min(...head.map((p) => fitText(ctx, g, p.text, box.w, hfont)));
  head.forEach((p, i) => kit.drawTracked(g, p.text, box.x, box.y + hs * (0.95 + i * 1.2), { ...hfont, size: hs, color: p.color ?? c.ink }));
  const top = box.y + hs * (head.length * 1.2 + 0.25);
  const left = box.y + box.h - top;
  const size = clamp(Math.floor(Math.min(box.w / 11, left / bad.length / 2.9)), MIN_PX + 2, hs);
  const small = Math.max(MIN_PX, Math.round(size * 0.82));
  const least = lineHeight(ctx.locale, size) + lineHeight(ctx.locale, small);
  const fit = Math.max(1, Math.floor(left / least));
  const rows = bad.length > fit ? Math.max(1, Math.floor((left - lineHeight(ctx.locale, small)) / least)) : bad.length;
  const rowH = clamp(left / rows, least, size * 4);
  const r = Math.max(3, Math.round(size * 0.28));
  const x = box.x + r * 2 + size * 0.5;
  const room = box.x + box.w - x;
  bad.slice(0, rows).forEach((s, i) => {
    const y = top + i * (bad.length > rows ? least : rowH) + size * 0.95;
    dot(g, ctx, box.x + r, y - size * 0.33, r, s.state);
    const font = { size, family: theme.fonts.sansBold, color: c.ink };
    kit.drawTracked(g, kit.truncate(g, s.name, room, font), x, y, font);
    const under = { size: small, family: theme.fonts.sans };
    drawPieces(g, ctx, fitPieces(g, ctx, rightPieces(ctx, s, d, ctx.now), room, under), x, y + lineHeight(ctx.locale, small), under, c.ink);
  });
  if (bad.length > rows) kit.drawTracked(g, ctx.plural(bad.length - rows, MORE), x, top + rows * least + small * 0.95, { size: small, family: theme.fonts.sans, color: c.inkDim });
}

const MORE = { en: { other: '+{n} more' }, es: { other: '+{n} más' }, de: { other: '+{n} weitere' }, 'zh-Hans': { other: '还有 {n} 个' }, 'zh-Hant': { other: '還有 {n} 個' } };

/** A long strip: the counts big on the left, the services in columns beside them. */
function strip(g: Graphics, ctx: Ctx, bad: Service[], head: Piece[], d: UptimeData): void {
  const { box, kit, theme } = ctx;
  const c = theme.colors;
  let hs = Math.max(MIN_PX, Math.round(box.h * 0.36));
  // Up to a third of the strip is for the counts, once they are big.
  if (hs > 64) hs = Math.max(64, Math.min(...head.map((p) => fitText(ctx, g, p.text, box.w * 0.32, { size: hs, family: theme.fonts.sansBold }))));
  const hfont = { size: hs, family: theme.fonts.sansBold };
  // The counts one under another, as many as the height takes.
  const lines = Math.max(1, Math.floor(box.h / lineHeight(ctx.locale, hs)));
  // Room for one line only: the counts side by side, as many as fit.
  if (lines === 1) {
    drawPieces(g, ctx, fitPieces(g, ctx, head, box.w, hfont), box.x, box.y + box.h / 2 + hs * 0.36, hfont, c.ink);
    return;
  }
  const shownHead = head.slice(0, lines);
  const headW = Math.max(...shownHead.map((p) => kit.measureTracked(g, p.text, hfont)));
  const top = box.y + (box.h - shownHead.length * lineHeight(ctx.locale, hs)) / 2;
  shownHead.forEach((p, i) => kit.drawTracked(g, p.text, box.x, top + (i + 0.78) * lineHeight(ctx.locale, hs), { ...hfont, color: p.color ?? c.ink }));
  const x0 = box.x + headW + hs;
  // As big as they all fit in columns wide enough for a name and what is wrong with it.
  const perColAt = (size: number) => Math.max(1, Math.floor(box.h / lineHeight(ctx.locale, size)));
  const widthAt = (size: number) => (box.x + box.w - x0) / Math.max(1, Math.ceil(bad.length / perColAt(size)));
  let size = Math.max(MIN_PX, Math.round(box.h * 0.2));
  while (size > 24 && widthAt(size) < size * 18) size--;
  const lh = lineHeight(ctx.locale, size);
  const perCol = perColAt(size);
  const colW = Math.max(220, Math.min(Math.max(520, size * 26), widthAt(size)));
  const font = { size, family: theme.fonts.sans };
  const r = Math.max(3, Math.round(size * 0.28));
  const y0 = box.y + (box.h - Math.min(perCol, bad.length) * lh) / 2 + size * 0.95;
  bad.forEach((s, i) => {
    const col = Math.floor(i / perCol);
    const x = x0 + col * colW;
    if (x + colW > box.x + box.w + 1) return;
    const y = y0 + (i % perCol) * lh;
    dot(g, ctx, x + r, y - size * 0.33, r, s.state);
    const nx = x + r * 2 + size * 0.5;
    const right = fitPieces(g, ctx, rightPieces(ctx, s, d, ctx.now), (colW - size - (nx - x)) * 0.6, font);
    const rw = right.length ? kit.measureTracked(g, right.map((p) => p.text).join(' · '), font) : 0;
    drawPieces(g, ctx, right, x + colW - size - rw, y, font, c.ink);
    const nfont = { size, family: theme.fonts.sansBold, color: c.ink };
    const room = colW - size - (nx - x) - rw - (rw ? size * 0.8 : 0);
    if (room > size) kit.drawTracked(g, kit.truncate(g, s.name, room, nfont), nx, y, nfont);
  });
}

export const summary = defineWidget<typeof summaryOptions, undefined>({
  id: 'summary',
  name: L('All good?', '¿Todo bien?', 'Alles gut?', '一切正常？', '一切正常？'),
  description: L(
    'All your services at a glance: a quiet tick while every one is up; when something isn’t, how many and which, in red.',
    'Todos tus servicios de un vistazo: una marca tranquila mientras todos funcionan; cuando algo falla, cuántos y cuáles, en rojo.',
    'Alle Dienste auf einen Blick: ein ruhiges Häkchen, solange alle erreichbar sind; wenn etwas nicht geht, wie viele und welche, in Rot.',
    '一眼看清所有服务：全部正常时只显示一个安静的勾；有问题时用红色显示数量和名称。',
    '一眼看清所有服務：全部正常時只顯示一個安靜的勾；有問題時用紅色顯示數量和名稱。',
  ),
  icon: 'circle-check',
  category: 'dev',
  tags: ['uptime', 'monitoring', 'status'],
  size: { min: { w: 160, h: 50 }, preferred: { w: 420, h: 160 } },
  sources: [SERVICES],
  options: summaryOptions,
  redraw: 'minute',
  render,
  urgent: ({ sources, options, now }) => {
    const d = dataOf(sources);
    return !!d && shown(d, { ...options, onlyProblems: false }, now).some((s) => isUrgent(s, d.limits, now));
  },
  idle: ({ sources, options, now }) => {
    const d = dataOf(sources);
    return !!d && !shown(d, { ...options, onlyProblems: false }, now).some((s) => needsLook(s, d.limits, now));
  },
  empty: ({ sources }) => {
    const d = dataOf(sources);
    return !!d && (d.problems.some((p) => p.kind === 'unconfigured') || !d.services.length);
  },
  demo: ({ now }) => ({ sources: { [SERVICES]: demoData(now) } }),
});
