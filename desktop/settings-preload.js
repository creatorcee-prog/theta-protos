const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("thetaSettings", {
  load: () => ipcRenderer.invoke("settings:load"),
  save: (values) => ipcRenderer.invoke("settings:save", values),
  openEnvFile: () => ipcRenderer.invoke("settings:openEnvFile"),
  openDataDir: () => ipcRenderer.invoke("settings:openDataDir"),
});
