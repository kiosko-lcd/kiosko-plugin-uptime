// The probe against real servers on this machine: HTTPS with each test
// certificate (src/fixtures/tls), plain HTTP that answers badly in every way,
// TCP and TLS alone. Real sockets and handshakes, on 127.0.0.1.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer as createHttp, type Server } from 'node:http';
import { createServer as createHttps } from 'node:https';
import { createServer as createNet, type AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { createServer as createTls } from 'node:tls';
import { probe } from './probe.ts';
import { parseTarget, type Target } from './targets.ts';

const fx = (f: string) => readFileSync(new URL(`./fixtures/tls/${f}`, import.meta.url), 'utf8');
const CA = fx('ca.pem');
const servers: { close(): void }[] = [];
const listen = (s: Server | ReturnType<typeof createNet>) => new Promise<number>((r) => s.listen(0, '127.0.0.1', () => r((s.address() as AddressInfo).port)));
const target = (t: string) => parseTarget(t) as Target;

const ports: Record<string, number> = {};
before(async () => {
  for (const [name, certFile] of [
    ['good', 'good.pem'],
    ['expired', 'expired.pem'],
    ['soon', 'soon.pem'],
    ['wronghost', 'wronghost.pem'],
    ['chained', 'chained-fullchain.pem'],
    ['self', 'self.pem'],
  ] as const) {
    const key = fx(`${certFile.split(/[-.]/)[0]}.key`);
    const s = createHttps({ key, cert: fx(certFile) }, (_req, res) => res.end('ok'));
    servers.push(s);
    ports[name] = await listen(s);
  }
  const plain = createHttp((req, res) => {
    if (req.url === '/down') return void res.writeHead(503).end('maintenance');
    if (req.url === '/moved') return void res.writeHead(302, { location: '/health' }).end();
    if (req.url === '/loop') return void res.writeHead(302, { location: '/loop' }).end();
    if (req.url === '/slow') return void setTimeout(() => res.end('late'), 600);
    if (req.url === '/health') return void res.end('{"status":"healthy","db":"ok"}');
    res.end('hello');
  });
  servers.push(plain);
  ports.plain = await listen(plain);
  const tcp = createNet((s) => s.end());
  servers.push(tcp);
  ports.tcp = await listen(tcp);
  // A port that was free a moment ago: nothing listens there.
  const gone = createNet();
  ports.closed = await listen(gone);
  gone.close();
  const tls = createTls({ key: fx('good.key'), cert: fx('good.pem') }, (s) => s.end());
  servers.push(tls);
  ports.tls = await listen(tls);
  const tlsOld = createTls({ key: fx('expired.key'), cert: fx('expired.pem') }, (s) => s.end());
  servers.push(tlsOld);
  ports.tlsOld = await listen(tlsOld);
});
after(() => {
  for (const s of servers) s.close();
});

const NOW = Date.parse('2026-12-25T12:00:00Z');
const o = { timeoutMs: 3000, ca: CA, now: NOW };

test('https: a good certificate from a CA the user trusts is up, with its issuer and its end', async () => {
  const r = await probe(target(`https://127.0.0.1:${ports.good}/`), o);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.status, 200);
  assert.equal(r.cert?.issuer, 'Kiosko tests');
  assert.equal(r.cert?.subject, 'localhost');
  assert.equal(r.cert?.notAfter, Date.parse('2046-01-01T00:00:00Z'));
  assert.equal(r.cert?.problem, undefined);
  assert.ok(typeof r.ms === 'number' && r.ms >= 0);
});

test('https: an issuer nobody trusts fails, unless the user accepts any certificate for it (then it is shown)', async () => {
  const strict = await probe(target(`https://127.0.0.1:${ports.good}/`), { timeoutMs: 3000, now: NOW });
  assert.equal(strict.ok, false);
  assert.deepEqual(strict.failure, { kind: 'cert', problem: 'untrusted' });
  const lax = await probe(target(`https://127.0.0.1:${ports.good}/`), { timeoutMs: 3000, now: NOW, ignoreCertificate: true });
  assert.equal(lax.ok, true);
  assert.equal(lax.cert?.problem, 'untrusted');
});

test('https: expired, for another name, self-signed, and in date but under an expired intermediate', async () => {
  const problem = async (name: string) => (await probe(target(`https://127.0.0.1:${ports[name]}/`), o)).failure;
  assert.deepEqual(await problem('expired'), { kind: 'cert', problem: 'expired' });
  assert.deepEqual(await problem('wronghost'), { kind: 'cert', problem: 'hostname' });
  assert.deepEqual(await problem('self'), { kind: 'cert', problem: 'self-signed' });
  assert.deepEqual(await problem('chained'), { kind: 'cert', problem: 'chain-expired' });
});

test('https: a certificate a week from its end is still up; the widgets count the days', async () => {
  const r = await probe(target(`https://127.0.0.1:${ports.soon}/`), o);
  assert.equal(r.ok, true);
  assert.equal(r.cert?.notAfter, Date.parse('2027-01-01T00:00:00Z'));
});

test('http: a bad status, a redirect followed, a redirect loop, the text that must be there', async () => {
  const at = (path: string) => target(`http://127.0.0.1:${ports.plain}${path}`);
  assert.deepEqual((await probe(at('/down'), o)).failure, { kind: 'status', status: 503 });
  assert.equal((await probe(at('/down'), { ...o, statuses: '200-399, 503' })).ok, true, 'the user may count 503 as up');
  const moved = await probe(at('/moved'), o);
  assert.equal(moved.ok, true);
  assert.equal(moved.status, 200);
  assert.deepEqual((await probe(at('/loop'), o)).failure, { kind: 'redirects' });
  assert.equal((await probe(at('/health'), { ...o, expect: '"healthy"' })).ok, true);
  assert.deepEqual((await probe(at('/health'), { ...o, expect: 'unicorn' })).failure, { kind: 'text' });
});

test('http: too slow is a timeout, never an exception', async () => {
  const r = await probe(target(`http://127.0.0.1:${ports.plain}/slow`), { ...o, timeoutMs: 200 });
  assert.deepEqual(r.failure, { kind: 'timeout' });
  const aborted = new AbortController();
  aborted.abort();
  assert.deepEqual((await probe(target(`http://127.0.0.1:${ports.plain}/`), { ...o, signal: aborted.signal })).failure, { kind: 'timeout' });
});

test('tcp: a port that answers, and one nobody listens on', async () => {
  const up = await probe(target(`127.0.0.1:${ports.tcp}`), o);
  assert.equal(up.ok, true);
  assert.ok(typeof up.ms === 'number');
  assert.deepEqual((await probe(target(`127.0.0.1:${ports.closed}`), o)).failure, { kind: 'refused' });
});

test('tls alone: the certificate of any TLS service, judged the same way', async () => {
  const good = await probe(target(`tls://127.0.0.1:${ports.tls}`), o);
  assert.equal(good.ok, true);
  assert.equal(good.cert?.issuer, 'Kiosko tests');
  assert.deepEqual((await probe(target(`tls://127.0.0.1:${ports.tlsOld}`), o)).failure, { kind: 'cert', problem: 'expired' });
});

test('a name that does not exist is a DNS failure', async () => {
  assert.deepEqual((await probe(target('https://no-such-host.invalid/'), o)).failure, { kind: 'dns' });
});
