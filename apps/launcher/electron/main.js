const { app, BrowserWindow, Menu, Tray, dialog, ipcMain, nativeImage, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const { ConfigStore } = require('./config-store');
const { ProcessManager } = require('./process-manager');
const { BackupManager } = require('./backup-manager');

let win = null;
let tray = null;
let store = null;
let processes = null;
let backups = null;
let quitting = false;
let pollTimer = null;
let polling = false;
let trayHintShown = false;

const iconPath = path.join(__dirname, '..', 'assets', 'icon.png');
const trayIconPath = path.join(__dirname, '..', 'assets', 'icon-32.png');

function showWindow() {
  if (!win || win.isDestroyed()) return;
  win.setSkipTaskbar(false);
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function broadcast(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

async function statusPayload() {
  try {
    return await processes.getStatus();
  } catch (error) {
    return { error: error.message, config: store.getPublic(), services: {} };
  }
}

async function pushState() {
  if (polling) return;
  polling = true;
  try {
    const state = await statusPayload();
    broadcast('state:update', state);
    if (tray) {
      const api = state.services?.api?.healthy ? 'API 正常' : 'API 停止';
      tray.setToolTip(`EquipHire Management 启动器 · ${api}`);
    }
  } finally {
    polling = false;
  }
}

function createTray() {
  const image = nativeImage.createFromPath(trayIconPath);
  tray = new Tray(image.isEmpty() ? nativeImage.createFromPath(iconPath) : image);
  tray.setToolTip('EquipHire Management 启动器');
  tray.on('double-click', showWindow);
  tray.on('click', () => {
    if (win && win.isVisible()) win.hide();
    else showWindow();
  });
  rebuildTrayMenu();
}

function rebuildTrayMenu() {
  if (!tray) return;
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '打开 EHM 面板', click: showWindow },
    { type: 'separator' },
    { label: '启动全部服务', click: () => runAction('启动全部服务', () => processes.startAll()).catch(() => {}) },
    { label: '重启全部服务', click: () => runAction('重启全部服务', () => processes.restartAll()).catch(() => {}) },
    { label: '停止全部服务', click: () => runAction('停止全部服务', () => processes.stopAll()).catch(() => {}) },
    { type: 'separator' },
    { label: '立即备份数据库', click: () => runAction('备份数据库', () => backups.dump('manual')).catch(() => {}) },
    { label: '打开备份目录', click: () => shell.openPath(backups.openDir()) },
    { type: 'separator' },
    { label: '退出启动器（保留服务）', click: () => quitLauncher(false) },
    { label: '退出并停止全部服务', click: () => quitLauncher(true) },
  ]));
}

async function runAction(label, task) {
  try {
    const result = await task();
    await pushState();
    return result;
  } catch (error) {
    try {
      fs.appendFileSync(path.join(store.logDir(), 'launcher.log'), `[${new Date().toISOString()}] ${label} failed: ${error.stack || error.message}\n`, 'utf8');
    } catch { /* 日志失败不阻断提示 */ }
    await pushState();
    if (win && !win.isDestroyed()) {
      dialog.showMessageBox(win, {
        type: 'error',
        title: label,
        message: `${label}失败`,
        detail: error.message,
        buttons: ['知道了'],
      });
    }
    throw error;
  }
}

function createWindow() {
  win = new BrowserWindow({
    width: 1080,
    height: 740,
    minWidth: 960,
    minHeight: 640,
    frame: false,
    show: false,
    backgroundColor: '#0d0f12',
    icon: iconPath,
    title: 'EquipHire Management 启动器',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  win.once('ready-to-show', () => {
    win.show();
    if (!store.get().launcher.startOnLaunch) return;
    setTimeout(() => runAction('启动全部服务', () => processes.startAll()).catch(() => {}), 800);
  });
  win.on('close', (event) => {
    if (quitting) return;
    if (store.get().launcher.minimizeToTray) {
      event.preventDefault();
      win.hide();
      if (!trayHintShown && tray && !tray.isDestroyed()) {
        trayHintShown = true;
        try {
          tray.displayBalloon({
            iconType: 'info',
            title: 'EquipHire Management 启动器仍在后台运行',
            content: 'MySQL 和 API 不会因关闭面板而停止；双击托盘图标可重新打开窗口。',
          });
        } catch {
          // 部分 Windows 版本关闭系统通知时不影响隐藏到托盘。
        }
      }
      return;
    }
    event.preventDefault();
    quitLauncher(false);
  });
  win.on('closed', () => { win = null; });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
}

function parseArg(name) {
  const arg = process.argv.find((item) => item.startsWith(`--${name}=`));
  return arg ? arg.slice(name.length + 3) : '';
}

function applyAutoStart() {
  try {
    app.setLoginItemSettings({ openAtLogin: Boolean(store.get().launcher.autoStart) });
  } catch {
    // 开发模式下可能不生效
  }
}

async function executeAction(name) {
  if (name === 'start-all') return runAction('启动全部服务', () => processes.startAll());
  if (name === 'stop-all') return runAction('停止全部服务', () => processes.stopAll());
  if (name === 'restart-all') return runAction('重启全部服务', () => processes.restartAll());
  if (name === 'backup') return runAction('备份数据库', () => backups.dump('manual'));
  if (name === 'restore-latest') {
    return runAction('还原最近备份', async () => {
      const latest = backups.list()[0];
      if (!latest) throw new Error('备份目录中没有可还原的 SQL 文件');
      return backups.restore(latest.path);
    });
  }
  return null;
}

async function captureForTest() {
  const target = parseArg('screenshot');
  const action = parseArg('action');
  if ((!target && !action) || !win) return;
  setTimeout(async () => {
    try {
      if (action) {
        fs.appendFileSync(path.join(store.logDir(), 'launcher.log'), `[${new Date().toISOString()}] startup action: ${action}\n`, 'utf8');
        await executeAction(action);
        fs.appendFileSync(path.join(store.logDir(), 'launcher.log'), `[${new Date().toISOString()}] startup action finished: ${action}\n`, 'utf8');
      }
      const view = parseArg('view');
      if (view) {
        await win.webContents.executeJavaScript(
          `document.querySelector('.nav-item[data-view="${String(view).replace(/[^a-z-]/gi, '')}"]')?.click();`
        );
        await new Promise((resolve) => setTimeout(resolve, 700));
      }
      if (target) {
        const image = await win.webContents.capturePage();
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, image.toPNG());
        fs.appendFileSync(path.join(store.logDir(), 'launcher.log'), `[${new Date().toISOString()}] screenshot written: ${target}\n`, 'utf8');
      }
    } catch (error) {
      try {
        fs.appendFileSync(path.join(store.logDir(), 'launcher.log'), `[${new Date().toISOString()}] startup action error: ${error.stack || error.message}\n`, 'utf8');
      } catch { /* 忽略 */ }
      console.error(error);
    } finally {
      if (!process.argv.includes('--keep-open')) {
        quitting = true;
        app.quit();
      }
    }
  }, 1800);
}

function registerIpc() {
  ipcMain.handle('state:get', () => statusPayload());
  ipcMain.handle('service:start-all', () => runAction('启动全部服务', () => processes.startAll()));
  ipcMain.handle('service:stop-all', () => runAction('停止全部服务', () => processes.stopAll()));
  ipcMain.handle('service:restart-all', () => runAction('重启全部服务', () => processes.restartAll()));
  ipcMain.handle('service:start', (_event, name) => runAction(`启动 ${name}`, () => {
    if (name === 'mysql') return processes.startMysql();
    if (name === 'api') return processes.startApi();
    if (name === 'tunnel') return processes.startTunnel();
    throw new Error('未知服务');
  }));
  ipcMain.handle('service:stop', (_event, name) => runAction(`停止 ${name}`, () => {
    if (name === 'mysql') return processes.stopMysql();
    if (name === 'api') return processes.stopApi();
    if (name === 'tunnel') return processes.stopTunnel();
    throw new Error('未知服务');
  }));
  ipcMain.handle('connection:save', async (_event, payload) => {
    store.updateConnection(payload || {});
    await pushState();
    return store.getPublic();
  });
  ipcMain.handle('backup:list', () => backups.list());
  ipcMain.handle('backup:create', () => runAction('备份数据库', () => backups.dump('manual')));
  ipcMain.handle('backup:restore', async (_event, file) => {
    const confirm = await dialog.showMessageBox(win, {
      type: 'warning',
      title: '还原数据库',
      message: '确认用该备份覆盖当前数据库？',
      detail: '还原前会自动生成一份 pre-restore 安全备份。还原期间 API 会短暂停止，完成后自动恢复。',
      buttons: ['取消', '确认还原'],
      defaultId: 0,
      cancelId: 0,
    });
    if (confirm.response !== 1) return { ok: false, cancelled: true };
    return runAction('还原数据库', () => backups.restore(file));
  });
  ipcMain.handle('backup:delete', (_event, file) => {
    backups.delete(file);
    return { ok: true };
  });
  ipcMain.handle('backup:open-folder', () => shell.openPath(backups.openDir()));
  ipcMain.handle('backup:choose-folder', async () => {
    const result = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] });
    return result.canceled ? '' : result.filePaths[0];
  });
  ipcMain.handle('backup:save-settings', async (_event, payload) => {
    store.updateBackup(payload || {});
    await pushState();
    return store.getPublic();
  });
  ipcMain.handle('launcher:save-settings', async (_event, payload) => {
    store.updateLauncher(payload || {});
    applyAutoStart();
    await pushState();
    return store.getPublic();
  });
  ipcMain.handle('launcher:open-url', (_event, url) => {
    if (!/^https?:\/\//i.test(String(url || ''))) throw new Error('只允许打开 http/https 地址');
    return shell.openExternal(url);
  });
  ipcMain.handle('launcher:open-log', (_event, name) => {
    if (!['api', 'mysql', 'tunnel'].includes(name)) throw new Error('未知日志');
    return shell.openPath(processes.logFile(name));
  });
  ipcMain.handle('launcher:read-log', (_event, name, lines) => {
    if (!['api', 'mysql', 'tunnel'].includes(name)) throw new Error('未知日志');
    return processes.tail(name, Math.min(Number(lines) || 160, 500));
  });
  ipcMain.handle('launcher:open-backup-folder', () => shell.openPath(backups.openDir()));
  ipcMain.handle('window:minimize', () => win?.minimize());
  ipcMain.handle('window:hide', () => win?.hide());
  ipcMain.handle('window:close', () => win?.close());
  ipcMain.handle('launcher:quit', () => quitLauncher(false));
  ipcMain.handle('launcher:quit-and-stop', () => quitLauncher(true));
}

async function quitLauncher(stopServices) {
  try {
    if (stopServices) await processes.stopAll();
  } catch (error) {
    const answer = await dialog.showMessageBox(win, {
      type: 'warning',
      title: '停止服务失败',
      message: '仍有服务未能停止，是否继续退出启动器？',
      detail: error.message,
      buttons: ['继续退出', '取消'],
      defaultId: 1,
      cancelId: 1,
    });
    if (answer.response === 1) return;
  }
  quitting = true;
  app.quit();
}

async function main() {
  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) {
    app.quit();
    return;
  }
  app.on('second-instance', showWindow);
  app.setAppUserModelId('com.equiphare.launcher');
  await app.whenReady();
  store = new ConfigStore();
  processes = new ProcessManager(store);
  backups = new BackupManager(store, processes);
  processes.on('tunnel-url', () => pushState());
  registerIpc();
  createWindow();
  createTray();
  applyAutoStart();
  pollTimer = setInterval(pushState, 3000);
  setTimeout(pushState, 600);
  await captureForTest();
}

app.on('before-quit', () => {
  quitting = true;
  if (pollTimer) clearInterval(pollTimer);
});

app.on('window-all-closed', () => {
  // 保留托盘常驻，不因关闭窗口退出
});

app.on('activate', showWindow);

main().catch((error) => {
  dialog.showErrorBox('EquipHire Management 启动器启动失败', error.stack || error.message);
  app.quit();
});
