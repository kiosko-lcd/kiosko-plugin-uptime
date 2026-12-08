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

test('what it may do: the hosts and the CA file the user types, and the providers’ status pages', () => {
  assert.deepEqual(plugin.permissions, {
    network: ['user', 'www.githubstatus.com', 'status.claude.com', 'www.cloudflarestatus.com', 'status.npmjs.org', 'api.status.io', 'status.openai.com', 'status.cloud.google.com', 'slack-status.com', 'bitbucket.status.atlassian.com', 'status.digitalocean.com', 'discordstatus.com', 'www.dockerstatus.com', 'status.dropbox.com', 'status.figma.com', 'linearstatus.com', 'www.netlifystatus.com', 'status.python.org', 'www.vercel-status.com', 'www.zoomstatus.com'],
    files: ['user'],
  });
  assert.deepEqual(plugin.widgets!.map((w) => w.id), ['list', 'service', 'summary', 'providers']);
  assert.deepEqual(plugin.sources!.map((s) => s.id), ['services', 'providers']);
});

test('one version in package.json, the plugin and its manifest', () => {
  const manifest = JSON.parse(readFileSync(new URL('../kiosko-manifest.json', import.meta.url), 'utf8')) as { version: string };
  assert.equal(manifest.version, VERSION);
});
