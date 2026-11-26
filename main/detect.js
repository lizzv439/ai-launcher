// Turns the raw inventory from detect.ps1 into one entry per catalog app.
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const { unpacked } = require('./paths');

const catalog = require('../data/catalog.json').apps;

function expandEnv(p) {
  return p.replace(/%([^%]+)%/g, (_, k) => process.env[k] ?? process.env[k.toUpperCase()] ?? '');
}

function runInventory() {
  const clis = catalog.map((a) => a.match.cli).filter(Boolean).join(',');
  const script = unpacked(path.join(__dirname, 'detect.ps1'));
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-Clis', clis],
      { windowsHide: true, maxBuffer: 32 * 1024 * 1024, encoding: 'utf8', timeout: 60000 },
      (err, stdout) => {
        try {
          const j = JSON.parse(stdout.trim());
          resolve({ uninstall: j.uninstall || [], appx: j.appx || [], lnk: j.lnk || [], cli: j.cli || {} });
        } catch {
          resolve({ uninstall: [], appx: [], lnk: [], cli: {}, error: err ? String(err.message || err) : 'bad output' });
        }
      }
    );
  });
}

// Reads the first <Application> of an MSIX manifest: its Id, executable and largest square logo.
function readAppxManifest(loc) {
  try {
    const xml = fs.readFileSync(path.join(loc, 'AppxManifest.xml'), 'utf8');
    const appTag = xml.match(/<Application\b[^>]*>/);
    if (!appTag) return null;
    const id = (appTag[0].match(/\bId="([^"]+)"/) || [])[1];
    const exe = (appTag[0].match(/\bExecutable="([^"]+)"/) || [])[1];
    const rest = xml.slice(appTag.index);
    const logoRel = (rest.match(/Square150x150Logo="([^"]+)"/) || rest.match(/Square44x44Logo="([^"]+)"/) || [])[1];
    return { id, exe: exe ? path.join(loc, exe) : null, logo: logoRel ? findScaledAsset(path.join(loc, logoRel)) : null };
  } catch {
    return null;
  }
}

// Assets\Logo.png usually exists only as Logo.scale-200.png etc.; pick the biggest file.
function findScaledAsset(p) {
  if (fs.existsSync(p)) return p;
  const dir = path.dirname(p);
  const base = path.basename(p, path.extname(p)).toLowerCase();
  try {
    const hits = fs.readdirSync(dir)
      .filter((f) => f.toLowerCase().startsWith(base + '.') && /\.png$/i.test(f) && !/contrast|altform-lightunplated/i.test(f))
      .map((f) => ({ f, size: fs.statSync(path.join(dir, f)).size }))
      .sort((a, b) => b.size - a.size);
    return hits.length ? path.join(dir, hits[0].f) : null;
  } catch {
    return null;
  }
}

function exeFromIcon(icon) {
  if (!icon) return null;
  const p = icon.replace(/^"|"$/g, '').replace(/,-?\d+$/, '').replace(/^"|"$/g, '');
  if (!/\.exe$/i.test(p) || /unins|uninstall|update\.exe$/i.test(p)) return null;
  return fs.existsSync(p) ? p : null;
}

const re = (s) => (s ? new RegExp(s, 'i') : null);

// Returns { kind, path, pfn?, appId?, exe?, logo?, source } or null.
function locate(app, inv) {
  const m = app.match;

  const ax = re(m.appx);
  if (ax) {
    const pkg = inv.appx.find((p) => ax.test(p.name));
    if (pkg) {
      const man = readAppxManifest(pkg.loc) || {};
      if (man.id) {
        return { kind: 'appx', path: man.exe || pkg.loc, pfn: pkg.pfn, appId: man.id, exe: man.exe, logo: man.logo, source: 'Microsoft Store / MSIX' };
      }
    }
  }

  for (const p of m.paths || []) {
    const full = expandEnv(p);
    if (fs.existsSync(full)) return { kind: 'exe', path: full, exe: full, source: '常见安装位置' };
  }

  const un = re(m.uninstall);
  if (un) {
    const e = inv.uninstall.find((u) => un.test(u.n.trim()));
    if (e) {
      const exe = exeFromIcon(e.icon);
      if (exe) return { kind: 'exe', path: exe, exe, source: '已安装程序列表' };
      const lnk = findLnk(app, inv);
      if (lnk) return lnk;
    }
  }

  const lnk = findLnk(app, inv);
  if (lnk) return lnk;

  if (m.cli && inv.cli[m.cli]) {
    return { kind: 'cli', path: inv.cli[m.cli], exe: inv.cli[m.cli], command: m.cli, source: '命令行 PATH' };
  }
  return null;
}

function findLnk(app, inv) {
  const l = re(app.match.lnk);
  if (!l) return null;
  const hit = inv.lnk.find((s) => l.test(s.n.trim()));
  if (!hit) return null;
  const exe = /\.exe$/i.test(hit.target) && fs.existsSync(hit.target) ? hit.target : null;
  if (exe && !hit.args) return { kind: 'exe', path: exe, exe, source: '开始菜单' };
  return { kind: 'lnk', path: hit.path, exe, source: '开始菜单' };
}

// Describes a path the user picked by hand.
function describeManual(p) {
  const ext = path.extname(p).toLowerCase();
  if (ext === '.lnk') return { kind: 'lnk', path: p, exe: null, source: '手动指定' };
  if (/^https?:\/\//i.test(p)) return { kind: 'url', path: p, source: '手动指定' };
  return { kind: 'exe', path: p, exe: p, source: '手动指定' };
}

function procNames(app, loc) {
  const names = new Set((app.match?.proc || []).map((n) => n.toLowerCase()));
  if (loc?.exe) names.add(path.basename(loc.exe, path.extname(loc.exe)).toLowerCase());
  if (loc?.kind === 'cli') names.clear();
  return [...names];
}

module.exports = { catalog, runInventory, locate, describeManual, procNames, expandEnv };
