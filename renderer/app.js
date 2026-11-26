'use strict';
const api = window.launcher;

const state = {
  list: [],
  selected: null,
  query: '',
  running: new Set(),
  policies: null,
};

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const GROUPS = [
  ['chat', 'AI 助手'],
  ['dev', '开发与本地'],
  ['custom', '自定义'],
];

// ---------- helpers ----------

function toast(msg, ms = 2600) {
  const t = document.createElement('div');
  t.className = 'toast';
  t.setAttribute('role', 'status');
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), ms);
}

async function run(promise, okMsg) {
  const r = await promise;
  if (!r.ok) { toast(r.error); return null; }
  if (okMsg) toast(okMsg);
  return r.value;
}

function iconHtml(e, cls = 'icon') {
  if (e.icon) return `<img class="${cls}${e.iconTone ? ' tone-' + e.iconTone : ''}" src="${esc(e.icon)}" alt="">`;
  const letter = [...(e.name || '?')][0].toUpperCase();
  return `<span class="letter" aria-hidden="true">${esc(letter)}</span>`;
}

const current = () => state.list.find((e) => e.id === state.selected) || null;

function applyScan(value) {
  if (!value) return;
  state.list = value.list.map((e) => ({ ...e, running: state.running.has(e.id) }));
  if (!state.list.some((e) => e.id === state.selected)) {
    state.selected = (state.list.find((e) => e.installed) || state.list[0])?.id ?? null;
  }
  renderList();
  renderDetail();
}

// ---------- sidebar ----------

function visibleList() {
  const q = state.query.trim().toLowerCase();
  if (!q) return state.list;
  return state.list.filter((e) => (e.name + ' ' + (e.vendor || '') + ' ' + (e.desktopName || '')).toLowerCase().includes(q));
}

function renderList() {
  const items = visibleList();
  const html = [];
  for (const [g, label] of GROUPS) {
    const inGroup = items.filter((e) => e.group === g);
    if (!inGroup.length) continue;
    // Installed first, keeping catalog order otherwise.
    inGroup.sort((a, b) => Number(b.installed) - Number(a.installed));
    html.push(`<div class="group-label">${label}</div>`);
    for (const e of inGroup) {
      const sub = e.running ? '运行中' : e.installed ? (e.loc?.kind === 'cli' ? '命令行' : '已安装') : e.missingPath ? '路径失效' : '未安装';
      html.push(`
        <button class="item ${e.installed ? '' : 'missing'} ${e.id === state.selected ? 'selected' : ''}" data-id="${esc(e.id)}"
          aria-current="${e.id === state.selected}">
          ${iconHtml(e)}
          <span class="meta"><span class="name">${esc(e.name)}</span><span class="sub">${sub}</span></span>
          ${e.isNew ? '<span class="badge-new">新</span>' : ''}
          ${e.running ? '<span class="dot" title="运行中"></span>' : ''}
        </button>`);
    }
  }
  if (!html.length) html.push('<div class="group-label">没有匹配的 AI</div>');
  $('#list').innerHTML = html.join('');
}

function select(id) {
  state.selected = id;
  const e = current();
  if (e?.isNew) { e.isNew = false; api.markSeen(id); }
  renderList();
  renderDetail();
}

$('#list').addEventListener('click', (ev) => {
  const b = ev.target.closest('.item');
  if (b) select(b.dataset.id);
});
$('#list').addEventListener('dblclick', (ev) => {
  const b = ev.target.closest('.item');
  if (b) primaryAction(b.dataset.id);
});
$('#list').addEventListener('contextmenu', (ev) => {
  const b = ev.target.closest('.item');
  if (!b) return;
  ev.preventDefault();
  select(b.dataset.id);
  openContextMenu(b.dataset.id, ev.clientX, ev.clientY);
});

$('#search').addEventListener('input', (ev) => { state.query = ev.target.value; renderList(); });
$('#search').addEventListener('keydown', (ev) => {
  if (ev.key === 'Enter') {
    const first = visibleList().find((e) => e.installed) || visibleList()[0];
    if (first) { select(first.id); primaryAction(first.id); }
  } else if (ev.key === 'Escape') {
    ev.target.value = ''; state.query = ''; renderList();
  }
});

// ---------- detail ----------

let peakTimer = null;

function renderDetail() {
  clearInterval(peakTimer);
  const e = current();
  const el = $('#detail');
  if (!e) { el.innerHTML = '<div class="empty">左侧选择一个 AI</div>'; $('#actions').innerHTML = ''; return; }

  const status = e.running ? '<span class="pill">运行中</span>'
    : e.installed ? '<span class="pill">已安装</span>'
    : '<span class="pill off">未安装</span>';
  const vendor = e.custom ? '自定义' : esc(e.vendor || '');

  let html = `
    <div class="hero">
      ${iconHtml(e)}
      <div>
        <h1>${esc(e.name)}</h1>
        <p class="lede">${vendor}${e.desktopName ? ` · 桌面端名为「${esc(e.desktopName)}」` : ''} &nbsp;${status}</p>
      </div>
    </div>`;

  if (e.custom) {
    html += `<div class="cards"><div class="card wide">
      <h2>启动路径</h2>
      ${e.loc ? `<p class="path">${esc(e.loc.path)}</p>` : `<p class="error">这个路径已经找不到了：</p><p class="path">${esc(e.missingPath)}</p>`}
      <p class="small mute">右键左侧图标可以修改路径、重命名或删除。</p>
    </div></div>`;
  } else {
    html += renderPolicyCards(e);
  }

  el.innerHTML = html;
  el.scrollTop = 0;
  renderActions(e);
  wireDetail(e);
}

function renderActions(e) {
  const a = [];
  if (!e.custom && e.web) a.push(`<button class="btn secondary" data-act="web">用网页版打开</button>`);
  if (e.installed) a.push(`<button class="btn" data-act="primary">${e.running && e.hasProcs ? '切到前台' : '启动'}</button>`);
  else if (e.custom) a.push(`<button class="btn" data-act="fix">重新选择路径</button>`);
  else a.push(`<button class="btn" data-act="primary">获取</button>`);
  $('#actions').innerHTML = a.join('');
}

$('#actions').addEventListener('click', (ev) => {
  const b = ev.target.closest('button');
  const e = current();
  if (!b || !e) return;
  if (b.dataset.act === 'primary') primaryAction(e.id);
  if (b.dataset.act === 'web') run(api.openWeb(e.id));
  if (b.dataset.act === 'fix') choosePath(e.id);
});

async function primaryAction(id) {
  const e = state.list.find((x) => x.id === id);
  if (!e) return;
  if (!e.installed) {
    if (e.custom) return choosePath(id);
    return run(api.get(id));
  }
  const r = await run(api.launch(id));
  if (r === 'launched') toast(`正在启动 ${e.name}`);
}

// Policy cards are filled in by policies.js (loaded after this file).
function renderPolicyCards(e) {
  return window.renderPolicy ? window.renderPolicy(e, state.policies) : '';
}
function wireDetail(e) {
  if (window.wirePolicy) peakTimer = window.wirePolicy(e, state.policies, $('#detail'));
}

// ---------- context menu ----------

let menuEl = null;
function closeMenu() { menuEl?.remove(); menuEl = null; }
document.addEventListener('click', (ev) => { if (menuEl && !menuEl.contains(ev.target)) closeMenu(); });
document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') { closeMenu(); closeDialog(); } });
window.addEventListener('blur', closeMenu);

function openContextMenu(id, x, y) {
  closeMenu();
  const e = state.list.find((v) => v.id === id);
  if (!e) return;
  const where = e.loc ? `${e.loc.source}：${e.loc.path}` : e.missingPath ? `路径失效：${e.missingPath}` : '没有检测到';
  const items = [`<div class="path">${esc(where)}</div><hr>`];
  if (e.loc && e.loc.kind !== 'url') items.push('<button data-m="folder">在资源管理器中显示</button>');
  items.push(`<button data-m="choose">${e.installed ? '修改路径…' : '手动指定路径…'}</button>`);
  if (!e.custom && e.manual) items.push('<button data-m="reset">恢复自动检测</button>');
  items.push('<button data-m="icon">更换图标…</button>');
  if (e.customIcon) items.push('<button data-m="icon-reset">恢复默认图标</button>');
  if (e.custom) items.push('<button data-m="rename">重命名…</button><hr><button data-m="remove">删除</button>');

  menuEl = document.createElement('div');
  menuEl.className = 'menu';
  menuEl.setAttribute('role', 'menu');
  menuEl.innerHTML = items.join('');
  document.body.appendChild(menuEl);
  const r = menuEl.getBoundingClientRect();
  menuEl.style.left = Math.min(x, innerWidth - r.width - 8) + 'px';
  menuEl.style.top = Math.min(y, innerHeight - r.height - 8) + 'px';
  menuEl.querySelector('button')?.focus();

  menuEl.addEventListener('click', async (ev) => {
    const b = ev.target.closest('button');
    if (!b) return;
    closeMenu();
    const m = b.dataset.m;
    if (m === 'folder') run(api.showInFolder(id));
    if (m === 'choose') choosePath(id);
    if (m === 'reset') applyScan(await run(api.resetPath(id), '已恢复自动检测'));
    if (m === 'icon') { const v = await run(api.chooseIcon(id)); if (v) applyScan(v); }
    if (m === 'icon-reset') applyScan(await run(api.resetIcon(id)));
    if (m === 'rename') renameDialog(e);
    if (m === 'remove') {
      if (confirm(`从列表里删除「${e.name}」？不会删除电脑上的程序。`)) applyScan(await run(api.removeCustom(id), '已删除'));
    }
  });
}

async function choosePath(id) {
  const v = await run(api.choosePath(id));
  if (v) { applyScan(v); toast('路径已更新'); }
}

// ---------- dialogs ----------

let dialogEl = null;
function closeDialog() { dialogEl?.remove(); dialogEl = null; }

function openDialog(inner, onReady) {
  closeDialog();
  dialogEl = document.createElement('div');
  dialogEl.className = 'scrim';
  dialogEl.innerHTML = `<div class="dialog tr-light" role="dialog" aria-modal="true">${inner}</div>`;
  dialogEl.addEventListener('mousedown', (ev) => { if (ev.target === dialogEl) closeDialog(); });
  document.body.appendChild(dialogEl);
  onReady?.(dialogEl.querySelector('.dialog'));
}

$('#add').addEventListener('click', () => {
  openDialog(`
    <h2>添加自定义</h2>
    <p class="small mute">选一个程序或快捷方式，也可以直接填网址。自定义项只显示名称、图标和路径。</p>
    <label for="c-name">名称</label>
    <input id="c-name" class="field" maxlength="40" placeholder="比如：我的本地模型">
    <label for="c-target">程序路径或网址</label>
    <div class="row tight">
      <input id="c-target" class="field" placeholder="C:\\…\\app.exe 或 https://…">
      <button class="btn sm secondary" id="c-browse">浏览…</button>
    </div>
    <p id="c-err" class="error" hidden></p>
    <div class="actions">
      <button class="btn sm ghost" id="c-cancel">取消</button>
      <button class="btn sm" id="c-ok">添加</button>
    </div>`, (d) => {
    const name = d.querySelector('#c-name');
    const target = d.querySelector('#c-target');
    name.focus();
    d.querySelector('#c-cancel').onclick = closeDialog;
    d.querySelector('#c-browse').onclick = async () => {
      const p = await run(api.pickFile());
      if (!p) return;
      target.value = p;
      if (!name.value) name.value = p.split(/[\\/]/).pop().replace(/\.(exe|lnk|bat|cmd)$/i, '');
    };
    const submit = async () => {
      const r = await api.addCustom({ name: name.value, target: target.value });
      if (!r.ok) { const err = d.querySelector('#c-err'); err.textContent = r.error; err.hidden = false; return; }
      closeDialog();
      applyScan(r.value);
      select(r.value.id);
      toast('已添加');
    };
    d.querySelector('#c-ok').onclick = submit;
    d.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && ev.target.tagName === 'INPUT') submit(); });
  });
});

function renameDialog(e) {
  openDialog(`
    <h2>重命名</h2>
    <label for="r-name">名称</label>
    <input id="r-name" class="field" maxlength="40" value="${esc(e.name)}">
    <p id="r-err" class="error" hidden></p>
    <div class="actions">
      <button class="btn sm ghost" id="r-cancel">取消</button>
      <button class="btn sm" id="r-ok">保存</button>
    </div>`, (d) => {
    const input = d.querySelector('#r-name');
    input.select();
    d.querySelector('#r-cancel').onclick = closeDialog;
    const submit = async () => {
      const r = await api.renameCustom({ id: e.id, name: input.value });
      if (!r.ok) { const err = d.querySelector('#r-err'); err.textContent = r.error; err.hidden = false; return; }
      closeDialog();
      applyScan(r.value);
    };
    d.querySelector('#r-ok').onclick = submit;
    d.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && ev.target.tagName === 'INPUT') submit(); });
  });
}

const AUTHOR_LINKS = [
  ['B 站主页', 'https://space.bilibili.com/303144029'],
  ['GitHub 主页', 'https://github.com/lizzv439'],
];

$('#about').addEventListener('click', () => {
  openDialog(`
    <h2>关于作者</h2>
    <p>由李zzv和Claude大小姐制作</p>
    <div class="row">
      ${AUTHOR_LINKS.map(([label, url]) => `<button class="btn sm secondary" data-url="${esc(url)}">${label}</button>`).join('')}
    </div>
    <div class="actions"><button class="btn sm" id="a-close">关闭</button></div>`, (d) => {
    d.querySelector('#a-close').onclick = closeDialog;
    d.querySelector('#a-close').focus();
    d.querySelectorAll('[data-url]').forEach((b) => { b.onclick = () => api.openExternal(b.dataset.url); });
  });
});

// ---------- running state ----------

api.onRunning((ids) => {
  state.running = new Set(ids);
  let changed = false;
  for (const e of state.list) {
    const r = state.running.has(e.id);
    if (e.running !== r) { e.running = r; changed = true; }
  }
  if (changed) { renderList(); const e = current(); if (e) { renderActions(e); refreshStatusPill(e); } }
});

function refreshStatusPill(e) {
  const pill = document.querySelector('.hero .pill');
  if (!pill) return;
  pill.className = 'pill' + (e.installed ? '' : ' off');
  pill.textContent = e.running ? '运行中' : e.installed ? '已安装' : '未安装';
}

api.onFocusSearch(() => { const s = $('#search'); s.focus(); s.select(); });

let scanning = false;
async function rescan() {
  if (scanning) return;
  scanning = true;
  const r = await run(api.scan());
  scanning = false;
  if (!r) return;
  applyScan(r);
  announceNew(r);
}
function announceNew(r) {
  if (!r.newly.length) return;
  const names = r.newly.map((id) => r.list.find((e) => e.id === id)?.name).filter(Boolean);
  toast(`发现新安装的 AI：${names.join('、')}`, 5000);
}
api.onRescan(rescan);
api.onHotkeyFailed((k) => toast(`快捷键 ${k} 被别的程序占用了，可以在「设置」里换一个`, 6000));

// ---------- settings ----------

const PRETTY = (k) => String(k || '').replace('Control', 'Ctrl');

function accelFromEvent(ev) {
  const mods = [];
  if (ev.ctrlKey) mods.push('Control');
  if (ev.altKey) mods.push('Alt');
  if (ev.shiftKey) mods.push('Shift');
  if (ev.metaKey) mods.push('Super');
  const c = ev.code;
  let key = null;
  if (/^Key[A-Z]$/.test(c)) key = c.slice(3);
  else if (/^Digit\d$/.test(c)) key = c.slice(5);
  else if (/^F\d{1,2}$/.test(c)) key = c;
  else if (c === 'Space') key = 'Space';
  else if (/^Arrow/.test(c)) key = c.slice(5);
  if (!key) return null;
  if (!mods.length && !/^F\d/.test(key)) return null;
  return [...mods, key].join('+');
}

async function openSettings() {
  const s = await run(api.settings());
  if (!s) return;
  let pending = s.hotkey;
  openDialog(`
    <h2>设置</h2>
    <label for="hk">呼出快捷键</label>
    <div class="row tight">
      <input id="hk" class="field" readonly value="${esc(PRETTY(s.hotkey) || '未设置')}" aria-describedby="hk-help">
      <button class="btn sm ghost" id="hk-clear">清除</button>
    </div>
    <p id="hk-help" class="small mute">点一下输入框，再按下新的组合键。${s.hotkeyOk ? '' : '当前快捷键没有注册成功，可能被别的程序占用了。'}</p>
    <p id="hk-err" class="error" hidden></p>
    <label class="check"><input type="checkbox" id="auto" ${s.autostart ? 'checked' : ''}> 开机时在托盘里启动</label>
    <div class="actions">
      <button class="btn sm ghost" id="s-cancel">取消</button>
      <button class="btn sm" id="s-ok">保存</button>
    </div>`, (d) => {
    const hk = d.querySelector('#hk');
    hk.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape' || ev.key === 'Tab') return;
      ev.preventDefault();
      ev.stopPropagation();
      const a = accelFromEvent(ev);
      if (a) { pending = a; hk.value = PRETTY(a); }
    });
    d.querySelector('#hk-clear').onclick = () => { pending = ''; hk.value = '未设置'; };
    d.querySelector('#s-cancel').onclick = closeDialog;
    d.querySelector('#s-ok').onclick = async () => {
      const err = d.querySelector('#hk-err');
      if (pending !== s.hotkey) {
        const r = await api.setHotkey(pending);
        if (!r.ok) { err.textContent = r.error; err.hidden = false; return; }
      }
      const auto = d.querySelector('#auto').checked;
      if (auto !== s.autostart) await api.setAutostart(auto);
      $('#search').placeholder = pending ? `搜索 AI（${PRETTY(pending)} 呼出）` : '搜索 AI';
      closeDialog();
      toast('设置已保存');
    };
  });
}
$('#settings').addEventListener('click', openSettings);
api.onOpenSettings(openSettings);

// ---------- start ----------

(async function init() {
  const pol = await api.policies();
  if (pol.ok) state.policies = pol.value;
  const r = await run(api.scan());
  if (!r) return;
  applyScan(r);
  if (r.error) toast('检测时出了点问题：' + r.error, 5000);
  announceNew(r);
  const s = await api.settings();
  if (s.ok) $('#search').placeholder = s.value.hotkey ? `搜索 AI（${PRETTY(s.value.hotkey)} 呼出）` : '搜索 AI';
})();
