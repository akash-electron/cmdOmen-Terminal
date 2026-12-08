# Round 2 — Session B (Mac app polish)

Same rules as `00-shared.md` (re-read it). You own `app/`, `build/`, `scripts/`, `test/app-*.test.js`, `package.json`, `package-lock.json`, `.gitignore`, `docs/APP.md`, and this round also the old root archives `cmdomen-*.tgz` (delete them with `git rm` if tracked, else `rm`). Session A is changing `shell/` and `lib/` at the same time.

The user tested the app and asked for this (translated from Hindi), **in this priority order**:

1. Paste / cursor / delete behaviour is broken (details in section 1).
2. One single top row: "the cmdOmen title, the toolbar icons you put on top, and the Git & Stats / Tasks / AI tabs must all be in **one row**, perfectly aligned."
3. Smooth animations when clicking To-dos, Git & Stats, Tasks etc.
4. "Make it better — better than it is now."

Look at the current UI first: run `npm run app`, and capture `screencapture -l <windowid>` screenshots into `build/screens/before-*.png`.

## 1. Editing keys, paste chip, click-to-move

Session A implements the zsh side; you implement the app side of this protocol (identical table in `03-round2-A.md`):

| Keys | Send when `pane.prompt` is true (zsh at prompt, normal buffer) | Send otherwise (vim, less, ssh…) |
| --- | --- | --- |
| Cmd+Left | `\e[1;9D` | `\x01` (Ctrl+A) |
| Cmd+Right | `\e[1;9C` | `\x05` (Ctrl+E) |
| Option+Left / Right | `\e[1;3D` / `\e[1;3C` | `\eb` / `\ef` |
| Cmd+Backspace | `\e[127;9u` | `\x15` (Ctrl+U) |
| Cmd+Delete | `\e[3;9~` | `\x0b` (Ctrl+K) |
| Shift+Enter | `\e[13;2u` | `\r` |
| single click inside the current input | `\e[9999~R<row>C<col>G` | nothing (normal xterm behaviour) |

- Do it in `term.attachCustomKeyEventHandler` (keydown only; return `false` after sending so xterm does not also send its own bytes). Do not break Cmd+C copy, Cmd+V paste, Cmd+K palette, Cmd+Up/Down block jumps or the menu accelerators.
- **Click-to-move**: on `mouseup` within 4 px and 300 ms of `mousedown`, left button, no modifiers, no selection, `pane.prompt === true`, normal buffer: convert the mouse position to a buffer cell (use xterm's cell dimensions from `term._core._renderService.dimensions.css.cell` guarded with a fallback measuring `.xterm-rows` / rows, and `buffer.viewportY`). Only if the cell is on a row between the prompt start row (`pane.promptMarker.line`) and the last row of the input (cursor row or last non-empty row after it): send `row = cellRow - promptMarker.line`, `col`. Put the pure math in `app/renderer/click-to-move.js` and unit-test it.
- **Paste chip UI**: parse `paste=on|<n>` (and still accept `paste=on`). The bottom banner becomes a small floating pill `▤ 60 lines pasted · ↵ review · ⌫ remove · ⌃G discard` with an enter/leave animation. Remove the old `pane.pasteLines` guessing.
- Setting **Terminal → Review multi-line pastes** (`terminal.confirmMultilinePaste`) → spawn shells with `CMDOMEN_PASTE_REVIEW=0` when it is off (new tabs/panes; say so under the toggle).
- Make sure **selecting text never pastes**: copy-on-select writes the clipboard only; add a test for the handler logic.
- The zsh side lands from Session A during this round. Build your side first; before the final smoke test, check `git log -- shell/` and `agent-tasks/REQUESTS.md` until A has committed it (poll every few minutes while you work on sections 2–5).
- Smoke-test the whole table in the packaged app with a real shell (type text, paste 60 lines from the clipboard, press each key, check `BUFFER` via `print -r -- $BUFFER` after expanding).

## 2. One unified title bar row

Replace the three separate headers (sidebar brand with 56 px top padding, `.workspace-titlebar`, `.context-selector`) with **one title bar row** that spans the full window width, height 44 px, one continuous bottom border, every item vertically centred on the same line as the macOS traffic lights:

```
[● ● ●]  ◈ cmdOmen   [+]   │  ~/path/to/project   ⑂ main      [⌕] [✦] [⊟] [◫]   │   [ Git & Stats | Tasks | AI ]
 ← left column width →        ← center column width →                                ← right column width →
```

- Set `trafficLightPosition` so the lights are centred in the 44 px row (≈ `{ x: 16, y: 15 }`; verify by screenshot and adjust).
- Implement it as one grid row above the three columns (`grid-template-rows: 44px 1fr`), with the column widths shared so the row segments line up exactly with the sidebars below and follow them when a sidebar is collapsed/resized (animate the column width change).
- The right part is a **segmented control** with a sliding highlight (not underlined tabs). Toolbar buttons are 28 px icon buttons with tooltips showing shortcuts.
- The whole row is `-webkit-app-region: drag` except the controls. Double-click on empty title bar space zooms the window (`BrowserWindow.isMaximized` toggle via IPC, respecting the user's "double-click title bar" system preference if available through `systemPreferences.getUserDefault('AppleActionOnDoubleClick', 'string')`).
- Remove the duplicate path display (the pane header path can stay small inside split panes but must not repeat the title bar when there is a single pane).

## 3. Motion

Add a small motion system in `styles.css` (CSS variables `--ease-out: cubic-bezier(.2,.8,.2,1)`, `--fast: 140ms`, `--medium: 220ms`) and use it everywhere; honour `prefers-reduced-motion: reduce` (turn transitions into instant changes).
- Segmented control: highlight slides between Git & Stats / Tasks / AI; the panel content cross-fades + slides 8 px.
- To-dos: new item slides/fades in; checking draws the check mark (stroke-dashoffset) and fades/strikes the text; deleting collapses the row height; drag-reorder has a lifted shadow and others move smoothly (FLIP).
- Tasks: groups expand/collapse with height animation; run button press feedback.
- Git & Stats: numbers tween (requestAnimationFrame, 300 ms); sparklines become smooth area charts that animate new points in.
- Tabs in the left sidebar: active indicator slides; new tab grows in; closing collapses.
- Palette, find bar, dialogs: scale(.98)+fade in, fade out.
- Sidebars collapse/expand by animating width, terminal refits once after the transition ends (not every frame).

## 4. Stats panel correctness

The CPU/Memory/Disk graphs were flat lines. Make the graphs actually reflect the sample history (fixed 0–100 % scale, at least the last 60 samples, gradient area fill, current value dot). Memory will become correct when Session A lands the `vm_stat` fix in `lib/metrics.js`; until then don't work around it in the app.

## 5. "Better than now" polish

- Tighter, cleaner left tab list: 40 px rows, folder name + small branch/status line, hover close button, active tab with a left accent bar, keyboard reordering.
- Pane header only when there are splits; focused pane gets a subtle accent outline.
- Empty states and the AI panel input look like a polished chat composer (auto-growing textarea, ⌘↵ to send, stop button while streaming).
- Consistent 8 px spacing grid, 1 px separators, all icons same stroke width.
- Check contrast (existing theme test) and the light theme too.

## 6. Verify and ship

- `npm test` passes; add `test/app-*.test.js` for the key mapping table, click-to-move math, paste OSC parsing, motion-reduced CSS presence, title bar column alignment helper.
- `npm run app`: screenshots after the changes into `build/screens/after-*.png` (main, split, palette, each right-panel tab, settings, a 60-line paste chip).
- `npm run dist` → new DMG in `release/`, then `node scripts/verify-dmg.mjs`.
- Write `agent-tasks/B2-DONE.md` (what changed, screenshots list, anything left).
