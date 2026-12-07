<div align="center">

<img src="icon.png" alt="Testpilot" width="128">

# Testpilot

A portable Chrome that you and your AI agents share, so you can watch what they do in the browser.

</div>

Testpilot is a folder you clone once. Setup downloads Chrome for Testing into it, keeps a persistent profile next to it, and registers Google's [chrome-devtools-mcp](https://github.com/ChromeDevTools/chrome-devtools-mcp) server with your AI apps. Agents get page driving through text snapshots, console messages, network requests with bodies, performance traces and throttling. You watch it happen in a normal window. Outside the folder it writes only one entry in each app's MCP config, plus whatever npx caches in npm's package cache.

Tested on Windows so far. The macOS and Linux scripts exist but haven't been run.

## What it does

- Downloads Chrome for Testing into `chrome/`; it doesn't touch the Chrome you browse with
- Keeps logins and cookies in `profile/` between sessions, so agents don't have to sign in every time
- Saves browser downloads to `downloads/` inside the folder
- Opens the browser when an agent first uses a browser tool, not when the app starts. If the agent then opens its own tab, the blank tab Chrome started with is closed
- Lets agents use only the kit's own browser. If some other Chrome holds the debugging port, tool calls fail with a message and agents are told not to start their own
- Tells agents to close the tabs they open when they're done with them, unless they'll come back to them later in the task
- Turns off chrome-devtools-mcp's usage statistics and its CrUX lookups, which would send page URLs to Google

## Setup

Needs [Node.js](https://nodejs.org) 20 or newer.

```sh
git clone https://github.com/<you>/testpilot-browser
cd testpilot-browser
```

Windows:

```bat
setup.cmd
```

macOS / Linux:

```sh
./setup.sh
```

Setup asks four questions. Press Enter to take the default in brackets.

| Question | Default | Notes |
|---|---|---|
| Debugging port | 9333 | Pick a port nothing else uses. Other tools that start Chrome with remote debugging often reuse common ports |
| Visible or headless | visible | Headless runs with no window |
| Issue extension | y | Not built yet. The answer is saved, and the extension loads once it exists |
| MCP apps | 1 | 1 Claude Code, 2 Claude Desktop, 3 Cursor, 4 VS Code; comma-separated, 0 for none |

After setup, restart the apps you registered. In Claude Code, a new conversation is enough.

Run setup again to change answers or update Chrome. Your previous answers become the defaults. The profile is kept.

## Usage

Ask an agent to open a page. The first browser tool call starts the kit browser, and later calls reuse it. If you close the window, the next call opens it again.

To start the browser yourself:

```sh
browser.cmd               # Windows
./browser                 # macOS / Linux

browser.cmd --headless    # override the setup answer for this run
browser.cmd --headed
browser.cmd --port 9400
```

If the browser is already running, the launcher reuses it. If some other browser holds the port, the launcher refuses to reuse it and exits.

## How agents are kept on the kit browser

When the launcher starts Chrome, it saves that instance's WebSocket URL in `profile/testpilot-endpoint`. The URL contains an ID that changes on every launch. The registered MCP command is `node mcp.mjs`. It relays between the app and chrome-devtools-mcp and checks the browser before every tool call:

- not running: starts it
- restarted since the last call: reconnects chrome-devtools-mcp to the new ID
- a different browser on the port: returns an error instead of connecting

## Files

| Path | What it is | In git |
|---|---|---|
| `setup.mjs` | Setup; `setup.cmd` and `setup.sh` check for Node and run it | yes |
| `browser.mjs` | Launcher; `browser.cmd` and `browser` run it | yes |
| `mcp.mjs` | The MCP command registered with your apps | yes |
| `config.json` | Your setup answers | no |
| `chrome/` | Chrome for Testing | no |
| `profile/` | Browser profile: logins, cookies, history | no |
| `downloads/` | Browser downloads; `issues/` is reserved for the extension | no |

Keep the folder where you ran setup. The app configs point to `mcp.mjs` by absolute path, so if you move the folder, run setup again.

## Issue extension (planned)

A Chrome extension for marking UI problems on a page: circle, box or pick an element, and add a note. It saves a cropped screenshot and a JSON description to `downloads/issues/`, where an agent can read it. Not built yet.

## Uninstall

1. Close the kit browser.
2. Remove the MCP entries:
   - Claude Code: `claude mcp remove testpilot --scope user`
   - Claude Desktop, Cursor, VS Code: delete the `testpilot` entry from `claude_desktop_config.json`, `~/.cursor/mcp.json` or VS Code's user `mcp.json`
3. Delete the folder.

## License

MIT
