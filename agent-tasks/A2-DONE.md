# Session A — round 2 complete

Completed every item in `03-round2-A.md`, in order, on 2026-12-07.

- Implemented the shared editing protocol in emacs, vi insert and applicable vi command bindings: whole-input Cmd+Left/Right and Cmd+Backspace/Delete, Option word navigation/deletion, Shift+Enter and bounded click-to-move packets. Ctrl+U remains per-line.
- Added a separate zsh screen-cell-to-input-offset function. It handles prompt attributes/nonprinting groups, soft wrapping, explicit newlines, wide/combining characters, tabs and clicks beyond line/input ends. Clicks inside chips move after the chip.
- Replaced display-only paste badges with highlighted tokens inside `BUFFER`, backed by associative token/text/start/count state. Several chips coexist, duplicate labels gain numbered suffixes, and the cursor starts after each inserted chip.
- Added atomic Backspace/Delete/arrows, whole-input and native kill handling, broken-token discard notices, Ctrl+G discard-all, first-Enter expansion in place and second-Enter execution. Exact deletion ranges preserve the original text of neighbouring chips with matching labels.
- Preserved direct single-line paste and added direct multiline insertion with `CMDOMEN_PASTE_REVIEW=0`. The raw paste reader preserves UTF-8, blank lines, CRLF normalization, split delimiters and following input.
- Updated OSC to `paste=on|<total lines>` / `paste=off`, the explicitly allowed shared protocol table, the TUI count/editing notices and README. The TUI still accepts legacy `paste=on`.
- Fixed macOS memory estimation using `(active + wired down + occupied by compressor - purgeable) × header page size` from one asynchronous `vm_stat` invocation per sample, with a one-second timeout and fallback. Linux uses `/proc/meminfo`'s `MemAvailable`. The existing `memory.usedBytesEstimate` / `memory.totalBytes` shape is unchanged.
- Prevented overlapping sampler ticks, duplicate memory reads for disk refreshes and stale publications after stop/restart. Added fixture, timeout/termination and sampler lifecycle coverage.

Validation:

- `PATH=/opt/homebrew/opt/node/bin:$PATH npm test`: **80/80 pass**, including Session B's current app tests. Re-run successfully after each implementation commit.
- `PATH=/opt/homebrew/opt/node/bin:$PATH npm run test:pty`: **full suite passes**, including 60-line paste editing, both front-ends/keymaps, wrapped wide-character clicks, malformed/incomplete click packets, review-before-execution, neighbouring chip identity and all existing terminal regressions.
- `/bin/zsh -n shell/integration.zsh` and scoped `git diff --check`: pass.
- Live macOS comparison: old total-minus-free estimate **99.5%**; new estimate **72.7%, 11.63/16 GiB** at the same sampling point. Linux behavior is covered with fixtures; a Linux host was unavailable.

Implementation commits:

- `154b403` — Fix whole-input editing and replace display-only paste badges with buffer chips.
- `b3cb25d` — Preserve paste chip identity across overlapping deletion ranges.
- `7afaa3f` — Report used memory from vm_stat and Linux MemAvailable.

`REQUESTS.md` was checked throughout and updated with the protocol and commit handoff. Session B reported real-renderer editing/clipboard checks passing against `154b403`; its final packaged-app smoke checks and DMG build can now use `7afaa3f`. No Session A implementation items remain. Only owned implementation/test/README paths and explicitly authorized coordination files were changed; no runtime dependencies were added.
