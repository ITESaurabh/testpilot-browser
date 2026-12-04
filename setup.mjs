import { createInterface } from 'node:readline';
import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, relative } from 'node:path';
import { homedir } from 'node:os';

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
const APPS = ['claude-code', 'claude-desktop', 'cursor', 'vscode'];
const appsAnswer = await ask(
  'Register the MCP server with (numbers, comma-separated, 0 for none)\n  1 Claude Code, 2 Claude Desktop, 3 Cursor, 4 VS Code\n',
  old.apps ? old.apps.map((a) => APPS.indexOf(a) + 1).join(',') || '0' : '1',
);
const apps = [...new Set(appsAnswer.split(/[\s,]+/).map(Number).filter((n) => n >= 1 && n <= 4))].map((n) => APPS[n - 1]);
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

writeFileSync(configPath, JSON.stringify({ port, headless, extension, chrome, apps }, null, 2) + '\n');
console.log('\nWrote config.json.');

const win = process.platform === 'win32';
// Absolute node path because GUI apps like Claude Desktop often start without the shell's PATH.
const server = { command: process.execPath, args: [join(kit, 'mcp.mjs')] };
const appConfig = win
  ? process.env.APPDATA
  : process.platform === 'darwin'
    ? join(homedir(), 'Library', 'Application Support')
    : process.env.XDG_CONFIG_HOME || join(homedir(), '.config');

function register(file, key, entry) {
  let json = {};
  if (existsSync(file)) {
    try {
      json = JSON.parse(readFileSync(file, 'utf8').trim() || '{}');
    } catch {
      // Don't rewrite a file we can't parse (VS Code allows comments); the user's other servers live there.
      console.warn(`Skipped ${file}: not plain JSON. Add this under "${key}" by hand:\n"testpilot": ${JSON.stringify(entry, null, 2)}`);
      return;
    }
  }
  json[key] = { ...json[key], testpilot: entry };
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(json, null, 2) + '\n');
  console.log(`Registered in ${file}`);
}

for (const app of apps) {
  if (app === 'claude-code') {
    try {
      // Remove first so a re-run replaces the old entry instead of failing on the duplicate name.
      try { execSync('claude mcp remove testpilot --scope user', { stdio: 'ignore' }); } catch {}
      execSync(`claude mcp add --scope user testpilot -- "${server.command}" "${server.args[0]}"`, { stdio: 'inherit' });
    } catch {
      console.warn('Could not register with Claude Code. Is the claude command on your PATH?');
    }
  } else if (app === 'claude-desktop') register(join(appConfig, 'Claude', 'claude_desktop_config.json'), 'mcpServers', server);
  else if (app === 'cursor') register(join(homedir(), '.cursor', 'mcp.json'), 'mcpServers', server);
  else if (app === 'vscode') register(join(appConfig, 'Code', 'User', 'mcp.json'), 'servers', { type: 'stdio', ...server });
}

if (apps.length) console.log('Restart those apps to load the server. It starts the kit browser when an agent first connects.');
console.log(`Start the browser with ${win ? 'browser.cmd' : './browser'}.`);
