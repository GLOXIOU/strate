const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('strate', {
  platform: process.platform,
  call: async (name, ...args) => {
    const r = await ipcRenderer.invoke('call', name, args);
    if (r.error) throw new Error(r.error);
    return r.value;
  },
  on: (channel, fn) => {
    const h = (_, data) => fn(data);
    ipcRenderer.on(channel, h);
    return () => ipcRenderer.removeListener(channel, h);
  },
  fileOf: (f) => webUtils.getPathForFile(f),
  studio: {
    ready: () => ipcRenderer.invoke('studio:ready'),
    onJob: (fn) => ipcRenderer.on('studio:job', (_, job) => fn(job)),
    done: (id, result, error) => ipcRenderer.invoke('studio:done', id, result, error),
  },
});
