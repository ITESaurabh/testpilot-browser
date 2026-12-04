import { spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

const kit = fileURLToPath(new URL('.', import.meta.url));
const configPath = join(kit, 'config.json');
if (!existsSync(configPath)) {
  console.error('No config.json. Run setup first.');
  process.exit(1);
}
const config = JSON.parse(readFileSync(configPath, 'utf8'));

const { values } = parseArgs({
  options: { headless: { type: 'boolean' }, headed: { type: 'boolean' }, port: { type: 'string' } },
});
const port = Number(values.port ?? config.port);
const headless = values.headed ? false : (values.headless ?? config.headless);
const url = `http://127.0.0.1:${port}`;

const version = () => fetch(`${url}/json/version`).then((r) => r.json(), () => null);
// The launcher records the WebSocket URL (unique per launch) of the Chrome it starts, and only that instance counts
// as the kit's. Other tools start Chrome on debugging ports too; reusing one would hand agents the wrong browser.
// Chrome's own DevToolsActivePort file would do this, but Chrome writes it only for --remote-debugging-port=0.
const endpointFile = join(kit, 'profile', 'testpilot-endpoint');
const isKit = (v) => existsSync(endpointFile) && readFileSync(endpointFile, 'utf8').trim() === v.webSocketDebuggerUrl;

const running = await version();
if (running) {
  if (!isKit(running)) {
    console.error(`Port ${port} is held by ${running.Browser}, which is not the kit's browser. Close it or pass --port.`);
    process.exit(1);
  }
  console.log(`Reusing ${running.Browser} on ${url}`);
  process.exit(0);
}

const args = [
  `--remote-debugging-port=${port}`,
  `--user-data-dir=${join(kit, 'profile')}`,
  '--no-first-run',
  '--no-default-browser-check',
];
if (headless) args.push('--headless=new');
const ext = join(kit, 'extension');
if (config.extension && existsSync(join(ext, 'manifest.json'))) args.push(`--load-extension=${ext}`);

spawn(join(kit, config.chrome), args, { detached: true, stdio: 'ignore' }).unref();

for (let i = 0; i < 50; i++) {
  await new Promise((r) => setTimeout(r, 200));
  const v = await version();
  if (v) {
    // The port was free just before the spawn, so the browser that answers now is the one we started.
    writeFileSync(endpointFile, v.webSocketDebuggerUrl);
    console.log(`Started ${v.Browser} on ${url}${headless ? ' (headless)' : ''}`);
    process.exit(0);
  }
}
console.error(`The kit browser did not open port ${port} within 10 seconds. If it is already running on another port, close it first.`);
process.exit(1);
