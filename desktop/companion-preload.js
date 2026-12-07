const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("thetaCompanion", {
  onState: (cb) => ipcRenderer.on("companion:state", (_e, data) => cb(data)),
  onChatToggle: (cb) => ipcRenderer.on("companion:chatToggle", (_e, prefill) => cb(prefill)),
  onChatHover: (cb) => ipcRenderer.on("companion:chatHover", (_e, open) => cb(Boolean(open))),
  onChatClose: (cb) => ipcRenderer.on("companion:chatClose", () => cb()),
  onReply: (cb) => ipcRenderer.on("companion:reply", (_e, data) => cb(data)),
  setChatOpen: (open) => ipcRenderer.send("companion:setChatOpen", Boolean(open)),
  focusChat: () => ipcRenderer.send("companion:focusChat"),
  sendChat: (text) => ipcRenderer.send("companion:sendChat", text),
  clearReply: () => ipcRenderer.send("companion:clearReply"),
  focusMain: () => ipcRenderer.send("companion:focusMain"),
  dismiss: () => ipcRenderer.send("companion:dismiss"),
});
