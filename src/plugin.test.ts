import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import plugin from './index.ts';
import { VERSION } from './version.ts';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string; kiosko: { id: string; languages: string[] } };

test('the plugin says what package.json says: its version, its id, its languages', () => {
  assert.equal(VERSION, pkg.version);
  assert.equal(plugin.version, pkg.version);
  assert.equal(plugin.id, pkg.kiosko.id);
  assert.deepEqual(plugin.languages, pkg.kiosko.languages);
});

test('what it may do: only the hosts and the CA file the user types', () => {
  assert.deepEqual(plugin.permissions, { network: ['user'], files: ['user'] });
  assert.deepEqual(plugin.widgets!.map((w) => w.id), ['list', 'service', 'summary']);
  assert.deepEqual(plugin.sources!.map((s) => s.id), ['services']);
});
