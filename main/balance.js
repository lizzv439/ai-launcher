// Balance / spend lookups. Each returns { main, lines[] } for the detail card.
const { net } = require('electron');

async function getJson(url, headers) {
  let res;
  try {
    res = await net.fetch(url, { headers, signal: AbortSignal.timeout(15000) });
  } catch (e) {
    throw new Error('连不上服务器：' + (e.cause?.code || e.message));
  }
  const text = await res.text();
  let body = null;
  try { body = JSON.parse(text); } catch {}
  if (res.status === 401 || res.status === 403) throw new Error('Key 无效或没有权限（' + res.status + '）');
  if (!res.ok) throw new Error(`查询失败（${res.status}）：${body?.error?.message || text.slice(0, 120)}`);
  return body;
}

const money = (v, cur) => {
  const n = Number(v);
  const sym = cur === 'CNY' ? '¥' : cur === 'USD' ? '$' : '';
  return Number.isFinite(n) ? `${sym}${n.toFixed(2)}${sym ? '' : ' ' + (cur || '')}` : String(v);
};

async function deepseek(key) {
  const j = await getJson('https://api.deepseek.com/user/balance', { Authorization: `Bearer ${key}`, Accept: 'application/json' });
  const infos = j?.balance_infos || [];
  if (!infos.length) return { main: j?.is_available ? '可用' : '无余额', lines: [] };
  const [first, ...rest] = infos;
  const lines = infos.map((b) => `${b.currency}：充值 ${money(b.topped_up_balance, b.currency)}，赠送 ${money(b.granted_balance, b.currency)}`);
  for (const b of rest) lines.push(`另有 ${money(b.total_balance, b.currency)}`);
  if (!j.is_available) lines.push('余额不足，API 暂时不能调用。');
  return { main: money(first.total_balance, first.currency), lines };
}

async function moonshot(key) {
  const j = await getJson('https://api.moonshot.cn/v1/users/me/balance', { Authorization: `Bearer ${key}` });
  const d = j?.data || {};
  const lines = [`现金 ${money(d.cash_balance, 'CNY')}，代金券 ${money(d.voucher_balance, 'CNY')}`];
  if (Number(d.cash_balance) < 0) lines.push('现金余额为负，表示已经欠费。');
  if (Number(d.available_balance) <= 0) lines.push('可用余额不足，API 暂时不能调用。');
  return { main: money(d.available_balance, 'CNY'), lines };
}

// OpenAI organization costs, last 30 days (needs an Admin key).
async function openai(key) {
  const start = Math.floor(Date.now() / 1000) - 30 * 86400;
  const j = await getJson(`https://api.openai.com/v1/organization/costs?start_time=${start}&bucket_width=1d&limit=31`,
    { Authorization: `Bearer ${key}` });
  let total = 0;
  let cur = 'USD';
  for (const b of j?.data || []) for (const r of b.results || []) { total += Number(r.amount?.value) || 0; cur = (r.amount?.currency || cur).toUpperCase(); }
  return { main: money(total, cur), lines: ['近 30 天的组织总费用。OpenAI 没有公开查询余额的接口。'] };
}

// Anthropic cost report, last 30 days (needs an Admin key). Amounts are in cents.
async function anthropic(key) {
  const start = new Date(Date.now() - 30 * 86400000).toISOString().replace(/\.\d+Z$/, 'Z');
  const j = await getJson(`https://api.anthropic.com/v1/organizations/cost_report?starting_at=${encodeURIComponent(start)}&limit=31`,
    { 'x-api-key': key, 'anthropic-version': '2023-06-01' });
  let cents = 0;
  for (const b of j?.data || []) for (const r of b.results || []) cents += Number(r.amount) || 0;
  return { main: money(cents / 100, 'USD'), lines: ['近 30 天的组织总费用。Anthropic 没有公开查询余额的接口。'] };
}

const providers = { deepseek, moonshot, openai, anthropic };

async function balance(provider, key) {
  const fn = providers[provider];
  if (!fn) throw new Error('不支持的服务');
  if (!key) throw new Error('还没有填 Key');
  return fn(key);
}

module.exports = { balance, providers };
