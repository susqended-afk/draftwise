const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('draftwise', {
  onGameState: (cb) => ipcRenderer.on('game-state', (_, data) => cb(data)),
  onCallout: (cb) => ipcRenderer.on('ai-callout', (_, data) => cb(data)),
  onStatus: (cb) => ipcRenderer.on('engine-status', (_, data) => cb(data)),
  setConfig: (key, value) => ipcRenderer.invoke('set-config', key, value),
  getStatus: () => ipcRenderer.invoke('get-engine-status'),
});
