import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { KEEP_MS, MAX_SAMPLES, loadBook, record, saveBook, stateOf, summaryOf, uptimeOf, type Track } from './history.ts';
import type { Limits } from './types.ts';

const LIMITS: Limits = { latencyWarnMs: 800, latencyAlertMs: 2000, certWarnDays: 21, certAlertDays: 7, downAfter: 2 };
const T0 = Date.parse('2026-12-02T10:00:00Z');
const MIN = 60_000;

/** A run of results, one a minute: `u` up, `x` failed, `s` slow. */
function run(pattern: string, start = T0, prev?: Track): Track {
  let t = prev;
  [...pattern].forEach((c, i) => {
    t = record(t, c === 'x' ? { ok: false } : { ok: true, ms: c === 's' ? 2500 : 80 }, start + i * MIN, LIMITS);
  });
  return t!;
}

test('one failure is a blip (failing); downAfter in a row are down; a success clears it', () => {
  assert.equal(stateOf(run('uux'), LIMITS), 'failing');
  assert.equal(stateOf(run('uuxx'), LIMITS), 'down');
  assert.equal(stateOf(run('uuxxu'), LIMITS), 'up');
  assert.equal(stateOf(run('uus'), LIMITS), 'slow');
  assert.equal(stateOf({ samples: [], failures: 0 }, LIMITS), 'unknown');
});

test('since: down from the first failure of the run; up from the last real outage, not from a blip', () => {
  const blip = summaryOf(run('uuuxuu'), T0 + 6 * MIN, LIMITS);
  assert.equal(blip.state, 'up');
  assert.equal(blip.since, T0, 'a blip does not restart "up for…"');
  const down = summaryOf(run('uuxxx'), T0 + 5 * MIN, LIMITS);
  assert.equal(down.state, 'down');
  assert.equal(down.since, T0 + 2 * MIN);
  assert.equal(down.failures, 3);
  const back = summaryOf(run('uuxxxu'), T0 + 6 * MIN, LIMITS);
  assert.equal(back.since, T0 + 5 * MIN, 'back up: counts from the recovery');
});

test('uptime is the share of passed checks over what is kept: a day, at most MAX_SAMPLES', () => {
  assert.deepEqual(uptimeOf(run('uuuxuuuuuu').samples, T0 + 10 * MIN), { uptime: 90, uptimeSpanMs: 10 * MIN });
  let t: Track | undefined;
  for (let i = 0; i < 2000; i++) t = record(t, { ok: true, ms: 50 }, T0 + i * 30_000, LIMITS);
  assert.equal(t!.samples.length, MAX_SAMPLES);
  for (let i = 0; i < 3; i++) t = record(t, { ok: true, ms: 50 }, T0 + KEEP_MS * 2 + i * MIN, LIMITS);
  assert.equal(t!.samples.length, 3, 'a day later, only the new ones');
});

test('saved whole and read back; a missing or broken file is an empty memory', () => {
  const dir = mkdtempSync(join(tmpdir(), 'uptime-'));
  try {
    const file = join(dir, 'sub', 'default.json');
    assert.deepEqual(loadBook(file), {});
    const book = { abc: run('uux') };
    saveBook(file, book);
    assert.deepEqual(loadBook(file), book);
    writeFileSync(file, '{ not json');
    assert.deepEqual(loadBook(file), {});
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
