const { contextBridge, ipcRenderer } = require('electron');
const invoke = (channel) => (value) => ipcRenderer.invoke(channel, value);
const on = (channel) => (callback) => {
  if (typeof callback !== 'function') throw new TypeError('Expected a callback');
  const listener = (_event, value) => callback(value);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

contextBridge.exposeInMainWorld('omen', {
  platform: process.platform,
  pty: {
    create: invoke('pty:create'), start: invoke('pty:start'), write: invoke('pty:write'), insert: invoke('pty:insert'),
    runApproved: invoke('pty:run-approved'),
    resize: invoke('pty:resize'), close: invoke('pty:close'), visible: invoke('pty:visible'),
    ack: (value) => ipcRenderer.send('pty:ack', value), onData: on('pty:data'), onExit: on('pty:exit'),
  },
  ai: { start: invoke('ai:start'), cancel: invoke('ai:cancel'), onChunk: on('ai:chunk'), models: invoke('ai:models'), detect: invoke('ai:detect'), test: invoke('ai:test'), key: invoke('ai:key') },
  tasks: { detect: invoke('tasks:detect') },
  todos: { list: invoke('todos:list'), add: invoke('todos:add'), edit: invoke('todos:edit'), toggle: invoke('todos:toggle'), remove: invoke('todos:remove'), reorder: invoke('todos:reorder') },
  updates: { status: invoke('update:status'), check: invoke('update:check'), install: invoke('update:install'), onStatus: on('update:status') },
  settings: { get: invoke('settings:get'), save: invoke('settings:save'), onChange: on('settings:changed') },
  git: { onChange: on('git:changed') },
  stats: { onChange: on('stats:changed') },
  app: {
    boot: invoke('app:boot'), saveSession: invoke('app:session'), clearSession: invoke('app:clear-session'), clearAI: invoke('app:clear-ai'),
    openSettings: invoke('app:settings'), openLink: invoke('app:link'), copy: invoke('app:copy'), paste: invoke('app:paste'), openPath: invoke('app:path'), saveImage: invoke('app:image'),
    titlebarDoubleClick: invoke('app:titlebar-double-click'), newWindow: invoke('app:new-window'),
    confirm: invoke('app:confirm'), onAction: on('app:action'), onTheme: on('app:theme'), onClearAI: on('ai:clear'),
  },
});
