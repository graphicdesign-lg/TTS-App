// Natural Read desktop app: an Electron window that loads index.html and starts the voice server.
'use strict';
const { app, BrowserWindow, shell } = require('electron');
const path = require('path');

const ROOT = path.join(__dirname, '..');

// Start the local voice server in this process (listens on 127.0.0.1:8765).
require(path.join(ROOT, 'neural', 'server.js'));

function createWindow() {
  const win = new BrowserWindow({
    width: 1100,
    height: 860,
    minWidth: 760,
    minHeight: 640,
    title: 'Natural Read',
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, sandbox: true },
  });
  win.loadFile(path.join(ROOT, 'index.html'));
  // Links open in the user's normal browser, not inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });
}

app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());
