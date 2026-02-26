const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("voiceWispr", {
  getSettings: () => ipcRenderer.invoke("voice-wispr:get-settings"),
  saveSettings: (partial) => ipcRenderer.invoke("voice-wispr:save-settings", partial),
  solveNow: (payload) => ipcRenderer.invoke("voice-wispr:solve-now", payload),
  onStatus: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on("voice-wispr:status", handler);
    return () => ipcRenderer.off("voice-wispr:status", handler);
  }
});
