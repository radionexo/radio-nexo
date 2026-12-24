const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('roninAPI', {
  getConfig: () => ipcRenderer.invoke('app:getConfig'),
  scanLibrary: (dirPath) => ipcRenderer.invoke('library:scan', dirPath),
  pickFolder: () => ipcRenderer.invoke('library:pickFolder'),
  pickFxAudioFile: () => ipcRenderer.invoke('fx:pickAudioFile'),
  getBridgeStatus: () => ipcRenderer.invoke('bridge:status'),
  getBroadcastWsUrl: () => ipcRenderer.invoke('bridge:wsUrl'),
  setBroadcastTarget: (target) => ipcRenderer.invoke('bridge:setTarget', target),
  setBroadcastTargets: (targets) => ipcRenderer.invoke('bridge:setTargets', targets),
  getChatMessages: () => ipcRenderer.invoke('chat:list'),
  sendChatMessage: (userName, message) => ipcRenderer.invoke('chat:send', { userName, message }),
  getSongRequests: () => ipcRenderer.invoke('requests:list'),
  updateRequestStatus: (id, status) => ipcRenderer.invoke('requests:updateStatus', { id, status }),
  sendLivePushAlert: (djName, showTitle) => ipcRenderer.invoke('push:notifyLive', { djName, showTitle }),
  startBridge: () => ipcRenderer.invoke('bridge:start'),
  updateNowPlaying: (title, artist) =>
    ipcRenderer.invoke('radio:updateNowPlaying', { title, artist }),
  getSpotifyNowPlaying: () => ipcRenderer.invoke('spotify:nowPlaying'),
  login: (email, password) => ipcRenderer.invoke('auth:login', { email, password }),
  getRadioPermissions: (dj) => ipcRenderer.invoke('auth:permissions', dj),
  acquireBroadcastLock: (dj) => ipcRenderer.invoke('lock:acquire', dj),
  heartbeatBroadcastLock: (dj) => ipcRenderer.invoke('lock:heartbeat', dj),
  releaseBroadcastLock: (dj) => ipcRenderer.invoke('lock:release', dj),
  getBroadcastLockStatus: () => ipcRenderer.invoke('lock:status'),
});
