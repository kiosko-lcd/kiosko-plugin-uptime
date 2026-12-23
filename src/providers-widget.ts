/**
 * `uptime/providers`: the incidents open at the providers you depend on, the
 * worst first: who, what (as the provider writes it), since when, the parts
 * it touches and its last update. Nothing while all is well: the card passes
 * its turn (or, if asked, a quiet tick with the providers followed).
 */
import { defineWidget, matchFilter, t, type Graphics, type Localized } from '@kiosko/sdk';
import { clamp, clipped, drawMessage, drawPieces, fitPieces, fitText, langOf, lineHeight, MIN_PX, since, type Box, type Ctx, type Piece } from './draw.ts';
import { L } from './i18n.ts';
import { demoProviders } from './providers-demo.ts';
import { IMPACT_WORD, PROVIDERS_SOURCE } from './providers-source.ts';
import { IMPACT_RANK, type Impact, type Incident, type ProvidersData, type ProviderStatus } from './providers.ts';
import { tick, tickOver } from './summary.ts';
import { say } from './words.ts';

export const providersWidgetOptions = t.object({
  providers: t.filter({
    label: L('Providers', 'Proveedores', 'Anbieter', '服务商', '服務商'),
    choices: { source: PROVIDERS_SOURCE, list: 'providers' },
  }),
  minImpact: t.enum(['notice', 'minor', 'major'], {
    default: 'notice',
    labels: {
      notice: L('Any incident', 'Cualquier incidencia', 'Jede Störung', '任何故障', '任何事件'),
      minor: L('Minor or worse', 'Leve o peor', 'Leicht oder schlimmer', '轻微及以上', '輕微及以上'),
      major: L('Major or worse', 'Grave o peor', 'Schwer oder schlimmer', '严重及以上', '嚴重及以上'),
    },
    label: L('Show from', 'Mostrar desde', 'Anzeigen ab', '显示级别', '顯示級別'),
    help: L(
      'Providers open incidents of no impact for reports they are still looking into: "any" shows them too.',
      'Los proveedores abren incidencias sin impacto para avisos que aún están mirando: «cualquiera» también las muestra.',
      'Anbieter eröffnen Störungen ohne Auswirkung für Meldungen, die sie noch prüfen: „jede“ zeigt auch diese.',
      '服务商会为仍在核查的报告开启“无影响”的故障：选择“任何故障”时也会显示。',
      '服務商會為仍在查核的回報開啟「無影響」的事件：選擇「任何事件」時也會顯示。',
    ),
  }),
  showAllGood: t.boolean({
    label: L('Show when all is well', 'Mostrar cuando todo va bien', 'Anzeigen, wenn alles läuft', '一切正常时也显示', '一切正常時也顯示'),
    help: L(
      'A quiet tick with the providers followed. Off: while nothing is wrong, the card passes its turn.',
      'Una marca tranquila con los proveedores que sigues. Apagado: mientras no pasa nada, la tarjeta cede su turno.',
      'Ein ruhiges Häkchen mit den verfolgten Anbietern. Aus: Solange nichts ist, gibt die Karte ihren Platz ab.',
      '显示一个安静的勾和所关注的服务商。关闭：没有问题时，卡片让出位置。',
      '顯示一個安靜的勾和所關注的服務商。關閉：沒有問題時，卡片讓出位置。',
    ),
  }),
});
type Opts = typeof providersWidgetOptions.default;

const MIN_RANK: Record<Opts['minImpact'], number> = { notice: IMPACT_RANK.maintenance, minor: IMPACT_RANK.minor, major: IMPACT_RANK.major };

/** One thing to show: an incident, a provider not well with no incident to say why, or a page that doesn't answer. */
export interface Entry {
  provider: ProviderStatus;
  impact: Impact | 'unknown';
  title: string;
  /** Localized, when it isn't the provider's own words. */
  ours?: boolean;
  status?: string;
  since?: number;
  update?: string;
  components: string[];
}

export const dataOf = (sources: Record<string, unknown>) => sources[PROVIDERS_SOURCE] as ProvidersData | undefined;

const INDICATOR: Record<Exclude<Impact, 'none'>, Localized> = {
  minor: L('Degraded service', 'Servicio degradado', 'Eingeschränkter Dienst', '服务降级', '服務降級'),
  major: L('Partial outage', 'Caída parcial', 'Teilausfall', '部分中断', '部分中斷'),
  critical: L('Major outage', 'Caída grave', 'Schwerer Ausfall', '严重中断', '嚴重中斷'),
  maintenance: L('Under maintenance', 'En mantenimiento', 'In Wartung', '维护中', '維護中'),
};
const MORE = { en: { other: '+{n} more' }, es: { other: '+{n} más' }, de: { other: '+{n} weitere' }, 'zh-Hans': { other: '还有 {n} 个' }, 'zh-Hant': { other: '還有 {n} 個' } };
const NOT_ANSWERING = L('Status page not answering', 'Su página de estado no responde', 'Statusseite antwortet nicht', '状态页无响应', '狀態頁無回應');

export const STATUS: Record<string, Localized> = {
  investigating: L('Investigating', 'Investigando', 'Wird untersucht', '调查中', '調查中'),
  identified: L('Identified', 'Identificada', 'Ursache gefunden', '已确认原因', '已確認原因'),
  monitoring: L('Monitoring', 'En observación', 'Wird beobachtet', '观察中', '觀察中'),
  in_progress: L('In progress', 'En curso', 'Läuft', '进行中', '進行中'),
  verifying: L('Verifying', 'Verificando', 'Wird geprüft', '验证中', '驗證中'),
};

/** What this instance shows, the worst first, then the newest. Pages that don't answer go last, and only count when something else shows. */
export function entriesOf(d: ProvidersData | undefined, o: Pick<Opts, 'providers' | 'minImpact'>): { entries: Entry[]; failing: Entry[]; followed: ProviderStatus[] } {
  if (!d) return { entries: [], failing: [], followed: [] };
  const min = MIN_RANK[o.minImpact] ?? 0;
  const followed = d.providers.filter((p) => matchFilter(p.name, o.providers));
  const entries: Entry[] = [];
  const failing: Entry[] = [];
  for (const p of followed) {
    if (p.error) {
      failing.push({ provider: p, impact: 'unknown', title: '', ours: true, components: [], update: p.error });
      continue;
    }
    const incidents = p.incidents.filter((i) => IMPACT_RANK[i.impact] >= min);
    for (const i of incidents) entries.push(fromIncident(p, i));
    // Not well, with no incident to say why (a part marked degraded, GitLab's way, incident.io's): its own summary.
    if (!p.incidents.length && !p.filtered && p.indicator !== 'none' && p.indicator !== 'unknown' && IMPACT_RANK[p.indicator] >= min)
      entries.push({ provider: p, impact: p.indicator, title: '', ours: true, components: p.degraded ?? [] });
  }
  entries.sort((a, b) => rank(b.impact) - rank(a.impact) || (b.since ?? 0) - (a.since ?? 0));
  return { entries, failing, followed };
}

const rank = (i: Impact | 'unknown') => (i === 'unknown' ? -1 : IMPACT_RANK[i]);

function fromIncident(p: ProviderStatus, i: Incident): Entry {
  return { provider: p, impact: i.impact, title: i.title, status: i.status, since: i.since, ...(i.update ? { update: i.update } : {}), components: i.components };
}

/** The colour of an impact: red for major and critical, amber for minor, blue for maintenance, dim for a notice. */
export function impactColor(ctx: Pick<Ctx, 'theme'>, impact: Impact | 'unknown'): string {
  const c = ctx.theme.colors;
  return impact === 'critical' || impact === 'major' ? c.alert : impact === 'minor' ? c.warn : impact === 'maintenance' ? c.info : impact === 'none' ? c.ink : c.inkFaint;
}

function titleOf(e: Entry, lang: string): string {
  if (!e.ours) return e.title;
  if (e.impact === 'unknown') return say(NOT_ANSWERING, lang);
  return e.impact === 'none' ? '' : say(INDICATOR[e.impact], lang);
}

/** One entry in its box, as much of it as fits: who and since when, what, the parts, the last update. Returns the height used. */
function drawEntry(g: Graphics, ctx: Ctx, box: Box, e: Entry, unit: number): number {
  const { kit, theme } = ctx;
  const c = theme.colors;
  const lang = langOf(ctx);
  const color = impactColor(ctx, e.impact);
  const headO = { size: Math.round(unit), family: theme.fonts.sansBold };
  const titleO = { size: Math.round(unit * 1.15), family: theme.fonts.sans };
  const detailO = { size: Math.max(MIN_PX, Math.round(unit * 0.82)), family: theme.fonts.sans };
  const headH = lineHeight(ctx.locale, headO.size);
  const titleH = lineHeight(ctx.locale, titleO.size);
  const detailH = lineHeight(ctx.locale, detailO.size);
  let y = box.y;
  // Who, how it stands, since when.
  const r = Math.max(3, Math.round(unit * 0.3));
  const base = y + headO.size * 0.95;
  g.beginPath();
  g.arc(box.x + r, base - headO.size * 0.34, r, 0, Math.PI * 2);
  if (e.impact === 'unknown') {
    g.strokeStyle = color;
    g.lineWidth = Math.max(1, r / 3);
    g.stroke();
  } else {
    g.fillStyle = color;
    g.fill();
  }
  const x = box.x + r * 2 + unit * 0.45;
  const sinceText = e.since ? since(ctx, Math.max(0, ctx.now - e.since)) : '';
  const sinceW = sinceText ? kit.measureTracked(g, sinceText, detailO) : 0;
  const nameW = Math.min(kit.measureTracked(g, e.provider.name, headO), box.x + box.w - x - (sinceW ? sinceW + unit * 0.6 : 0));
  kit.drawTracked(g, kit.truncate(g, e.provider.name, nameW, headO), x, base, { ...headO, color: e.impact === 'none' || e.impact === 'unknown' ? c.ink : color });
  // Then how bad (said, not only coloured: a Kindle has no red) and how it stands, as much as fits.
  const status = e.status ? STATUS[e.status] : undefined;
  const pieces: Piece[] = [
    ...(e.impact !== 'unknown' && !e.ours ? [{ text: say(IMPACT_WORD[e.impact], lang), color: e.impact === 'none' ? c.inkDim : color }] : []),
    ...(status ? [{ text: say(status, lang), color: c.inkDim }] : []),
  ];
  const room = box.x + box.w - x - nameW - unit * 0.5 - (sinceW ? sinceW + unit * 0.6 : 0);
  const sep = kit.measureTracked(g, ' · ', detailO);
  const kept = fitPieces(g, ctx, pieces, room - sep, detailO);
  if (kept.length) {
    kit.drawTracked(g, ' · ', x + nameW, base, { ...detailO, color: c.inkFaint });
    drawPieces(g, ctx, kept, x + nameW + sep, base, detailO, c.inkDim);
  }
  const roomy = box.h >= box.w * 0.8;
  const rest = pieces.filter((p) => !kept.includes(p));
  if (sinceText) kit.drawTracked(g, sinceText, box.x + box.w - sinceW, base, { ...detailO, color: c.inkDim });
  y += headH;
  // In a column, what didn't fit next to the name has a line of its own.
  if (roomy && rest.length) {
    drawPieces(g, ctx, fitPieces(g, ctx, rest, box.x + box.w - x, detailO), x, y + detailO.size * 0.95, detailO, c.inkDim);
    y += detailH;
  }
  // What: up to two lines, whole words, when there is room for them.
  const title = titleOf(e, lang);
  const left = () => box.y + box.h - y;
  if (title && left() >= titleH * 0.9) {
    const below = e.components.length || e.update ? detailH : 0;
    const n = roomy && left() >= titleH * 5 + below ? 5 : left() >= titleH * 3 + below ? 3 : left() >= titleH * 2 + below ? 2 : 1;
    const lines = kit.wrapLines(g, title, box.w, n, { ...titleO, color: c.ink });
    for (const line of lines) {
      kit.drawTracked(g, kit.truncate(g, line, box.w, titleO), box.x, y + titleO.size * 0.95, { ...titleO, color: c.ink });
      y += titleH;
    }
  }
  // The parts it touches.
  if (e.components.length && left() >= detailH * 0.9) {
    kit.drawTracked(g, kit.truncate(g, e.components.join(', '), box.w, detailO), box.x, y + detailO.size * 0.95, { ...detailO, color: c.inkDim });
    y += detailH;
  }
  // The last update, in the lines left (a page that doesn't answer: why).
  const lines = Math.min(roomy ? 7 : 4, Math.floor(left() / detailH));
  if (e.update && lines > 0) {
    for (const line of kit.wrapLines(g, e.update, box.w, lines, detailO)) {
      kit.drawTracked(g, line, box.x, y + detailO.size * 0.95, { ...detailO, color: c.inkDim });
      y += detailH;
    }
  }
  return y - box.y;
}

/** The smallest an entry is drawn: its head and one line of what. */
const entryMin = (ctx: Ctx, unit: number) => lineHeight(ctx.locale, Math.round(unit)) + lineHeight(ctx.locale, Math.round(unit * 1.15));

function render(g: Graphics, ctx: Ctx): void {
  const d = dataOf(ctx.sources);
  const o = ctx.options as Opts;
  const { box, kit, theme } = ctx;
  const c = theme.colors;
  const lang = langOf(ctx);
  if (!d) return;
  if (d.unconfigured) return drawMessage(g, ctx, box, say(L('Choose the providers in Settings → Data sources → Providers', 'Elige los proveedores en Ajustes → Fuentes de datos → Proveedores', 'Anbieter unter Einstellungen → Datenquellen → Anbieter wählen', '请在“设置 → 数据源 → 服务商”中选择服务商', '請在「設定 → 資料來源 → 服務商」中選擇服務商'), lang));
  const { entries, failing, followed } = entriesOf(d, o);
  clipped(g, box, () => {
    if (!entries.length) return allGood(g, ctx, followed, failing);
    const all = [...entries, ...failing];
    // Bigger the fewer there are, as long as the width allows.
    const perWidth = all.length === 1 ? 15 : 18;
    // A column has height for longer paragraphs: bigger words, on more lines.
    const words = box.h >= box.w * 1.4 * Math.min(all.length, 3) * 0.6 ? 13 : perWidth;
    const unit = clamp(Math.round(Math.min(box.h / (4 + 2.5 * Math.min(all.length, 3)), box.w / words)), MIN_PX, 44);
    const gap = Math.round(unit * 0.7);
    // A wide strip: the entries side by side.
    if (box.w >= box.h * 2.4 && box.w >= 560) {
      const cols = Math.max(1, Math.min(all.length, Math.floor(box.w / 340)));
      const colW = (box.w - gap * (cols - 1)) / cols;
      const shown = all.length > cols ? cols - 1 : cols;
      const u = clamp(Math.round(Math.min(box.h / 5.5, colW / 16)), MIN_PX, 44);
      all.slice(0, shown).forEach((e, i) => drawEntry(g, ctx, { x: box.x + i * (colW + gap), y: box.y, w: colW, h: box.h }, e, u));
      if (shown < all.length) moreList(g, ctx, { x: box.x + shown * (colW + gap), y: box.y, w: colW, h: box.h }, all.slice(shown), u);
      return;
    }
    // Otherwise one under another, each its share of the height; the ones that don't fit, counted in a line.
    const min = entryMin(ctx, unit) + gap;
    const fit = Math.max(1, Math.floor((box.h + gap) / min));
    const moreSize = Math.max(MIN_PX, Math.round(unit * 0.85));
    const moreH = lineHeight(ctx.locale, moreSize);
    let shown = all.length;
    if (all.length > fit) shown = Math.max(1, Math.floor((box.h - moreH + gap) / min));
    const bottom = box.y + box.h - (shown < all.length ? moreH : 0);
    let y = box.y;
    for (let i = 0; i < shown; i++) {
      const avail = (bottom - y - gap * (shown - 1 - i)) / (shown - i);
      const used = drawEntry(g, ctx, { x: box.x, y, w: box.w, h: Math.max(0, avail) }, all[i]!, unit);
      y += used + gap;
      if (i < shown - 1) {
        g.fillStyle = c.inkFaint;
        g.globalAlpha = 0.35;
        g.fillRect(box.x, Math.round(y - gap / 2), box.w, 1);
        g.globalAlpha = 1;
      }
    }
    if (shown < all.length) {
      const rest = all.slice(shown);
      const names = rest.map((e) => e.provider.name).filter((n, i, a) => a.indexOf(n) === i).join(', ');
      const text = `${ctx.plural(rest.length, MORE)}: ${names}`;
      const font = { size: moreSize, family: theme.fonts.sans };
      kit.drawTracked(g, kit.truncate(g, text, box.w, font), box.x, box.y + box.h - moreH + moreSize * 0.95, { ...font, color: c.inkDim });
    }
  });
}

/** The ones that didn't fit, a line each: a dot and who. */
function moreList(g: Graphics, ctx: Ctx, box: Box, rest: Entry[], unit: number): void {
  const { kit, theme } = ctx;
  const size = Math.max(MIN_PX, Math.round(unit * 0.9));
  const lh = lineHeight(ctx.locale, size);
  const r = Math.max(3, Math.round(size * 0.28));
  const n = Math.max(1, Math.floor(box.h / lh));
  rest.slice(0, n).forEach((e, i) => {
    const y = box.y + i * lh + size * 0.95;
    g.beginPath();
    g.arc(box.x + r, y - size * 0.34, r, 0, Math.PI * 2);
    g.fillStyle = impactColor(ctx, e.impact);
    g.fill();
    const label = i === n - 1 && rest.length > n ? `+${rest.length - i}` : [e.provider.name, titleOf(e, langOf(ctx))].filter(Boolean).join(' · ');
    kit.drawTracked(g, kit.truncate(g, label, box.w - r * 3, { size, family: theme.fonts.sans }), box.x + r * 2 + size * 0.4, y, { size, family: theme.fonts.sans, color: theme.colors.ink });
  });
}

/** Nothing wrong: a tick, "All operational", and who is followed (and which pages aren't answering). */
function allGood(g: Graphics, ctx: Ctx, followed: ProviderStatus[], failing: Entry[]): void {
  const { box, kit, theme } = ctx;
  const c = theme.colors;
  const lang = langOf(ctx);
  const head = say(L('All operational', 'Todo operativo', 'Alles in Betrieb', '全部正常', '全部正常'), lang);
  const names = followed.filter((p) => !p.error).map((p) => p.name).join(' · ');
  const down = failing.map((e) => e.provider.name).join(', ');
  if (box.h >= box.w * 0.9) return tickOver(g, ctx, head, [names, down ? `${say(NOT_ANSWERING, lang)}: ${down}` : ''].filter(Boolean));
  const r = clamp(Math.round(Math.min(box.h * 0.3, box.w * 0.12)), 8, 200);
  const x = box.x + r * 2.6;
  const room = box.x + box.w - x;
  const size = fitText(ctx, g, head, room, { size: Math.round(Math.min(box.h * 0.3, r * 1.2)), family: theme.fonts.sansBold });
  const texts = [names, down ? `${say(NOT_ANSWERING, lang)}: ${down}` : ''].filter(Boolean);
  // The lines below as big as they all fit whole, if they can.
  const small = Math.min(...texts.map((l) => fitText(ctx, g, l, room, { size: Math.max(MIN_PX, Math.round(size * 0.55)), family: theme.fonts.sans })), Math.max(MIN_PX, Math.round(size * 0.55)));
  const lines = texts.filter((_, i) => box.h >= size * 1.3 + (i + 1) * lineHeight(ctx.locale, small));
  const block = size * 1.2 + lines.length * lineHeight(ctx.locale, small);
  const top = box.y + (box.h - block) / 2;
  tick(g, box.x + r + Math.max(2, r * 0.16), box.y + box.h / 2, r, c.ok);
  kit.drawTracked(g, head, x, top + size * 0.95, { size, family: theme.fonts.sansBold, color: c.ink });
  lines.forEach((l, i) => kit.drawTracked(g, kit.truncate(g, l, room, { size: small, family: theme.fonts.sans }), x, top + size * 1.2 + i * lineHeight(ctx.locale, small) + small * 0.95, { size: small, family: theme.fonts.sans, color: i === 0 ? c.inkDim : c.warn }));
}

export const providersWidget = defineWidget<typeof providersWidgetOptions, undefined>({
  id: 'providers',
  name: L('Providers', 'Proveedores', 'Anbieter', '服务商', '服務商'),
  description: L(
    'Incidents at GitHub, Claude, Cloudflare, npm and the other services you depend on, the worst first: what, since when, the parts it touches and the last update. Nothing while all is well.',
    'Incidencias de GitHub, Claude, Cloudflare, npm y los demás servicios de los que dependes, primero las más graves: qué pasa, desde cuándo, a qué partes afecta y la última actualización. Nada mientras todo va bien.',
    'Störungen bei GitHub, Claude, Cloudflare, npm und den anderen Diensten, von denen du abhängst, die schwersten zuerst: was, seit wann, welche Teile und das letzte Update. Nichts, solange alles läuft.',
    'GitHub、Claude、Cloudflare、npm 以及你依赖的其他服务的故障，最严重的排在前面：发生了什么、从何时开始、影响哪些组件以及最新进展。一切正常时不显示。',
    'GitHub、Claude、Cloudflare、npm 以及你依賴的其他服務的事件，最嚴重的排在前面：發生了什麼、從何時開始、影響哪些元件以及最新進展。一切正常時不顯示。',
  ),
  icon: 'cloud-alert',
  category: 'dev',
  tags: ['status', 'statuspage', 'incident', 'outage', 'github', 'cloudflare', 'npm', 'claude'],
  size: { min: { w: 160, h: 60 }, preferred: { w: 480, h: 240 } },
  sources: [PROVIDERS_SOURCE],
  options: providersWidgetOptions,
  // "Since" moves on while something is wrong; "All operational" doesn't.
  redraw: ({ sources, options }) => (entriesOf(dataOf(sources), options).entries.length ? 'minute' : 'never'),
  hideWhenEmpty: true,
  render,
  urgent: ({ sources, options }) => entriesOf(dataOf(sources), options).entries.some((e) => e.impact === 'major' || e.impact === 'critical'),
  idle: ({ sources, options }) => !entriesOf(dataOf(sources), options).entries.length,
  empty: ({ sources, options }) => {
    const d = dataOf(sources);
    if (!d) return false;
    // Nothing chosen yet: the tile says where to choose them.
    if (d.unconfigured) return false;
    return !options.showAllGood && !entriesOf(d, options).entries.length;
  },
  demo: ({ now }) => ({ sources: { [PROVIDERS_SOURCE]: demoProviders(now) } }),
});
