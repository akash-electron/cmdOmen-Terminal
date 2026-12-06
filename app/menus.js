import { Menu, shell } from 'electron';

export const shortcuts = [
  ['New tab', 'Cmd+T', 'new-tab'], ['Close pane or tab', 'Cmd+W', 'close'],
  ['Split right', 'Cmd+D', 'split-right'], ['Split down', 'Cmd+Shift+D', 'split-down'],
  ['Focus adjacent pane', 'Cmd+Option+Arrow', 'focus-pane'], ['Zoom pane', 'Cmd+Shift+Enter', 'zoom-pane'],
  ['Switch tab', 'Cmd+1…9', 'switch-tab'], ['Previous tab', 'Cmd+Shift+[', 'previous-tab'], ['Next tab', 'Cmd+Shift+]', 'next-tab'],
  ['Tab sidebar', 'Cmd+B', 'toggle-tabs'], ['Context sidebar', 'Cmd+Shift+B', 'toggle-context'],
  ['Find', 'Cmd+F', 'find'], ['Command palette', 'Cmd+K / Cmd+P', 'palette'], ['AI panel', 'Cmd+I', 'ai'],
  ['Previous block', 'Cmd+Up', 'previous-block'], ['Next block', 'Cmd+Down', 'next-block'], ['Select block output', 'Cmd+Shift+A', 'select-block'],
  ['Increase font', 'Cmd+=', 'font-up'], ['Decrease font', 'Cmd+-', 'font-down'], ['Reset font', 'Cmd+0', 'font-reset'],
  ['Settings', 'Cmd+,', 'settings'], ['Quake window (opt in)', 'Ctrl+`', 'quake'],
];

export function installMenu(dispatch, settings, newWindow) {
  const item = (label, accelerator, action) => ({ label, accelerator, click: () => dispatch(action) });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'cmdOmen', submenu: [{ role: 'about' }, { type: 'separator' }, { label: 'Settings…', accelerator: 'CmdOrCtrl+,', click: settings }, { type: 'separator' }, { role: 'services' }, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' }] },
    { label: 'Shell', submenu: [item('New Tab', 'CmdOrCtrl+T', 'new-tab'), { label: 'New Window', accelerator: 'CmdOrCtrl+N', click: newWindow }, item('Close Pane or Tab', 'CmdOrCtrl+W', 'close'), { type: 'separator' }, item('Split Right', 'CmdOrCtrl+D', 'split-right'), item('Split Down', 'CmdOrCtrl+Shift+D', 'split-down'), item('Zoom Pane', 'CmdOrCtrl+Shift+Return', 'zoom-pane'), { type: 'separator' }, item('Previous Block', 'CmdOrCtrl+Up', 'previous-block'), item('Next Block', 'CmdOrCtrl+Down', 'next-block'), item('Select Block Output', 'CmdOrCtrl+Shift+A', 'select-block'), item('Clear Output', 'CmdOrCtrl+L', 'clear-output')] },
    { label: 'Edit', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }, { type: 'separator' }, item('Find…', 'CmdOrCtrl+F', 'find'), item('Command Palette…', 'CmdOrCtrl+K', 'palette'), item('Quick Open…', 'CmdOrCtrl+P', 'palette')] },
    { label: 'View', submenu: [item('Tab Sidebar', 'CmdOrCtrl+B', 'toggle-tabs'), item('Context Sidebar', 'CmdOrCtrl+Shift+B', 'toggle-context'), item('Ask AI', 'CmdOrCtrl+I', 'ai'), item('Project Tasks', undefined, 'tasks'), { type: 'separator' }, item('Increase Font Size', 'CmdOrCtrl+=', 'font-up'), item('Decrease Font Size', 'CmdOrCtrl+-', 'font-down'), item('Reset Font Size', 'CmdOrCtrl+0', 'font-reset'), { type: 'separator' }, { role: 'togglefullscreen' }] },
    { label: 'Window', submenu: [{ role: 'minimize' }, { role: 'zoom' }, { type: 'separator' }, item('Previous Tab', 'CmdOrCtrl+Shift+[', 'previous-tab'), item('Next Tab', 'CmdOrCtrl+Shift+]', 'next-tab'), ...Array.from({ length: 9 }, (_, i) => item(`Tab ${i + 1}`, `CmdOrCtrl+${i + 1}`, `tab-${i + 1}`)), ...['Left', 'Right', 'Up', 'Down'].map((direction) => item(`Focus ${direction} Pane`, `CmdOrCtrl+Alt+${direction}`, `focus-${direction.toLowerCase()}`)), { type: 'separator' }, { role: 'front' }] },
    { label: 'Help', submenu: [item('Keyboard Shortcuts', undefined, 'shortcuts'), { label: 'cmdOmen on GitHub', click: () => shell.openExternal('https://github.com/akash-electron/cmdOmen-Terminal') }] },
  ]));
}
