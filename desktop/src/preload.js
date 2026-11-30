// Brücke zwischen den kleinen Fenstern und der App (nur diese Funktionen, kein Node im Fenster)
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('apex', {
  toggleChat: () => ipcRenderer.send('chat:toggle'),
  stop: () => ipcRenderer.send('control:stop'),
  pairStart: () => ipcRenderer.invoke('pair:start'),
  pairCancel: () => ipcRenderer.send('pair:cancel'),
  unpair: () => ipcRenderer.invoke('pair:remove'),
  getState: () => ipcRenderer.invoke('state:get'),
  setAskEachAction: (on) => ipcRenderer.invoke('settings:ask', !!on),
  onState: (fn) => ipcRenderer.on('state', (_e, s) => fn(s)),
  onStatus: (fn) => ipcRenderer.on('status', (_e, s) => fn(s)),
});
