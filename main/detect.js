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
          resolve({ uninstall: j.uninstall || [], appx: j.appx || [], lnk: j.lnk || [], start: j.start || [], cli: j.cli || {} });
        } catch {
          resolve({ uninstall: [], appx: [], lnk: [], start: [], cli: {}, error: err ? String(err.message || err) : 'bad output' });
        }
      }
    );
  });
}

// Reads an <Application> of an MSIX manifest (the one with Id = wantId, else the first):
// its Id, executable and largest square logo.
function readAppxManifest(loc, wantId) {
  try {
    const xml = fs.readFileSync(path.join(loc, 'AppxManifest.xml'), 'utf8');
    const tags = [...xml.matchAll(/<Application\b[^>]*>/g)];
    const appTag = (wantId && tags.find((t) => t[0].includes(`Id="${wantId}"`))) || tags[0];
    if (!appTag) return null;
    const id = (appTag[0].match(/\bId="([^"]+)"/) || [])[1];
    const exe = (appTag[0].match(/\bExecutable="([^"]+)"/) || [])[1];
    const rest = xml.slice(appTag.index);
    // The 256px unplated taskbar icon is the cleanest; else the biggest tile logo.
    const small = (rest.match(/Square44x44Logo="([^"]+)"/) || [])[1];
    const tile = (rest.match(/Square150x150Logo="([^"]+)"/) || [])[1];
    let logo = small ? targetsize256(path.join(loc, small)) : null;
    if (!logo && tile) logo = findScaledAsset(path.join(loc, tile));
    if (!logo && small) logo = findScaledAsset(path.join(loc, small));
    return { id, exe: exe ? path.join(loc, exe) : null, logo };
  } catch {
    return null;
  }
}

function targetsize256(p) {
  const base = p.replace(/\.png$/i, '');
  for (const suffix of ['.targetsize-256_altform-unplated.png', '.targetsize-256.png']) {
    if (fs.existsSync(base + suffix)) return base + suffix;
  }
  return null;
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

  // Last resort for store apps whose package name gives no hint (ChatGPT ships as
  // OpenAI.Codex): match the name shown in the Start menu.
  const sn = re(m.lnk);
  const skip = re(m.startExclude);
  if (sn) {
    const hit = inv.start.find((s) => sn.test(s.n.trim()) && !(skip && skip.test(s.id)));
    if (hit) {
      const [pfn, appId] = hit.id.split('!');
      const pkg = inv.appx.find((p) => p.pfn === pfn);
      const man = pkg ? readAppxManifest(pkg.loc, appId) || {} : {};
      return { kind: 'appx', path: man.exe || pkg?.loc || hit.id, pfn, appId, exe: man.exe, logo: man.logo, source: '开始菜单（应用商店）' };
    }
  }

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
