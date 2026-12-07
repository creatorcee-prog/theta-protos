const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("thetaDesktop", {
  minimize: () => ipcRenderer.send("win:minimize"),
  maximize: () => ipcRenderer.send("win:maximize"),
  close: () => ipcRenderer.send("win:close"),
  isMaximized: () => ipcRenderer.invoke("win:isMaximized"),
  onMaxChange: (cb) => ipcRenderer.on("win:maxChanged", (_e, val) => cb(Boolean(val))),
  openApiConfig: () => ipcRenderer.send("app:openSettings"),
  restartBackend: () => ipcRenderer.invoke("app:restartBackend"),
  toggleCompanion: () => ipcRenderer.invoke("companion:toggle"),
  isCompanionOn: () => ipcRenderer.invoke("companion:status"),
});
