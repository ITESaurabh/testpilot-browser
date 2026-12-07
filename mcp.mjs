// Relays MCP messages between the client and chrome-devtools-mcp, and makes sure every tool call runs against the
// kit browser: started on first use (not when the client starts the server), and only the instance the launcher
// recorded, never some other Chrome that happens to hold the port.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

const kit = fileURLToPath(new URL('.', import.meta.url));
const config = JSON.parse(readFileSync(join(kit, 'config.json'), 'utf8'));
const endpointFile = join(kit, 'profile', 'testpilot-endpoint');
const savedEndpoint = () => (existsSync(endpointFile) ? readFileSync(endpointFile, 'utf8').trim() : '');
const send = (msg) => process.stdout.write(JSON.stringify(msg) + '\n');

// The kit browser is shared with the user, so tabs agents leave open pile up in their window.
const tabRule =
  'The Testpilot browser is shared with the user. When you are done with a page you opened, close it with close_page, ' +
  'unless you will come back to it later in this task. Never close pages you did not open.';

let child, childEndpoint, initRequest, onReplayedInit;
// Chrome opens a blank tab at launch, and agents usually open their own with new_page, leaving the blank one behind.
let startupTab, newPageCall;
const devtools = (path) => fetch(`http://127.0.0.1:${config.port}${path}`).then((r) => r.json()).catch(() => null);

async function closeStartupTab() {
  const id = startupTab;
  startupTab = undefined;
  const tab = (await devtools('/json/list'))?.find((t) => t.id === id);
  // Someone navigated it, so it's in use.
  if (tab && ['chrome://newtab/', 'about:blank'].includes(tab.url)) await devtools(`/json/close/${id}`);
}

function startChild(endpoint) {
  const args = ['-y', 'chrome-devtools-mcp@latest', `--wsEndpoint=${endpoint}`, '--no-usage-statistics', '--no-performance-crux'];
  // Windows can't spawn npx (a .cmd file) without a shell.
  const c = process.platform === 'win32'
    ? spawn('cmd', ['/c', 'npx', ...args], { stdio: ['pipe', 'pipe', 'inherit'] })
    : spawn('npx', args, { stdio: ['pipe', 'pipe', 'inherit'] });
  c.on('exit', (code) => c === child && process.exit(code ?? 1));
  createInterface({ input: c.stdout }).on('line', (line) => {
    if (c !== child) return;
    const msg = JSON.parse(line);
    if (onReplayedInit && msg.id === 'testpilot-init') return onReplayedInit();
    if (msg.id === initRequest?.id && msg.result?.serverInfo) {
      msg.result.instructions = [msg.result.instructions, tabRule].filter(Boolean).join('\n\n');
      line = JSON.stringify(msg);
    }
    if (newPageCall !== undefined && msg.id === newPageCall) {
      newPageCall = undefined;
      if (!msg.result?.isError) closeStartupTab();
    }
    process.stdout.write(line + '\n');
  });
  child = c;
  childEndpoint = endpoint;
}

// chrome-devtools-mcp connects lazily, so a placeholder endpoint is fine until the first tool call.
startChild(savedEndpoint() || `ws://127.0.0.1:${config.port}/devtools/browser/none`);

// Returns an error message, or nothing when the kit browser is up and recorded.
async function ensureBrowser() {
  const v = await devtools('/json/version');
  if (v && v.webSocketDebuggerUrl === savedEndpoint()) return;
  // stdout carries the MCP protocol, so the launcher's output is collected instead of printed.
  const launcher = spawn(process.execPath, [join(kit, 'browser.mjs')], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  launcher.stdout.on('data', (d) => (out += d));
  launcher.stderr.on('data', (d) => (out += d));
  const code = await new Promise((r) => launcher.on('exit', r));
  process.stderr.write(out);
  if (code !== 0) return `${out.trim()}\nThe Testpilot kit browser is not available. Do not start another Chrome for this; tell the user.`;
  if (out.startsWith('Started')) startupTab = (await devtools('/json/list'))?.find((t) => t.type === 'page')?.id;
}

async function restartChild(endpoint) {
  const old = child;
  startChild(endpoint);
  // npx runs under cmd on Windows, so killing it would orphan the server; closing stdin makes the server exit itself.
  old.stdin.end();
  await new Promise((resolve) => {
    onReplayedInit = resolve;
    child.stdin.write(JSON.stringify({ ...initRequest, id: 'testpilot-init' }) + '\n');
  });
  onReplayedInit = null;
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
}

async function handle(msg) {
  if (msg.method === 'initialize') initRequest = msg;
  if (msg.method === 'tools/call') {
    const error = await ensureBrowser();
    if (error) return send({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: error }], isError: true } });
    // The browser was relaunched since the server started, so the server holds a dead endpoint.
    if (savedEndpoint() !== childEndpoint) await restartChild(savedEndpoint());
    if (startupTab && msg.params?.name === 'new_page') newPageCall = msg.id;
  }
  child.stdin.write(JSON.stringify(msg) + '\n');
}

// One message at a time, so a tool call that waits for Chrome to start doesn't get overtaken by the next message.
let queue = Promise.resolve();
createInterface({ input: process.stdin })
  .on('line', (line) => line.trim() && (queue = queue.then(() => handle(JSON.parse(line)))))
  .on('close', () => queue.then(() => child.stdin.end()));
