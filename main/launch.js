const { shell } = require('electron');
const { spawn, execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { unpacked } = require('./paths');

function detached(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: false, ...opts });
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); resolve(); });
  });
}

function findOnPath(exe) {
  for (const dir of (process.env.PATH || '').split(';')) {
    const p = path.join(dir, exe);
    if (dir && fs.existsSync(p)) return p;
  }
  return null;
}

async function openTerminal(command) {
  const home = os.homedir();
  const wt = findOnPath('wt.exe') || path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WindowsApps', 'wt.exe');
  if (fs.existsSync(wt)) return detached(wt, ['-d', home, 'cmd', '/k', command]);
  return detached('cmd.exe', ['/c', 'start', '', 'cmd', '/k', command], { cwd: home, windowsHide: true });
}

// loc comes from detect.locate / describeManual.
async function launch(loc) {
  if (!loc) throw new Error('没有可启动的路径');
  switch (loc.kind) {
    case 'appx':
      return detached('explorer.exe', [`shell:AppsFolder\\${loc.pfn}!${loc.appId}`]);
    case 'exe':
      if (!fs.existsSync(loc.path)) throw new Error('文件不存在：' + loc.path);
      return detached(loc.path, [], { cwd: path.dirname(loc.path) });
    case 'lnk': {
      const err = await shell.openPath(loc.path);
      if (err) throw new Error(err);
      return;
    }
    case 'cli':
      return openTerminal(loc.command || loc.path);
    case 'url':
      return shell.openExternal(loc.path);
    default:
      throw new Error('未知的启动方式');
  }
}

// Opens a site in its own browser window (Edge or Chrome "app" mode), else the default browser.
async function openWebApp(url) {
  const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const pf = process.env.ProgramFiles || 'C:\\Program Files';
  const local = process.env.LOCALAPPDATA || '';
  const browsers = [
    path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe'),
  ];
  const b = browsers.find((p) => fs.existsSync(p));
  if (b) return detached(b, [`--app=${url}`]);
  return shell.openExternal(url);
}

function focus(names) {
  if (!names.length) return Promise.resolve('nowindow');
  const script = unpacked(path.join(__dirname, 'focus.ps1'));
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-Names', names.join('|')],
      { windowsHide: true, timeout: 15000 }, (_err, out) => resolve(String(out || '').trim().split(/\r?\n/).pop() || 'nowindow'));
  });
}

module.exports = { launch, openWebApp, focus };
