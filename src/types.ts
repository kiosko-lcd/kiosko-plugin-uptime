/** What the `uptime/services` source gives the widgets and the alerts. */

/** How a check is made: by this machine (`http`, `tcp`, `tls`), or read from a monitor that already makes it. */
export type Kind = 'http' | 'tcp' | 'tls' | 'kuma' | 'gatus';

/**
 * - `up`: it answered as it should.
 * - `slow`: it answered, slower than `latencyAlertMs`.
 * - `failing`: it failed, but fewer times in a row than `downAfter` (a blip, maybe).
 * - `down`: it failed `downAfter` times in a row (or the monitor says so).
 * - `paused`: the monitor isn't checking it (maintenance, paused).
 * - `unknown`: not checked yet.
 */
export type State = 'up' | 'slow' | 'failing' | 'down' | 'paused' | 'unknown';

/** What is wrong with a certificate, besides its date: what a browser would refuse it for. */
export type CertProblem = 'expired' | 'not-yet-valid' | 'hostname' | 'self-signed' | 'untrusted' | 'chain-expired' | 'other';

export interface Cert {
  /** Its last valid moment, epoch ms. */
  notAfter: number;
  notBefore?: number;
  /** Who signed it: the issuer's organisation or common name. */
  issuer: string;
  /** Whom it is for (its common name). */
  subject: string;
  problem?: CertProblem;
  /** The TLS library's own words for the problem (CERT_HAS_EXPIRED…), for the detail line. */
  reason?: string;
}

/** One check's result, as a sample of its history: when, whether it passed and how long it took. */
export interface Sample {
  t: number;
  ok: boolean;
  ms?: number;
}

/** Why a check failed, in few words the widgets translate. */
export type Failure =
  | { kind: 'timeout' }
  | { kind: 'refused' }
  | { kind: 'dns' }
  | { kind: 'unreachable' }
  | { kind: 'reset' }
  | { kind: 'tls'; code?: string }
  | { kind: 'cert'; problem: CertProblem }
  | { kind: 'status'; status: number }
  | { kind: 'text' }
  | { kind: 'redirects' }
  | { kind: 'invalid' }
  | { kind: 'monitor'; message?: string }
  | { kind: 'other'; message: string };

export interface Service {
  /** Stable while the check is the same (its kind and address, or the monitor's id). */
  id: string;
  name: string;
  kind: Kind;
  /** What is checked, as shown: `example.com`, `db.lan:5432`. */
  target: string;
  /** A monitor's group (Uptime Kuma's, Gatus'), if it has one. */
  group?: string;
  state: State;
  /** When it entered this state, as far as the history knows. */
  since?: number;
  /** The last check's time to answer, ms. */
  ms?: number;
  /** The HTTP status it answered with. */
  status?: number;
  failure?: Failure;
  /** Failures in a row (0 while it passes). */
  failures: number;
  cert?: Cert;
  /** The last samples, oldest first, for the sparkline (a bounded few). */
  recent: Sample[];
  /** Share of passed checks over `uptimeSpanMs`, 0–100. */
  uptime?: number;
  uptimeSpanMs?: number;
  checkedAt?: number;
}

/** A problem reading the profile as a whole: a monitor that doesn't answer, nothing set up. */
export interface SourceProblem {
  kind: 'unconfigured' | 'monitor';
  monitor?: 'kuma' | 'gatus';
  message?: string;
}

export interface UptimeData {
  /** Some service is down: for a context page (`showWhen` · `uptime/services` · `anyDown`). */
  anyDown: boolean;
  /** How many are down. */
  down: number;
  services: Service[];
  readAt: number;
  /** The thresholds the source used, so widgets colour as it decided. */
  limits: Limits;
  problems: SourceProblem[];
  demo?: boolean;
}

export interface Limits {
  latencyWarnMs: number;
  latencyAlertMs: number;
  certWarnDays: number;
  certAlertDays: number;
  downAfter: number;
}
