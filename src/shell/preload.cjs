'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('whiteMax', {
  watchState(listener) {
    ipcRenderer.on('whitemax:state', (_event, state) => listener(state));
    ipcRenderer.send('whitemax:action', 'state');
  },
  togglePrivacy: () => ipcRenderer.send('whitemax:action', 'privacy'),
  reload: () => ipcRenderer.send('whitemax:action', 'reload'),
  clearSession: () => ipcRenderer.send('whitemax:action', 'clear'),
  openPolicy: () => ipcRenderer.send('whitemax:action', 'policy')
});
