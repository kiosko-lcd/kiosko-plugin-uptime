/**
 * Drawing shared by the widgets, all sized from the box: the colour of each
 * state, times and percentages in the user's language, lines made of whole
 * pieces (a figure is never cut: a piece that doesn't fit is left out whole),
 * and the latency line.
 */
import type { Graphics, RenderContext } from '@kiosko/sdk';
import { LANGUAGES } from './i18n.ts';
import type { Limits, Sample, Service, State } from './types.ts';
import { daysLeft } from './words.ts';

export type Ctx = RenderContext<any, any>;
export type Box = { x: number; y: number; w: number; h: number };

/** The smallest text drawn, in px of the box: readable on a panel across the room. */
export const MIN_PX = 11;

export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Chinese lines need the height of the panel's legible minimum, which Kiosko paints small CJK text at. */
export const lineHeight = (locale: string, size: number) => Math.round(/^zh/i.test(locale) ? Math.max(size * 1.45, 21) : size * 1.38);

/** The plugin's language for this context: one of its five. */
export const langOf = (ctx: Pick<Ctx, 'pickLanguage'>) => ctx.pickLanguage(LANGUAGES);

/** Paints inside the box only, whatever happens. */
export function clipped(g: Graphics, box: Box, paint: () => void): void {
  g.save();
  g.beginPath();
  g.rect(box.x, box.y, box.w, box.h);
  g.clip();
  try {
    paint();
  } finally {
    g.restore();
  }
}

/** The largest size, up to `font.size`, at which `text` fits in `maxW`. */
export function fitText(ctx: Pick<Ctx, 'kit'>, g: Graphics, text: string, maxW: number, font: { size: number; family: string }, min = MIN_PX): number {
  const w = ctx.kit.measureTracked(g, text, { ...font, size: 100 });
  let size = w > 0 ? Math.min(font.size, Math.floor((100 * maxW) / w)) : font.size;
  while (size > min && ctx.kit.measureTracked(g, text, { ...font, size }) > maxW) size--;
  return Math.max(min, size);
}

/** The theme's colour for a state. */
export function stateColor(ctx: Pick<Ctx, 'theme'>, state: State): string {
  const c = ctx.theme.colors;
  return state === 'up' ? c.ok : state === 'down' ? c.alert : state === 'slow' || state === 'failing' ? c.warn : state === 'paused' ? c.inkDim : c.inkFaint;
}

/** The colour of a time to answer: plain, amber from `latencyWarnMs`, red from `latencyAlertMs`. */
export function latencyColor(ctx: Pick<Ctx, 'theme'>, ms: number, limits: Limits): string {
  const c = ctx.theme.colors;
  return ms > limits.latencyAlertMs ? c.alert : ms > limits.latencyWarnMs ? c.warn : c.ink;
}

/** `84 ms`, `1.2 s` (`1,2 s`), in the user's language. */
export function latencyText(ms: number, locale: string): string {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: ms < 10_000 ? 1 : 0 }).format(ms / 1000)} s`;
}

/** `100 %`, `99.93 %`, `99,93 %`: two decimals at most, never rounded up to 100 when it isn't. */
export function uptimeText(pct: number, locale: string): string {
  const floor = Math.floor(pct * 100) / 100;
  return new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: floor >= 100 ? 0 : 2, minimumFractionDigits: 0 }).format(floor / 100);
}

/** How a certificate stands for the colours: fine, amber (`certWarnDays`), red (`certAlertDays`, or a problem). */
export function certTone(s: Service, limits: Limits, now: number): 'ok' | 'warn' | 'alert' | undefined {
  if (!s.cert) return undefined;
  if (s.cert.problem) return 'alert';
  const d = daysLeft(s.cert.notAfter, now);
  if (d <= limits.certAlertDays) return 'alert';
  if (d <= limits.certWarnDays) return 'warn';
  return 'ok';
}

/** Something about it wants the user: down, failing, slow, or its certificate. */
export const needsLook = (s: Service, limits: Limits, now: number) => s.state === 'down' || s.state === 'failing' || s.state === 'slow' || (certTone(s, limits, now) ?? 'ok') !== 'ok';

/** Wants the user now: down, or a certificate at its alert or with a problem. */
export const isUrgent = (s: Service, limits: Limits, now: number) => s.state === 'down' || certTone(s, limits, now) === 'alert';

/** Problems first (down, failing, slow, certificate), then the rest in the order they were given. */
export function byNeed(list: readonly Service[], limits: Limits, now: number): Service[] {
  const rank = (s: Service) => {
    if (s.state === 'down') return 0;
    if (s.state === 'failing') return 1;
    const cert = certTone(s, limits, now);
    if (cert === 'alert') return 2;
    if (s.state === 'slow') return 3;
    if (cert === 'warn') return 4;
    if (s.state === 'unknown') return 5;
    if (s.state === 'paused') return 6;
    return 7;
  };
  return list.map((s, i) => ({ s, i })).sort((a, b) => rank(a.s) - rank(b.s) || a.i - b.i).map(({ s }) => s);
}

export interface Piece {
  text: string;
  color?: string;
}

/**
 * As many of `pieces` as fit in `maxW` on one line, in their order of
 * importance (the first is kept first), each whole: a figure is never cut.
 * Returns the ones kept, in their original order.
 */
export function fitPieces(g: Graphics, ctx: Pick<Ctx, 'kit'>, pieces: readonly Piece[], maxW: number, font: { size: number; family: string }, sep = ' · '): Piece[] {
  const kept: number[] = [];
  const widthOf = (idx: number[]) => {
    const sorted = [...idx].sort((a, b) => a - b);
    return ctx.kit.measureTracked(g, sorted.map((i) => pieces[i]!.text).join(sep), font);
  };
  for (let i = 0; i < pieces.length; i++) if (widthOf([...kept, i]) <= maxW) kept.push(i);
  return kept.sort((a, b) => a - b).map((i) => pieces[i]!);
}

/** Draws pieces on a line from `x`, each in its colour, with dim separators. Returns the width drawn. */
export function drawPieces(g: Graphics, ctx: Pick<Ctx, 'kit' | 'theme'>, pieces: readonly Piece[], x: number, y: number, font: { size: number; family: string }, color: string, sep = ' · '): number {
  let at = x;
  pieces.forEach((p, i) => {
    if (i > 0) {
      ctx.kit.drawTracked(g, sep, at, y, { ...font, color: ctx.theme.colors.inkFaint });
      at += ctx.kit.measureTracked(g, sep, font);
    }
    ctx.kit.drawTracked(g, p.text, at, y, { ...font, color: p.color ?? color });
    at += ctx.kit.measureTracked(g, p.text, font);
  });
  return at - x;
}

/**
 * The latency line of the last samples: a bar each, its height the time to
 * answer, red where the check failed (full height, so an outage shows from
 * across the room), amber over the warn threshold.
 */
export function spark(g: Graphics, ctx: Pick<Ctx, 'theme'>, box: Box, samples: readonly Sample[], limits: Limits, n = 60): void {
  const c = ctx.theme.colors;
  const list = samples.slice(-n);
  if (!list.length || box.w < 8 || box.h < 4) return;
  const times = list.filter((s) => s.ok && s.ms !== undefined).map((s) => s.ms!);
  const top = Math.max(1, Math.max(1, ...times) * 1.25);
  const slots = Math.max(list.length, Math.min(n, 30));
  const step = box.w / slots;
  const gap = step > 4 ? Math.max(1, Math.round(step * 0.25)) : 0;
  const start = box.x + box.w - list.length * step;
  list.forEach((s, i) => {
    const x = Math.round(start + i * step);
    const w = Math.max(1, Math.round(step - gap));
    if (!s.ok) {
      g.fillStyle = c.alert;
      g.fillRect(x, box.y, w, box.h);
      return;
    }
    const h = Math.max(2, Math.round((box.h * (s.ms ?? 0)) / top));
    g.fillStyle = (s.ms ?? 0) > limits.latencyWarnMs ? c.warn : c.info;
    g.globalAlpha = 0.85;
    g.fillRect(x, box.y + box.h - h, w, h);
    g.globalAlpha = 1;
  });
}

/** A status mark: a filled dot in the state's colour (a ring while paused or unknown). */
export function dot(g: Graphics, ctx: Pick<Ctx, 'theme'>, x: number, y: number, r: number, state: State): void {
  const color = stateColor(ctx, state);
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  if (state === 'paused' || state === 'unknown') {
    g.strokeStyle = color;
    g.lineWidth = Math.max(1, r / 3);
    g.stroke();
  } else {
    g.fillStyle = color;
    g.fill();
  }
}

/** A message filling the box: wrapped on as many lines as fit, never cut mid-word if it can be helped. */
export function drawMessage(g: Graphics, ctx: Pick<Ctx, 'kit' | 'theme' | 'locale'>, box: Box, message: string, color?: string): void {
  const { kit, theme } = ctx;
  let size = clamp(Math.round(Math.min(box.h * 0.22, box.w / 14)), MIN_PX, 26);
  let lines: string[] = [];
  for (;; size--) {
    const n = Math.max(1, Math.min(4, Math.floor(box.h / lineHeight(ctx.locale, size))));
    lines = kit.wrapLines(g, message, box.w, n, { size, family: theme.fonts.sans });
    if (size <= MIN_PX || !lines.at(-1)?.endsWith('…')) break;
  }
  const lh = lineHeight(ctx.locale, size);
  let y = box.y + Math.max(0, (box.h - lines.length * lh) / 2) + size * 0.95;
  for (const l of lines) {
    kit.drawTracked(g, l, box.x, y, { size, family: theme.fonts.sans, color: color ?? theme.colors.inkDim });
    y += lh;
  }
}

const DAY_UNIT: Record<string, string> = { en: 'd', es: 'd', de: 'T', 'zh-Hans': ' 天', 'zh-Hant': ' 天' };
const HOUR_UNIT: Record<string, string> = { en: 'h', es: 'h', de: 'h', 'zh-Hans': ' 小时', 'zh-Hant': ' 小時' };

/** How long, plainly: Kiosko's own words under two days ("12 min", "1 h 05"), whole days after ("41 d", "41 天"). */
export function since(ctx: Pick<Ctx, 'fmt' | 'pickLanguage'>, ms: number, round?: 'up'): string {
  const lang = langOf(ctx);
  if (ms >= 2 * 86_400_000) {
    const unit = DAY_UNIT[lang] ?? 'd';
    return unit.startsWith(' ') ? `${Math.floor(ms / 86_400_000)}${unit}` : `${Math.floor(ms / 86_400_000)} ${unit}`;
  }
  return ctx.fmt.duration(ms, round ? { round } : undefined);
}

/** The span an uptime covers, in whole hours ("24 h", "24 小时"), or Kiosko's words when under one. */
export function span(ctx: Pick<Ctx, 'fmt' | 'pickLanguage'>, ms: number): string {
  const lang = langOf(ctx);
  const h = Math.round(ms / 3_600_000);
  if (h < 1) return ctx.fmt.duration(ms);
  const unit = HOUR_UNIT[lang] ?? 'h';
  return unit.startsWith(' ') ? `${h}${unit}` : `${h} ${unit}`;
}

/** An uptime is worth showing once it covers this much; before, a percentage of a few checks says little. */
export const MIN_UPTIME_SPAN_MS = 10 * 60_000;
/** "Up for…" from a minute on (under it, it would say "0 min"). */
export const MIN_UP_FOR_MS = 60_000;
