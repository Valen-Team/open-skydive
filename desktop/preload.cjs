const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('sky', {
  call: (op, value) => ipcRenderer.invoke('control', op, value),
  audio: (samples, testId) => ipcRenderer.send('pcm', samples, testId),
  reply: (id, data) => ipcRenderer.send('reply', id, data),
  listen: (callback) => ipcRenderer.on('event', (_, op, data) => callback(op, data)),
})
