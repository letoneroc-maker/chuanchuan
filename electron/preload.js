const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  showItemInFolder: (filePath) => ipcRenderer.invoke('show-item-in-folder', filePath),
  openFile: (filePath) => ipcRenderer.invoke('open-file', filePath),
  selectDirectory: () => ipcRenderer.invoke('select-directory'),
  getAppPath: () => ipcRenderer.invoke('get-app-path'),
  platform: process.platform,
  getDroppedFilePath: (fileName) => ipcRenderer.invoke('get-dropped-file-path', fileName),
  saveFilePath: (fileId, filePath) => ipcRenderer.invoke('save-file-path', fileId, filePath),
  getFilePath: (fileId) => ipcRenderer.invoke('get-file-path', fileId),
  copyToClipboard: (text) => ipcRenderer.invoke('copy-to-clipboard', text),
  getFullPathFromHandle: (fileId) => ipcRenderer.invoke('get-full-path-from-handle', fileId),
  openFolderOfFile: (fileName) => ipcRenderer.invoke('open-folder-of-file', fileName),
  onDroppedFilePaths: (callback) => {
    ipcRenderer.on('dropped-file-paths', (event, filePaths) => callback(filePaths));
  },
  removeDroppedFilePathsListener: () => {
    ipcRenderer.removeAllListeners('dropped-file-paths');
  }
});
