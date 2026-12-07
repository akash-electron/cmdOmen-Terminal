# CmdOmen

**A full-screen zsh terminal workbench with live tabs, command suggestions, AI help, project tasks, and live system stats.**

[Quick start](#quick-start) · [Features](#features) · [Releases](https://github.com/akash-electron/cmdOmen-Terminal/releases) · [Report an issue](https://github.com/akash-electron/cmdOmen-Terminal/issues/new)

CmdOmen runs real zsh and terminal programs without a daemon, a cloud account, or changes to your shell profile.

```text
 Tabs (2)                 │ ◈  CmdOmen  / Workbench    Local zsh              @dev │  Git & Stats
       [+ New tab]        │atlas ❯ gh pr list                                      │
 › 1 atlas             ×  │                                                        │  Git main
    ○ Ready               │                                                        │
                          │                                                        │  CPU 12%
   2 api               ×  │                                                        │  RAM 9.2/16 GiB
    ● Running             │                                                        │  Disk 84 GiB free
                          │                                                        │
                          │                                                        │
                          │  ● Ready for input  |  ~/Developer/atlas               │
                          │  GitHub  /  List pull requests                         │
 Ctrl+] n                 │  Ctrl+] Commands  Right Insert                Tab 1/2  │
```

## Features

- **Find commands while you type.** Get project-aware history, Git and GitHub CLI suggestions, and real directory names. Right Arrow inserts a suggestion without running it.
- **Switch between live shells.** Each tab keeps its own working directory, input, scrollback, and running jobs. The left sidebar shows which tabs are busy.
- **Keep context in view.** Tabs are on the left, the shell and suggestions are in the center, and Git and stats have their own sidebar on the right. Scroll output with the wheel or keyboard; CmdOmen draws no scrollbar.
- **Copy by dragging, review before running.** A selection copies on release. Multiline pastes stay collapsed until you expand them for review.
- **Choose how you work.** Use `--plain` for the enhanced zsh prompt without the full-screen UI, or `--private` to skip user startup files and saved history.
- **Ask before running.** Type `# list big files here` to get a command at the prompt, ready for review. Ask questions or explain a failed command from the palette.
- **Keep project work close.** Insert detected project tasks from the palette and keep a per-project to-do list.

## Quick start

Requires Node.js 22+ and zsh 5.9+. Tested on macOS. Linux x64/arm64 is targeted but not yet verified. Native Windows is not supported for interactive mode.

Clone the repository and run CmdOmen from source:

```sh
git clone https://github.com/akash-electron/cmdOmen-Terminal.git
cd cmdOmen-Terminal
npm ci
node bin/cmdomen.js
```

To install `cmdOmen` for use from any folder, build and install the local package from the project folder:

```sh
npm pack
npm install -g ./cmdomen-0.5.1.tgz
```

Then launch from any folder:

```sh
cmdOmen .                     # Open in the current folder
cmdOmen "$HOME/path/to/project" # Open a different folder
```

The installed command is `cmdOmen`; the npm package is named `cmdomen`. With no path CmdOmen opens in the current folder; a path changes only the workspace's starting directory, not the shell you return to on exit. To run from the source without installing:

```sh
node bin/cmdomen.js                  # Open the full-screen workspace
node bin/cmdomen.js --no-stats       # Open with live stats hidden
node bin/cmdomen.js --private        # No user zsh config or saved history
node bin/cmdomen.js --plain          # Use an enhanced zsh prompt with no full-screen UI
NO_COLOR=1 node bin/cmdomen.js       # Keep the host terminal's text and background colors
node bin/cmdomen.js stats            # One-off snapshot, no interactive shell
node bin/cmdomen.js stats --json     # Snapshot for scripts
```

Open the command palette with **Ctrl+]**. Use **Up/Down** to select and **Enter** to choose, or **Esc** to return to the shell pane. Confirm **Exit CmdOmen** in the palette to close all tabs and return to your original shell. At an empty prompt, **Ctrl+D** shows an exit hint. CmdOmen does not block macOS shortcuts, window controls, or switching apps.

## Tabs

Click **+ New tab** to open a zsh shell in the active tab's current folder. Each tab shows its folder and shell status. Click the tab to switch, or click its **×** and choose **Close tab** to end that shell. You can close a background tab without switching to it. Closing the last tab returns to your original shell. If the list doesn't fit, scroll over the left sidebar. The sidebar narrows as the window shrinks and hides below 32 columns or 6 rows; keyboard shortcuts still work whenever the command palette is available.

| Shortcut | Action |
| --- | --- |
| **Ctrl+]**, then **n** | Open a tab |
| **Ctrl+]**, then **1–9** | Jump to a numbered tab |
| **Ctrl+]**, then **[** or **]** | Switch to the previous or next tab, wrapping at either end |
| **Ctrl+]**, then **w** | Confirm closing the current tab when multiple tabs are open |
| **Ctrl+]**, then **c** | Send Ctrl+] to the program, such as telnet or a serial console |
| **Ctrl+]**, then **a** | Ask AI in the palette; Enter opens the answer, Esc closes it |
| **Ctrl+]**, then **e** | Explain the last failed command; **i** inserts a suggested fix for review |
| **Ctrl+]**, then **t** | List project tasks; Enter inserts the selected command without running it |
| **Ctrl+]**, then **o** | Project to-dos; Space toggles, **n** adds, **x** deletes |
| `exit` | Close the current tab; closing the last tab returns to your original shell |

## Copy, paste, and errors

- **Select and copy:** Drag across text in the terminal pane. Releasing the mouse copies the selection to your system clipboard. Hold **Shift** to select and copy while a program uses mouse tracking. Use your terminal's normal paste shortcut, such as **Cmd+V** on macOS. On Linux, auto-copy needs `wl-copy`, `xclip`, or `xsel` and a desktop clipboard.
- **Review long pastes:** At the zsh prompt, a multiline paste inserts a violet chip such as `[60 lines pasted]` into your input, with the cursor after it. Several chips can coexist; identical labels gain `#2`, `#3`, and so on. Left/Right jumps over a chip, and Backspace after it or Delete before it removes the entire paste. Press **Enter** to expand every chip in place for review, then **Enter** again to run. **Ctrl+G** discards all chips and keeps the surrounding text. Editing inside a chip discards its hidden paste. Single-line pastes insert directly. Chips are underlined with `NO_COLOR`; set `CMDOMEN_PASTE_REVIEW=0` before launching to insert multiline text directly. This works in the workspace, Mac app and `--plain`, and requires bracketed paste support.
- **Spot errors:** Nonzero exit statuses and common uncolored diagnostics are shown in red. CmdOmen preserves colors supplied by terminal programs. It cannot distinguish stderr from stdout once both enter the terminal pane.
- **Copy from programs:** tmux, nvim and SSH programs can copy with OSC 52. CmdOmen accepts UTF-8 clipboard writes up to 1 MiB and shows the same copy notice. Clipboard read requests are ignored.
- **Scroll output:** Use the wheel or trackpad over the terminal pane, or **Shift+Page Up/Down** if the terminal passes those keys through. The header, sidebar, and footer stay in place. In Apple Terminal, check **View → Allow Mouse Reporting** for CmdOmen's selection and scrolling. Hold **Fn** while dragging if you want Apple Terminal's native selection instead.
- **Clear output:** At the prompt, **Ctrl+L** clears the pane and its scrollback without losing what you're typing or deleting zsh command history. **Cmd+K** also works if your terminal forwards it as a modified key (`CSI 107;9u`) or maps it to Ctrl+L. In iTerm2, map **Cmd+K** to **Send Hex Code** `0x0c` under **Profiles → Keys**. Apple Terminal handles **Cmd+K** itself; use **Ctrl+L** there to clear CmdOmen's pane.

## Edit while typing

| Key at the prompt | Action |
| --- | --- |
| Cmd+Left / Cmd+Right | Move to the start/end of the whole input, including all lines |
| Option/Alt+Left / Option/Alt+Right | Move backward/forward by a word |
| Backspace (Delete on Mac) / forward Delete | Delete one character, or an adjacent paste chip in one press |
| Option/Alt+Backspace or Ctrl+W | Delete the previous word, removing any chip it covers |
| Cmd+Backspace | Delete everything before the cursor across all lines, including chips |
| Cmd+Delete (fn+Cmd+Backspace) | Delete everything after the cursor across all lines, including chips |
| Ctrl+U | Delete back to the start of the current line, removing any chip it covers |
| Shift+Enter | Insert a literal newline without running the input |
| Click in the Mac app's input | Place the cursor at that cell; a click inside a paste chip moves after it |

The Mac app sends these shortcuts at the prompt. Other terminals must forward distinct key sequences: Cmd+Left/Right uses `CSI 1;9D/C`, Cmd+Backspace uses `CSI 127;9u`, Cmd+Delete uses `CSI 3;9~`, and Shift+Enter uses `CSI 13;2u`. In Apple Terminal, enable **Settings → Profiles → Keyboard → Use Option as Meta key** for **Option+Delete**, and use **Ctrl+U** for per-line deletion. In iTerm2, map **Option+Delete** to **Send Hex Code** `0x17`; Cmd+Backspace can send `0x1b 0x5b 0x31 0x32 0x37 0x3b 0x39 0x75`. Emacs and vi insert keymaps share these bindings.

## Suggestions

| Type | CmdOmen suggests |
| --- | --- |
| `cd ` (with a space) | Folders in the current directory, plus `..` to go up one level |
| `cd .` | `cd ..` first, then any matching hidden folders |
| `cd src/` or `cd ~/` | Folders under that path |
| `git st` or `gh pr li` | `git status` or `gh pr list` |
| `ls -l` or `journalctl -n ` | `ls -la` or `journalctl -n 50` |

**Right Arrow** inserts the highlighted suffix; only **Enter** runs the command. Use **Alt+/** to cycle matches (if your terminal does not send Alt as Meta, press **Esc** then **/**), **Ctrl+G** to dismiss, **Ctrl+R** for zsh history, or **Tab** for native completion. Directory suggestions handle spaces and shell metacharacters and reuse each directory listing while you type its prefix. Command examples are bundled locally. `gh` requires GitHub CLI, and Linux-specific examples may not run on macOS.

- **History:** CmdOmen reads up to 2,000 recent entries already loaded by zsh. Commands entered in the current Git project during this session rank ahead of general history and the bundled examples. For `cd `, CmdOmen suggests folders instead of historical commands. CmdOmen does not write another history file; outside private mode, zsh follows your usual history settings. In `--plain` mode, an existing `zsh-autosuggestions` plugin remains in charge.
- **Appearance:** Basalt, slate, and seafoam color the entire workbench. Apple Terminal uses a 256-color fallback. Explicit colors from terminal programs are preserved. Powerlevel10k, Starship, Oh My Zsh themes and Pure keep their own prompt automatically. Set `CMDOMEN_NATIVE_PROMPT=0` to force CmdOmen's prompt, `CMDOMEN_NATIVE_PROMPT=1` to always keep yours, or `NO_COLOR=1` to turn off CmdOmen's colors.
- **Private mode:** Skips user zsh startup files and starts with empty history. Commands are available in memory during the session, not saved by CmdOmen or loaded from existing history. This does not prevent commands you run from writing their own logs or files, or the terminal emulator from retaining scrollback.
- **Git and stats:** The right sidebar appears at 100 columns and 9 rows or more. It shows the active tab's Git branch, live CPU, estimated used/total RAM, and free space on `/`. In smaller windows, Git and stats move to the center footer as space allows. macOS RAM follows Activity Monitor's Memory Used calculation: active + wired + physically compressed pages − purgeable pages, using the page size from `vm_stat`. Linux uses `MemAvailable` from `/proc/meminfo`. If these counters fail, CmdOmen falls back to total minus free memory. CPU and RAM refresh every two seconds; `vm_stat` runs asynchronously once per sample with a one-second timeout. Disk refreshes at most every 30 seconds. Sampling pauses when stats are hidden. In `--plain` mode, stats use the right prompt and pause while commands run; toggle them with `omen-stats off` or `omen-stats on`.
- **Terminal support:** Programs such as vim, htop and tmux receive pane-relative mouse clicks, drags and wheel events when they enable mouse tracking. Hold **Shift** to use CmdOmen selection or scrollback instead. In alternate-screen programs without mouse tracking, the wheel sends three Up/Down keys per step. SGR and legacy mouse encoding are supported; legacy coordinates stop at cell 223.
- **Command context:** CmdOmen remembers each command's output in the terminal session so the palette can explain its last failure. Commands taking at least two seconds show their exit status and duration for five seconds. Hidden tabs keep their PTY size in sync after resizing the host.

## AI help

Run setup once from an interactive terminal:

```sh
cmdOmen ai setup
cmdOmen ai status
```

The default backend is **opencode-agentrouter**. Install and configure that CLI first; CmdOmen uses its own provider/model configuration through `opencode-agentrouter run --format json`. Leave the model blank in setup to keep the CLI's configured model, or enter its `provider/model#variant` identifier. CmdOmen resolves the CLI through your login shell PATH so it also works from the Mac app. It does not add client identity headers or change the provider configuration.

Choose **openai** in setup for an OpenAI-compatible HTTP endpoint. Enter its base URL (for example `http://localhost:8080/v1`), model and API type: `chat` for `/chat/completions`, or `responses` for `/responses`. On macOS the hidden API key input saves to Keychain (service `cmdOmen`, account `ai-api-key`). `CMDOMEN_AI_KEY` overrides Keychain; Linux uses this environment variable. Keep keys out of config files and command arguments.

Settings live in `~/.config/cmdomen/config.json`, or `$XDG_CONFIG_HOME/cmdomen/config.json`. Nested updates preserve other settings; writes are atomic with mode `0600`. Advanced AI settings include `ai.cliCommand`, `ai.cliArgs` (an argument array), `ai.cliModel`, `ai.headers` for non-secret extra HTTP headers, and `ai.timeoutMs` (default 120000). Invalid config falls back to defaults with one warning. No additional runtime dependencies are needed for AI.

At a zsh prompt, type **`# `** followed by a request and press Enter. The prompt shows `⠋ asking AI…`, then replaces the request with one command. **It never runs automatically.** Review and edit it, then press Enter to run. Ctrl+C cancels; failures restore the original request and show an error. The helper times out after 60 seconds. This works in the workspace and `--plain`. `#comment`, `#!` and reviewed multiline shell pastes retain their usual shell behavior.

The palette's **Ask AI…** action accepts one line, then streams an answer into a panel. Up/Down, Shift+Page Up/Down and the wheel scroll the answer; Esc closes it and cancels an unfinished request. **Explain last error** appears after a failed command and sends its command, exit status, working directory and recent output to the selected backend. Output is limited to the last 200 terminal lines and 6000 characters for the AI request. A single command in a `sh` code block enables **i Insert fix**, which only inserts it at an idle prompt. Review AI commands carefully, especially ones that change files.

AI requests send your question and relevant command context to your configured backend. CmdOmen does not save AI answers or command output to config or the to-do file. Your selected CLI/provider may retain its own conversations. Private mode controls zsh history and startup files; it uses the same AI backend when you request it.

Use AI outside the workspace too:

```sh
cmdOmen ai "How do I find large files in this folder?"
cmdOmen ai --command "list big files here"  # Exactly one command on stdout
printf '%s\n' '{"command":"false","exitCode":1,"output":"failed"}' | cmdOmen ai --explain
```

## Project tasks and to-dos

The palette's **Tasks…** action and `cmdOmen tasks` look for the nearest project directory containing Git metadata, `package.json`, `Makefile`, `justfile`, `Cargo.toml`, `go.mod`, `pyproject.toml` or a Compose file. Detection reads files; it never runs npm scripts, make targets or recipes. `just --summary` is used when available, with static parsing as a fallback. At most 200 tasks are returned.

Supported tasks include npm scripts (using pnpm, yarn or bun when their lockfile is present), Make and Just recipes, Cargo build/run/test, Go build/test, Python pytest/build, and Docker Compose up/down/logs. Python test/build tasks need the corresponding modules installed. Select a task with Up/Down and press Enter to insert it at the prompt. It runs only after you press Enter again. When started from a project subdirectory, the inserted command changes to the task's project root first.

```sh
cmdOmen tasks                  # Names and commands
cmdOmen tasks --json           # Structured task metadata
cmdOmen run dev                # Explicitly execute a detected task
cmdOmen run npm:test           # Use source:name when names overlap
cmdOmen todo
cmdOmen todo add "review tests"
cmdOmen todo done 1             # Toggle the numbered item
cmdOmen todo rm 1
```

**To-dos…** in the palette supports Up/Down, Space to toggle, **n** to add and **x** to remove. To-dos are grouped by absolute project root in `<configDir>/todos.json` with atomic `0600` writes. If the file is damaged, CmdOmen reports it and preserves the file for repair.

If your profile removes startup hooks, CmdOmen also tries the zsh line-editor bootstrap. If integration still fails to load after four seconds of shell output, a notice explains that suggestions and tab status are unavailable. Check whether your `.zshrc` replaces `precmd_functions` or the `zle-line-init` widget.

## Package and test

```sh
npm test
npm run test:pty      # Requires Python 3 and zsh 5.9+
npm pack
```

CmdOmen is not published to npm. After `npm pack`, use `npm exec --package ./cmdomen-0.5.1.tgz -- cmdOmen .` to run the archive without a global install.

## Feedback and license

When [reporting a bug](https://github.com/akash-electron/cmdOmen-Terminal/issues/new), include your OS, terminal app, Node.js and zsh versions, and the steps to reproduce it. Remove private paths and command history from any logs you share.

The repository is public, but no open-source license has been granted. The package is marked `UNLICENSED`.
