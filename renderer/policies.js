'use strict';
// Detail-page cards built from data/policies.json, plus the live parts:
// peak/off-peak countdown, API balance and Claude Code's local usage.
(function () {
  const api = window.launcher;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const PROVIDERS = {
    deepseek: { label: 'DeepSeek API Key', hint: '在 platform.deepseek.com 的 API Keys 页面创建。' },
    moonshot: { label: 'Kimi 开放平台 API Key（国内站）', hint: '在 platform.kimi.com 创建；国际站的 Key 不能用。' },
    openai: { label: 'OpenAI Admin Key', hint: '只有组织管理员能在 platform.openai.com 创建 Admin Key。普通 Key 查不了费用。' },
    anthropic: { label: 'Anthropic Admin Key', hint: '以 sk-ant-admin 开头，在 Console 的组织设置里创建。普通 Key 查不了费用。' },
  };

  function table(t) {
    if (!t) return '';
    return `<div class="table-wrap"><table>
      <thead><tr>${t.head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead>
      <tbody>${t.rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody>
    </table></div>`;
  }

  function cutoffLine(policies) {
    const when = policies?.cutoff || policies?.verifiedAt;
    return when ? `<p class="cutoff">信息统计截至 ${esc(when)}，价格和政策经常变，以官网为准。</p>` : '';
  }

  function renderPolicy(e, policies) {
    const p = policies?.apps?.[e.id];
    const cards = [];

    if (e.noDesktop && !e.installed) cards.push(`<div class="card wide"><p>${esc(e.noDesktop)}</p></div>`);
    if (!p) {
      return `${cutoffLine(policies)}<div class="cards">${cards.join('')}<div class="card wide"><p>暂时没有这款的套餐资料。</p>
        <p><span class="link" data-url="${esc(e.site)}">打开官网</span></p></div></div>`;
    }

    if (p.plans) cards.push(`<div class="card"><h2>套餐</h2>${table(p.plans)}</div>`);
    if (p.peak || p.peakText) {
      cards.push(`<div class="card"><h2>高峰与空闲时段</h2>
        ${p.peak ? '<div id="peak-now"></div>' : ''}
        ${p.peakText ? `<p>${esc(p.peakText)}</p>` : ''}
      </div>`);
    }
    if (p.api) {
      cards.push(`<div class="card wide"><h2>API 价格</h2>
        <p class="small mute">${esc(p.api.unit)}</p>${table(p.api)}
        ${p.api.note ? `<p class="small">${esc(p.api.note)}</p>` : ''}</div>`);
    }
    if (p.balance) {
      const prov = PROVIDERS[p.balance];
      cards.push(`<div class="card wide" id="balance-card" data-provider="${esc(p.balance)}">
        <h2>${p.balance === 'openai' || p.balance === 'anthropic' ? 'API 费用（近 30 天）' : 'API 余额'}</h2>
        <div id="balance-body"><p class="mute small">正在读取…</p></div>
        <p class="small mute">${esc(prov.hint)} Key 用 Windows 的数据保护加密后只存在本机。</p>
      </div>`);
    }
    if (p.localUsage) {
      cards.push(`<div class="card wide"><h2>本机用量</h2><div id="local-usage"><p class="mute small">正在统计…</p></div></div>`);
    }
    if (p.notes?.length) cards.push(`<div class="card"><h2>其他说明</h2><ul>${p.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul></div>`);
    if (p.links?.length) {
      cards.push(`<div class="card"><h2>链接</h2><ul>${p.links.map(([l, u]) => `<li><span class="link" data-url="${esc(u)}">${esc(l)}</span></li>`).join('')}</ul></div>`);
    }

    return `${cutoffLine(policies)}<div class="cards">${cards.join('')}</div>
      ${p.sources?.length ? `<p class="verified">来源：${p.sources.map((s, i) => `<span class="link" data-url="${esc(s)}">[${i + 1}]</span>`).join(' ')}</p>` : ''}`;
  }

  // ---------- peak ----------

  const toMin = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };

  // Returns { peak, minutesLeft } in the policy's time zone.
  function peakState(peak, now = new Date()) {
    const local = new Date(now.getTime() + (peak.utcOffset + now.getTimezoneOffset()) * 60000);
    const isPeak = (day, min) => peak.weekdays.includes(day) && peak.windows.some(([a, b]) => min >= toMin(a) && min < toMin(b));
    const day = local.getDay();
    const min = local.getHours() * 60 + local.getMinutes();
    const cur = isPeak(day, min);
    // Walk forward minute by minute (at most a week) to the next change.
    for (let step = 1; step <= 7 * 1440; step++) {
      const t = min + step;
      const d = (day + Math.floor(t / 1440)) % 7;
      if (isPeak(d, t % 1440) !== cur) return { peak: cur, minutesLeft: step };
    }
    return { peak: cur, minutesLeft: null };
  }

  function fmtDuration(m) {
    if (m == null) return '';
    const d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mm = m % 60;
    return [d && `${d} 天`, h && `${h} 小时`, `${mm} 分钟`].filter(Boolean).join(' ');
  }

  function renderPeak(peak, el) {
    const s = peakState(peak);
    const windows = peak.windows.map(([a, b]) => `${a}–${b}`).join('、');
    el.innerHTML = `
      <p><span class="pill ${s.peak ? '' : 'off'}">现在是${esc(s.peak ? peak.peakLabel : peak.offLabel)}</span></p>
      <p>${s.peak ? '距离空闲时段' : '距离下个高峰'}还有 <strong>${fmtDuration(s.minutesLeft)}</strong></p>
      <p class="small">高峰：北京时间周一至周五 ${esc(windows)}；其余时段和周末全天是${esc(peak.offShort || '空闲时段')}。</p>
      ${peak.holidayNote ? `<p class="small mute">${esc(peak.holidayNote)}</p>` : ''}`;
  }

  // ---------- balance ----------

  async function renderBalance(card) {
    const provider = card.dataset.provider;
    const body = card.querySelector('#balance-body');
    const status = await api.keyStatus(provider);
    const has = status.ok && status.value;
    if (!has) {
      body.innerHTML = `
        <div class="row">
          <input class="field" type="password" id="key-input" placeholder="${esc(PROVIDERS[provider].label)}" autocomplete="off" spellcheck="false">
          <button class="btn sm" id="key-save">保存并查询</button>
        </div><p class="error" id="key-err" hidden></p>`;
      const save = async () => {
        const v = body.querySelector('#key-input').value.trim();
        if (!v) return;
        const r = await api.setKey(provider, v);
        if (!r.ok) { const er = body.querySelector('#key-err'); er.textContent = r.error; er.hidden = false; return; }
        renderBalance(card);
      };
      body.querySelector('#key-save').onclick = save;
      body.querySelector('#key-input').onkeydown = (ev) => { if (ev.key === 'Enter') save(); };
      return;
    }
    body.innerHTML = '<p class="mute small">正在查询…</p>';
    const r = await api.balance(provider);
    const tools = `<div class="row"><button class="btn sm secondary" id="bal-refresh">刷新</button><button class="btn sm ghost" id="bal-forget">删除 Key</button></div>`;
    if (!r.ok) {
      body.innerHTML = `<p class="error">${esc(r.error)}</p>${tools}`;
    } else {
      const v = r.value;
      body.innerHTML = `
        <div class="big-number">${esc(v.main)}</div>
        ${v.lines.map((l) => `<p class="small">${esc(l)}</p>`).join('')}
        ${tools}`;
    }
    body.querySelector('#bal-refresh').onclick = () => renderBalance(card);
    body.querySelector('#bal-forget').onclick = async () => { await api.setKey(provider, ''); renderBalance(card); };
  }

  // ---------- Claude Code local usage ----------

  const fmtTok = (n) => (n >= 1e9 ? (n / 1e9).toFixed(2) + 'B' : n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'K' : String(n));

  async function renderLocalUsage(el) {
    const r = await api.claudeUsage();
    if (!r.ok) { el.innerHTML = `<p class="error">${esc(r.error)}</p>`; return; }
    const u = r.value;
    if (!u) { el.innerHTML = '<p>这台电脑上还没有 Claude Code 的使用记录。</p>'; return; }
    const row = (label, s) => [label, fmtTok(s.input), fmtTok(s.output), fmtTok(s.cacheRead), fmtTok(s.cacheWrite), String(s.messages)];
    el.innerHTML = `
      <div class="big-number">${fmtTok(u.today.total)}</div>
      <p class="small">今天的 token 总量（含缓存读写）</p>
      ${table({ head: ['时间', '输入', '输出', '缓存读', '缓存写', '回复数'], rows: [row('今天', u.today), row('近 7 天', u.week), row('近 30 天', u.month)] })}
      <p class="small mute">按模型（近 30 天）：${u.models.map((m) => `${esc(m.model)} ${fmtTok(m.total)}`).join('，') || '无'}</p>`;
  }

  // ---------- wiring ----------

  function wirePolicy(e, policies, root) {
    root.querySelectorAll('[data-url]').forEach((a) => { a.onclick = () => api.openExternal(a.dataset.url); });
    const p = policies?.apps?.[e.id];
    if (!p) return null;
    const card = root.querySelector('#balance-card');
    if (card) renderBalance(card);
    const lu = root.querySelector('#local-usage');
    if (lu) renderLocalUsage(lu);
    const peakEl = root.querySelector('#peak-now');
    if (peakEl && p.peak) {
      renderPeak(p.peak, peakEl);
      return setInterval(() => renderPeak(p.peak, peakEl), 30000);
    }
    return null;
  }

  window.renderPolicy = renderPolicy;
  window.wirePolicy = wirePolicy;
})();
