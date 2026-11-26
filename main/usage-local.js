// Sums Claude Code token usage from ~/.claude/projects/**/*.jsonl for today, 7 and 30 days.
const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');

const DAY = 24 * 3600 * 1000;
const zero = () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0, messages: 0 });

function listJsonl(dir, since) {
  const out = [];
  let ents;
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of ents) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...listJsonl(p, since));
    else if (e.name.endsWith('.jsonl')) {
      try { if (fs.statSync(p).mtimeMs >= since) out.push(p); } catch {}
    }
  }
  return out;
}

async function claudeCodeUsage() {
  const root = path.join(os.homedir(), '.claude', 'projects');
  if (!fs.existsSync(root)) return null;

  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const start7 = startToday - 6 * DAY;
  const start30 = startToday - 29 * DAY;
  const buckets = { today: zero(), week: zero(), month: zero() };
  const models = new Map();
  const seen = new Set();

  for (const file of listJsonl(root, start30)) {
    const rl = readline.createInterface({ input: fs.createReadStream(file, 'utf8'), crlfDelay: Infinity });
    for await (const line of rl) {
      if (!line.includes('"usage"')) continue;
      let o;
      try { o = JSON.parse(line); } catch { continue; }
      const u = o?.message?.usage;
      if (!u || o.type !== 'assistant') continue;
      const t = Date.parse(o.timestamp);
      if (!(t >= start30)) continue;
      const key = `${o.message.id || ''}:${o.requestId || ''}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const s = {
        input: u.input_tokens || 0,
        output: u.output_tokens || 0,
        cacheRead: u.cache_read_input_tokens || 0,
        cacheWrite: u.cache_creation_input_tokens || 0,
      };
      const total = s.input + s.output + s.cacheRead + s.cacheWrite;
      const add = (b) => {
        b.input += s.input; b.output += s.output; b.cacheRead += s.cacheRead; b.cacheWrite += s.cacheWrite;
        b.total += total; b.messages += 1;
      };
      add(buckets.month);
      if (t >= start7) add(buckets.week);
      if (t >= startToday) add(buckets.today);
      const m = o.message.model || '未知';
      if (m !== '<synthetic>') models.set(m, (models.get(m) || 0) + total);
    }
  }

  if (!buckets.month.messages) return null;
  return {
    ...buckets,
    models: [...models.entries()].sort((a, b) => b[1] - a[1]).map(([model, total]) => ({ model, total })),
  };
}

module.exports = { claudeCodeUsage };
