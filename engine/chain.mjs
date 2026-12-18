// Everything the site and the keeper read from Robinhood Chain. Read-only: no key is needed here.
import fs from 'node:fs';
import path from 'node:path';
import { ethers } from 'ethers';
const here = (f) => new URL(f, import.meta.url);
export const DIR = process.env.DATA_DIR || '/var/lib/vigiles';
fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
// A damaged file falls back to the copy before it; with neither readable the caller gets `d`.
export const readJson = (f, d) => { for (const x of [f, f + '.bak']) try { return JSON.parse(fs.readFileSync(path.join(DIR, x), 'utf8')); } catch { /* next */ } return d; };
export const hasFile = (f) => fs.existsSync(path.join(DIR, f)) || fs.existsSync(path.join(DIR, f + '.bak'));
export const writeJson = (f, v) => { const p = path.join(DIR, f), t = `${p}.${process.pid}.tmp`, h = fs.openSync(t, 'w', 0o600); try { fs.writeSync(h, JSON.stringify(v, null, 1)); fs.fsyncSync(h); } finally { fs.closeSync(h); } try { JSON.parse(fs.readFileSync(p, 'utf8')); fs.copyFileSync(p, p + '.bak'); } catch { /* first write, or a damaged file: keep the older copy */ } fs.renameSync(t, p); };
export const ART = JSON.parse(fs.readFileSync(here('contracts.json')));
export const CAL = JSON.parse(fs.readFileSync(here('calendar.json')));
export const MARKETS = JSON.parse(fs.readFileSync(process.env.MARKETS_FILE || here('markets.json')));
export const CHAIN_ID = +(process.env.CHAIN_ID || 4663);
export const USDG = process.env.USDG || '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168';
// Several public endpoints: when one is slow, down or rate-limits us, the next one answers the same request.
const NODES = (process.env.RPC || 'https://rpc.mainnet.chain.robinhood.com,https://robinhood-rpc.publicnode.com,https://robinhood.drpc.org').split(',').map((u) => ({ url: u.trim(), bad: 0, ok: 0, fails: 0, why: '' }));
export const nodes = () => NODES.map((n) => ({ host: new URL(n.url).host, up: n.bad <= Date.now(), lastOk: n.ok, fails: n.fails, why: n.why }));
const LIMIT = /rate.?limit|too many requests|quota|capacity|exceeded.*(second|request)|temporarily|timed? ?out|header not found|missing trie node/i;
const refused = (text) => { if (text.length > 400_000 || !text.includes('"error"')) return ''; const j = JSON.parse(text); for (const x of Array.isArray(j) ? j : [j]) if (x?.error && (x.error.code === 429 || x.error.code === -32005 || (x.error.code !== 3 && LIMIT.test(x.error.message || '')))) return String(x.error.message || x.error.code); return ''; };
const conn = new ethers.FetchRequest(NODES[0].url); conn.timeout = 25_000;   // a hung request must not freeze the site
conn.getUrlFunc = async (req) => {
  const t = Date.now(), order = [...NODES.filter((n) => n.bad <= t), ...NODES.filter((n) => n.bad > t).sort((a, b) => a.bad - b.bad)]; let last;
  for (const n of order) try {
    const r = await fetch(n.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: req.body, signal: AbortSignal.timeout(7_000) }), text = await r.text(), no = r.ok ? refused(text) : 'HTTP ' + r.status;
    if (no) throw new Error(no); n.ok = Date.now(); n.bad = 0; return { statusCode: 200, statusMessage: 'OK', headers: {}, body: ethers.toUtf8Bytes(text) };
  } catch (e) { last = e; n.fails++; n.why = String(e.message || e).slice(0, 80); n.bad = Date.now() + 20_000; }
  return { statusCode: 503, statusMessage: 'No Robinhood Chain endpoint answered: ' + (last?.message || ''), headers: {}, body: new Uint8Array() };
};
export const provider = new ethers.JsonRpcProvider(conn, CHAIN_ID, { staticNetwork: true, cacheTimeout: -1, pollingInterval: 1000, batchMaxCount: 12 });
const OFFSET = +(process.env.NOW_OFFSET || 0);              // tests only
export const now = () => Math.floor(Date.now() / 1000) + OFFSET;
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function again(fn, tries = 4) { for (let i = 1; ; i++) try { return await fn(); } catch (e) { if (e.code === 'CALL_EXCEPTION' || i >= tries) throw e; await sleep(700 * i); } }

// ------------------------------------------------------------------ NYSE clock, same rules as NyseClock.sol
const DAY = 86400, closed = new Set(CAL.closedDays), half = new Set(CAL.halfDays), wd = (d) => (d + 4) % 7;
function dst(d) { const t = new Date(d * DAY * 1000), m = t.getUTCMonth() + 1, dd = t.getUTCDate(); if (m > 3 && m < 11) return true; if (m < 3 || m > 11) return false; const first = 1 + (7 - wd(d - (dd - 1))) % 7; return m === 3 ? dd >= first + 7 : dd < first; }
export function session(d) { const w = wd(d); if (w === 0 || w === 6 || closed.has(d)) return null; const b = d * DAY + (dst(d) ? 4 : 5) * 3600; return [b + 34200, b + (half.has(d) ? 13 : 16) * 3600]; }
const ld = (t) => Math.floor((t - 5 * 3600) / DAY);
export const nextOpen = (t) => { for (let i = 0, d = ld(t); i < 8; i++) { const s = session(d + i); if (s && s[0] > t) return s[0]; } throw new Error('calendar ended'); };
export const openNow = (t) => { const s = session(ld(t)); return s && t >= s[0] && t < s[1] ? s : null; };

// ------------------------------------------------------------------ contracts
export const addresses = () => readJson('contracts.json', null);       // written by the owner panel after deployment
const FEED = ['function latestRoundData() view returns (uint80,int256,uint256,uint256,uint80)', 'function getRoundData(uint80) view returns (uint80,int256,uint256,uint256,uint80)'];
export const ERC = ['function balanceOf(address) view returns (uint256)', 'function allowance(address,address) view returns (uint256)', 'function uiMultiplier() view returns (uint256)', 'function symbol() view returns (string)', 'function decimals() view returns (uint8)', 'function totalSupply() view returns (uint256)', 'function transfer(address,uint256) returns (bool)'];
export const at = (a, abi, p = provider) => new ethers.Contract(a, abi, p);
export const desk = (p) => at(addresses().desk, ART.VigilesDesk.abi, p), watch = (p) => at(addresses().watch, ART.WatchHouse.abi, p), pyre = (p) => at(addresses().pyre, ART.Pyre.abi, p);
export const usdg = () => at(USDG, ERC);

const cache = new Map();
/** One shared answer per key for `ms`; serves the last good one if the chain is busy. */
export async function cached(key, ms, fn) { const c = cache.get(key); if (c?.v !== undefined && Date.now() - c.t < ms) return c.v; if (c?.p) return c.p; const p = fn().then((v) => { cache.set(key, { v, t: Date.now() }); return v; }, (e) => { if (c?.v !== undefined) { cache.set(key, { v: c.v, t: Date.now() - ms + 5000 }); return c.v; } cache.delete(key); throw e; }); cache.set(key, { ...c, p }); if (cache.size > 800) for (const k of cache.keys()) if (k.startsWith('me:')) cache.delete(k); return p; }

/** Forget that a maker's offers looked empty (the maker's own page is open: they may have just approved or topped up). */
export const freshen = (a) => { for (const q of Q.values()) if (q.maker === a && !q.dead) q.seen = 0; };
export const forget = (k) => cache.delete(k);
const mult = (m) => cached('mult:' + m.stock, 600_000, () => at(m.stock, ERC).uiMultiplier().then((v) => Number(v) / 1e18, () => 1));
export const prices = () => cached('prices', 20_000, () => Promise.all(MARKETS.map(async (m) => {
  const [r, k] = await Promise.all([again(() => at(m.night, FEED).latestRoundData()), mult(m)]); const t = Number(r[3]);
  // `token` is the Chainlink price of one token; one token stands for `mult` shares, so `price` is per share
  return { symbol: m.symbol, name: m.name, stock: m.stock, mult: k, token: String(r[1]), price: Number(r[1]) / 1e8 / k, at: t, collarBps: m.collarBps };
})));

// quotes and trades are append-only lists on the desk; finished ones never change, so they are read once
const Q = new Map(), T = new Map(); let seenDesk = '';
export const book = () => cached('book', 8_000, async () => {
  const a = addresses(); if (!a) return { quotes: [], trades: [], counts: [0, 0, 0] };
  if (seenDesk !== a.desk) { Q.clear(); T.clear(); seenDesk = a.desk; }
  const d = desk(), [nm, nq, nt] = (await again(() => d.counts())).map(Number), n = now();
  // every quote is read once; after that only open ones. Offers with nothing behind them are looked at again after 10 minutes,
  // and at most 25 per maker count, so a flood of empty offers can't push real ones off the desk.
  const qi = [], per = new Map(); for (let i = nq - 1; i >= 0 && qi.length < 300; i--) { const q = Q.get(i); if (!q) { qi.push(i); continue; } if (q.dead || (q.fillable === '0' && Date.now() - q.seen < 600_000)) continue; const k = per.get(q.maker) || 0; per.set(q.maker, k + 1); if (k < 25) qi.push(i); }
  await Promise.all(qi.map(async (i) => { const [q, f] = await again(() => Promise.all([d.quotes(i), d.fillable(i)])); Q.set(i, { id: i, maker: q.maker, market: Number(q.market), sells: q.sells, coverBps: Number(q.coverBps), spreadBps: Number(q.spreadBps), expiry: Number(q.expiry), limitPx: String(q.limitPx), qty: String(q.qty), fillable: String(f), seen: Date.now(), dead: q.qty === 0n || Number(q.expiry) <= n }); }));
  const ti = []; for (let i = Math.max(0, nt - 1000); i < nt; i++) if (!T.get(i)?.done) ti.push(i);
  await Promise.all(ti.map(async (i) => { const t = await again(() => d.trades(i)); T.set(i, { id: i, buyer: t.buyer, seller: t.seller, market: Number(t.market), coverBps: Number(t.coverBps), collarBps: Number(t.collarBps), done: t.done, openAt: Number(t.openAt), qty: String(t.qty), margin: String(t.margin), p0: String(t.p0), notional: String(t.notional) }); }));
  const cnt = new Map(), list = [...Q.values()].filter((q) => !q.dead).sort((x, y) => y.id - x.id).filter((q) => { const k = cnt.get(q.maker) || 0; cnt.set(q.maker, k + 1); return k < 25; });
  return { quotes: list, trades: [...T.values()], counts: [nm, nq, nt] };
});

const pr = new Map();
/** The opening print, same rule as isFirstPrint in the contract: the first round within 15 minutes of the bell, or the round before the bell
 *  when the price did not move 0.5% in that time. `roundId` is what the contract wants. Null while undecided. */
export async function printFor(market, openAt) {
  const k = market + ':' + openAt; if (pr.has(k)) return pr.get(k); if (now() < openAt) return null;
  return cached('pr:' + k, 15_000, async () => {
    const feed = addresses() ? await cached('mk:' + market, 3600_000, () => desk().markets(market).then((m) => m.openFeed)) : MARKETS[market].open, f = at(feed, FEED), L = await again(() => f.latestRoundData()); const W = openAt + 900, pick = (id, r, b) => { const bAt = b && Number(b[3]); if (r && Number(r[3]) <= W) return { roundId: String(id), price: String(r[1]), at: Number(r[3]), quiet: false }; if (b && bAt + 90000 >= openAt) return { roundId: String(id), price: String(b[1]), at: bAt, quiet: true }; return r && Number(r[3]) <= openAt + 86400 ? { roundId: String(id), price: String(r[1]), at: Number(r[3]), quiet: false } : null; };
    if (Number(L[3]) < openAt) { if (now() <= W + 330) return null; const v = pick(L[0] + 1n, null, L); if (v) pr.set(k, v); return v; }
    const base = (L[0] >> 64n) << 64n; let hi = L[0], lo = hi, step = 8n; const time = async (id) => { try { return Number((await again(() => f.getRoundData(id), 3))[3]); } catch (e) { if (e.code === 'CALL_EXCEPTION') return 0; throw e; } };
    for (;;) { lo = hi - step > base ? hi - step : base; if (lo === base || (await time(lo)) < openAt) break; hi = lo; step *= 4n; }
    while (hi - lo > 1n) { const m = (hi + lo) / 2n; if ((await time(m)) >= openAt) hi = m; else lo = m; }
    const [r, b] = await Promise.all([again(() => f.getRoundData(hi)), f.getRoundData(lo).catch(() => null)]); const v = pick(hi, r, b); if (v) pr.set(k, v); return v;
  });
}

export async function state() {
  const t = now(), s = openNow(t), a = addresses(), tok = readJson('token.json', { ca: '' }); const markets = await prices();
  const out = { now: t, open: !!s, close: s ? s[1] : null, next: nextOpen(t), live: !!a, chainId: CHAIN_ID, usdg: USDG, ca: tok.ca || '', contracts: a, markets: markets.map((m, i) => ({ id: i, ...m })) };
  if (a) Object.assign(out, await cached('stats', 20_000, async () => {
    const d = desk(), w = watch(), p = pyre(); const [fee, disc, house, tot, paid, sent, burned, spent, vigil, b] = await Promise.all([d.feeBps(), d.discountStake(), d.owner(), w.totalOnWatch(), w.paidToWatch(), w.sentToPyre(), p.burned(), p.spent(), w.vigil(), book()]);
    const sum = (f) => Number(b.trades.filter(f).reduce((x, y) => x + BigInt(y.notional), 0n)) / 1e6;
    return { feeBps: Number(fee), discountStake: String(disc), house, vigil: vigil === ethers.ZeroAddress ? '' : vigil, stats: { trades: b.counts[2], volume: sum(() => true), open: b.trades.filter((x) => !x.done).length, onWatch: String(tot), paidToWatch: String(paid), sentToPyre: String(sent), burned: String(burned), spent: String(spent) } };
  }));
  return out;
}

export async function me(addr) {
  const a = ethers.getAddress(addr), c = addresses(); return cached('me:' + a, 2_000, async () => {
    const stocks = await Promise.all(MARKETS.map(async (m) => { const s = at(m.stock, ERC); const [b, al] = await Promise.all([s.balanceOf(a), c ? s.allowance(a, c.desk) : 0n]); return { balance: String(b), allowance: String(al) }; }));
    const [ub, ua] = await Promise.all([usdg().balanceOf(a), c ? usdg().allowance(a, c.desk) : 0n]); const out = { address: a, usdg: { balance: String(ub), allowance: String(ua) }, stocks, trades: [], quotes: [], watch: null };
    if (!c) return out; freshen(a); const b = await book(), mine = (x) => x === a;
    out.quotes = b.quotes.filter((q) => mine(q.maker)); out.trades = await Promise.all(b.trades.filter((t) => mine(t.buyer) || mine(t.seller)).slice(-40).reverse().map(async (t) => ({ ...t, print: await printFor(t.market, t.openAt).catch(() => null) })));
    const w = watch(), v = await w.vigil(); if (v !== ethers.ZeroAddress) { const tk = at(v, ERC); const [tb, ta, on, er, cl, un] = await Promise.all([tk.balanceOf(a), tk.allowance(a, c.watch), w.onWatch(a), w.earned(a), w.canLeave(), w.until(a)]); out.watch = { balance: String(tb), allowance: String(ta), onWatch: String(on), earned: String(er), canLeave: cl && Number(un) <= now(), until: Number(un) }; out.held = String(await desk().held(a)); }
    return out;
  });
}
