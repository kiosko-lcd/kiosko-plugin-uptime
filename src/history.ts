/**
 * What each check remembers between reads, and across restarts (a file per
 * profile in the plugin's `dataDir`): its last day of samples, its failures
 * in a row, and since when it is up or down. From that, its state: one
 * failure is `failing` (a blip, maybe), `downAfter` in a row are `down`; and
 * "up for 3 d" counts from the last real outage, not from a blip.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { ProbeResult } from './probe.ts';
import type { Limits, Sample, State } from './types.ts';

/** Samples older than this are let go. */
export const KEEP_MS = 24 * 3_600_000;
/** And never more than this many per check (a check every 10 s keeps its last 4 h). */
export const MAX_SAMPLES = 1440;
/** The sparkline's samples. */
export const RECENT = 60;
/** Written at least this often while nothing changes, so a restart loses little. */
export const SAVE_EVERY_MS = 5 * 60_000;

export interface Track {
  samples: Sample[];
  failures: number;
  /** When it came back from its last outage (or was first seen up). */
  upSince?: number;
  /** When the current run of failures began. */
  downSince?: number;
  /** It was `down` (confirmed), so the next success is a recovery. */
  wasDown?: boolean;
}

export type Book = Record<string, Track>;

/** The state a check is in after its latest result. */
export function stateOf(track: Track, limits: Limits): State {
  const last = track.samples.at(-1);
  if (!last) return 'unknown';
  if (!last.ok) return track.failures >= limits.downAfter ? 'down' : 'failing';
  return last.ms !== undefined && last.ms > limits.latencyAlertMs ? 'slow' : 'up';
}

/** A new result into a check's memory (a new object: the old one is left as it was). */
export function record(prev: Track | undefined, r: Pick<ProbeResult, 'ok' | 'ms'>, now: number, limits: Limits): Track {
  const track: Track = { samples: [...(prev?.samples ?? [])], failures: prev?.failures ?? 0, ...(prev?.upSince !== undefined ? { upSince: prev.upSince } : {}), ...(prev?.downSince !== undefined ? { downSince: prev.downSince } : {}), ...(prev?.wasDown ? { wasDown: true } : {}) };
  track.samples.push({ t: now, ok: r.ok, ...(r.ms !== undefined ? { ms: r.ms } : {}) });
  if (r.ok) {
    if (track.wasDown || track.upSince === undefined) track.upSince = now;
    track.failures = 0;
    delete track.downSince;
    delete track.wasDown;
  } else {
    track.failures += 1;
    if (track.failures === 1) track.downSince = now;
    if (track.failures >= limits.downAfter) track.wasDown = true;
  }
  // The last day, and never more than MAX_SAMPLES.
  const from = now - KEEP_MS;
  let i = 0;
  while (i < track.samples.length && track.samples[i]!.t < from) i++;
  track.samples = track.samples.slice(Math.max(i, track.samples.length - MAX_SAMPLES));
  return track;
}

/** Share of passed samples, 0–100, and the span they cover. */
export function uptimeOf(samples: readonly Sample[], now: number): { uptime?: number; uptimeSpanMs?: number } {
  if (!samples.length) return {};
  const ok = samples.filter((s) => s.ok).length;
  return { uptime: (100 * ok) / samples.length, uptimeSpanMs: Math.max(0, now - samples[0]!.t) };
}

/** What the widgets get of a check's memory. */
export function summaryOf(track: Track, now: number, limits: Limits) {
  const state = stateOf(track, limits);
  const since = state === 'down' || state === 'failing' ? track.downSince : track.upSince;
  return { state, failures: track.failures, ...(since !== undefined ? { since } : {}), recent: track.samples.slice(-RECENT), ...uptimeOf(track.samples, now) };
}

/** A profile's memory as it was saved; empty when there is none or it can't be read. */
export function loadBook(file: string): Book {
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as { version?: number; tracks?: Book };
    return raw?.version === 1 && raw.tracks && typeof raw.tracks === 'object' ? raw.tracks : {};
  } catch {
    return {};
  }
}

/** Saves it whole and at once: written beside, then renamed over the old one. */
export function saveBook(file: string, book: Book): void {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify({ version: 1, tracks: book }));
  renameSync(tmp, file);
}
