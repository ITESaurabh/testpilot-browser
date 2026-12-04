import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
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

const running = await version();
if (running) {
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
    console.log(`Started ${v.Browser} on ${url}${headless ? ' (headless)' : ''}`);
    process.exit(0);
  }
}
console.error(`Chrome did not open port ${port} within 10 seconds.`);
process.exit(1);
