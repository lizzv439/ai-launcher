// Icon for each entry as a data: URL, in this order:
// the user's own picture, the exe's icon (via icons.ps1), the MSIX logo, the shortcut's icon,
// then the icon shipped in data/icons, then the site's favicon (cached on disk),
// else none (the page draws a letter tile).
const { app, nativeImage, net } = require('electron');
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { unpacked } = require('./paths');

const cacheDir = () => path.join(app.getPath('userData'), 'icon-cache');
const RETRY_MS = 24 * 3600 * 1000;
const exeCache = new Map(); // path|mtime -> data URL

// Reads through fs so files inside app.asar work; .ico only decodes from a real path.
function pngFile(p) {
  let img = /\.ico$/i.test(p) ? nativeImage.createFromPath(p) : nativeImage.createFromBuffer(fs.readFileSync(p));
  if (img.isEmpty()) img = nativeImage.createFromPath(p);
  if (img.isEmpty()) return null;
  const { width } = img.getSize();
  return (width > 128 ? img.resize({ width: 128, quality: 'best' }) : img).toDataURL();
}

const keyOf = (p) => { try { return p + '|' + fs.statSync(p).mtimeMs; } catch { return null; } };

async function exeIcons(paths) {
  const todo = [...new Set(paths)].filter((p) => { const k = keyOf(p); return k && !exeCache.has(k); });
  if (todo.length) {
    const list = path.join(os.tmpdir(), `ai-launcher-icons-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);
    fs.writeFileSync(list, JSON.stringify(todo));
    const script = unpacked(path.join(__dirname, 'icons.ps1'));
    const out = await new Promise((resolve) => {
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-ListFile', list],
        { windowsHide: true, maxBuffer: 32 * 1024 * 1024, encoding: 'utf8', timeout: 60000 }, (_e, stdout) => resolve(stdout));
    });
    fs.rmSync(list, { force: true });
    let map = {};
    try { map = JSON.parse(String(out).trim() || '{}'); } catch {}
    for (const p of todo) exeCache.set(keyOf(p), map[p] ? 'data:image/png;base64,' + map[p] : null);
  }
  const res = {};
  for (const p of paths) res[p] = exeCache.get(keyOf(p)) || null;
  return res;
}

function isImage(buf) {
  if (buf.length < 4) return false;
  const png = buf[0] === 0x89 && buf[1] === 0x50;
  const ico = buf[0] === 0 && buf[1] === 0 && buf[2] === 1 && buf[3] === 0;
  const jpg = buf[0] === 0xff && buf[1] === 0xd8;
  return png || ico || jpg;
}

async function fetchBuf(url) {
  const res = await net.fetch(url, { signal: AbortSignal.timeout(6000), headers: { 'user-agent': 'Mozilla/5.0 AI-Launcher' } });
  if (!res.ok) throw new Error(String(res.status));
  return { buf: Buffer.from(await res.arrayBuffer()), type: res.headers.get('content-type') || '' };
}

// Finds <link rel="icon" href="..."> on the home page, then tries the usual fixed paths.
async function faviconCandidates(site) {
  const origin = new URL(site).origin;
  const urls = [];
  try {
    const { buf } = await fetchBuf(site);
    const html = buf.toString('utf8');
    for (const tag of html.match(/<link\b[^>]*>/gi) || []) {
      if (!/rel=["'][^"']*icon[^"']*["']/i.test(tag)) continue;
      const href = (tag.match(/href=["']([^"']+)["']/i) || [])[1];
      if (href && !/\.svg(\?|$)/i.test(href)) urls.push(new URL(href, site).href);
    }
  } catch {}
  urls.push(origin + '/apple-touch-icon.png', origin + '/favicon.ico');
  return [...new Set(urls)];
}

async function fromSite(id, site) {
  const dir = cacheDir();
  const png = path.join(dir, `${id}.png`);
  const miss = path.join(dir, `${id}.miss`);
  if (fs.existsSync(png)) return pngFile(png);
  if (fs.existsSync(miss) && Date.now() - fs.statSync(miss).mtimeMs < RETRY_MS) return null;
  fs.mkdirSync(dir, { recursive: true });
  for (const url of await faviconCandidates(site)) {
    try {
      const { buf } = await fetchBuf(url);
      if (!isImage(buf)) continue;
      const img = nativeImage.createFromBuffer(buf);
      if (img.isEmpty()) continue;
      fs.writeFileSync(png, img.resize({ width: 64, height: 64, quality: 'best' }).toPNG());
      return pngFile(png);
    } catch {}
  }
  fs.writeFileSync(miss, '');
  return null;
}

// Icons shipped in data/icons (fetched by scripts/fetch-icons.js).
function bundled(id) {
  if (!/^[a-z0-9-]+$/.test(id)) return null;
  const dir = path.join(__dirname, '..', 'data', 'icons');
  const png = path.join(dir, `${id}.png`);
  if (fs.existsSync(png)) return pngFile(png);
  const svg = path.join(dir, `${id}.svg`);
  if (fs.existsSync(svg)) return 'data:image/svg+xml;base64,' + fs.readFileSync(svg).toString('base64');
  return null;
}

// 'dark' when the visible pixels are mostly dark (needs a light plate on the black sidebar),
// 'light' when mostly light (needs a dark plate on the white detail page), else null.
function toneOf(dataUrl) {
  if (!dataUrl || dataUrl.startsWith('data:image/svg')) return null;
  const img = nativeImage.createFromDataURL(dataUrl);
  if (img.isEmpty()) return null;
  const bmp = img.resize({ width: 32, height: 32 }).toBitmap(); // BGRA
  let sum = 0, weight = 0;
  for (let i = 0; i < bmp.length; i += 4) {
    const a = bmp[i + 3] / 255;
    if (a < 0.2) continue;
    const lum = (0.0722 * bmp[i] + 0.7152 * bmp[i + 1] + 0.2126 * bmp[i + 2]) / 255;
    sum += lum * a;
    weight += a;
  }
  if (weight < 8) return null;
  const avg = sum / weight;
  return avg < 0.3 ? 'dark' : avg > 0.88 ? 'light' : null;
}

// entries: list from main.buildEntries; sets e.icon (and e.iconTone) on each.
async function fillIcons(entries, overrides) {
  const exes = entries.filter((e) => !overrides[e.id] && e.loc?.exe && /\.exe$/i.test(e.loc.exe)).map((e) => e.loc.exe);
  const fromExe = exes.length ? await exeIcons(exes) : {};
  await Promise.all(entries.map(async (e) => {
    try {
      const own = overrides[e.id];
      if (own && fs.existsSync(own)) { e.icon = pngFile(own); if (e.icon) return; }
      if (e.loc?.exe && fromExe[e.loc.exe]) { e.icon = fromExe[e.loc.exe]; return; }
      if (e.loc?.logo) { e.icon = pngFile(e.loc.logo); if (e.icon) return; }
      if (e.loc?.kind === 'lnk') {
        const img = await app.getFileIcon(e.loc.path, { size: 'large' });
        if (!img.isEmpty()) { e.icon = img.toDataURL(); return; }
      }
      e.icon = bundled(e.id) || (e.site ? await fromSite(e.id, e.iconSite || e.site) : null);
    } catch {
      e.icon = null;
    }
  }));
  for (const e of entries) {
    try { e.iconTone = toneOf(e.icon); } catch { e.iconTone = null; }
  }
}

module.exports = { fillIcons };
