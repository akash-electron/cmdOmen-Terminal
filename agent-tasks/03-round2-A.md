# Round 2 — Session A (zsh integration, shared core, CLI)

Same rules as `00-shared.md` (re-read it). You own `bin/`, `lib/`, `shell/`, `test/` (not `test/app-*`), `README.md`. Session B is working on the Mac app at the same time and depends on the **input protocol** in section 1 — implement it exactly.

The user tested the Mac app and reported (translated from Hindi):
1. "When I paste something it shows `[N lines pasted]`. When I press Cmd+Left/Right the cursor should jump to the far right, it doesn't. When there are 60 pasted lines and the cursor is at the far right and I delete, all 60 lines should go away in one go — they don't."
2. Memory always shows ~99 % on macOS.

## 1. Editing protocol (shared with Session B)

The app sends these byte sequences **only while zsh is at the prompt** (`prompt=on`). Bind them in all of `emacs`, `viins` (and where it makes sense `vicmd`) in `shell/integration.zsh`, in both TUI and app sessions:

| Keys in the app | Bytes sent | Widget behaviour |
| --- | --- | --- |
| Cmd+Left | `\e[1;9D` | cursor to the **start of the whole input** (CURSOR=0), even for multi-line input |
| Cmd+Right | `\e[1;9C` | cursor to the **end of the whole input** |
| Option+Left / Option+Right | `\e[1;3D` / `\e[1;3C` (also keep `\eb` / `\ef`) | backward-word / forward-word |
| Cmd+Backspace | `\e[127;9u` | delete **everything before the cursor in the whole input** (all lines), and discard a staged paste that lies before the cursor |
| Cmd+Delete (fn+Cmd+Backspace) | `\e[3;9~` | delete everything after the cursor in the whole input |
| Option+Backspace | `\e\x7f` | backward-kill-word (already bound) |
| Shift+Enter | `\e[13;2u` | insert a literal newline (multi-line command editing, like Warp) |
| Mouse click at a position in the input | `\e[9999~R<row>C<col>G` | move the cursor to that cell (see below) |

The old `\e[127;9u` → `backward-kill-line` binding becomes the new whole-input widget. Ctrl+U keeps its current per-line meaning.

**Click-to-move (`\e[9999~…G`)**: bind `\e[9999~` to a widget that reads the rest with `read -k 1` (max 20 chars, 0.2 s timeout per char, abort on anything that is not `R`, digits, `C`, `G`). `row` is the 0-based screen row counted from the row where the prompt starts (wrapped rows count), `col` is the 0-based cell column. Compute the target offset from the prompt's rendered width (`${(%%)PS1}` with `%{…%}` stripped, measured with `${(m)#…}`), the buffer's lines (`\n`) and soft wrapping at `$COLUMNS`, using `${(m)#char}` for wide characters. Clicking past the end of a line puts the cursor at that line's end; clicking past the last line puts it at the end of the input. Clicking inside a paste chip (section 2) puts the cursor after the chip. Unit-test the offset computation as a separate zsh function via `test/session.py`, and as a JS mirror if you add one.

## 2. Paste chip instead of the display-only badge

Today the staged paste lives in `_cmdomen_paste` and the badge is drawn with `POSTDISPLAY`, which zsh always draws **after the cursor** — that is why the cursor looks stuck on the left of the badge and why no editing key can remove it.

Replace it with a **chip inside BUFFER**:
- On a multi-line bracketed paste at the prompt, insert a placeholder token at the cursor, e.g. `[60 lines pasted]` (`[1 line pasted]` style as today; if the same token already exists, add ` #2`, ` #3`). Keep the real text in an associative array `token → text`. Highlight the token with `region_highlight` (same violet style; `underline` with `NO_COLOR`). The cursor ends **after** the chip.
- Several chips can coexist (paste twice).
- **Atomic editing**: Backspace right after a chip deletes the whole chip (and its text); Delete right before a chip deletes it; Left/Right arrows jump over a chip in one press; Cmd+Backspace / Cmd+Delete / Ctrl+U / Ctrl+W / kill-whole-line remove the chips they cover. Any other edit that breaks a chip's text (e.g. typing inside it) removes that chip entirely and shows `zle -M 'Paste discarded'`.
- **Enter** with chips present: expand every chip in place into its real text (cursor at end) and do not run — exactly like today's "review" step. Enter again runs.
- **Ctrl+G** discards all chips.
- OSC: send `paste=on|<total lines>` while any chip exists and `paste=off` when none. Session B updates its parser for the count. Document the new format in the table in `00-shared.md` section 2 (you may edit that one table).
- Respect `CMDOMEN_PASTE_REVIEW=0` in the environment: then multi-line pastes are inserted directly as real text (no chip).
- Single-line pastes insert directly, as today.
- Update the CLI TUI's paste notice and README.
- PTY tests: paste 60 lines → chip appears, cursor after chip; Backspace once removes all 60 lines; paste + Cmd+Left/Cmd+Right moves start/end; Cmd+Backspace with typed text + chip clears everything before cursor; Enter expands, second Enter runs; Shift+Enter inserts a newline; click-to-move lands on the right characters in a wrapped multi-line buffer with a wide character.

## 3. Real memory usage on macOS (`lib/metrics.js`)

`total - os.freemem()` counts the file cache as used, so macOS always shows ~99 %. On darwin compute used memory like Activity Monitor's "Memory Used": `(pages active + pages wired down + pages occupied by compressor - pages purgeable) × page size` from `vm_stat` (parse the page size from its header). Run `vm_stat` at most once per sample, asynchronously, with a 1 s timeout, and fall back to the old formula if it fails. Keep the returned shape (`memory.usedBytesEstimate`, `memory.totalBytes`) so the app needs no change. Linux: use `MemAvailable` from `/proc/meminfo`. Test the parsers with fixture text.

## 4. Done

`npm test` and `npm run test:pty` pass. Commit only your paths. Write `agent-tasks/A2-DONE.md`.
