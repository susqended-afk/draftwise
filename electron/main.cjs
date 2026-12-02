const { app, BrowserWindow, globalShortcut, ipcMain, screen } = require('electron');
const path = require('path');
const { CoachEngine, CONFIG, loadConfig, saveConfig, getAvailableVoices } = require('./engine.cjs');

let mainWindow = null;
let coachOverlay = null;
let skillOverlay = null;
let engine = null;
let overlaysVisible = true;

const isDev = process.argv.includes('--dev');

function createMainWindow() {
  const { width, height } = screen.getPrimaryDisplay().workAreaSize;

  mainWindow = new BrowserWindow({
    width: Math.min(1360, width),
    height: Math.min(850, height),
    minWidth: 900,
    minHeight: 600,
    title: 'DraftWise',
    backgroundColor: '#0A0E17',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.setMenuBarVisibility(false);

  if (isDev) {
    mainWindow.loadURL('http://localhost:5173');
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('closed', () => { mainWindow = null; app.quit(); });
}

function createCoachOverlay() {
  const { width } = screen.getPrimaryDisplay().size;

  coachOverlay = new BrowserWindow({
    width: 290,
    height: 180,
    x: 10,
    y: 10,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    resizable: false,
    skipTaskbar: true,
    focusable: false,
    hasShadow: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
    },
  });
  coachOverlay.setAlwaysOnTop(true, 'screen-saver');
  coachOverlay.loadFile(path.join(__dirname, 'overlays', 'coach.html'));
  coachOverlay.hide();
}

function createSkillOverlay() {
  const { height } = screen.getPrimaryDisplay().size;

  skillOverlay = new BrowserWindow({
    width: 265,
    height: 155,
    x: 10,
    y: height - 210,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    resizable: false,
    skipTaskbar: true,
    focusable: false,
    hasShadow: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
    },
  });
  skillOverlay.setAlwaysOnTop(true, 'screen-saver');
  skillOverlay.loadFile(path.join(__dirname, 'overlays', 'skill.html'));
  skillOverlay.hide();
}

function toggleOverlays() {
  overlaysVisible = !overlaysVisible;
  [coachOverlay, skillOverlay].forEach(w => {
    if (!w) return;
    overlaysVisible ? w.show() : w.hide();
  });
}

function broadcastToOverlays(channel, data) {
  [coachOverlay, skillOverlay].forEach(w => {
    if (w && !w.isDestroyed()) {
      w.webContents.send(channel, data);
    }
  });
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, data);
  }
}

app.whenReady().then(() => {
  createMainWindow();
  createCoachOverlay();
  createSkillOverlay();

  globalShortcut.register('Insert', toggleOverlays);

  // Start the AI coaching engine
  engine = new CoachEngine({
    onGameState: (state) => broadcastToOverlays('game-state', state),
    onCallout: (callout) => broadcastToOverlays('ai-callout', callout),
    onStatus: (status) => broadcastToOverlays('engine-status', status),
  });
  engine.start();
});

app.on('window-all-closed', () => app.quit());
app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  if (engine) engine.stop();
});

// IPC: renderer can request engine settings changes
ipcMain.handle('set-config', (_, key, value) => {
  if (engine) engine.setConfig(key, value);
});
ipcMain.handle('get-engine-status', () => {
  return engine ? engine.getStatus() : { running: false };
});
ipcMain.handle('get-config', () => {
  loadConfig();
  return { ...CONFIG };
});
ipcMain.handle('save-config', (_, newConfig) => {
  Object.assign(CONFIG, newConfig);
  saveConfig();
  if (engine) {
    Object.keys(newConfig).forEach(k => engine.setConfig(k, newConfig[k]));
  }
  return true;
});
ipcMain.handle('get-voices', async () => {
  return await getAvailableVoices();
});
