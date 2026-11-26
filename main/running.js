// Polls the process list and reports which entries are running.
const { execFile } = require('child_process');

function processNames() {
  return new Promise((resolve) => {
    execFile('tasklist.exe', ['/fo', 'csv', '/nh'], { windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (err, out) => {
      if (err) return resolve(new Set());
      const names = new Set();
      for (const line of String(out).split(/\r?\n/)) {
        const m = line.match(/^"([^"]+)"/);
        if (m) names.add(m[1].replace(/\.exe$/i, '').toLowerCase());
      }
      resolve(names);
    });
  });
}

// getTargets() -> [{ id, procs: [lowercase names] }]; onChange(Set of running ids)
function watch(getTargets, onChange, everyMs = 5000) {
  let last = '';
  const tick = async () => {
    const names = await processNames();
    const running = getTargets().filter((t) => t.procs.some((p) => names.has(p))).map((t) => t.id).sort();
    const key = running.join(',');
    if (key !== last) { last = key; onChange(running); }
  };
  tick();
  setInterval(tick, everyMs);
  return { tick };
}

module.exports = { watch, processNames };
