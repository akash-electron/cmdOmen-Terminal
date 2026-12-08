# Session B — build the cmdOmen Mac app (Electron) and its DMG

Read `agent-tasks/00-shared.md` first. You own `app/`, `build/`, `scripts/`, `test/app-*.test.js`, `package.json`, `package-lock.json`, `.gitignore`, `docs/APP.md`. Do not edit `bin/`, `lib/`, `shell/` — Session A is changing them right now. Use `agent-tasks/REQUESTS.md` for anything you need there.

Goal: a native-feeling macOS terminal app that is **better than Warp**: fast, beautiful, keyboard-first, with blocks, AI, tasks, splits and everything below. The existing CLI keeps working; this app is a second front-end on the same zsh integration (`shell/`) and shared core (`lib/`).

## 1. Stack and dependencies

Add with npm (check the latest versions with `npm view <pkg> version` first; these were current recently):

- runtime `dependencies`: `@lydell/node-pty` (already there), `@xterm/xterm@^6`, `@xterm/addon-fit@^0.11`, `@xterm/addon-webgl@^0.19`, `@xterm/addon-search@^0.16`, `@xterm/addon-web-links@^0.12`, `@xterm/addon-unicode11@^0.9`
- `devDependencies`: `electron@^45`, `electron-builder@^26`, `esbuild@^0.28`

`package.json` changes:
- `"main": "app/main.js"` (ESM; Electron supports ESM main). Keep `"bin"` and `"type": "module"`.
- Scripts: `"build:ui": "node scripts/build-ui.mjs"`, `"app": "npm run build:ui && electron ."`, `"dist": "npm run build:ui && electron-builder --mac dmg --arm64"`, `"dist:universal"` for `--universal`. Keep `test` and `test:pty`.
- `"files"` must still produce a working CLI npm package; the app build uses electron-builder's own `build.files`.
- `build` (electron-builder): `appId: "dev.akash.cmdomen"`, `productName: "cmdOmen"`, `directories.output: "release"`, `files: ["app/**", "lib/**", "shell/**", "bin/**", "package.json", "node_modules/**"]` (exclude tests, `.tgz`, `agent-tasks`, `scratchpad`), `asarUnpack: ["node_modules/@lydell/**", "shell/**"]` (node-pty needs its `.node` and `spawn-helper` outside the asar; zsh needs real files for `ZDOTDIR`), `mac: { category: "public.app-category.developer-tools", target: [{ target: "dmg", arch: ["arm64"] }], icon: "build/icon.icns", hardenedRuntime: false, identity: null }`, `dmg: { title: "cmdOmen", ... }`.
- Add `release/`, `app/dist/` to `.gitignore`.

Bundle the renderer with esbuild (`scripts/build-ui.mjs`): `app/renderer/index.js` → `app/dist/renderer.js` (format `iife`, target `chrome130`), and CSS including `@xterm/xterm/css/xterm.css` → `app/dist/renderer.css`. Never load from a CDN.

Make an app icon (`build/icon.icns`): generate a 1024×1024 PNG programmatically (a dark rounded square with a teal ◈ omen glyph and subtle gradient; draw it with an SVG rendered via Electron offscreen or `sips`/`iconutil` from a PNG you render), then `iconutil` it into `.icns`. Script it in `scripts/make-icon.mjs` so it is reproducible.

## 2. Architecture

```
app/main.js          main process: windows, menus, PTY manager, IPC, settings, AI + tasks bridge, notifications, session restore
app/pty.js           spawn/resize/write/kill zsh via node-pty; one PTY per pane
app/preload.cjs      contextBridge: window.omen = { pty, ai, tasks, todos, settings, git, stats, app } — narrow, typed-by-convention API
app/renderer/        index.html, index.js (+ small modules: tabs.js, panes.js, blocks.js, palette.js, ai-panel.js, tasks-panel.js, settings.js, themes.js, find.js), styles.css
```

Security (non-negotiable): `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, `webSecurity: true`, a strict CSP (`default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'none'`). All network (AI) happens in the main process. Validate every IPC argument in main (types, lengths, known pane ids). Open web links with `shell.openExternal` only for `http:`/`https:` and only after a click with Cmd held (like iTerm) or from the link hover button. Block `will-navigate` and `window.open`.

Spawning zsh for a pane (mirror `lib/session.js`, do not import its TUI path):
- file `/bin/zsh`, args `['-l', '-i']` (login shell so `/etc/zprofile`'s path_helper and the user's `~/.zprofile`/Homebrew PATH load — GUI apps get a minimal PATH)
- env: `process.env` + `TERM=xterm-256color`, `COLORTERM=truecolor`, `TERM_PROGRAM=cmdOmen`, `TERM_PROGRAM_VERSION=<pkg version>`, `LANG` default `en_US.UTF-8` if unset, `CMDOMEN_SESSION=1`, `CMDOMEN_BOOT_TUI=1`, `CMDOMEN_BOOT_PRIVATE=0`, `CMDOMEN_BOOT_STATS=0`, `CMDOMEN_BOOT_ZDOTDIR`/`CMDOMEN_BOOT_HAS_ZDOTDIR` exactly like `lib/session.js`, `ZDOTDIR=<unpacked shell/ dir>` (in a packaged app: `process.resourcesPath + '/app.asar.unpacked/shell/'`), `CMDOMEN_CLI=<unpacked bin/cmdomen.js>` and `CMDOMEN_NODE=<wrapper>`. The zsh integration runs `"$CMDOMEN_NODE" "$CMDOMEN_CLI" ai --command -- "<text>"`, and inside Electron there is no `node`, so at startup write a wrapper script to `app.getPath('userData')/omen-node` (mode 0700) containing `#!/bin/sh` + `ELECTRON_RUN_AS_NODE=1 exec "<process.execPath>" "$@"`. Never set `ELECTRON_RUN_AS_NODE` for the whole shell. Add `bin/**` to `asarUnpack` too so the CLI file is a real path.
- Flow control: pause the PTY when the renderer has more than 512 KB unacknowledged, resume under 128 KB (renderer acks with `term.write(data, cb)`).

## 3. Features (all required)

Layout: frameless-feeling window (`titleBarStyle: 'hiddenInset'`, traffic lights inset), left **tab sidebar** (collapsible, Cmd+B), center **pane area**, right **context sidebar** with three sections (Git & Stats, Tasks, AI) that can be toggled (Cmd+Shift+B). Smooth 60fps, no layout jank on resize.

1. **Tabs** — Cmd+T new (in the active pane's cwd), Cmd+W close (confirm if a command is running), Cmd+1…9 jump, Cmd+Shift+[ / ] cycle, drag to reorder, double-click to rename, shows folder name + git branch + running/ready/error dot; tab turns amber when a background command finishes, red if it failed.
2. **Split panes** — Cmd+D split right, Cmd+Shift+D split down, Cmd+Option+arrows move focus, drag dividers, Cmd+Shift+Enter zoom a pane, Cmd+W closes the pane first.
3. **Blocks (Warp's best feature, done better)** — using OSC `cmd=` / `exit=` / `prompt=on` from `00-shared.md`, mark each command with an xterm decoration in the left gutter (green ✓ / red ✗ / spinner while running) and a thin separator line. Hovering a block shows a floating toolbar: Copy command, Copy output, Copy both, Re-run, Explain with AI (red blocks), Share as image (PNG of the block via an offscreen canvas). Cmd+↑/Cmd+↓ jump between blocks; Cmd+Shift+A selects the current block's output. Show duration and exit code at the block's right edge. Blocks must stay correct while scrolling and after resize (use `registerMarker`).
4. **Find** — Cmd+F search overlay (addon-search): regex, case, whole-word toggles, match count, Enter/Shift+Enter next/prev, highlights all matches.
5. **Command palette** — Cmd+K (and Cmd+P) fuzzy palette over: all actions with their shortcuts, tabs, detected tasks, recent commands of this project, themes, settings. Typing `>` = actions, `#` = ask AI, `!` = run task, `@` = switch tab.
6. **AI** (uses `lib/ai.js` through IPC; streaming):
   - **Inline `# text`**: handled by the zsh integration (Session A) — the app just shows a nice "asking AI…" shimmer in the input line when it sees `ai=` OSC.
   - **AI panel** (Cmd+I) in the right sidebar: chat with context chips (current cwd, git branch, last block, selected text). Code blocks in answers have "Insert" (types into the active prompt, never presses Enter) and "Copy". Markdown rendering done safely (escape HTML; build DOM nodes, never `innerHTML` with model text).
   - **Explain error**: one click on a red block → streaming explanation + "Insert fix".
   - **Agent mode (careful)**: "Ask AI to do it" turns a request into a numbered plan of shell commands; each command is shown and must be approved individually (Run / Edit / Skip). Never auto-run. Commands that look destructive (`rm`, `git push --force`, `sudo`, `dd`, `mkfs`, `chmod -R`, `> /dev/`…) get a red warning and require typing the word `run`.
   - Settings → AI: backend selector (**opencode-agentrouter** default, OpenAI-compatible), CLI command + model (default `xingchiapi/gpt-6.1-sol`), base URL, model list fetched with `listModels()`, API key field (saved via `setApiKey`, shown only as `••••last4`), "Test connection" button.
7. **Tasks panel** — `detectTasks(cwd)` grouped by source with ▶ Run (opens in a new split pane) and "Insert" buttons; refresh on cwd change. **To-dos** for the project below it: add, check, delete, drag to reorder.
8. **Git & Stats** — branch, ahead/behind, changed file count (`git status --porcelain=v2 --branch`, run in main with `GIT_OPTIONAL_LOCKS=0`, throttled to once per 3 s per pane and only when the cwd/prompt changes), CPU/RAM/disk sparkline from `lib/metrics.js` (`createSampler`).
9. **Suggestions UI** — the zsh ghost-text already works inside xterm; also show the `hint=` source and `Alt+/` count as a small pill at the bottom of the pane.
10. **Paste safety** — multiline paste is already staged by zsh; in the app additionally show a small banner "12 lines staged · Enter to review · Ctrl+G discard".
11. **Links & paths** — web links clickable with Cmd; file paths like `src/app.js:42:7` are Cmd-clickable and open in the user's editor (`$VISUAL`/`$EDITOR`, else `code -g`, else `open`).
12. **Notifications** — when a command running ≥ `notifyAfterSeconds` finishes while the window is unfocused or the tab is hidden, show a macOS notification (title = command, body = ✓/✗ + duration). Dock badge with count of finished background commands.
13. **Session restore** — on quit, save tabs, splits, cwd of each pane, titles; restore them on launch (new shells in the same folders, not process state).
14. **Themes & appearance** — at least 6 polished themes (basalt from the CLI, midnight, solarized-dark, dracula-like original palette, paper light, high-contrast), font family/size/line height, ligatures toggle, cursor style/blink, background opacity + vibrancy (`vibrancy: 'under-window'`), Cmd+= / Cmd+- / Cmd+0 font zoom. Follow macOS light/dark automatically when the theme is "System".
15. **Settings window** (Cmd+,) with sections: General, Appearance, Terminal, AI, Shortcuts (show all), Privacy (clear saved session, clear AI history). Settings persist through `saveConfig()`.
16. **Quake/hotkey window** — optional global shortcut (default off, Ctrl+`) that toggles a drop-down window.
17. **Menus** — full native macOS menu bar (App, Shell, Edit, View, Window, Help) with all shortcuts, so everything is discoverable.
18. **Performance** — WebGL renderer with automatic fallback to DOM renderer on context loss; 10k lines scrollback default; `cat` of a 50 MB file must not freeze the UI (flow control above).

## 4. Design direction

Make it look premium and calm, not like a web page: native system font for chrome (`-apple-system`), `SF Mono`/`Menlo` default for the terminal, 8px spacing grid, subtle 1px separators, translucent sidebars with vibrancy, soft shadows only on floating UI (palette, block toolbar), 120–180ms ease-out transitions, focus rings for keyboard users, every icon an inline SVG you draw (no icon fonts, no external assets). Empty states with one helpful line. Respect "Reduce motion".

## 5. Tests and verification

- `test/app-*.test.js` (run by `node --test`, no Electron needed): unit-test pure renderer/main helpers you write — OSC parsing, block model, palette fuzzy match, destructive-command detector, session-restore serialization, theme contrast (WCAG AA for text vs background), IPC argument validators.
- `npm run app` must start; check the main window renders a working zsh (`echo hi`, `ls`, `vim` then `:q`, `htop`/`top` with mouse, resize).
- `npm run dist` must produce `release/cmdOmen-<version>-arm64.dmg`. Mount it (`hdiutil attach`), copy the app to `/tmp`, launch it with `open`, confirm a shell starts (e.g. the main process writes `ready` to a log when the first PTY prints its prompt), then quit and detach.
- Take screenshots of the running app with `screencapture -l <windowid>` into `scratchpad/screens/` (main window, split panes, palette, AI panel, settings) so the reviewer can check the UI.
- Write `docs/APP.md` (install, first run "right-click → Open" for the unsigned app, shortcuts table, AI setup) and your summary in `agent-tasks/B-DONE.md`.
