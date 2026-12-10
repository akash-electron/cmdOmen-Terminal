import electron from 'electron';

const { Menu, shell } = electron;

export function shortcutTable(platform = process.platform) {
  if (platform === 'win32') return [
    ['New tab', 'Ctrl+Shift+T', 'new-tab'], ['New window', 'Ctrl+Shift+N', 'new-window'], ['Close pane or tab', 'Ctrl+Shift+W', 'close'],
    ['Split right', 'Ctrl+Shift+D', 'split-right'], ['Split down', 'Ctrl+Shift+E', 'split-down'], ['Focus adjacent pane', 'Alt+Arrow', 'focus-pane'],
    ['Zoom pane', 'Ctrl+Shift+Enter', 'zoom-pane'], ['Switch tab', 'Ctrl+Alt+1…9', 'switch-tab'], ['Previous tab', 'Ctrl+Shift+Tab', 'previous-tab'],
    ['Next tab', 'Ctrl+Tab', 'next-tab'], ['Tab sidebar', 'Ctrl+Shift+B', 'toggle-tabs'], ['Context sidebar', 'Ctrl+Alt+B', 'toggle-context'],
    ['Find', 'Ctrl+Shift+F', 'find'], ['Command palette', 'Ctrl+Shift+P / Ctrl+Shift+K', 'palette'], ['AI panel', 'Ctrl+Shift+I', 'ai'],
    ['Previous block', 'Ctrl+Shift+Up', 'previous-block'], ['Next block', 'Ctrl+Shift+Down', 'next-block'], ['Select block output', 'Ctrl+Shift+A', 'select-block'],
    ['Clear output', 'Ctrl+Shift+L', 'clear-output'], ['Increase font', 'Ctrl+=', 'font-up'], ['Decrease font', 'Ctrl+-', 'font-down'],
    ['Reset font', 'Ctrl+0', 'font-reset'], ['Settings', 'Ctrl+,', 'settings'], ['Copy', 'Ctrl+Shift+C', 'copy'], ['Paste', 'Ctrl+Shift+V', 'paste'],
    ['Quake window (opt in)', 'Ctrl+`', 'quake'],
  ];
  return [
    ['New tab', 'Cmd+T', 'new-tab'], ['Close pane or tab', 'Cmd+W', 'close'], ['Split right', 'Cmd+D', 'split-right'], ['Split down', 'Cmd+Shift+D', 'split-down'],
    ['Focus adjacent pane', 'Cmd+Option+Arrow', 'focus-pane'], ['Zoom pane', 'Cmd+Shift+Enter', 'zoom-pane'], ['Switch tab', 'Cmd+1…9', 'switch-tab'],
    ['Previous tab', 'Cmd+Shift+[', 'previous-tab'], ['Next tab', 'Cmd+Shift+]', 'next-tab'], ['Tab sidebar', 'Cmd+B', 'toggle-tabs'], ['Context sidebar', 'Cmd+Shift+B', 'toggle-context'],
    ['Find', 'Cmd+F', 'find'], ['Command palette', 'Cmd+K / Cmd+P', 'palette'], ['AI panel', 'Cmd+I', 'ai'], ['Previous block', 'Cmd+Up', 'previous-block'],
    ['Next block', 'Cmd+Down', 'next-block'], ['Select block output', 'Cmd+Shift+A', 'select-block'], ['Clear output', 'Cmd+L', 'clear-output'],
    ['Increase font', 'Cmd+=', 'font-up'], ['Decrease font', 'Cmd+-', 'font-down'], ['Reset font', 'Cmd+0', 'font-reset'], ['Settings', 'Cmd+,', 'settings'],
    ['Quake window (opt in)', 'Ctrl+`', 'quake'],
  ];
}

export const shortcuts = shortcutTable();

function acceleratorTable(platform) {
  const windows = platform === 'win32';
  const mod = windows ? 'Ctrl' : 'CmdOrCtrl';
  return {
    newTab: windows ? 'Ctrl+Shift+T' : `${mod}+T`, newWindow: windows ? 'Ctrl+Shift+N' : `${mod}+N`, close: windows ? 'Ctrl+Shift+W' : `${mod}+W`,
    splitRight: windows ? 'Ctrl+Shift+D' : `${mod}+D`, splitDown: windows ? 'Ctrl+Shift+E' : `${mod}+Shift+D`, zoom: windows ? 'Ctrl+Shift+Enter' : `${mod}+Shift+Return`,
    previousBlock: windows ? 'Ctrl+Shift+Up' : `${mod}+Up`, nextBlock: windows ? 'Ctrl+Shift+Down' : `${mod}+Down`, selectBlock: windows ? 'Ctrl+Shift+A' : `${mod}+Shift+A`,
    clear: windows ? 'Ctrl+Shift+L' : `${mod}+L`, find: windows ? 'Ctrl+Shift+F' : `${mod}+F`, palette: windows ? 'Ctrl+Shift+K' : `${mod}+K`, quickOpen: windows ? 'Ctrl+Shift+P' : `${mod}+P`,
    tabs: windows ? 'Ctrl+Shift+B' : `${mod}+B`, context: windows ? 'Ctrl+Alt+B' : `${mod}+Shift+B`, ai: windows ? 'Ctrl+Shift+I' : `${mod}+I`,
    fontUp: windows ? 'Ctrl+=' : `${mod}+=`, fontDown: windows ? 'Ctrl+-' : `${mod}+-`, fontReset: windows ? 'Ctrl+0' : `${mod}+0`, settings: windows ? 'Ctrl+,' : `${mod}+,`,
    previousTab: windows ? 'Ctrl+Shift+Tab' : `${mod}+Shift+[`, nextTab: windows ? 'Ctrl+Tab' : `${mod}+Shift+]`,
    tab: (index) => windows ? `Ctrl+Alt+${index}` : `${mod}+${index}`, focus: (direction) => windows ? `Alt+${direction}` : `${mod}+Alt+${direction}`,
  };
}

export function installMenu(dispatch, settings, newWindow, checkUpdates = () => {}) {
  const win32 = process.platform === 'win32';
  const keys = acceleratorTable(process.platform);
  // On Windows the renderer handles every shortcut (editing.js windowsShortcut),
  // so menu items only show the keys; registering them too would fire twice.
  const registerAccelerator = !win32;
  const item = (label, accelerator, action) => ({ label, accelerator, registerAccelerator, click: () => dispatch(action) });
  const appMenu = win32
    ? { label: 'File', submenu: [{ role: 'about' }, { label: 'Check for Updates…', click: checkUpdates }, { type: 'separator' }, { label: 'Settings…', accelerator: keys.settings, registerAccelerator, click: settings }, { type: 'separator' }, { role: 'quit' }] }
    : { label: 'cmdOmen', submenu: [{ role: 'about' }, { label: 'Check for Updates…', click: checkUpdates }, { type: 'separator' }, { label: 'Settings…', accelerator: keys.settings, registerAccelerator, click: settings }, { type: 'separator' }, { role: 'services' }, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' }] };
  const edit = win32
    ? [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, item('Copy', 'Ctrl+Shift+C', 'copy'), item('Paste', 'Ctrl+Shift+V', 'paste'), { role: 'selectAll' }, { type: 'separator' }, item('Find…', keys.find, 'find'), item('Command Palette…', keys.palette, 'palette'), item('Quick Open…', keys.quickOpen, 'palette')]
    : [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }, { type: 'separator' }, item('Find…', keys.find, 'find'), item('Command Palette…', keys.palette, 'palette'), item('Quick Open…', keys.quickOpen, 'palette')];
  const shellMenu = [
    item('New Tab', keys.newTab, 'new-tab'), { label: 'New Window', accelerator: keys.newWindow, registerAccelerator, click: newWindow }, item('Close Pane or Tab', keys.close, 'close'), { type: 'separator' },
    item('Split Right', keys.splitRight, 'split-right'), item('Split Down', keys.splitDown, 'split-down'), item('Zoom Pane', keys.zoom, 'zoom-pane'), { type: 'separator' },
    item('Previous Block', keys.previousBlock, 'previous-block'), item('Next Block', keys.nextBlock, 'next-block'), item('Select Block Output', keys.selectBlock, 'select-block'), item('Clear Output', keys.clear, 'clear-output'),
  ];
  const view = [
    item('Tab Sidebar', keys.tabs, 'toggle-tabs'), item('Context Sidebar', keys.context, 'toggle-context'), item('Ask AI', keys.ai, 'ai'), item('Project Tasks', undefined, 'tasks'), { type: 'separator' },
    item('Increase Font Size', keys.fontUp, 'font-up'), item('Decrease Font Size', keys.fontDown, 'font-down'), item('Reset Font Size', keys.fontReset, 'font-reset'), { type: 'separator' }, { role: 'togglefullscreen' },
  ];
  const windowMenu = [
    { role: 'minimize' }, ...(win32 ? [] : [{ role: 'zoom' }]), { type: 'separator' }, item('Previous Tab', keys.previousTab, 'previous-tab'), item('Next Tab', keys.nextTab, 'next-tab'),
    ...Array.from({ length: 9 }, (_, i) => item(`Tab ${i + 1}`, keys.tab(i + 1), `tab-${i + 1}`)), ...['Left', 'Right', 'Up', 'Down'].map((direction) => item(`Focus ${direction} Pane`, keys.focus(direction), `focus-${direction.toLowerCase()}`)),
    ...(win32 ? [] : [{ type: 'separator' }, { role: 'front' }]),
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    appMenu, { label: 'Shell', submenu: shellMenu }, { label: 'Edit', submenu: edit }, { label: 'View', submenu: view }, { label: 'Window', submenu: windowMenu },
    { label: 'Help', submenu: [item('Keyboard Shortcuts', undefined, 'shortcuts'), { label: 'cmdOmen on GitHub', click: () => shell.openExternal('https://github.com/akash-electron/cmdOmen-Terminal') }] },
  ]));
}
