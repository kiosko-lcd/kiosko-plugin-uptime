/**
 * Sets up the Uptime Kuma that scripts/e2e.sh starts, the way a person would in
 * its web pages: SQLite as its database, an admin, four monitors of the test
 * web server and a public status page `home` with them. Over Kuma's own
 * Socket.IO API, spoken by hand on Node's WebSocket (no dependency).
 *
 *   node --conditions=source scripts/e2e/kuma-setup.ts http://127.0.0.1:18001
 */
const base = process.argv[2] ?? 'http://127.0.0.1:18001';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// 1. The database (Kuma 2 asks first): SQLite, then it restarts by itself.
const info = (await (await fetch(`${base}/setup-database-info`)).json()) as { needSetup: boolean };
if (info.needSetup) {
  const r = await fetch(`${base}/setup-database`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ dbConfig: { type: 'sqlite' } }) });
  console.log('database:', r.status);
}
// Up again when its home page sends you to make an admin (or to the dashboard), not to the database.
for (let i = 0; i < 90; i++) {
  try {
    const r = await fetch(`${base}/`, { redirect: 'manual' });
    const to = r.headers.get('location') ?? '';
    if (r.status < 400 && !to.includes('setup-database')) break;
  } catch {
    /* restarting */
  }
  await sleep(1000);
}

// 2. Socket.IO over a WebSocket: "40" to connect, "42<id>[event, …args]" to call, "43<id>[answer]" back, "2"/"3" ping-pong.
const ws = new WebSocket(`${base.replace(/^http/, 'ws')}/socket.io/?EIO=4&transport=websocket`);
let next = 0;
const waiting = new Map<number, (v: unknown) => void>();
let connected: () => void;
const ready = new Promise<void>((r) => (connected = r));
ws.addEventListener('message', (e) => {
  const m = String(e.data);
  if (m === '2') return ws.send('3');
  if (m.startsWith('0')) return ws.send('40');
  // Ready once Kuma says what it wants of this socket: before that its handlers may not be listening yet.
  if (/^42\["(loginRequired|setup|autoLogin)"/.test(m)) return connected();
  const ack = /^43(\d+)(.*)$/s.exec(m);
  if (ack) {
    waiting.get(Number(ack[1]))?.((JSON.parse(ack[2]!) as unknown[])[0]);
    waiting.delete(Number(ack[1]));
  }
});
const call = (event: string, ...args: unknown[]) =>
  new Promise<any>((resolve, reject) => {
    const id = next++;
    waiting.set(id, resolve);
    ws.send(`42${id}${JSON.stringify([event, ...args])}`);
    setTimeout(() => reject(new Error(`${event}: no answer`)), 15_000);
  });
// Kuma may still be restarting after the database step: give it a while to say hello.
await Promise.race([ready, sleep(30_000).then(() => Promise.reject(new Error('Kuma did not answer on its WebSocket')))]);

const user = 'admin';
const pass = 'kiosko-e2e-1234';
console.log('setup:', await call('setup', user, pass));
console.log('login:', (await call('login', { username: user, password: pass, token: '' })).ok);

const monitor = (name: string, extra: Record<string, unknown>) => ({
  name,
  interval: 20,
  retryInterval: 20,
  maxretries: 1,
  resendInterval: 0,
  active: true,
  accepted_statuscodes: ['200-299'],
  notificationIDList: {},
  ignoreTls: false,
  upsideDown: false,
  expiryNotification: false,
  maxredirects: 10,
  method: 'GET',
  kafkaProducerSaslOptions: { mechanism: 'None' },
  conditions: [],
  ...extra,
});
const ids: number[] = [];
for (const [name, extra] of [
  ['Website', { type: 'http', url: 'http://web:8080/health' }],
  ['Maintenance page', { type: 'http', url: 'http://web:8080/down' }],
  ['TLS site', { type: 'http', url: 'https://web:8443/', ignoreTls: true }],
  ['Database port', { type: 'port', hostname: 'web', port: 5432 }],
] as const) {
  const r = await call('add', monitor(name, extra));
  console.log('monitor', name, r.ok ? r.monitorID : r.msg);
  if (r.ok) ids.push(r.monitorID);
}

console.log('status page:', (await call('addStatusPage', 'Home', 'home')).ok);
const saved = await call('saveStatusPage', 'home', { slug: 'home', title: 'Home', description: '', icon: '/icon.svg', theme: 'auto', published: true, showTags: false, domainNameList: [], footerText: '', showPoweredBy: false, showCertificateExpiry: false, analyticsType: null, analyticsId: null }, '/icon.svg', [
  { name: 'Services', monitorList: ids.map((id) => ({ id })) },
]);
console.log('saved:', saved.ok, saved.msg ?? '');
ws.close();
