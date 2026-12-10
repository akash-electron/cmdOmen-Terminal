# cmdOmen for macOS

cmdOmen is a zsh terminal with a native macOS menu bar, tabs, resizable splits, command blocks, project tasks, and an AI assistant. It uses the same shell integration and shared core as the CLI. Installing the app does not replace your existing terminal or change your login shell.

## Install

Open `release/cmdOmen-0.5.1-arm64.dmg`, then drag **cmdOmen** to **Applications**. This build is for Apple Silicon Macs. It is unsigned: on first launch, **right-click cmdOmen → Open**, then confirm Open. If macOS keeps blocking it, use **System Settings → Privacy & Security → Open Anyway** after attempting to launch it. Only do this for a build you trust.

Each pane starts `/bin/zsh -l -i`, loading your login PATH and normal zsh configuration. The app preserves your original `ZDOTDIR`. Shell integration adds command suggestions, command status, and multiline paste review. It never installs itself into your dotfiles.

## Workspaces and command blocks

The 44 px title row aligns the app title, toolbar, project path, branch, and Git & Stats / Tasks / AI segmented control with the macOS window buttons. Drag empty title space to move the window; double-click follows the macOS titlebar preference (zoom, minimize, or no action). Drag the sidebar edges to resize, use their arrow keys in 16 px steps, or press Home/double-click to reset. Cmd+B and Cmd+Shift+B collapse the sidebars smoothly; the terminal refits when the change finishes.

The left sidebar holds compact 40 px tabs. Double-click a tab to rename it; drag to reorder, or focus it and use Option+Up/Down. The folder, branch, and status appear on each tab. The active accent follows the selected tab. A background completion turns the tab amber; failures turn it red. Closing a pane or window with a running command asks for confirmation.

Split right or down from the Shell menu. Pane headers appear only in splits, and the focused pane has a subtle accent outline. Drag a divider, double-click it for equal sizes, or focus it and use arrow keys. Zoom a pane to work without losing its layout. Tab titles, split directions and proportions, and folders are saved on this Mac; restored panes start fresh shells.

Each command gets a gutter marker, separator, duration, and exit status. Hover or click its marker to copy the command, output, or both; re-run; explain a failure; or save a PNG. The pane header's block-actions button also opens this toolbar. Re-run requires an idle prompt. Potentially destructive re-runs require typing `run`. Markers follow terminal scrollback and reflow; once scrollback is trimmed, that block's discarded output is unavailable. PNG export crops exceptionally long output to keep image size manageable.

Cmd+F opens terminal search with regex, case, and whole-word modes, highlighted matches, and a match count. Enter/Shift+Enter move between results. Cmd+K or Cmd+P opens the palette. Prefix the query with `>` for actions, `#` for an AI question, `!` for tasks, or `@` for tabs. Recent commands are kept in memory for the current project and inserted for review.

## AI setup

Pick the backend and model from the pill next to **Send** in the Ask AI panel: tabs switch backends, the search box filters models (or takes any model name), and ↑/↓/Enter/Tab/Esc work from the keyboard. Choosing a model saves it. The same options live in **Settings → AI**:

- **Auto-detect**: the default. Uses the first installed CLI in this order: `opencode-agentrouter`, Claude Code, OpenCode, Codex, Gemini. If none is installed and an API base URL is set, it uses the API. The pill shows which one it picked, for example *Auto · Claude*.
- **OpenCode (AgentRouter / XingchiAPI)**: runs `opencode-agentrouter`; a blank model uses `xingchiapi/gpt-6.1-sol`.
- **OpenCode**, **Claude Code** (`claude -p`, tools off), **Codex CLI** (`codex exec`, read-only sandbox; needs `codex login`), **Gemini CLI**.
- **Custom CLI**: any command that takes the prompt as its last argument and prints the answer.
- **OpenAI-compatible API**: any `/v1` endpoint (XingchiAPI, OpenRouter, Ollama). The key is saved in Keychain.

CLIs are resolved and run with your login-shell PATH, so Finder launches can find Homebrew, `~/.local/bin` and `~/.opencode/bin` tools (wrappers such as `opencode-agentrouter` that run `opencode` no longer exit 127). Provider errors such as an unsupported model are shown in the panel. The application does not impersonate another client or add client identity headers.

For an **OpenAI-compatible API**, choose that backend, enter its base URL and model, choose Chat completions or Responses, and save the API key. Keys are stored in macOS Keychain under service `cmdOmen`, account `ai-api-key`; the UI receives only a masked suffix. `CMDOMEN_AI_KEY` overrides Keychain when set in the launch environment. Keys are never written to config or browser storage. **Fetch models** and **Test connection** use the configured backend.

Cmd+I opens chat. The composer grows with your message; Enter sends and Shift+Enter adds a line. An animated indicator shows elapsed time; Esc or **Stop** cancels a streamed answer. Context chips let you include the current directory, branch, last completed command block, or selected text. Answers render safe Markdown. **Insert** puts code into the active shell without submitting it. Multiline code follows your paste review preference. A failed block's **Explain** button sends its command, exit code, and the last 6,000 characters of its output to the configured assistant, with an Insert action on its suggested fix.

**Do it** (Ask AI to do it) creates a numbered plan. Every command has its own **Run**, **Edit**, and **Skip** actions. Nothing runs automatically. Commands that appear destructive show a red warning and require typing `run`; this check is also enforced in the main process. Review every command: pattern matching cannot determine every command's consequences. AI chat stays in memory and can be cleared from Privacy settings. Network requests happen in the main process; the renderer has no network access.

## Project tools and terminal behavior

The Tasks section detects npm/pnpm/yarn/bun scripts, Make/just recipes, and supported Cargo, Go, Python, and Compose tasks without executing project code. Task source groups expand and collapse. **Run** opens a new split in the task's folder; **Insert** places its command in your prompt. To-dos are saved per project in the shared config directory. Drag them to reorder, use their move button, or focus the text and press Option+Up/Down. Adding, checking, deleting, and reordering keep their visual position through short transitions.

Git & Stats shows branch, ahead/behind counts, changed files, and CPU, memory, and disk history. Values tween over 300 ms; smooth area charts retain the last 120 real samples on a fixed 0–100% scale, with a dot for the newest value. Unavailable samples do not introduce fake zeroes. Git refreshes only when shell context changes, at most once every three seconds per pane, with optional Git locks disabled. Memory comes directly from the shared system sampler; disk reports the system volume. Stable memory/disk measurements can correctly produce nearly flat charts.

Cmd-click an HTTP/HTTPS URL to open it, or use its hover button. Cmd-click a file reference such as `src/app.js:42:7` to open your `VISUAL`/`EDITOR`, `code -g`, or macOS's default application. Shell-based editors open in a new terminal split. Other URL schemes are rejected.

By default, multiline paste is staged by zsh before execution. A floating pill displays the shell's exact line count and the review/remove/discard keys: Enter expands the paste for editing, Backspace removes the placeholder, and Ctrl+G discards it. **Settings → Terminal → Review multi-line pastes** applies to new tabs and panes; turning it off sets `CMDOMEN_PASTE_REVIEW=0` in those shells and inserts the text directly into the input. Selecting text only writes the clipboard when copy-on-select is enabled.

At the main zsh prompt, Cmd+Left/Right moves to the start/end of the entire input, Option+Left/Right moves by words, Cmd+Backspace/Delete removes everything before/after the cursor, and Shift+Enter inserts a newline. A short, unmodified left click within the current input moves the cursor to that cell; selecting text or clicking output does not. In full-screen programs and while commands run, editing keys use their traditional control/meta sequences and xterm handles the mouse normally.

The suggestion pill shows the current source and Alt+/ position. WebGL accelerates rendering and falls back to xterm's built-in DOM renderer after context loss. Output is paused above 512 KiB of unacknowledged text and resumed below 128 KiB. The motion system honours macOS Reduce Motion in both CSS and JavaScript.

Background completions update the Dock badge. Commands longer than the configured notification threshold also show a macOS notification when their tab is hidden or the window is unfocused, subject to macOS notification permissions. Visiting the tab clears its badge count.

## Shortcuts

| Action | macOS | Windows |
| --- | --- | --- |
| New tab / close pane first, then tab | Cmd+T / Cmd+W | Ctrl+Shift+T / Ctrl+Shift+W |
| New window | Cmd+N | Ctrl+Shift+N |
| Jump to tab 1–9 | Cmd+1…9 | Ctrl+Alt+1…9 |
| Previous / next tab | Cmd+Shift+[ / Cmd+Shift+] | Ctrl+Shift+Tab / Ctrl+Tab |
| Split right / down | Cmd+D / Cmd+Shift+D | Ctrl+Shift+D / Ctrl+Shift+E |
| Focus an adjacent pane | Cmd+Option+Arrow | Alt+Arrow |
| Zoom current pane | Cmd+Shift+Enter | Ctrl+Shift+Enter |
| Toggle tab / context sidebar | Cmd+B / Cmd+Shift+B | Ctrl+Shift+B / Ctrl+Alt+B |
| Find | Cmd+F | Ctrl+Shift+F |
| Next / previous search result | Enter / Shift+Enter | Enter / Shift+Enter |
| Command palette | Cmd+K or Cmd+P | Ctrl+Shift+K or Ctrl+Shift+P |
| AI panel | Cmd+I | Ctrl+Shift+I |
| Previous / next command block | Cmd+Up / Cmd+Down | Ctrl+Shift+Up / Ctrl+Shift+Down |
| Select current block output | Cmd+Shift+A | Ctrl+Shift+A |
| Clear terminal output | Cmd+L or Ctrl+L | Ctrl+Shift+L |
| Increase / decrease / reset font | Cmd+= / Cmd+- / Cmd+0 | Ctrl+= / Ctrl+- / Ctrl+0 |
| Settings | Cmd+, | Ctrl+, |
| Copy / paste | Cmd+C / Cmd+V | Ctrl+Shift+C / Ctrl+Shift+V |
| Cycle shell suggestions | Alt+/ | Not implemented |
| Review / discard staged paste | Enter / Ctrl+G | Not implemented |
| Remove staged paste placeholder | Backspace | Not implemented |
| Start / end of input | Cmd+Left / Cmd+Right | PowerShell default |
| Previous / next word | Option+Left / Option+Right | PowerShell default |
| Delete before / after cursor | Cmd+Backspace / Cmd+Delete | Ctrl+Backspace / PowerShell default |
| New input line | Shift+Enter | PowerShell default |
| Send AI message | Cmd+Enter | Enter |
| Reorder a focused tab or to-do | Option+Up / Option+Down | Not implemented |
| Optional Quake window | Ctrl+` (enable in General) | Ctrl+` (enable in General) |

All primary actions also appear in the native App, Shell, Edit, View, Window, and Help menus. Themes include Basalt, Midnight, Solarized dark, Orchid, Paper, High contrast, and System. Appearance settings control font, real ligatures, size, line height, cursor, opacity, and vibrancy. Reduced Motion disables animations. Privacy settings clear saved session state and AI history.

## Build and verify

Use Node 22.12 or newer (Node 25 was used for verification), npm, and the free macOS command-line tools `sips`, `iconutil`, and `hdiutil`:

```sh
npm ci
npm run icon
npm test
npm run app
npm run dist
# Optional Intel + Apple Silicon build:
npm run dist:universal
```

The arm64 DMG is written to `release/cmdOmen-<version>-arm64.dmg`. The UI bundles locally with esbuild; no assets are loaded from CDNs. PTY binaries, shell integration, the CLI, its shared modules, and package metadata are unpacked from ASAR so the shell and Electron-as-Node wrapper can use real filesystem paths.

```sh
npm run test:app:smoke
node scripts/verify-launch.mjs
node scripts/verify-dmg.mjs
node scripts/verify-editing.mjs
node scripts/verify-editing.mjs release/mac-arm64/cmdOmen.app/Contents/MacOS/cmdOmen
```

The smoke runner uses isolated temporary config and a local SSE fixture. It verifies real zsh, splits, Vim, top, resize, AI approval and insert behavior, safe Markdown, task detection, keyboard to-do ordering, settings, and a 50 MB output stress test. It does not call your provider. Before/after screenshots are written locally to `build/screens/` (not committed), including all right-panel sections, splits, palette, settings, light theme, and a real 60-line paste. The runner first attempts `screencapture -l` and records the capture method in `capture-report.json`; Electron capture is used when macOS screen capture is unavailable, and does not include native traffic lights.

The editing verifier exercises both development and packaged binaries through a temporary localhost Chromium debugging port, without using development-only app handles. It types into the real renderer, inspects zsh `BUFFER`/`CURSOR` through an isolated test widget, uses the system clipboard for 60-line paste, clicks the current input, and checks all fallback bytes in a real alternate-screen application. The port is enabled only by the verification command and closes with the test app. Clipboard text is restored and never logged. The launch verifier exercises `npm run app` and session restore. The DMG verifier mounts the image, copies the app to a temporary folder, checks the unpacked CLI, launches through `open`, waits for the first zsh prompt, quits, and detaches.

`npm audit --omit=dev` reports no runtime advisories at verification time. The requested electron-builder 26 toolchain retains 11 moderate development dependency advisories in its glob/minimatch dependency chain. The high-severity tar advisory is addressed with a pinned compatible override. The app remains unsigned; signing and notarization need a developer certificate and are outside this build.
