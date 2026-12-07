// Preload nur für das versteckte WebRTC-Fenster der Fernsteuerung.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('apexRtc', {
  source: () => ipcRenderer.invoke('rtc:source'),
  signal: (data) => ipcRenderer.send('rtc:signal', data),
  mode: (m) => ipcRenderer.send('rtc:mode', m),
  input: (events) => ipcRenderer.send('rtc:input', events),
  onSignal: (fn) => ipcRenderer.on('rtc:signal', (_e, d) => fn(d)),
});
