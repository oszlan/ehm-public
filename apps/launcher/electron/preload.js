const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('launcher', {
  getState: () => ipcRenderer.invoke('state:get'),
  onState: (callback) => {
    const handler = (_event, state) => callback(state);
    ipcRenderer.on('state:update', handler);
    return () => ipcRenderer.removeListener('state:update', handler);
  },
  startAll: () => ipcRenderer.invoke('service:start-all'),
  stopAll: () => ipcRenderer.invoke('service:stop-all'),
  restartAll: () => ipcRenderer.invoke('service:restart-all'),
  startService: (name) => ipcRenderer.invoke('service:start', name),
  stopService: (name) => ipcRenderer.invoke('service:stop', name),
  saveConnection: (payload) => ipcRenderer.invoke('connection:save', payload),
  listBackups: () => ipcRenderer.invoke('backup:list'),
  createBackup: () => ipcRenderer.invoke('backup:create'),
  restoreBackup: (file) => ipcRenderer.invoke('backup:restore', file),
  deleteBackup: (file) => ipcRenderer.invoke('backup:delete', file),
  openBackupFolder: () => ipcRenderer.invoke('backup:open-folder'),
  chooseBackupFolder: () => ipcRenderer.invoke('backup:choose-folder'),
  saveBackupSettings: (payload) => ipcRenderer.invoke('backup:save-settings', payload),
  saveLauncherSettings: (payload) => ipcRenderer.invoke('launcher:save-settings', payload),
  openUrl: (url) => ipcRenderer.invoke('launcher:open-url', url),
  openLog: (name) => ipcRenderer.invoke('launcher:open-log', name),
  readLog: (name, lines) => ipcRenderer.invoke('launcher:read-log', name, lines),
  openBackupFolderViaShell: () => ipcRenderer.invoke('launcher:open-backup-folder'),
  minimize: () => ipcRenderer.invoke('window:minimize'),
  hide: () => ipcRenderer.invoke('window:hide'),
  close: () => ipcRenderer.invoke('window:close'),
  quit: () => ipcRenderer.invoke('launcher:quit'),
  quitAndStop: () => ipcRenderer.invoke('launcher:quit-and-stop'),
});
