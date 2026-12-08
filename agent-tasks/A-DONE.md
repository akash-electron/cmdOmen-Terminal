# Session A handoff — 2026-12-07

All implementation work within Session A's ownership is complete, in task order. Nine commits contain only A-owned paths. Nothing was pushed. Two scope/access limitations are listed below.

## Changes

1. Removed private `shell/.zsh_history` and `shell/.zsh_sessions/`. Disabled Apple Terminal sessions before system zshrc runs; private shells unset history before startup can write it. Added normal/private PTY coverage.
2. Added palette `c` to send exactly one Ctrl+] to the active program, with help and README updates.
3. Added a tested mouse encoder, raw mouse metadata, SGR/legacy passthrough, tracking-mode filtering, Shift selection/copy, and alternate-screen wheel arrow keys. Legacy reports use raw bytes and respect the 223-cell limit.
4. Added validated OSC 52 clipboard writes, with strict UTF-8/base64 and a 1 MiB decoded limit. Clipboard reads are ignored.
5. Active tabs resize immediately; hidden tabs resize after a 250 ms debounce. The PTY regression checks `tput cols` before activating the hidden tab.
6. Auto-detected Powerlevel10k, Starship, Oh My Zsh themes and Pure; preserved explicit `CMDOMEN_NATIVE_PROMPT=0/1` overrides.
7. Added a guarded ZLE bootstrap fallback and a one-time four-second warning if integration does not load. Covered wiped precmd hooks and unavailable integration with PTYs.
8. Added the exact shared config/AI/tasks APIs, plus Session B's requested `reorderTodos(root, ids)` with exact-permutation validation. Config and to-do writes are atomic and mode 0600. Added CLI AI setup/status/command/explain, tasks/run and per-project to-dos. Added OSC command/exit/AI events, command markers/output capture, duration badges, AI/task/to-do panels, and review-only command insertion. `# request` works asynchronously in both TUI and plain mode, times out after 60 seconds, cancels with Ctrl+C, and restores input on failure. README documents setup, features, shortcuts and data handling.
9. Completed automated final checks, including real vim SGR mouse clicks and Shift-drag copying while the child tracks the mouse.

## Validation

- Final `PATH="/opt/homebrew/bin:$PATH" npm test`: **62 tests passed**, including the concurrent Session B app tests present at the time of this run.
- Final `PATH="/opt/homebrew/bin:$PATH" npm run test:pty`: **passed all 17 check groups**, including AI review/cancel/error flows in TUI and plain mode, explain-error context, insert-fix/task review, to-do changes, OSC clipboard, raw mouse reports, real vim, bootstrap recovery, background resize, and terminal restoration.
- Background resize repeated independently **10/10 passes** after correcting a test race that read the measurement file before its contents were written.
- `git diff --check`: passed.
- Used Homebrew **Node v25.8.1** because this shell's default Node is v20.19.6; shared requirements and Session B's engine declaration require Node 22+.
- AI tests use a local fake SSE HTTP server for chat/responses, a fake CLI resolved through login PATH, and a fake Keychain executable. Verified cancellation kills the CLI child and keys never enter its process arguments. No live provider prompt or real Keychain write was used for testing.
- Inspected installed `opencode-agentrouter --help`, `run --help`, and `models --help`; documented supported flags at the top of `lib/ai.js`.

## Commits, in task order

- `7ed6d4b` — Prevent private shell history and Apple Terminal sessions in package
- `ba93d85` — Forward Ctrl+] to programs from the command palette
- `eb1e8b5` — Forward program mouse tracking and alternate-screen wheel input
- `883b649` — Support bounded UTF-8 OSC 52 clipboard writes
- `b0f36e8` — Debounce host resize updates for background terminal tabs
- `13cc562` — Keep recognized user prompt themes unless explicitly overridden
- `20edec3` — Recover integration from wiped precmd hooks and warn when unavailable
- `b1c5669` — Add shared AI configuration, command blocks, tasks and project to-dos
- `e300fe1` — Verify vim mouse, Shift selection and final CLI integration checks

## Remaining outside Session A's ownership/access

- **Root release archives:** `cmdomen-0.1.0.tgz` through `cmdomen-0.5.1.tgz` remain because `00-shared.md` assigns neither session ownership of root archives, and the user explicitly restricted edits to owned paths. Requested coordinator cleanup in `REQUESTS.md`; Session B confirmed the same ownership limitation. The private files under `shell/` were removed as requested.
- **Terminal.app/iTerm manual checks:** desktop-control tool discovery returned no available tools, so no manual GUI verification is claimed. Real PTYs exercised tabs, palette, AI commands, vim mouse, Shift-copy and Ctrl+] forwarding. Host-specific manual GUI checks remain for someone with desktop access.
- `A-DONE.md` and coordination updates in `REQUESTS.md` are intentionally not committed: the user's commit restriction covers A-owned code paths, while these task files are handoff/coordination artifacts.

Session B's concurrent files and changes were not edited, staged, reset or discarded by A.
