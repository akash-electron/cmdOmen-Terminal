# CmdOmen

CmdOmen is a full-screen workbench for zsh. The terminal pane runs real programs, the sidebar shows your session and system, and the command palette keeps workspace controls one shortcut away. No daemon, cloud account, or changes to your shell profile.

```text
 ◈  CmdOmen  / Workbench    Local zsh                                                  @dev

 ╭─ Terminal ─────────────────────────────────────────────────╮  ╭─ Session ──────────────╮
 │ atlas ❯ gh pr list                                         │  │ ● Ready for input      │
 │                                                            │  │ Directory              │
 │                                                            │  │ ~/Developer/atlas      │
 │                                                            │  │ Git main               │
 │                                                            │  │ ────────────────────── │
 │                                                            │  │ System                 │
 │                                                            │  │ CPU 12%         ─┄┄┄┄┄ │
 │                                                            │  │ RAM 9.2/16 GiB  ───┄┄┄ │
 │                                                            │  │ Disk 84 GiB free       │
 │                                                            │  │ ────────────────────── │
 │                                                            │  │ Suggestion             │
 │                                                            │  │ GitHub                 │
 │                                                            │  │ List pull requests     │
 ╰────────────────────────────────────────────────────────────╯  ╰────────────────────────╯
  Ctrl+] Commands  Right Insert  Ctrl+R History  Ctrl+L Clear                 exit  Leave
```

## Try it locally

Requires Node.js 20+ and zsh 5.9+. The workspace uses a prebuilt PTY for macOS and Linux on x64/arm64. Tested on macOS. Native Windows is not supported for interactive mode.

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

Open the command palette with **Ctrl+]**. Use **Up/Down** to select and **Enter** to choose, or **Esc** to return to the shell pane. Type `exit` or confirm **Exit CmdOmen** in the palette to return to your original shell. At an empty prompt, **Ctrl+D** reminds you how to exit instead of closing the workspace. CmdOmen does not block macOS shortcuts, window controls, or switching apps.

## Copy, paste, and errors

- **Select and copy:** Drag across text in the terminal pane. Releasing the mouse copies the selection to your system clipboard. Use your terminal's normal paste shortcut, such as **Cmd+V** on macOS. On Linux, auto-copy needs `wl-copy`, `xclip`, or `xsel` and a desktop clipboard.
- **Review long pastes:** At the zsh prompt, a multiline paste shows a violet badge such as `[39 lines pasted]`. Press **Enter** to expand it at the cursor for review and editing. Press **Enter** again to run it, or use **Ctrl+G** while it is staged to discard it. Single-line pastes insert directly. This requires a terminal with bracketed paste support.
- **Spot errors:** Nonzero exit statuses and common uncolored diagnostics are shown in red. CmdOmen preserves colors supplied by terminal programs. It cannot distinguish stderr from stdout once both enter the terminal pane.
- **Scroll output:** Use the wheel or trackpad over the terminal pane, or **Shift+Page Up/Down** if the terminal passes those keys through. The header, sidebar, and footer stay in place. In Apple Terminal, check **View → Allow Mouse Reporting** for CmdOmen's selection and scrolling. Hold **Fn** while dragging if you want Apple Terminal's native selection instead.
- **Clear output:** At the prompt, **Ctrl+L** clears the pane and its scrollback without losing what you're typing or deleting zsh command history. **Cmd+K** also works if your terminal forwards it as a modified key (`CSI 107;9u`) or maps it to Ctrl+L. In iTerm2, map **Cmd+K** to **Send Hex Code** `0x0c` under **Profiles → Keys**. Apple Terminal handles **Cmd+K** itself; use **Ctrl+L** there to clear CmdOmen's pane.

## Delete while typing

| Key at the prompt | Action |
| --- | --- |
| Backspace (Delete on Mac) | Delete one character |
| Option/Alt+Backspace or Ctrl+W | Delete the previous word |
| Cmd+Backspace or Ctrl+U | Delete back to the start of the line, keeping text after the cursor |

The modifier shortcuts work only if the terminal sends a distinct key sequence. In Apple Terminal, enable **Settings → Profiles → Keyboard → Use Option as Meta key** for **Option+Delete**, and use **Ctrl+U** for line deletion. In iTerm2, you can map **Option+Delete** to **Send Hex Code** `0x17` and **Cmd+Delete** to `0x15` under **Profiles → Keys**.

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
- **Appearance:** Basalt, slate, and seafoam color the entire workbench. Apple Terminal uses a 256-color fallback. Explicit colors from terminal programs are preserved. Set `NO_COLOR=1` to turn off CmdOmen's colors, or `CMDOMEN_NATIVE_PROMPT=1` to keep your zsh prompt inside the workbench.
- **Private mode:** Skips user zsh startup files and starts with empty history. Commands are available in memory during the session, not saved by CmdOmen or loaded from existing history. This does not prevent commands you run from writing their own logs or files, or the terminal emulator from retaining scrollback.
- **Stats:** The sidebar shows live CPU, estimated used/total RAM, and free disk space for `/` beside your current directory and Git branch. On narrow windows, the stats move into the footer. RAM usage is total minus OS-reported free memory and may differ from Activity Monitor. CPU and RAM refresh every two seconds, disk at most every 30 seconds. Sampling pauses when stats are hidden. In `--plain` mode, stats use the right prompt and pause while commands run; toggle them with `omen-stats off` or `omen-stats on`.
- **Terminal support:** CmdOmen runs interactive terminal programs in its own terminal pane. It uses the mouse wheel for shell scrollback and does not pass mouse events through to nested programs or application clipboard sequences to the host. Use `--plain` if you need those modes.

## Package and test

```sh
npm test
npm run test:pty      # Requires Python 3 and zsh 5.9+
npm pack
```

Use `npm exec --package ./cmdomen-0.5.1.tgz -- cmdOmen .` to try the archive locally without a global install. Once published, the intended entry point is `npx cmdomen`.
