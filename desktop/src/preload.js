// Brücke zwischen den kleinen Fenstern und der App (nur diese Funktionen, kein Node im Fenster)
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('apex', {
  toggleChat: () => ipcRenderer.send('chat:toggle'),
  togglePanel: () => ipcRenderer.send('panel:toggle'),
  stop: () => ipcRenderer.send('control:stop'),
  pairStart: () => ipcRenderer.invoke('pair:start'),
  pairCancel: () => ipcRenderer.send('pair:cancel'),
  unpair: () => ipcRenderer.invoke('pair:remove'),
  getState: () => ipcRenderer.invoke('state:get'),
  setAskEachAction: (on) => ipcRenderer.invoke('settings:ask', !!on),
  setPermission: (value) => ipcRenderer.invoke('settings:permission', value),
  setPreview: (on) => ipcRenderer.invoke('settings:preview', !!on),
  finishOnboard: () => ipcRenderer.invoke('onboard:done'),
  queue: (action) => ipcRenderer.invoke('queue:local', action),
  onState: (fn) => ipcRenderer.on('state', (_e, s) => fn(s)),
  onStatus: (fn) => ipcRenderer.on('status', (_e, s) => fn(s)),
  api: (method, path, body) => ipcRenderer.invoke('api:call', method, path, body),
  setLang: (lang) => ipcRenderer.invoke('lang:set', lang),
  resetOnboard: () => ipcRenderer.invoke('onboard:reset'),
  openWeb: () => ipcRenderer.send('open:web'),
  openUpdates: () => ipcRenderer.send('open:updates'),
});
