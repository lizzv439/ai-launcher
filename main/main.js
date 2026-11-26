const { app, BrowserWindow, ipcMain, shell, dialog, safeStorage, Tray, Menu, globalShortcut, nativeImage } = require('electron');
const balance = require('./balance');
const { claudeCodeUsage } = require('./usage-local');
const path = require('path');
const fs = require('fs');

const store = require('./store');
const detect = require('./detect');
const { fillIcons } = require('./icons');
const launcher = require('./launch');
const running = require('./running');

let win = null;
let tray = null;
let quitting = false;
let lastScan = 0;
let entries = new Map(); // id -> entry (see buildEntries)
let runningIds = new Set();
let watcher = null;

const asset = (f) => path.join(__dirname, '..', 'build', f);
// Read through fs so the images also load from inside app.asar.
const assetImage = (f) => nativeImage.createFromBuffer(fs.readFileSync(asset(f)));

// Windows only reports the login item as enabled when the args match the ones it was set with.
const LOGIN_ARGS = ['--hidden'];
const loginEnabled = () => app.getLoginItemSettings({ args: LOGIN_ARGS }).openAtLogin;

function createWindow() {
  win = new BrowserWindow({
    icon: assetImage('icon.png'),
    show: !process.argv.includes('--hidden'),
    width: 1120,
    height: 720,
    minWidth: 880,
    minHeight: 560,
    backgroundColor: '#000000',
    title: 'AI 启动器',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#000000', symbolColor: '#ffffff', height: 40 },
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));

  // Debug aid: LAUNCHER_SHOT=out.png [LAUNCHER_SELECT=id] saves a screenshot and quits.
  if (process.env.LAUNCHER_SHOT) {
    const log = process.env.LAUNCHER_LOG;
    if (log) {
      fs.writeFileSync(log, '');
      win.webContents.on('console-message', (ev, level, message) => {
        const msg = ev?.message ?? message;
        const lvl = ev?.level ?? level;
        fs.appendFileSync(log, `[${lvl}] ${msg}\n`);
      });
    }
    const size = (process.env.LAUNCHER_SIZE || '').match(/^(\d+)x(\d+)$/);
    if (size) win.setSize(Number(size[1]), Number(size[2]));
    win.webContents.once('did-finish-load', async () => {
      await new Promise((r) => setTimeout(r, Number(process.env.LAUNCHER_WAIT || 9000)));
      const js = process.env.LAUNCHER_JS_FILE ? fs.readFileSync(process.env.LAUNCHER_JS_FILE, 'utf8') : process.env.LAUNCHER_JS;
      if (js) {
        await win.webContents.executeJavaScript(js).catch((e) => log && fs.appendFileSync(log, `[test-crash] ${e.message}\n`));
      }
      await new Promise((r) => setTimeout(r, 800));
      const img = await win.webContents.capturePage();
      fs.writeFileSync(process.env.LAUNCHER_SHOT, img.toPNG());
      app.exit(0);
    });
  }
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  // Closing hides to the tray; quitting happens from the tray menu.
  win.on('close', (ev) => {
    if (quitting || process.env.LAUNCHER_SHOT) return;
    ev.preventDefault();
    win.hide();
  });
}

function showWindow({ focusSearch = false } = {}) {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  if (focusSearch) send('focus-search');
  // Pick up apps installed while the launcher sat in the tray.
  if (Date.now() - lastScan > 10 * 60 * 1000) send('rescan');
}

function toggleWindow() {
  if (win?.isVisible() && win.isFocused()) win.hide();
  else showWindow({ focusSearch: true });
}

// ---------- Tray, hotkey, autostart ----------

function rebuildTrayMenu() {
  if (!tray) return;
  const installed = [...entries.values()].filter((e) => e.installed);
  const cfg = store.get();
  const login = loginEnabled();
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '打开 AI 启动器', click: () => showWindow() },
    { type: 'separator' },
    ...installed.slice(0, 20).map((e) => ({
      label: e.name + (runningIds.has(e.id) ? '（运行中）' : ''),
      click: () => startOrFocus(e.id).catch((err) => dialog.showErrorBox('启动失败', String(err.message || err))),
    })),
    { type: 'separator' },
    { label: '重新检测', click: () => { showWindow(); send('rescan'); } },
    { label: `快捷键：${prettyHotkey(cfg.hotkey)}…`, click: () => { showWindow(); send('open-settings'); } },
    { label: '开机时启动', type: 'checkbox', checked: login, click: (item) => setAutostart(item.checked) },
    { type: 'separator' },
    { label: '退出', click: () => { quitting = true; app.quit(); } },
  ]));
}

function createTray() {
  const img = assetImage('tray.png');
  if (process.env.LAUNCHER_LOG) fs.appendFileSync(process.env.LAUNCHER_LOG, `[tray] icon empty=${img.isEmpty()}\n`);
  tray = new Tray(img);
  tray.setToolTip('AI 启动器');
  tray.on('click', () => showWindow());
  rebuildTrayMenu();
}

const prettyHotkey = (k) => String(k || '').replace('Control', 'Ctrl').replace('CommandOrControl', 'Ctrl');

function registerHotkey(accel) {
  globalShortcut.unregisterAll();
  if (!accel) return true;
  try {
    return globalShortcut.register(accel, toggleWindow);
  } catch {
    return false;
  }
}

function setAutostart(on) {
  app.setLoginItemSettings({ openAtLogin: on, args: LOGIN_ARGS });
  rebuildTrayMenu();
}

const send = (channel, payload) => win && !win.isDestroyed() && win.webContents.send(channel, payload);

// ---------- Scanning ----------

async function buildEntries() {
  const inv = await detect.runInventory();
  const cfg = store.get();
  const list = [];

  for (const app of detect.catalog) {
    const manual = cfg.overrides[app.id];
    const loc = manual && fs.existsSync(manual) ? detect.describeManual(manual) : detect.locate(app, inv);
    list.push({ ...app, custom: false, loc, manual: Boolean(manual) });
  }
  for (const c of cfg.custom) {
    const ok = /^https?:\/\//i.test(c.path) || fs.existsSync(c.path);
    list.push({ id: c.id, name: c.name, group: 'custom', custom: true, loc: ok ? detect.describeManual(c.path) : null, manual: true, missingPath: ok ? null : c.path });
  }

  for (const e of list) {
    e.installed = Boolean(e.loc);
    e.procs = detect.procNames(e, e.loc);
    e.customIcon = Boolean(cfg.icons[e.id]);
  }
  await fillIcons(list, cfg.icons);

  // "新" badge: catalog apps installed now that were not installed at the previous scan.
  const installed = list.filter((e) => e.installed && !e.custom).map((e) => e.id);
  const newly = [];
  store.update((d) => {
    if (d.seen) {
      const added = installed.filter((id) => !d.seen.includes(id));
      d.newIds = [...new Set([...d.newIds, ...added])].filter((id) => installed.includes(id));
      newly.push(...added);
    }
    d.seen = installed;
  });
  const newIds = store.get().newIds;
  for (const e of list) e.isNew = newIds.includes(e.id);

  entries = new Map(list.map((e) => [e.id, e]));
  lastScan = Date.now();
  rebuildTrayMenu();
  return { list: list.map(publicEntry), newly, error: inv.error || null };
}

function publicEntry(e) {
  const { match, procs, ...rest } = e;
  return { ...rest, running: runningIds.has(e.id), hasProcs: procs.length > 0 };
}

// ---------- IPC ----------

const need = (id) => {
  const e = entries.get(id);
  if (!e) throw new Error('找不到这一项');
  return e;
};

async function startOrFocus(id) {
  const e = need(id);
  if (!e.loc) throw new Error('没有找到这个软件');
  if (runningIds.has(id) && e.procs.length) {
    const r = await launcher.focus(e.procs);
    if (r === 'ok') return 'focused';
  }
  await launcher.launch(e.loc);
  // Refresh the running state soon, so a second click focuses instead of launching again.
  for (const ms of [1500, 4000]) setTimeout(() => watcher?.tick(), ms);
  return 'launched';
}

function handle(channel, fn) {
  ipcMain.handle(channel, async (_e, ...args) => {
    try { return { ok: true, value: await fn(...args) }; } catch (err) { return { ok: false, error: String(err.message || err) }; }
  });
}

handle('scan', () => buildEntries());
handle('policies', () => {
  const p = path.join(__dirname, '..', 'data', 'policies.json');
  return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null;
});
handle('launch', (id) => startOrFocus(id));
handle('open-web', (id) => {
  const e = need(id);
  if (!e.web) throw new Error('没有网页版');
  return launcher.openWebApp(e.web);
});
handle('get', (id) => shell.openExternal(need(id).download || need(id).site));
handle('open-external', (url) => {
  if (typeof url === 'string' && /^https?:\/\//.test(url)) return shell.openExternal(url);
});
handle('show-in-folder', (id) => {
  const e = need(id);
  if (!e.loc || e.loc.kind === 'url') throw new Error('没有本地路径');
  shell.showItemInFolder(e.loc.path);
});
handle('mark-seen', (id) => store.update((d) => { d.newIds = d.newIds.filter((x) => x !== id); }) && true);

async function pickFile(title) {
  const r = await dialog.showOpenDialog(win, {
    title,
    properties: ['openFile'],
    filters: [{ name: '程序或快捷方式', extensions: ['exe', 'lnk', 'bat', 'cmd'] }, { name: '所有文件', extensions: ['*'] }],
  });
  return r.canceled ? null : r.filePaths[0];
}

handle('choose-path', async (id) => {
  const e = need(id);
  const p = await pickFile(`为「${e.name}」选择程序`);
  if (!p) return null;
  if (e.custom) store.update((d) => { const c = d.custom.find((x) => x.id === id); if (c) c.path = p; });
  else store.update((d) => { d.overrides[id] = p; });
  return buildEntries();
});
handle('reset-path', (id) => {
  store.update((d) => { delete d.overrides[id]; });
  return buildEntries();
});
handle('pick-file', () => pickFile('选择要添加的程序'));
handle('settings', () => ({
  hotkey: store.get().hotkey,
  hotkeyOk: store.get().hotkey ? globalShortcut.isRegistered(store.get().hotkey) : true,
  autostart: loginEnabled(),
}));
handle('set-hotkey', (accel) => {
  accel = String(accel || '').trim();
  const prev = store.get().hotkey;
  if (accel && !registerHotkey(accel)) {
    registerHotkey(prev);
    throw new Error(`${prettyHotkey(accel)} 已被别的程序占用，换一个试试`);
  }
  if (!accel) registerHotkey('');
  store.update((d) => { d.hotkey = accel; });
  rebuildTrayMenu();
  return true;
});
handle('set-autostart', (on) => { setAutostart(Boolean(on)); return true; });
handle('key-status', (provider) => store.hasKey(provider));
handle('set-key', (provider, key) => {
  if (!balance.providers[provider]) throw new Error('不支持的服务');
  key = String(key || '').trim();
  if (key && !safeStorage.isEncryptionAvailable()) throw new Error('这台电脑上不能加密保存 Key');
  store.setKey(provider, key);
  return true;
});
handle('balance', (provider) => balance.balance(provider, store.getKey(provider)));
handle('claude-usage', () => claudeCodeUsage());
handle('choose-icon', async (id) => {
  const e = need(id);
  const r = await dialog.showOpenDialog(win, {
    title: `为「${e.name}」选择图标`,
    properties: ['openFile'],
    filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'ico'] }],
  });
  if (r.canceled) return null;
  store.update((d) => { d.icons[id] = r.filePaths[0]; });
  return buildEntries();
});
handle('reset-icon', (id) => {
  store.update((d) => { delete d.icons[id]; });
  return buildEntries();
});
handle('add-custom', ({ name, target }) => {
  name = String(name || '').trim();
  target = String(target || '').trim();
  if (!name) throw new Error('请填写名称');
  if (!target) throw new Error('请选择程序或填写网址');
  if (!/^https?:\/\//i.test(target) && !fs.existsSync(target)) throw new Error('这个路径不存在');
  const id = 'custom-' + Date.now().toString(36);
  store.update((d) => { d.custom.push({ id, name, path: target }); });
  return buildEntries().then((r) => ({ ...r, id }));
});
handle('rename-custom', ({ id, name }) => {
  name = String(name || '').trim();
  if (!name) throw new Error('名称不能为空');
  store.update((d) => { const c = d.custom.find((x) => x.id === id); if (c) c.name = name; });
  return buildEntries();
});
handle('remove-custom', (id) => {
  store.update((d) => { d.custom = d.custom.filter((x) => x.id !== id); });
  return buildEntries();
});

// ---------- App lifecycle ----------

// Screenshot runs use their own data folder and ignore the single-instance lock,
// so they work while the installed launcher is open.
if (process.env.LAUNCHER_SHOT) {
  app.setPath('userData', path.join(app.getPath('temp'), 'ai-launcher-shot'));
}

if (!process.env.LAUNCHER_SHOT && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => showWindow());
  app.whenReady().then(() => {
    app.setAppUserModelId('top.lizzv.ailauncher');
    createWindow();
    createTray();
    if (!registerHotkey(store.get().hotkey)) {
      win.webContents.once('did-finish-load', () => send('hotkey-failed', prettyHotkey(store.get().hotkey)));
    }
    watcher = running.watch(
      () => [...entries.values()].map((e) => ({ id: e.id, procs: e.procs })),
      (ids) => { runningIds = new Set(ids); send('running', ids); rebuildTrayMenu(); }
    );
  });
  app.on('before-quit', () => { quitting = true; });
  app.on('will-quit', () => globalShortcut.unregisterAll());
  app.on('window-all-closed', () => {});
}
