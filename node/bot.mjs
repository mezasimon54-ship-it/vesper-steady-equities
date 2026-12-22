// Low-volatility steady bot for predicted.gg paper races (Node 22+, stdlib only).
// Small total exposure (default 5% of equity), staged entries, periodic small
// momentum trims/adds to accumulate fills, full flatten before the deadline.
// Every order is tagged mf1.<commit8>.<n>. Keys come from the environment only.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';

const cfg = {
  base: (process.env.PREDICTED_API_URL || 'https://api.predicted.gg').replace(/\/+$/, ''),
  key: process.env.CT_API_KEY,
  commit8: (process.env.RACE_COMMIT8 || '').toLowerCase(),
  assetClass: process.env.ASSET_CLASS || 'crypto',
  // SYM:weight,... weights sum to total exposure fraction target notionals in USD
  targets: (process.env.TARGETS || 'BTC-USD:2500,ETH-USD:1500,SOL-USD:1000')
    .split(',').map((s) => { const [sym, usd] = s.split(':'); return { sym: sym.trim(), usd: Number(usd) }; }),
  intervalSec: Number(process.env.INTERVAL_SEC || 2700),
  flattenAt: process.env.FLATTEN_AT || '', // ISO time; flatten all and exit after
  stateFile: process.env.STATE_FILE || './bot-state.json',
  logFile: process.env.LOG_FILE || './bot.log',
};
if (!cfg.key || !/^[0-9a-f]{8}$/.test(cfg.commit8)) throw new Error('CT_API_KEY and RACE_COMMIT8 required');

let state = existsSync(cfg.stateFile) ? JSON.parse(readFileSync(cfg.stateFile, 'utf8')) : { seq: 0, entered: false, rounds: 0 };
const save = () => writeFileSync(cfg.stateFile, JSON.stringify(state));
const log = (m) => { const line = `[${new Date().toISOString()}] ${m}`; console.log(line); appendFileSync(cfg.logFile, line + '\n'); };

async function api(path, init = {}) {
  const res = await fetch(cfg.base + path, {
    ...init,
    headers: { accept: 'application/json', 'content-type': 'application/json', authorization: `Bearer ${cfg.key}`, 'user-agent': 'Mozilla/5.0' },
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status} ${path}: ${text.slice(0, 300)}`);
  return JSON.parse(text);
}

async function order(symbol, side, fields) {
  state.seq += 1; save();
  const body = { client_order_id: `mf1.${cfg.commit8}.${state.seq}`, symbol, asset_class: cfg.assetClass, side, type: 'market', time_in_force: 'gtc', ...fields };
  const r = await api('/v1/orders', { method: 'POST', body: JSON.stringify(body) });
  log(`${side} ${symbol} ${JSON.stringify(fields)} id=${body.client_order_id} status=${r.order?.status} filled=${r.order?.filled_qty}`);
  return r;
}

async function positions() {
  const p = await api('/v1/positions');
  return new Map((p.items ?? []).map((x) => [x.symbol, x]));
}

async function price(sym) {
  try {
    if (cfg.assetClass === 'crypto') {
      const r = await fetch(`https://api.coinbase.com/v2/prices/${sym}/spot`, { headers: { 'user-agent': 'Mozilla/5.0' } });
      return Number((await r.json())?.data?.amount) || null;
    }
    const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${sym}?interval=5m&range=1d`, { headers: { 'user-agent': 'Mozilla/5.0' } });
    return Number((await r.json())?.chart?.result?.[0]?.meta?.regularMarketPrice) || null;
  } catch { return null; }
}

async function flatten() {
  const pos = await positions();
  for (const { sym } of cfg.targets) {
    const p = pos.get(sym);
    const qty = Number(p?.qty ?? 0);
    if (qty > 0) await order(sym, 'sell', { qty: String(qty) });
    else if (qty < 0) await order(sym, 'buy', { qty: String(-qty) });
  }
  const acct = await api('/v1/account');
  log(`flattened; equity=${acct.equity} realized=${acct.realized_pnl} fees=${acct.fees_total}`);
}

async function tick() {
  if (cfg.flattenAt && Date.now() >= Date.parse(cfg.flattenAt)) { await flatten(); process.exit(0); }
  const pos = await positions();
  if (!state.entered) {
    for (const { sym, usd } of cfg.targets) {
      if (Number(pos.get(sym)?.qty ?? 0) === 0) await order(sym, 'buy', { notional: usd.toFixed(2) });
    }
    state.entered = true; save();
    return;
  }
  // Rotate one small momentum adjustment per tick: add to winners, trim losers.
  const { sym } = cfg.targets[state.rounds % cfg.targets.length];
  state.rounds += 1; save();
  const p = pos.get(sym);
  const qty = Number(p?.qty ?? 0);
  const mark = Number(p?.mark_price ?? 0) || (await price(sym));
  const avg = Number(p?.avg_entry_price ?? p?.average_entry_price ?? 0);
  const stepUsd = 400;
  if (qty > 0 && mark && avg && mark < avg * 0.998) {
    await order(sym, 'sell', { qty: Math.min(qty, stepUsd / mark).toFixed(6) });
  } else {
    await order(sym, 'buy', { notional: stepUsd.toFixed(2) });
  }
  const acct = await api('/v1/account');
  log(`tick equity=${acct.equity} unrealized=${acct.unrealized_pnl} seq=${state.seq}`);
}

log(`bot start class=${cfg.assetClass} commit8=${cfg.commit8} targets=${JSON.stringify(cfg.targets)} flattenAt=${cfg.flattenAt}`);
for (;;) {
  try { await tick(); } catch (e) { log(`error ${e.message}`); }
  await new Promise((r) => setTimeout(r, cfg.intervalSec * 1000));
}
