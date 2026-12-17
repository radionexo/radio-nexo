const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('roninAPI', {
  getConfig: () => ipcRenderer.invoke('app:getConfig'),
  scanLibrary: (dirPath) => ipcRenderer.invoke('library:scan', dirPath),
  pickFolder: () => ipcRenderer.invoke('library:pickFolder'),
  pickFxAudioFile: () => ipcRenderer.invoke('fx:pickAudioFile'),
  getBridgeStatus: () => ipcRenderer.invoke('bridge:status'),
  getBroadcastWsUrl: () => ipcRenderer.invoke('bridge:wsUrl'),
  setBroadcastTarget: (target) => ipcRenderer.invoke('bridge:setTarget', target),
  startBridge: () => ipcRenderer.invoke('bridge:start'),
  updateNowPlaying: (title, artist) =>
    ipcRenderer.invoke('radio:updateNowPlaying', { title, artist }),
  login: (email, password) => ipcRenderer.invoke('auth:login', { email, password }),
  acquireBroadcastLock: (dj) => ipcRenderer.invoke('lock:acquire', dj),
  heartbeatBroadcastLock: (dj) => ipcRenderer.invoke('lock:heartbeat', dj),
  releaseBroadcastLock: (dj) => ipcRenderer.invoke('lock:release', dj),
  getBroadcastLockStatus: () => ipcRenderer.invoke('lock:status'),
});
