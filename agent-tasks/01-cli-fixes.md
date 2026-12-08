# Session A — fix the terminal (CLI) version and build the shared core

Read `agent-tasks/00-shared.md` first. You own `bin/`, `lib/`, `shell/`, `test/` (not `test/app-*`), `README.md`. Do **not** touch `package.json` (Session B owns it; if you need a change there, use `agent-tasks/REQUESTS.md`).

The CLI is a full-screen TUI (`node bin/cmdomen.js`) that runs zsh tabs inside the host terminal using node-pty + @xterm/headless. Read every file in `bin/`, `lib/`, `shell/` before changing anything. Run `npm test` and `npm run test:pty` first to know the baseline.

Work in this order. Commit after each numbered item.

## 1. Clean-up

- Delete `shell/.zsh_history` and the whole `shell/.zsh_sessions/` directory. They contain the user's private command history and were written into the package folder by an older version.
- Delete the old release archives in the repo root: `cmdomen-0.1.0.tgz` … `cmdomen-0.5.1.tgz`.
- Make sure zsh can never write history or Apple Terminal session files into `shell/` again, in both normal and `--private` mode: in `shell/.zshenv` set `SHELL_SESSIONS_DISABLE=1` for all CmdOmen shells whose `ZDOTDIR` is still the package directory, and make `.zshrc` (private mode) set `HISTFILE` unset *before* anything else can write. Add a PTY test (in `test/session.py`) that starts a private session, runs a command, exits, and asserts that no `.zsh_history` / `.zsh_sessions` appears under `shell/`.

## 2. Ctrl+] must still reach programs that need it

Today Ctrl+] (0x1d) is always swallowed to open the palette, so telnet/nc/serial consoles never get it.
- In the command palette, add the shortcut **`c`** → "Send Ctrl+] to the program" which closes the palette and writes `\x1d` to the active tab.
- Add it to `paletteChoices`, the help text in `bin/cmdomen.js`, and the README tables.
- Test: palette open + `c` → active tab receives exactly `\x1d`.

## 3. Mouse passthrough for full-screen programs (vim, htop, less, tmux)

Today the workbench keeps all mouse events (selection + wheel), so programs that enable mouse tracking get nothing.
- In `lib/terminal-tab.js`, track the child's mouse encoding: register CSI `?h`/`?l` handlers for 1006 (SGR) and 1005/1015 if you like; `screen.modes.mouseTrackingMode` already gives `none|x10|vt200|drag|any`.
- In `lib/input.js`, also pass the raw button code + modifiers + press/release to the TUI (keep the existing callbacks working; extend, don't break).
- In `lib/tui.js`: when the active tab's `mouseTrackingMode !== 'none'` and the event is inside the terminal pane and **Shift is not held**, translate coordinates to pane-relative 1-based cells and forward to the PTY in the child's encoding (SGR `\x1b[<b;x;yM/m`, or legacy `\x1b[M` + 3 bytes with the 223-column limit). Respect the mode: x10 → presses only; vt200 → press+release+wheel; drag → also motion with a button held; any → our host only reports button motion (1002), that's fine.
- Holding **Shift** keeps today's behavior (CmdOmen selection + copy). Mention this in the README.
- Wheel: when the child uses mouse tracking, forward wheel events (buttons 64/65) instead of scrolling CmdOmen's scrollback. When the child is in the alternate screen **without** mouse tracking (e.g. `less` without `-mouse`), convert wheel to 3× Up/Down arrow keys (respect application cursor mode: `\x1bOA` vs `\x1b[A`).
- Unit-test the encoder as a pure function (`lib/mouse.js`).

## 4. OSC 52 clipboard from programs

Programs like tmux, nvim and ssh sessions copy with OSC 52 (`ESC ] 52 ; c ; <base64> BEL/ST`). Today it is dropped.
- Register an OSC 52 handler in `lib/terminal-tab.js`. For writes (`c`, `p`, `s` or empty selector + base64 payload), decode (max 1 MB decoded, valid UTF-8 only) and call `copyText` from `lib/clipboard.js`; show the existing "Copied to clipboard" notice. Ignore read requests (`?`) — never send the clipboard to a program.
- Test with a pure helper `parseOsc52(data)`.

## 5. Background tabs keep the right size

Hidden tabs are only resized when activated, so programs in background tabs print at the old width.
- On host resize, resize the active tab immediately (as today) and the hidden tabs once, debounced by 250 ms.
- Test in `test/session.py`: two tabs, resize the host, `tput cols` in the background tab matches.

## 6. Respect the user's own prompt theme

The workbench replaces PROMPT/RPROMPT unless `CMDOMEN_NATIVE_PROMPT=1`. Keep CmdOmen's prompt as default only for users without a theme:
- Automatically keep the user's prompt when Powerlevel10k (`$+functions[p10k]` or `$+functions[prompt_powerlevel9k_setup]`), Starship (`$+functions[starship_precmd]` or `STARSHIP_SHELL` set), Oh My Zsh with a `ZSH_THEME` other than empty, or Pure (`$+functions[prompt_pure_setup]`) is active.
- `CMDOMEN_NATIVE_PROMPT=0` forces CmdOmen's prompt, `=1` forces the user's.
- Document in README.

## 7. Tell the user when the zsh integration did not load

If the user's `.zshrc` resets `precmd_functions`, `_cmdomen_start_on_prompt` never runs and the tab stays at "Starting" forever.
- In `lib/tui.js`: if a tab produced output but no `prompt=on` within 4 seconds of spawn, show a one-time notice: "zsh integration not loaded — your .zshrc may reset precmd_functions. Suggestions and tab status are off." and mark the tab `ready` so the UI stops saying "Starting".
- In `shell/.zshenv`, additionally register the bootstrap with `add-zle-hook-widget line-init` (guarded, removed after first run) so it still loads when precmd hooks are wiped. Verify with a PTY test whose `.zshrc` does `precmd_functions=()`.

## 8. Command blocks protocol + AI + tasks (shared core)

Implement section 2 and 3 of `00-shared.md` exactly:

- `shell/integration.zsh`: emit `cmd=` in a `preexec` hook and `exit=<code>|<ms>` in `precmd` (use `$EPOCHREALTIME` from `zsh/datetime`). Only when `_cmdomen_tui` is on.
- `lib/config.js`, `lib/ai.js`, `lib/tasks.js` with tests (`test/config.test.js`, `test/ai.test.js` with a local HTTP server that fakes SSE for both `chat` and `responses`, and a fake `opencode-agentrouter` script on PATH for the CLI backend; `test/tasks.test.js` with temp project folders).

### Natural language → command (`# ...`)

In the zsh integration (TUI mode and `--plain`): when the user presses Enter on a line that starts with `# ` (hash + space):
1. Do not run it. Show `⠋ asking AI…` in the line's POSTDISPLAY area.
2. Call `"$CMDOMEN_NODE" "$CMDOMEN_CLI" ai --command -- "<text>"` (the TUI sets `CMDOMEN_NODE=process.execPath` and `CMDOMEN_CLI=<abs path of bin/cmdomen.js>` in the shell env; pass `ELECTRON_RUN_AS_NODE=1` through untouched if present). Run it with a 60 s timeout; Ctrl+C cancels.
3. Replace BUFFER with the returned command (cursor at end), **never execute it** — the user reviews and presses Enter.
4. On error, restore the original line and show the one-line error with `zle -M`.
- A line `#` comment without the space, or `#!`, behaves as before.

### New CLI subcommands (`bin/cmdomen.js`)

```
cmdOmen ai "question"              stream an answer to stdout
cmdOmen ai --command "text"        print exactly one shell command (stdout) — used by zsh
cmdOmen ai --explain               read "command\nexit code\noutput" JSON from stdin, stream an explanation
cmdOmen ai setup                   interactive: choose backend (opencode-agentrouter | openai), base URL, model, API key (hidden input, saved to Keychain), then run testConnection()
cmdOmen ai status                  show backend, model, key present yes/no (never print the key)
cmdOmen tasks [--json]             list detected project tasks for the current folder
cmdOmen run <task-name>            run a detected task in the current shell (spawn with stdio inherit)
cmdOmen todo [add <text> | done <n> | rm <n>]   per-project to-do list
```

Update `--help`, README and `test/cli.test.js`.

### In the TUI

- Palette: "Ask AI…" (`a`) opens a one-line input inside the palette box; Enter streams the answer into a scrollable panel that replaces the palette; Esc closes. "Explain last error" (`e`) appears when the last block exited non-zero: take the block's command + its output (from the headless buffer between the `cmd=` marker and the next prompt, last 200 lines) and stream `explainError`. If the answer contains a ```sh block, offer "Insert fix" which types the command into the prompt without running it.
- Palette: "Tasks…" (`t`) lists `detectTasks(cwd)`; Enter types the task command into the active prompt (does not run it); "To-dos…" (`o`) shows the project's to-dos, Space toggles, `n` adds, `x` deletes.
- Use `registerMarker` on the headless terminal to remember where each command block starts.
- Status line: after a command that took ≥ 2 s, show `✓ 3.4s` or `✗ exit 1 · 3.4s` for 5 seconds.

## 9. Final checks

- `npm test` and `npm run test:pty` pass.
- Manually run `node bin/cmdomen.js` in Terminal.app and iTerm if available: tabs, palette, `# list big files here`, vim with mouse, Shift-drag copy, Ctrl+] then `c`.
- README fully updated (features, shortcuts, AI setup, tasks). Keep the tone of the existing README.
- Write your summary to `agent-tasks/A-DONE.md`.
