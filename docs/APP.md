# cmdOmen for macOS

cmdOmen is a zsh terminal with a native macOS menu bar, tabs, resizable splits, command blocks, project tasks, and an AI assistant. It uses the same shell integration and shared core as the CLI. Installing the app does not replace your existing terminal or change your login shell.

## Install

Open `release/cmdOmen-0.5.1-arm64.dmg`, then drag **cmdOmen** to **Applications**. This build is for Apple Silicon Macs. It is unsigned: on first launch, **right-click cmdOmen → Open**, then confirm Open. If macOS keeps blocking it, use **System Settings → Privacy & Security → Open Anyway** after attempting to launch it. Only do this for a build you trust.

Each pane starts `/bin/zsh -l -i`, loading your login PATH and normal zsh configuration. The app preserves your original `ZDOTDIR`. Shell integration adds command suggestions, command status, and multiline paste review. It never installs itself into your dotfiles.

## Workspaces and command blocks

The left sidebar holds tabs. Double-click a tab to rename it; drag to reorder, or focus it and use Option+Up/Down. The folder, branch, and status appear on each tab. A background completion turns the tab amber; failures turn it red. Closing a pane or window with a running command asks for confirmation.

Split right or down from the Shell menu. Drag a divider, double-click it for equal sizes, or focus it and use arrow keys. Zoom a pane to work without losing its layout. Tab titles, split directions and proportions, and folders are saved on this Mac; restored panes start fresh shells.

Each command gets a gutter marker, separator, duration, and exit status. Hover or click its marker to copy the command, output, or both; re-run; explain a failure; or save a PNG. The pane header's block-actions button also opens this toolbar. Re-run requires an idle prompt. Potentially destructive re-runs require typing `run`. Markers follow terminal scrollback and reflow; once scrollback is trimmed, that block's discarded output is unavailable. PNG export crops exceptionally long output to keep image size manageable.

Cmd+F opens terminal search with regex, case, and whole-word modes, highlighted matches, and a match count. Enter/Shift+Enter move between results. Cmd+K or Cmd+P opens the palette. Prefix the query with `>` for actions, `#` for an AI question, `!` for tasks, or `@` for tabs. Recent commands are kept in memory for the current project and inserted for review.

## AI setup

Pick the backend and model from the pill next to **Send** in the Ask AI panel: tabs switch backends, the search box filters models (or takes any model name), and ↑/↓/Enter/Tab/Esc work from the keyboard. Choosing a model saves it. The same options live in **Settings → AI**:

- **OpenCode (AgentRouter / XingchiAPI)**: the default. Runs `opencode-agentrouter`; a blank model uses `xingchiapi/gpt-6.1-sol`.
- **OpenCode**, **Claude Code** (`claude -p`, tools off), **Codex CLI** (`codex exec`, read-only sandbox; needs `codex login`), **Gemini CLI**.
- **Custom CLI**: any command that takes the prompt as its last argument and prints the answer.
- **OpenAI-compatible API**: any `/v1` endpoint (XingchiAPI, OpenRouter, Ollama). The key is saved in Keychain.

CLIs are resolved and run with your login-shell PATH, so Finder launches can find Homebrew, `~/.local/bin` and `~/.opencode/bin` tools (wrappers such as `opencode-agentrouter` that run `opencode` no longer exit 127). Provider errors such as an unsupported model are shown in the panel. The application does not impersonate another client or add client identity headers.

For an **OpenAI-compatible API**, choose that backend, enter its base URL and model, choose Chat completions or Responses, and save the API key. Keys are stored in macOS Keychain under service `cmdOmen`, account `ai-api-key`; the UI receives only a masked suffix. `CMDOMEN_AI_KEY` overrides Keychain when set in the launch environment. Keys are never written to config or browser storage. **Fetch models** and **Test connection** use the configured backend.

Cmd+I opens chat. The composer grows with your message; Enter sends and Shift+Enter adds a line. An animated indicator shows elapsed time; Esc or **Stop** cancels a streamed answer. Context chips let you include the current directory, branch, last completed command block, or selected text. Answers render safe Markdown. **Insert** puts code into the active shell without submitting it. Multiline code follows your paste review preference. A failed block's **Explain** button sends its command, exit code, and the last 6,000 characters of its output to the configured assistant, with an Insert action on its suggested fix.

**Do it** (Ask AI to do it) creates a numbered plan. Every command has its own **Run**, **Edit**, and **Skip** actions. Nothing runs automatically. Commands that appear destructive show a red warning and require typing `run`; this check is also enforced in the main process. Review every command: pattern matching cannot determine every command's consequences. AI chat stays in memory and can be cleared from Privacy settings. Network requests happen in the main process; the renderer has no network access.

## Project tools and terminal behavior

The Tasks section detects npm/pnpm/yarn/bun scripts, Make/just recipes, and supported Cargo, Go, Python, and Compose tasks without executing project code. **Run** opens a new split in the task's folder; **Insert** places its command in your prompt. To-dos are saved per project in the shared config directory. Drag them to reorder, use their move button, or focus the text and press Option+Up/Down.

Git & Stats shows branch, ahead/behind counts, changed files, and CPU, memory, and disk history. Git refreshes only when shell context changes, at most once every three seconds per pane, with optional Git locks disabled. Memory is a system estimate, not per-process usage; disk reports the system volume.

Cmd-click an HTTP/HTTPS URL to open it, or use its hover button. Cmd-click a file reference such as `src/app.js:42:7` to open your `VISUAL`/`EDITOR`, `code -g`, or macOS's default application. Shell-based editors open in a new terminal split. Other URL schemes are rejected.

Multiline paste is always staged by the shell before execution. The app displays its line count and review/discard keys. The terminal preference is retained for compatibility; disabling it does not bypass the shell's review step. The suggestion pill shows the current source and Alt+/ position. WebGL accelerates rendering and falls back to xterm's built-in DOM renderer after context loss. Output is paused above 512 KiB of unacknowledged text and resumed below 128 KiB.

Background completions update the Dock badge. Commands longer than the configured notification threshold also show a macOS notification when their tab is hidden or the window is unfocused, subject to macOS notification permissions. Visiting the tab clears its badge count.

## Shortcuts

| Action | Shortcut |
| --- | --- |
| New tab / close pane first, then tab | Cmd+T / Cmd+W |
| Jump to tab 1–9 | Cmd+1…9 |
| Previous / next tab | Cmd+Shift+[ / Cmd+Shift+] |
| Split right / down | Cmd+D / Cmd+Shift+D |
| Focus an adjacent pane | Cmd+Option+Arrow |
| Zoom current pane | Cmd+Shift+Enter |
| Toggle tab sidebar | Cmd+B |
| Toggle context sidebar | Cmd+Shift+B |
| Find | Cmd+F |
| Next / previous search result | Enter / Shift+Enter |
| Command palette | Cmd+K or Cmd+P |
| AI panel | Cmd+I |
| Previous / next command block | Cmd+Up / Cmd+Down |
| Select current block output | Cmd+Shift+A |
| Clear terminal output | Cmd+L or Ctrl+L |
| Increase / decrease / reset font | Cmd+= / Cmd+- / Cmd+0 |
| Settings | Cmd+, |
| Cycle shell suggestions | Alt+/ |
| Review / discard staged paste | Enter / Ctrl+G |
| Reorder a focused tab or to-do | Option+Up / Option+Down |
| Optional Quake window | Ctrl+` (enable in General) |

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
```

The smoke runner uses isolated temporary config and a local SSE fixture. It verifies real zsh, splits, Vim, top, resize, AI approval and insert behavior, safe Markdown, task detection, to-dos, settings, and a 50 MB output stress test. It does not call your provider. Screenshots of the main window, splits, palette, AI, and settings are in `build/screens/`, inside Session B's owned paths. It first attempts `screencapture -l` and can fall back to Electron capture when macOS screen capture is unavailable. The launch verifier exercises `npm run app` and session restore. The DMG verifier mounts the image, copies the app to a temporary folder, checks the unpacked CLI, launches through `open`, waits for the first zsh prompt, quits, and detaches.

`npm audit --omit=dev` reports no runtime advisories at verification time. The requested electron-builder 26 toolchain retains 11 moderate development dependency advisories in its glob/minimatch dependency chain. The high-severity tar advisory is addressed with a pinned compatible override. The app remains unsigned; signing and notarization need a developer certificate and are outside this build.
