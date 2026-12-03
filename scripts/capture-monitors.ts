/**
 * Records what the Uptime Kuma and Gatus of scripts/e2e.sh answer (after
 * kuma-setup.ts and a minute of checks) into src/fixtures, for the tests.
 *
 *   node --conditions=source scripts/capture-monitors.ts
 */
import { writeFileSync } from 'node:fs';
const save = async (url: string, file: string) => {
  const body = await (await fetch(url)).json();
  writeFileSync(new URL(`../src/fixtures/${file}`, import.meta.url), `${JSON.stringify(body, null, 2)}\n`);
  console.log(file);
};
await save('http://127.0.0.1:18001/api/status-page/home', 'kuma/status-page.json');
await save('http://127.0.0.1:18001/api/status-page/heartbeat/home', 'kuma/heartbeat.json');
await save('http://127.0.0.1:18081/api/v1/endpoints/statuses?page=1', 'gatus/statuses.json');
