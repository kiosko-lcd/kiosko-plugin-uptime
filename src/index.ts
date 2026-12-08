/**
 * Your services on the panel: websites, APIs and anything on a port, checked
 * from this machine (HTTP with its certificate, TCP, TLS alone) or read from
 * an Uptime Kuma status page or Gatus. Quiet while all is well; a service
 * down, or a certificate near its end, takes its tile and the screen.
 */
import { definePlugin } from '@kiosko/sdk';
import { L, LANGUAGES } from './i18n.ts';
import { list } from './list.ts';
import { PROVIDER_HOSTS } from './providers.ts';
import { providersSource } from './providers-source.ts';
import { providersWidget } from './providers-widget.ts';
import { service } from './service.ts';
import { servicesSource } from './source.ts';
import { summary } from './summary.ts';
import { VERSION } from './version.ts';

export { list } from './list.ts';
export { providersSource } from './providers-source.ts';
export { providersWidget } from './providers-widget.ts';
export { service } from './service.ts';
export { servicesSource } from './source.ts';
export { summary } from './summary.ts';

export default definePlugin({
  id: 'uptime',
  name: L('Your services', 'Tus servicios', 'Deine Dienste', '你的服务', '你的服務'),
  version: VERSION,
  description: L(
    'Your websites and services on the panel: up or down and since when, the time to answer, the day’s uptime and how long each certificate has left. Checked from this machine (HTTP, TCP, TLS), or read from an Uptime Kuma status page or Gatus. And the providers you depend on (GitHub, Claude, Cloudflare, npm…), from their public status pages. Quiet while all is well; a service down or a certificate near its end takes the screen.',
    'Tus webs y servicios en el panel: si funcionan o están caídos y desde cuándo, cuánto tardan en responder, la disponibilidad del día y cuánto le queda a cada certificado. Comprobados desde este equipo (HTTP, TCP, TLS), o leídos de una página de estado de Uptime Kuma o de Gatus. Y los proveedores de los que dependes (GitHub, Claude, Cloudflare, npm…), desde sus páginas de estado públicas. Callado mientras todo va bien; un servicio caído o un certificado a punto de caducar ocupan la pantalla.',
    'Deine Websites und Dienste auf dem Panel: erreichbar oder ausgefallen und seit wann, die Antwortzeit, die Verfügbarkeit des Tages und wie lange jedes Zertifikat noch gilt. Von diesem Rechner geprüft (HTTP, TCP, TLS) oder von einer Uptime-Kuma-Statusseite bzw. Gatus gelesen. Und die Anbieter, von denen du abhängst (GitHub, Claude, Cloudflare, npm…), aus ihren öffentlichen Statusseiten. Ruhig, solange alles läuft; ein ausgefallener Dienst oder ein bald ablaufendes Zertifikat übernimmt den Bildschirm.',
    '在副屏上查看你的网站和服务：是否正常、从何时开始、响应时间、当天在线率以及每个证书的剩余天数。从本机检查（HTTP、TCP、TLS），或读取 Uptime Kuma 状态页或 Gatus。还有你依赖的服务商（GitHub、Claude、Cloudflare、npm…），来自它们的公开状态页。一切正常时保持安静；服务宕机或证书即将到期时占据屏幕。',
    '在面板上查看你的網站和服務：是否正常、從何時開始、回應時間、當天上線率以及每個憑證的剩餘天數。從本機檢查（HTTP、TCP、TLS），或讀取 Uptime Kuma 狀態頁或 Gatus。還有你依賴的服務商（GitHub、Claude、Cloudflare、npm…），來自它們的公開狀態頁。一切正常時保持安靜；服務停擺或憑證即將到期時佔據螢幕。',
  ),
  author: 'Loksly',
  license: 'MIT',
  homepage: 'https://github.com/kiosko-lcd/kiosko-plugin-uptime#readme',
  repository: 'https://github.com/kiosko-lcd/kiosko-plugin-uptime',
  icon: 'activity',
  sdk: '^0.2.12',
  platforms: ['linux', 'darwin', 'win32'],
  languages: LANGUAGES,
  permissions: { network: ['user', ...PROVIDER_HOSTS], files: ['user'] },
  resources: { memoryMb: 30, cpu: 'low' },
  widgets: [list, service, summary, providersWidget],
  sources: [servicesSource, providersSource],
  templates: [
    {
      id: 'services',
      name: L('Services', 'Servicios', 'Dienste', '服务', '服務'),
      icon: 'activity',
      wide: [
        { x: 0, y: 0, w: 0.62, h: 1, widgets: ['list'] },
        { x: 0.62, y: 0, w: 0.38, h: 0.42, widgets: ['summary'], chrome: 'bare' },
        { x: 0.62, y: 0.42, w: 0.38, h: 0.58, widgets: ['service'] },
      ],
      square: [
        { x: 0, y: 0, w: 1, h: 0.3, widgets: ['summary'], chrome: 'bare' },
        { x: 0, y: 0.3, w: 1, h: 0.7, widgets: ['list'] },
      ],
    },
  ],
});
