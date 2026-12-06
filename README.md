# CmdOmen

**A full-screen zsh terminal workbench with left-side tabs, inline command suggestions, multiline paste review, drag-to-copy, and live system stats.**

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

## Quick start

Requires Node.js 20+ and zsh 5.9+. Tested on macOS. Linux x64/arm64 is targeted but not yet verified. Native Windows is not supported for interactive mode.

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
| `exit` | Close the current tab; closing the last tab returns to your original shell |

## Copy, paste, and errors

- **Select and copy:** Drag across text in the terminal pane. Releasing the mouse copies the selection to your system clipboard. Hold **Shift** to select and copy while a program uses mouse tracking. Use your terminal's normal paste shortcut, such as **Cmd+V** on macOS. On Linux, auto-copy needs `wl-copy`, `xclip`, or `xsel` and a desktop clipboard.
- **Review long pastes:** At the zsh prompt, a multiline paste shows a violet badge such as `[39 lines pasted]`. Press **Enter** to expand it at the cursor for review and editing. Press **Enter** again to run it, or use **Ctrl+G** while it is staged to discard it. Single-line pastes insert directly. This requires a terminal with bracketed paste support.
- **Spot errors:** Nonzero exit statuses and common uncolored diagnostics are shown in red. CmdOmen preserves colors supplied by terminal programs. It cannot distinguish stderr from stdout once both enter the terminal pane.
- **Copy from programs:** tmux, nvim and SSH programs can copy with OSC 52. CmdOmen accepts UTF-8 clipboard writes up to 1 MiB and shows the same copy notice. Clipboard read requests are ignored.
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
- **Appearance:** Basalt, slate, and seafoam color the entire workbench. Apple Terminal uses a 256-color fallback. Explicit colors from terminal programs are preserved. Powerlevel10k, Starship, Oh My Zsh themes and Pure keep their own prompt automatically. Set `CMDOMEN_NATIVE_PROMPT=0` to force CmdOmen's prompt, `CMDOMEN_NATIVE_PROMPT=1` to always keep yours, or `NO_COLOR=1` to turn off CmdOmen's colors.
- **Private mode:** Skips user zsh startup files and starts with empty history. Commands are available in memory during the session, not saved by CmdOmen or loaded from existing history. This does not prevent commands you run from writing their own logs or files, or the terminal emulator from retaining scrollback.
- **Git and stats:** The right sidebar appears at 100 columns and 9 rows or more. It shows the active tab's Git branch, live CPU, estimated used/total RAM, and free space on `/`. In smaller windows, Git and stats move to the center footer as space allows. RAM usage is total minus OS-reported free memory and may differ from Activity Monitor. CPU and RAM refresh every two seconds, disk at most every 30 seconds. Sampling pauses when stats are hidden. In `--plain` mode, stats use the right prompt and pause while commands run; toggle them with `omen-stats off` or `omen-stats on`.
- **Terminal support:** Programs such as vim, htop and tmux receive pane-relative mouse clicks, drags and wheel events when they enable mouse tracking. Hold **Shift** to use CmdOmen selection or scrollback instead. In alternate-screen programs without mouse tracking, the wheel sends three Up/Down keys per step. SGR and legacy mouse encoding are supported; legacy coordinates stop at cell 223.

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
