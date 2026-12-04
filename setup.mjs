import { createInterface } from 'node:readline';
import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, relative } from 'node:path';

const kit = fileURLToPath(new URL('.', import.meta.url));
const configPath = join(kit, 'config.json');

if (Number(process.versions.node.split('.')[0]) < 20) {
  console.error(`Node 20+ is required, found ${process.version}.`);
  process.exit(1);
}

const old = existsSync(configPath) ? JSON.parse(readFileSync(configPath, 'utf8')) : {};
const rl = createInterface({ input: process.stdin });
// The iterator buffers lines, so piped answers aren't dropped the way rl.question drops them. EOF means defaults.
const lines = rl[Symbol.asyncIterator]();
const ask = async (q, def) => {
  process.stdout.write(`${q} [${def}]: `);
  const { value } = await lines.next();
  return value?.trim() || String(def);
};
const yes = (a) => /^y/i.test(a);

const port = Number(await ask('Debugging port', old.port ?? 9333));
const headless = (await ask('Default window: visible or headless', old.headless ? 'headless' : 'visible')).startsWith('h');
const extension = yes(await ask('Install the issue extension (y/n)', old.extension === false ? 'n' : 'y'));
rl.close();

if (!Number.isInteger(port) || port < 1024 || port > 65535) {
  console.error(`Port must be a number from 1024 to 65535, got "${port}".`);
  process.exit(1);
}

console.log('\nDownloading Chrome for Testing (stable) into chrome/ ...');
// Prints "chrome@<build> <executable path>" as its last line; an up-to-date install is a no-op.
const out = execSync(`npx -y @puppeteer/browsers@latest install chrome@stable --path "${join(kit, 'chrome')}"`, {
  encoding: 'utf8',
  stdio: ['ignore', 'pipe', 'inherit'],
});
const [build, ...exe] = out.trim().split('\n').pop().split(' ');
const chrome = relative(kit, exe.join(' '));
console.log(`Installed ${build}`);

const downloads = join(kit, 'downloads');
mkdirSync(join(downloads, 'issues'), { recursive: true });

// Chrome rewrites Preferences on exit, so this edit is lost if the kit browser is open right now.
const running = await fetch(`http://127.0.0.1:${port}/json/version`).then(() => true, () => false);
if (running) console.warn(`A browser is listening on port ${port}. Close it and re-run setup, or the download folder setting may not stick.`);
const prefsDir = join(kit, 'profile', 'Default');
const prefsPath = join(prefsDir, 'Preferences');
mkdirSync(prefsDir, { recursive: true });
const prefs = existsSync(prefsPath) ? JSON.parse(readFileSync(prefsPath, 'utf8')) : {};
prefs.download = { ...prefs.download, default_directory: downloads, prompt_for_download: false, directory_upgrade: true };
writeFileSync(prefsPath, JSON.stringify(prefs));

writeFileSync(configPath, JSON.stringify({ port, headless, extension, chrome }, null, 2) + '\n');
console.log(`\nWrote config.json. Start the browser with ${process.platform === 'win32' ? 'browser.cmd' : './browser'}.`);
