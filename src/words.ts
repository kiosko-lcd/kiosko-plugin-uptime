/**
 * What the widgets and the alerts say, in the plugin's five languages: the
 * states, why a check failed, what is wrong with a certificate. Alerts have no
 * `ctx.t`, so texts with a name or a number in them are made for every
 * language at once (`each`).
 */
import type { Localized } from '@kiosko/sdk';
import { L, LANGUAGES } from './i18n.ts';
import type { CertProblem, Failure, State } from './types.ts';

/** A text for every language from a function of the language: for alerts, which have no `ctx.t`. */
export const each = (f: (lang: string) => string): Localized => Object.fromEntries(LANGUAGES.map((l) => [l, f(l)])) as Localized;

/** Picks a language's text from a `Localized`, English when it has none. */
export const say = (text: Localized, lang: string) => (typeof text === 'string' ? text : (text[lang] ?? text.en ?? ''));

export const STATE: Record<State, Localized> = {
  up: L('Up', 'Funciona', 'Erreichbar', '正常', '正常'),
  slow: L('Slow', 'Lento', 'Langsam', '缓慢', '緩慢'),
  failing: L('Failing', 'Fallando', 'Fehler', '异常', '異常'),
  down: L('Down', 'Caído', 'Ausgefallen', '宕机', '停擺'),
  paused: L('Paused', 'En pausa', 'Pausiert', '已暂停', '已暫停'),
  unknown: L('Checking…', 'Comprobando…', 'Wird geprüft…', '检查中…', '檢查中…'),
};

export const CERT_PROBLEM: Record<CertProblem, Localized> = {
  expired: L('certificate expired', 'certificado caducado', 'Zertifikat abgelaufen', '证书已过期', '憑證已過期'),
  'not-yet-valid': L('certificate not valid yet', 'certificado aún no válido', 'Zertifikat noch nicht gültig', '证书尚未生效', '憑證尚未生效'),
  hostname: L('certificate for another name', 'certificado de otro nombre', 'Zertifikat für anderen Namen', '证书域名不符', '憑證網域不符'),
  'self-signed': L('self-signed certificate', 'certificado autofirmado', 'selbstsigniertes Zertifikat', '自签名证书', '自簽憑證'),
  untrusted: L('certificate from an unknown issuer', 'certificado de un emisor desconocido', 'Zertifikat unbekannter Herkunft', '证书签发者不受信任', '憑證簽發者不受信任'),
  'chain-expired': L('expired certificate in its chain', 'certificado caducado en su cadena', 'abgelaufenes Zertifikat in der Kette', '证书链中有过期证书', '憑證鏈中有過期憑證'),
  other: L('certificate not accepted', 'certificado no aceptado', 'Zertifikat nicht akzeptiert', '证书不被接受', '憑證不被接受'),
};

const FAILURE: Record<Exclude<Failure['kind'], 'cert' | 'status' | 'monitor' | 'other' | 'tls'>, Localized> = {
  timeout: L('no answer in time', 'no responde a tiempo', 'keine Antwort rechtzeitig', '响应超时', '回應逾時'),
  refused: L('connection refused', 'conexión rechazada', 'Verbindung abgelehnt', '连接被拒绝', '連線被拒'),
  dns: L('name not found', 'nombre no encontrado', 'Name nicht gefunden', '域名无法解析', '網域無法解析'),
  unreachable: L('unreachable', 'inalcanzable', 'nicht erreichbar', '无法访问', '無法連線'),
  reset: L('connection dropped', 'conexión cortada', 'Verbindung abgebrochen', '连接中断', '連線中斷'),
  text: L('expected text missing', 'falta el texto esperado', 'erwarteter Text fehlt', '缺少预期内容', '缺少預期內容'),
  redirects: L('too many redirects', 'demasiadas redirecciones', 'zu viele Weiterleitungen', '重定向过多', '重新導向過多'),
  invalid: L('not an address', 'no es una dirección', 'keine Adresse', '地址无效', '位址無效'),
};

/** Why a check failed, a few words. */
export function failureText(f: Failure, lang: string): string {
  switch (f.kind) {
    case 'cert':
      return say(CERT_PROBLEM[f.problem], lang);
    case 'status':
      return `HTTP ${f.status}`;
    case 'tls':
      return say(L('TLS handshake failed', 'falla el TLS', 'TLS-Handshake fehlgeschlagen', 'TLS 握手失败', 'TLS 交握失敗'), lang);
    case 'monitor':
      return f.message ?? say(L('reported down', 'caído según el monitor', 'laut Monitor ausgefallen', '监控报告宕机', '監控回報停擺'), lang);
    case 'other':
      return f.message;
    default:
      return say(FAILURE[f.kind], lang);
  }
}

/** Whole days from now to a certificate's end: negative once it has expired. */
export const daysLeft = (notAfter: number, now: number) => Math.floor((notAfter - now) / 86_400_000);

/** "cert 12 d" / "cert expired", short, for a row. */
const CERT_DAYS: Record<string, (n: number) => string> = {
  en: (n) => `cert ${n} d`,
  es: (n) => `cert. ${n} d`,
  de: (n) => `Zert. ${n} T`,
  'zh-Hans': (n) => `证书 ${n} 天`,
  'zh-Hant': (n) => `憑證 ${n} 天`,
};
export function certShort(days: number, lang: string): string {
  if (days < 0) return say(L('cert expired', 'cert. caducado', 'Zert. abgelaufen', '证书已过期', '憑證已過期'), lang);
  return (CERT_DAYS[lang] ?? CERT_DAYS.en!)(days);
}

/** "Certificate: 12 days left" / "expired", long, for one service. */
export function certLong(days: number, lang: string): string {
  if (days < 0) return say(L('Certificate expired', 'Certificado caducado', 'Zertifikat abgelaufen', '证书已过期', '憑證已過期'), lang);
  const n = String(days);
  return say(
    L(
      days === 1 ? 'Certificate: 1 day left' : `Certificate: ${n} days left`,
      days === 1 ? 'Certificado: queda 1 día' : `Certificado: quedan ${n} días`,
      days === 1 ? 'Zertifikat: noch 1 Tag' : `Zertifikat: noch ${n} Tage`,
      `证书：剩余 ${n} 天`,
      `憑證：剩餘 ${n} 天`,
    ),
    lang,
  );
}

/** "Up 23 d", in each language's words for a service that has been running so long. */
export const UP_FOR: Record<string, (d: string) => string> = {
  en: (d) => `Up ${d}`,
  es: (d) => `Activo ${d}`,
  de: (d) => `läuft seit ${d}`,
  'zh-Hans': (d) => `已运行 ${d}`,
  'zh-Hant': (d) => `已運行 ${d}`,
};
export const upFor = (lang: string, d: string) => (UP_FOR[lang] ?? UP_FOR.en!)(d);

export const NOT_SET_UP = L(
  'Add the addresses to check in Settings → Data sources → Uptime',
  'Añade las direcciones que comprobar en Ajustes → Fuentes de datos → Disponibilidad',
  'Zu prüfende Adressen unter Einstellungen → Datenquellen → Erreichbarkeit eintragen',
  '请在“设置 → 数据源 → 在线状态”中添加要检查的地址',
  '請在「設定 → 資料來源 → 上線狀態」中加入要檢查的位址',
);
export const WAITING = L('Checking…', 'Comprobando…', 'Wird geprüft…', '检查中…', '檢查中…');
