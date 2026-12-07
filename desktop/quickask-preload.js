const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("thetaQuickAsk", {
  submit: (text) => ipcRenderer.send("quickask:submit", text),
  close: () => ipcRenderer.send("quickask:close"),
  onPrefill: (cb) => ipcRenderer.on("quickask:prefill", (_e, text) => cb(text)),
});
