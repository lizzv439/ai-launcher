// Downloads each catalog app's site icon into data/icons/<id>.png|svg so the launcher
// has icons offline. Run with: node_modules\electron\dist\electron.exe scripts\fetch-icons.js
// (Electron's net module goes through the system proxy; plain node fetch does not.)
const { app, net, nativeImage } = require('electron');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const outDir = path.join(root, 'data', 'icons');
const catalog = require(path.join(root, 'data', 'catalog.json')).apps;
const only = process.argv.slice(2).filter((a) => !a.startsWith('-') && !a.endsWith('.js'));

async function get(url) {
  const res = await net.fetch(url, {
    signal: AbortSignal.timeout(12000),
    headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140 Safari/537.36' },
  });
  if (!res.ok) throw new Error(String(res.status));
  return { buf: Buffer.from(await res.arrayBuffer()), type: res.headers.get('content-type') || '' };
}

const isSvg = (buf) => /^\s*(<\?xml[^>]*>\s*)?<svg\b/i.test(buf.slice(0, 400).toString('utf8'));
const isRaster = (b) => (b[0] === 0x89 && b[1] === 0x50) || (b[0] === 0 && b[1] === 0 && b[2] === 1) || (b[0] === 0xff && b[1] === 0xd8);

async function candidates(site, extra = []) {
  const list = [];
  try {
    const html = (await get(site)).buf.toString('utf8');
    for (const tag of html.match(/<link\b[^>]*>/gi) || []) {
      const rel = (tag.match(/rel=["']([^"']+)["']/i) || [])[1] || '';
      if (!/icon/i.test(rel)) continue;
      const href = (tag.match(/href=["']([^"']+)["']/i) || [])[1];
      if (!href) continue;
      const size = Number(((tag.match(/sizes=["'](\d+)x\d+["']/i) || [])[1]) || 0);
      const score = (/apple-touch/i.test(rel) ? 180 : 0) + size + (/\.svg(\?|$)/i.test(href) ? 120 : 0);
      list.push({ url: new URL(href, site).href, score });
    }
  } catch (e) {
    console.log('  page failed:', e.message);
  }
  const origin = new URL(site).origin;
  list.push({ url: origin + '/apple-touch-icon.png', score: 170 }, { url: origin + '/favicon.ico', score: 10 });
  for (const u of extra) list.push({ url: u, score: 5 });
  return list.sort((a, b) => b.score - a.score);
}

app.whenReady().then(async () => {
  fs.mkdirSync(outDir, { recursive: true });
  for (const a of catalog) {
    if (only.length && !only.includes(a.id)) continue;
    const site = a.iconSite || a.site;
    console.log(a.id, site);
    let done = false;
    for (const c of await candidates(site, a.iconUrls || [])) {
      try {
        const { buf } = await get(c.url);
        if (isSvg(buf)) {
          fs.writeFileSync(path.join(outDir, `${a.id}.svg`), buf);
          fs.rmSync(path.join(outDir, `${a.id}.png`), { force: true });
          console.log('  svg', c.url);
          done = true;
          break;
        }
        if (!isRaster(buf)) continue;
        let img = nativeImage.createFromBuffer(buf);
        if (img.isEmpty() && buf[0] === 0 && buf[2] === 1) {
          // ICO only decodes from a file.
          const tmp = path.join(app.getPath('temp'), `fetch-icon-${a.id}.ico`);
          fs.writeFileSync(tmp, buf);
          img = nativeImage.createFromPath(tmp);
          fs.rmSync(tmp, { force: true });
        }
        if (img.isEmpty() || img.getSize().width < 16) continue;
        const { width } = img.getSize();
        const out = width > 128 ? img.resize({ width: 128, quality: 'best' }) : img;
        fs.writeFileSync(path.join(outDir, `${a.id}.png`), out.toPNG());
        fs.rmSync(path.join(outDir, `${a.id}.svg`), { force: true });
        console.log(`  png ${width}px`, c.url);
        done = true;
        break;
      } catch {}
    }
    if (!done) console.log('  NOT FOUND');
  }
  app.exit(0);
});
