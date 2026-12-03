const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('pet', {
  getCharacters: () => ipcRenderer.invoke('get-characters'),
  onCharacters: cb => ipcRenderer.on('characters', (_e, ids) => cb(ids)),
  setIgnore: ignore => ipcRenderer.send('set-ignore', ignore),
  setGame: on => ipcRenderer.send('set-game', on),
});
