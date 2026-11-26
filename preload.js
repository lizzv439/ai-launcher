const { contextBridge, ipcRenderer } = require('electron');

// Every call resolves to { ok, value } or { ok: false, error }.
const call = (channel) => (...args) => ipcRenderer.invoke(channel, ...args);

contextBridge.exposeInMainWorld('launcher', {
  scan: call('scan'),
  launch: call('launch'),
  openWeb: call('open-web'),
  get: call('get'),
  openExternal: call('open-external'),
  showInFolder: call('show-in-folder'),
  markSeen: call('mark-seen'),
  choosePath: call('choose-path'),
  resetPath: call('reset-path'),
  pickFile: call('pick-file'),
  chooseIcon: call('choose-icon'),
  resetIcon: call('reset-icon'),
  addCustom: call('add-custom'),
  renameCustom: call('rename-custom'),
  removeCustom: call('remove-custom'),
  policies: call('policies'),
  balance: call('balance'),
  setKey: call('set-key'),
  keyStatus: call('key-status'),
  claudeUsage: call('claude-usage'),
  onRunning: (cb) => ipcRenderer.on('running', (_e, ids) => cb(ids)),
  onFocusSearch: (cb) => ipcRenderer.on('focus-search', () => cb()),
  onRescan: (cb) => ipcRenderer.on('rescan', () => cb()),
  onOpenSettings: (cb) => ipcRenderer.on('open-settings', () => cb()),
  onHotkeyFailed: (cb) => ipcRenderer.on('hotkey-failed', (_e, k) => cb(k)),
  settings: call('settings'),
  setHotkey: call('set-hotkey'),
  setAutostart: call('set-autostart'),
});
