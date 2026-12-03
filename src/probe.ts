/**
 * The checks this machine makes, with Node's own `http`, `https`, `net` and
 * `tls` (no dependency): one fresh connection each time, so the time it takes
 * is a visitor's, and the certificate is read from that same handshake.
 *
 * Certificates are always accepted for the connection and judged after it:
 * the chain (expired, self-signed, unknown issuer), the name, the dates. A
 * problem makes the check fail, unless the user said to accept any
 * certificate for it (a lab's self-signed one): then it is shown, not failed.
 */
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP, connect as netConnect } from 'node:net';
import { checkServerIdentity, connect as tlsConnect, rootCertificates, type PeerCertificate, type TLSSocket } from 'node:tls';
import { statusMatcher, type Target } from './targets.ts';
import type { Cert, CertProblem, Failure } from './types.ts';
import { AGENT } from './version.ts';

export interface ProbeOptions {
  /** Text the page must contain (HTTP only). */
  expect?: string;
  /** Statuses that count as up (HTTP only): `200-399` by default. */
  statuses?: string;
  /** Accept any certificate: show its problems, don't fail on them. */
  ignoreCertificate?: boolean;
  /** Extra trusted CAs, PEM (a lab's own CA), besides the system's. */
  ca?: string;
  /** Give up after this long. */
  timeoutMs: number;
  signal?: AbortSignal;
  /** For the tests: when certificate dates are judged. */
  now?: number;
}

export interface ProbeResult {
  ok: boolean;
  /** Time to answer: to the response's headers, the TCP connection, or the TLS handshake. */
  ms?: number;
  status?: number;
  failure?: Failure;
  cert?: Cert;
}

/** Redirects followed at most, as a browser would give up. */
export const MAX_REDIRECTS = 5;
/** Read at most this much of a page when looking for its expected text. */
const MAX_BODY = 1024 * 1024;

const elapsed = (from: bigint) => Number((process.hrtime.bigint() - from) / 1_000_000n);

/** A system error, in the few kinds the widgets tell apart. */
export function failureOf(err: unknown): Failure {
  const e = err as { code?: string; name?: string; message?: string };
  const code = e?.code ?? '';
  if (e?.name === 'AbortError' || e?.name === 'TimeoutError' || code === 'ETIMEDOUT' || code === 'ABORT_ERR') return { kind: 'timeout' };
  if (code === 'ECONNREFUSED') return { kind: 'refused' };
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN' || code === 'EAI_NODATA' || code === 'EAI_NONAME') return { kind: 'dns' };
  if (code === 'EHOSTUNREACH' || code === 'ENETUNREACH' || code === 'EHOSTDOWN' || code === 'ENETDOWN') return { kind: 'unreachable' };
  if (code === 'ECONNRESET' || code === 'EPIPE' || code === 'ECONNABORTED') return { kind: 'reset' };
  if (/^ERR_SSL_|^ERR_TLS_|^EPROTO$/.test(code)) return { kind: 'tls', code };
  return { kind: 'other', message: String(e?.message ?? err).slice(0, 120) };
}

/** What a chain error means for a person. */
function problemOf(code: string, leaf: PeerCertificate, now: number): CertProblem {
  if (code === 'CERT_HAS_EXPIRED') return Date.parse(leaf.valid_to) < now ? 'expired' : 'chain-expired';
  if (code === 'CERT_NOT_YET_VALID') return 'not-yet-valid';
  if (code === 'DEPTH_ZERO_SELF_SIGNED_CERT') return 'self-signed';
  if (code === 'ERR_TLS_CERT_ALTNAME_INVALID') return 'hostname';
  if (/SELF_SIGNED_CERT_IN_CHAIN|UNABLE_TO_VERIFY_LEAF_SIGNATURE|UNABLE_TO_GET_ISSUER_CERT|UNABLE_TO_GET_ISSUER_CERT_LOCALLY|CERT_UNTRUSTED/.test(code)) return 'untrusted';
  return 'other';
}

const nameOf = (x: Record<string, string | string[] | undefined> | undefined) => {
  const pick = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  return pick(x?.O) ?? pick(x?.CN) ?? '';
};

/** The certificate of a TLS connection, and what is wrong with it: the chain, the name, the dates. */
export function certOf(socket: TLSSocket, host: string, now = Date.now()): Cert | undefined {
  const leaf = socket.getPeerCertificate(false);
  if (!leaf || !leaf.valid_to) return undefined;
  const cert: Cert = {
    notAfter: Date.parse(leaf.valid_to),
    notBefore: Date.parse(leaf.valid_from),
    issuer: nameOf(leaf.issuer as never),
    subject: nameOf({ CN: (leaf.subject as { CN?: string } | undefined)?.CN }),
  };
  // The chain first (what a browser says first), then the name, then the dates against our clock.
  if (!socket.authorized) {
    const code = String(socket.authorizationError ?? '');
    cert.problem = problemOf(code, leaf, now);
    cert.reason = code;
  } else {
    const wrong = checkServerIdentity(host, leaf);
    if (wrong) {
      cert.problem = 'hostname';
      cert.reason = (wrong as NodeJS.ErrnoException).code ?? 'ERR_TLS_CERT_ALTNAME_INVALID';
    } else if (cert.notAfter < now) cert.problem = 'expired';
    else if (cert.notBefore && cert.notBefore > now) cert.problem = 'not-yet-valid';
  }
  return cert;
}

/** TLS options for a connection to `host`: the name it is asked for (not for IP addresses), the CAs, judged later. */
function tlsOptions(host: string, ca?: string) {
  return {
    rejectUnauthorized: false,
    ...(isIP(host) ? {} : { servername: host }),
    ...(ca ? { ca: [...rootCertificates, ca] } : {}),
  };
}

/** One HTTP(S) request, its response's headers, and the connection's certificate. */
function once(url: URL, o: ProbeOptions, signal: AbortSignal): Promise<{ res: IncomingMessage; ms: number; cert?: Cert; started: bigint }> {
  return new Promise((resolve, reject) => {
    const secure = url.protocol === 'https:';
    const started = process.hrtime.bigint();
    let cert: Cert | undefined;
    const req = (secure ? httpsRequest : httpRequest)(
      url,
      {
        method: 'GET',
        agent: false,
        signal,
        headers: { 'user-agent': AGENT, accept: '*/*', 'cache-control': 'no-cache' },
        ...(secure ? tlsOptions(url.hostname.replace(/^\[(.*)\]$/, '$1'), o.ca) : {}),
      },
      (res) => resolve({ res, ms: elapsed(started), ...(cert ? { cert } : {}), started }),
    );
    if (secure)
      req.on('socket', (s) => {
        (s as TLSSocket).once('secureConnect', () => {
          cert = certOf(s as TLSSocket, url.hostname.replace(/^\[(.*)\]$/, '$1'), o.now);
        });
      });
    req.on('error', reject);
    req.end();
  });
}

/** Whether `text` is in the page, reading at most `MAX_BODY` of it. */
function contains(res: IncomingMessage, text: string): Promise<boolean> {
  return new Promise((resolve, reject) => {
    let body = '';
    res.setEncoding('utf8');
    res.on('data', (chunk: string) => {
      body += chunk;
      if (body.includes(text)) {
        res.destroy();
        resolve(true);
      } else if (body.length > MAX_BODY) {
        res.destroy();
        resolve(false);
      }
    });
    res.on('end', () => resolve(body.includes(text)));
    res.on('error', reject);
    res.on('close', () => resolve(body.includes(text)));
  });
}

async function probeHttp(t: Extract<Target, { kind: 'http' }>, o: ProbeOptions, signal: AbortSignal): Promise<ProbeResult> {
  const okStatus = statusMatcher(o.statuses);
  let url = t.url;
  let cert: Cert | undefined;
  let total = 0;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const { res, ms, cert: c } = await once(url, o, signal);
    total += ms;
    // The certificate shown is the address the user typed; every hop's must be good, as for a browser.
    if (hop === 0) cert = c;
    if (c?.problem && !o.ignoreCertificate) {
      res.destroy();
      return { ok: false, ms: total, failure: { kind: 'cert', problem: c.problem }, cert: c };
    }
    const status = res.statusCode ?? 0;
    const location = res.headers.location;
    // Redirects are followed, as a browser does; the statuses the user counts as up are the last answer's.
    if (status >= 300 && status < 400 && location) {
      res.resume();
      url = new URL(location, url);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return { ok: false, ms: total, status, failure: { kind: 'redirects' }, ...(cert ? { cert } : {}) };
      continue;
    }
    if (!okStatus(status)) {
      res.resume();
      return { ok: false, ms: total, status, failure: { kind: 'status', status }, ...(cert ? { cert } : {}) };
    }
    if (o.expect && !(await contains(res, o.expect))) return { ok: false, ms: total, status, failure: { kind: 'text' }, ...(cert ? { cert } : {}) };
    res.resume();
    return { ok: true, ms: total, status, ...(cert ? { cert } : {}) };
  }
  return { ok: false, ms: total, failure: { kind: 'redirects' }, ...(cert ? { cert } : {}) };
}

function probeTcp(t: { host: string; port: number }, signal: AbortSignal): Promise<ProbeResult> {
  return new Promise((resolve) => {
    const started = process.hrtime.bigint();
    const socket = netConnect({ host: t.host, port: t.port });
    const done = (r: ProbeResult) => {
      signal.removeEventListener('abort', abort);
      socket.destroy();
      resolve(r);
    };
    const abort = () => done({ ok: false, failure: { kind: 'timeout' } });
    if (signal.aborted) return abort();
    signal.addEventListener('abort', abort, { once: true });
    socket.once('connect', () => done({ ok: true, ms: elapsed(started) }));
    socket.once('error', (err) => done({ ok: false, failure: failureOf(err) }));
  });
}

function probeTls(t: { host: string; port: number }, o: ProbeOptions, signal: AbortSignal): Promise<ProbeResult> {
  return new Promise((resolve) => {
    const started = process.hrtime.bigint();
    const socket = tlsConnect({ host: t.host, port: t.port, ...tlsOptions(t.host, o.ca) });
    const done = (r: ProbeResult) => {
      signal.removeEventListener('abort', abort);
      socket.destroy();
      resolve(r);
    };
    const abort = () => done({ ok: false, failure: { kind: 'timeout' } });
    if (signal.aborted) return abort();
    signal.addEventListener('abort', abort, { once: true });
    socket.once('secureConnect', () => {
      const ms = elapsed(started);
      const cert = certOf(socket, t.host, o.now);
      if (!cert) return done({ ok: false, ms, failure: { kind: 'tls' } });
      if (cert.problem && !o.ignoreCertificate) return done({ ok: false, ms, failure: { kind: 'cert', problem: cert.problem }, cert });
      done({ ok: true, ms, cert });
    });
    socket.once('error', (err) => done({ ok: false, failure: failureOf(err) }));
  });
}

/** Makes one check, never throwing: what failed is in the result. */
export async function probe(t: Target, o: ProbeOptions): Promise<ProbeResult> {
  const signal = o.signal ? AbortSignal.any([o.signal, AbortSignal.timeout(o.timeoutMs)]) : AbortSignal.timeout(o.timeoutMs);
  try {
    if (t.kind === 'http') return await probeHttp(t, o, signal);
    if (t.kind === 'tcp') return await probeTcp(t, signal);
    return await probeTls(t, o, signal);
  } catch (err) {
    return { ok: false, failure: signal.aborted ? { kind: 'timeout' } : failureOf(err) };
  }
}
