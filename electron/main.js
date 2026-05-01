const { app, BrowserWindow, ipcMain, shell, dialog } = require('electron');
const path = require('path');
const fs = require('fs');

let mainWindow;
const droppedFiles = new Map();
const fileHandlePaths = new Map();

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1024,
    minHeight: 768,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      allowRunningInsecureContent: false
    },
    backgroundColor: '#fffbf5',
    show: false
  });

  mainWindow.loadFile('index.html');

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  mainWindow.webContents.on('will-navigate', (event) => {
    event.preventDefault();
  });

  mainWindow.webContents.on('new-window', (event) => {
    event.preventDefault();
  });

  // 获取拖放文件的完整路径
  mainWindow.webContents.on('will-drop-files', (event, filePaths) => {
    if (filePaths.length > 0) {
      // 保存文件路径
      filePaths.forEach(filePath => {
        const fileName = path.basename(filePath);
        droppedFiles.set(fileName, filePath);
      });
      // 发送给渲染进程
      mainWindow.webContents.send('dropped-file-paths', filePaths);
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(() => {
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

ipcMain.handle('show-item-in-folder', async (event, filePath) => {
  try {
    if (filePath && fs.existsSync(filePath)) {
      shell.showItemInFolder(filePath);
      return { success: true };
    } else {
      return { success: false, error: '文件不存在' };
    }
  } catch (error) {
    console.error('Error showing item in folder:', error);
    return { success: false, error: error.message };
  }
});

ipcMain.handle('open-file', async (event, filePath) => {
  try {
    if (filePath && fs.existsSync(filePath)) {
      shell.openPath(filePath);
      return { success: true };
    } else {
      return { success: false, error: '文件不存在' };
    }
  } catch (error) {
    console.error('Error opening file:', error);
    return { success: false, error: error.message };
  }
});

ipcMain.handle('get-dropped-file-path', async (event, fileName) => {
  const fullPath = droppedFiles.get(fileName);
  if (fullPath && fs.existsSync(fullPath)) {
    return { success: true, path: fullPath };
  }
  return { success: false };
});

ipcMain.handle('register-dropped-file', async (event, fileName, filePath) => {
  droppedFiles.set(fileName, filePath);
  return { success: true };
});

ipcMain.handle('select-directory', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openDirectory']
  });

  if (result.canceled) {
    return { success: false, canceled: true };
  }

  return { success: true, path: result.filePaths[0] };
});

ipcMain.handle('get-app-path', () => {
  return app.getPath('userData');
});

ipcMain.handle('save-file-path', async (event, fileId, filePath) => {
  if (fileId && filePath) {
    fileHandlePaths.set(fileId, filePath);
    return { success: true };
  }
  return { success: false, error: '缺少参数' };
});

ipcMain.handle('get-file-path', async (event, fileId) => {
  const filePath = fileHandlePaths.get(fileId);
  if (filePath && fs.existsSync(filePath)) {
    return { success: true, path: filePath };
  }
  return { success: false };
});

ipcMain.handle('copy-to-clipboard', async (event, text) => {
  try {
    const { clipboard } = require('electron');
    clipboard.writeText(text);
    return { success: true };
  } catch (error) {
    return { success: false, error: error.message };
  }
});

ipcMain.handle('get-full-path-from-handle', async (event, fileId) => {
  const filePath = fileHandlePaths.get(fileId) || droppedFiles.get(fileId);
  if (filePath && fs.existsSync(filePath)) {
    return { success: true, path: filePath };
  }
  return { success: false };
});

// 添加一个新的IPC处理：获取当前选中文件的完整路径并打开文件夹
ipcMain.handle('open-folder-of-file', async (event, fileName) => {
  const filePath = droppedFiles.get(fileName);
  if (filePath && fs.existsSync(filePath)) {
    shell.showItemInFolder(filePath);
    return { success: true, path: filePath };
  }
  return { success: false, error: '找不到文件路径' };
});
