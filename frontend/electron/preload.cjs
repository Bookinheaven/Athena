const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  minimize: () => ipcRenderer.send('window-minimize'),
  maximize: () => ipcRenderer.send('window-maximize'),
  close: () => ipcRenderer.send('window-close'),
  isMaximized: () => ipcRenderer.invoke('window-is-maximized'),
  onMaximizedChange: (callback) => {
    const handler = (_event, isMaximized) => callback(isMaximized);
    ipcRenderer.on('window-maximized-change', handler);
    return () => {
      ipcRenderer.removeListener('window-maximized-change', handler);
    };
  },

  // Workspace Native API
  showOpenDialog: (options) => ipcRenderer.invoke('dialog:showOpenDialog', options),
  openPath: (fullPath) => ipcRenderer.invoke('shell:openPath', fullPath),
  openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url),

  // Authenticated Main-Process API & Vault Broker
  apiRequest: (payload) => ipcRenderer.invoke('api:request', payload),
  cancelApiRequest: (requestId) => ipcRenderer.invoke('api:cancel', requestId),
  auth: {
    login: (credentials) => ipcRenderer.invoke('auth:login', credentials),
    logout: () => ipcRenderer.invoke('auth:logout'),
    logoutAll: () => ipcRenderer.invoke('auth:logoutAll'),
    me: () => ipcRenderer.invoke('auth:me'),
    listAccounts: () => ipcRenderer.invoke('auth:listAccounts'),
    switchAccount: (targetUserId) => ipcRenderer.invoke('auth:switchAccount', targetUserId),
    removeAccount: (userId) => ipcRenderer.invoke('auth:removeAccount', userId),
    clearActiveSession: () => ipcRenderer.invoke('auth:clearActiveSession'),
  },
});

// Apply desktop styling marker as soon as DOM is ready
window.addEventListener('DOMContentLoaded', () => {
  document.documentElement.classList.add('desktop-app');
  document.body.classList.add('desktop-app');
});
