// Owner panel: deploy the contracts from the owner's wallet, link the token, post the CA, burn the dev bag.
// The server never holds the owner's key: it prepares each transaction, the wallet signs, the server reads the receipt.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { ethers } from 'ethers';
import { ART, CAL, MARKETS, USDG, CHAIN_ID, ERC, provider, at, again, addresses, readJson, writeJson, state, sleep, forget, desk, book, prices, printFor, nodes, hasFile, now, DIR } from './chain.mjs';
import { keeperStatus, keeperAlive } from './keeper.mjs';
const FACTORY = process.env.FACTORY || '0x134216dE473810945cD63d6c874e7a5c42E64ced';
const DEAD = '0x000000000000000000000000000000000000dEaD', SITE = process.env.SITE_DIR || '';
const FAB = ['function getLaunchedToken(address token) view returns (tuple(address token, address curve, address deployer, address creatorFeeRecipient, address pairToken, uint256 graduationThreshold, uint24 poolFee, int24 tickSpacing, uint16 creatorTaxBps, bool buybackEnabled, uint8 phase, uint256 sweptQuote, uint256 sweptTokens, uint256 sweptAt, bool exists))'];
const isAddr = (a) => /^0x[0-9a-fA-F]{40}$/.test(String(a || '')), lc = (a) => String(a || '').toLowerCase(), fail = (m) => { throw new Error(m); };

// ------------------------------------------------------------------ sign in: the first wallet that signs owns the panel
export const ownerWallets = () => { const e = (process.env.OWNER_WALLETS || '').split(',').map((x) => lc(x.trim())).filter(isAddr); if (e.length) return e; const o = readJson('owner.json', null); if (!o && hasFile('owner.json')) throw new Error('The owner file on the server is damaged. The panel stays locked.'); return o && isAddr(o.wallet) ? [lc(o.wallet)] : []; };
export const claimOpen = () => ownerWallets().length === 0;
const nonces = new Map(), H12 = 12 * 3600_000, hash = (t) => crypto.createHash('sha256').update(String(t || '')).digest('hex');
const sessions = new Map(Object.entries(readJson('sessions.json', {})).filter(([, v]) => v?.exp > Date.now()));
export function authNonce(w) {
  if (!isAddr(w)) fail('Connect a wallet first.'); if (!claimOpen() && !ownerWallets().includes(lc(w))) fail('This wallet is not the owner of this panel. Switch to the owner wallet and connect again.');
  for (const [k, v] of nonces) if (v.exp < Date.now()) nonces.delete(k); if (nonces.size > 500) nonces.clear();
  const nonce = crypto.randomBytes(16).toString('hex'), message = `Vigiles owner panel\n\n${claimOpen() ? 'Claim this panel: this wallet becomes its only owner.\n' : ''}Sign in as ${ethers.getAddress(w)}.\nThis signature is free and sends nothing.\n\nNonce: ${nonce}\nIssued: ${new Date().toISOString()}`;
  nonces.set(nonce, { wallet: lc(w), message, exp: Date.now() + 300_000 }); return { nonce, message, claim: claimOpen() };
}
export function authVerify(w, nonce, sig) {
  const n = nonces.get(String(nonce || '')); nonces.delete(String(nonce || '')); if (!n || n.exp < Date.now() || n.wallet !== lc(w)) fail('The sign-in request expired. Try again.');
  let who = ''; try { who = lc(ethers.verifyMessage(n.message, String(sig || ''))); } catch { /* bad signature */ } if (who !== n.wallet) fail('That signature does not match the wallet.');
  if (claimOpen()) { writeJson('owner.json', { wallet: who, claimedAt: new Date().toISOString() }); log('Panel claimed by ' + ethers.getAddress(who)); } if (!ownerWallets().includes(who)) fail('This wallet is not the owner of this panel.');
  const token = 's.' + crypto.randomBytes(32).toString('hex'); sessions.set(hash(token), { wallet: who, exp: Date.now() + H12 }); writeJson('sessions.json', Object.fromEntries(sessions)); return { token, wallet: ethers.getAddress(who) };
}
export const sessionWallet = (t) => { const v = sessions.get(hash(t)); return v && v.exp > Date.now() && ownerWallets().includes(v.wallet) ? v.wallet : ''; };
let logs = readJson('log.json', []); function log(text) { logs = [{ t: new Date().toISOString(), text }, ...logs].slice(0, 120); writeJson('log.json', logs); console.log('[panel]', text); }

// ------------------------------------------------------------------ deployment, one wallet signature per step
const enc = (n, a) => ART[n].bytecode + new ethers.Interface(ART[n].abi).encodeDeploy(a).slice(2), call = (n, f, a) => new ethers.Interface(ART[n].abi).encodeFunctionData(f, a);
const draft = () => readJson('deploy.json', { clock: '', watch: '', desk: '', listed: 0 });
async function gas(from, tx, floor = 0n) { try { const g = (await again(() => provider.estimateGas({ from, ...tx }))) * 13n / 10n; return '0x' + (g > floor ? g : floor).toString(16); } catch (e) { fail('This step would fail right now: ' + (e.reason || e.shortMessage || e.message).slice(0, 160)); } }
export async function deployStep(me) {
  const d = draft(); let tx, label, step; if (d.desk && !(await hasCode(d.desk))) fail('The desk is deployed but not visible everywhere yet. Wait a few seconds and press again.');
  if (!d.clock) { step = 'clock'; label = 'Deploy the NYSE clock'; tx = { data: enc('NyseClock', [CAL.closedDays, CAL.halfDays, CAL.lastDay]) }; }
  else if (!d.watch) { step = 'watch'; label = 'Deploy the Watch House and the Pyre'; tx = { data: enc('WatchHouse', [USDG, d.clock, FACTORY]) }; }
  else if (!d.desk) { step = 'desk'; label = 'Deploy the desk'; tx = { data: enc('VigilesDesk', [USDG, d.clock, d.watch]) }; }
  else if (d.listed < MARKETS.length) { const m = MARKETS[d.listed]; step = 'list'; label = 'List ' + m.symbol; tx = { to: d.desk, data: call('VigilesDesk', 'listMarket', [m.stock, m.night, m.open, m.collarBps, 90000]) }; }
  else return { done: true, contracts: await publish(d) };
  return { step, label, n: ['clock', 'watch', 'desk', 'list'].indexOf(step) + 1 + (step === 'list' ? d.listed : 0), of: 3 + MARKETS.length, tx: { ...tx, value: '0x0', gas: await gas(me, tx, step === 'list' ? 350_000n : 0n) } };
}
const hasCode = async (a) => { for (let i = 0; i < 5; i++) { if ((await again(() => provider.getCode(a))) !== '0x') return true; await sleep(1200); } return false; };
async function receipt(h) { const x = lc(String(h || '').trim()); if (!/^0x[0-9a-f]{64}$/.test(x)) fail('That is not a transaction hash.'); for (let i = 0; i < 20; i++) { const r = await provider.getTransactionReceipt(x).catch(() => null); if (r) { if (r.status !== 1) fail('That transaction failed on chain.'); return r; } await sleep(1500); } fail('Transaction not found yet. Wait a few seconds and press Check again.'); }
export async function deployDone({ step, hash: h }, me) {
  const r = await receipt(h), d = draft(); if (lc(r.from) !== me) fail('That transaction was not sent by the owner wallet.');
  const raw = await again(async () => { const t = await provider.send('eth_getTransactionByHash', [r.hash]); if (!t) throw new Error('Transaction not found yet. Press the button again.'); return t; }), input = lc(raw.input || raw.data);
  if (step === 'list') {
    if (lc(r.to) !== lc(d.desk)) fail('That transaction did not go to the desk.'); const ev = new ethers.Interface(ART.VigilesDesk.abi);   // counted from the receipt: another node may still be a block behind
    for (const l of r.logs) { const x = lc(l.address) === lc(d.desk) && ev.parseLog(l); if (x?.name === 'MarketListed') d.listed = Math.max(d.listed, Number(x.args.id) + 1); }
  } else {
    if (!['clock', 'watch', 'desk'].includes(step) || d[step]) fail('That step is already done.'); if (!r.contractAddress) fail('That transaction deployed nothing.');
    const want = { clock: () => enc('NyseClock', [CAL.closedDays, CAL.halfDays, CAL.lastDay]), watch: () => enc('WatchHouse', [USDG, d.clock, FACTORY]), desk: () => enc('VigilesDesk', [USDG, d.clock, d.watch]) }[step]();
    if (input !== lc(want)) fail('That transaction deployed something else. Nothing was saved.'); d[step] = r.contractAddress; d.tx = { ...d.tx, [step]: r.hash };
  }
  log(`Step "${step}" done: ${r.contractAddress || h}`); writeJson('deploy.json', d);
  return { draft: d, contracts: d.desk && d.listed >= MARKETS.length ? await publish(d) : addresses() };
}
/** Reads everything back from the chain, then opens the desk on the site. Safe to call again if a read fails halfway. */
async function publish(d) {
  const had = addresses(); if (had?.desk && lc(had.desk) === lc(d.desk)) return had; const k = at(d.desk, ART.VigilesDesk.abi), w = at(d.watch, ART.WatchHouse.abi); let why = '';
  for (let i = 0; i < 6; i++) try {
    why = ''; if (lc(await k.watch()) !== lc(d.watch) || lc(await w.usdg()) !== lc(USDG)) why = 'The contracts do not point at each other. Nothing was published.';
    const n = Number((await k.counts())[0]); if (n !== MARKETS.length) why = `The desk lists ${n} stocks instead of ${MARKETS.length}. Nothing was published.`;
    else for (let j = 0; j < n; j++) { const m = await k.markets(j); if (lc(m.stock) !== lc(MARKETS[j].stock) || lc(m.nightFeed) !== lc(MARKETS[j].night) || lc(m.openFeed) !== lc(MARKETS[j].open) || Number(m.collarBps) !== MARKETS[j].collarBps) why = 'Stock ' + MARKETS[j].symbol + ' does not match markets.json. Nothing was published.'; }
    if (!why) { writeJson('contracts.json', { clock: d.clock, watch: d.watch, desk: d.desk, pyre: await w.pyre() }); log('The desk is live on the site'); verifyAll().catch(() => {}); return addresses(); }
    await sleep(1500);
  } catch (e) { why = 'Could not read the new contracts back: ' + (e.shortMessage || e.message).slice(0, 120) + '. Press the button again.'; await sleep(1500); }
  fail(why);
}

// ------------------------------------------------------------------ public source code: the exact compiler input goes to Sourcify, which rebuilds it and compares
const SOURCIFY = process.env.SOURCIFY ?? 'https://sourcify.dev/server'; let verifying = null;
export const verifyAll = () => verifying ||= (async () => {
  const c = addresses(); if (!c) fail('Deploy the contracts first.'); if (!SOURCIFY) return readJson('verify.json', {}); const src = JSON.parse(fs.readFileSync(new URL('source.json', import.meta.url))), d = draft(), out = { ...readJson('verify.json', {}) };
  for (const [k, name] of [['clock', 'NyseClock'], ['watch', 'WatchHouse'], ['desk', 'VigilesDesk'], ['pyre', 'Pyre']]) try {
    if (out[k]?.address === c[k] && out[k].match) continue; const ask = async (p, o = {}) => { const r = await fetch(SOURCIFY + p, { ...o, headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(20_000) }); return { s: r.status, j: await r.json().catch(() => ({})) }; };
    const seen = async () => { const r = await ask(`/v2/contract/${CHAIN_ID}/${c[k]}`); return r.j.match || null; }; let m = await seen();
    if (!m) { const r = await ask(`/v2/verify/${CHAIN_ID}/${c[k]}`, { method: 'POST', body: JSON.stringify({ stdJsonInput: src.input, compilerVersion: src.compiler, contractIdentifier: 'Vigiles.sol:' + name, ...(d.tx?.[k] ? { creationTransactionHash: d.tx[k] } : {}) }) }); if (r.s !== 202 && r.s !== 409) throw new Error(r.j.message || 'Sourcify answered ' + r.s); let err = ''; for (let i = 0; i < 20 && !m && !err; i++) { await sleep(3000); m = await seen(); if (!m && r.j.verificationId) { const q = await ask('/v2/verify/' + r.j.verificationId); if (q.j.isJobCompleted && q.j.error) err = q.j.error.message || 'no match'; } } if (!m) throw new Error(err || 'still working, try again later'); }
    out[k] = { address: c[k], match: m }; writeJson('verify.json', out); log(`Source of ${name} is public (${m})`);
  } catch (e) { out[k] = { address: c[k], error: String(e.message || e).slice(0, 160) }; writeJson('verify.json', out); log(`Source of ${name} not published yet: ${out[k].error}`); }
  return out;
})().finally(() => { verifying = null; });

// ------------------------------------------------------------------ first offers on the desk, from the owner's wallet. Prices follow Chainlink by themselves.
const DESK = new ethers.Interface(ART.VigilesDesk.abi); const num = (v, a, b, what) => { const n = Number(String(v ?? '').replace(/[$,% ]/g, '')); if (!Number.isFinite(n) || n < a || n > b || String(v ?? '').trim() === '') fail(`${what}: type a number from ${a} to ${b}.`); return n; };
const myOffers = async (me) => { forget('book'); const b = await book(); return b.quotes.filter((q) => lc(q.maker) === me && q.expiry > now()); };
export async function offersPlan({ usd, spread, days, cover }, me) {
  const c = addresses(); if (!c) fail('Deploy the contracts first.'); const n = num(usd, 5, 50_000, 'Dollars per stock'), sp = Math.round(num(spread, 0, 5, 'Distance from the price') * 100), life = num(days, 1, 30, 'Days open'), cov = [0, 5000, 10000].includes(+cover) ? +cover : 10000;
  const [P, open, cash, al] = await Promise.all([prices(), myOffers(me), again(() => at(USDG, ERC).balanceOf(me)), again(() => at(USDG, ERC).allowance(me, c.desk))]), exp = now() + Math.round(life * 86400), posts = [], stockApprovals = []; let need = 0n, used = 0n;
  for (const q of open) { const m = P[q.market], no = BigInt(q.qty) * BigInt(m.token) / 10n ** 20n; used += no * BigInt(q.coverBps) * BigInt(m.collarBps) / 100000000n + (q.sells ? 0n : no * BigInt(10000 + q.spreadBps) / 10000n); }
  for (const [i, m] of P.entries()) {
    const p = BigInt(m.token), want = BigInt(Math.round(n * 1e6)) * 10n ** 20n / p / 10n ** 12n * 10n ** 12n, margin = (raw) => raw * p / 10n ** 20n * BigInt(cov) * BigInt(m.collarBps) / 100000000n;
    const add = (sells, raw) => { const s = sells ? sp : -sp; posts.push({ label: `Offer to ${sells ? 'sell' : 'buy'} ${(Number(raw) / 1e18 * m.mult).toFixed(4)} ${m.symbol}`, tx: { to: c.desk, data: DESK.encodeFunctionData('post', [i, sells, raw, cov, s, exp, p * (sells ? 90n : 110n) / 100n]) } }); need += margin(raw) + (sells ? 0n : raw * p / 10n ** 20n * BigInt(10000 + s) / 10000n); };
    if (!open.some((q) => q.market === i && !q.sells)) add(false, want);
    if (!open.some((q) => q.market === i && q.sells)) { const s = at(m.stock, ERC), [bal, sa] = await Promise.all([again(() => s.balanceOf(me)), again(() => s.allowance(me, c.desk))]), raw = bal < want ? bal : want; if (raw * p / 10n ** 20n >= 5_000000n) { if (sa < raw) stockApprovals.push({ label: `Approve ${m.symbol}`, tx: { to: m.stock, data: EI.encodeFunctionData('approve', [c.desk, raw]) } }); add(true, raw); } }
  }
  if (!posts.length) fail('This wallet already has an offer on both sides everywhere. Take them back first to change them.'); const total = need + used; if (cash < total) fail(`These offers need $${(Number(total) / 1e6).toFixed(2)} in USDG and this wallet holds $${(Number(cash) / 1e6).toFixed(2)}. Type a smaller amount.`);
  const steps = [...(al < total * 105n / 100n ? [{ label: 'Approve USDG', tx: { to: USDG, data: EI.encodeFunctionData('approve', [c.desk, total * 115n / 100n]) } }] : []), ...stockApprovals, ...posts];
  return { needs: Number(need) / 1e6, buys: posts.filter((x) => x.label.includes('to buy')).length, sells: posts.filter((x) => x.label.includes('to sell')).length, steps: await Promise.all(steps.map(async (x) => ({ ...x, tx: { ...x.tx, value: '0x0', gas: await gas(me, x.tx) } }))) };
}
export async function offersCancel(me) { const c = addresses(); if (!c) fail('Deploy the contracts first.'); const l = await myOffers(me); if (!l.length) fail('This wallet has no open offers.'); return { steps: await Promise.all(l.map(async (q) => { const tx = { to: c.desk, data: DESK.encodeFunctionData('cancel', [q.id]) }; return { label: `Take back offer ${q.id}`, tx: { ...tx, value: '0x0', gas: await gas(me, tx) } }; })) }; }

// ------------------------------------------------------------------ the token
export const token = () => readJson('token.json', { ca: '' });
function siteCa(ca) { if (!SITE) return; const p = path.join(SITE, 'config.js'), s = fs.readFileSync(p, 'utf8'); if (!/ca:\s*'[^']*'/.test(s)) fail('config.js on the site has no ca field.'); const t = p + '.tmp'; fs.writeFileSync(t, s.replace(/ca:\s*'[^']*'/, `ca: '${ca}'`)); fs.chmodSync(t, 0o644); fs.renameSync(t, p); }
export async function saveX({ x }) { const u = String(x ?? '').trim().replace(/^(https?:\/\/)?(www\.)?(x|twitter)\.com\//i, '').replace(/^@/, '').replace(/[/?].*$/, ''); if (u && !/^[A-Za-z0-9_]{1,15}$/.test(u)) fail('That is not an X username.'); if (!SITE) return { x: u }; const p = path.join(SITE, 'config.js'), t = fs.readFileSync(p, 'utf8'); if (!/x:\s*'[^']*'/.test(t)) fail('config.js on the site has no x field.'); fs.writeFileSync(p + '.tmp', t.replace(/x:\s*'[^']*'/, `x: '${u ? 'https://x.com/' + u : ''}'`)); fs.chmodSync(p + '.tmp', 0o644); fs.renameSync(p + '.tmp', p); writeJson('x.json', { x: u }); log(u ? 'X account on the site: @' + u : 'X account removed from the site'); return { x: u }; }
export async function saveRepo({ url }) { const u = String(url ?? '').trim().replace(/\/+$/, '').replace(/\.git$/, ''); if (u && !/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/.test(u)) fail('Paste the full address, for example https://github.com/name/vigiles'); writeJson('repo.json', { url: u }); forget('proof'); log(u ? 'GitHub on the site: ' + u : 'GitHub removed from the site'); return { url: u }; }
export async function saveToken({ ca }) {
  const c = String(ca ?? '').trim(); if (!c) { siteCa(''); writeJson('token.json', { ca: '' }); log('CA removed from the site'); return { ca: '' }; }
  if (!ethers.isAddress(c)) fail('That is not a contract address.'); const a = ethers.getAddress(c); if ((await again(() => provider.getCode(a))) === '0x') fail('There is no contract at that address on Robinhood Chain.');
  const warn = [], sym = await at(a, ERC).symbol().catch(() => ''); if (sym.replace('$', '').toUpperCase() !== 'VIGIL') warn.push(`The ticker of this token is "${sym}", not VIGIL.`);
  const l = await at(FACTORY, FAB).getLaunchedToken(a).catch(() => null); if (!l?.exists) warn.push('Pons has no launch for this address.');
  else { if (l.pairToken !== ethers.ZeroAddress) warn.push('This launch is not paired with ETH, so the Pyre cannot use it.'); if (!ownerWallets().includes(lc(l.deployer))) warn.push('This token was not launched by the owner wallet, so it cannot be linked.'); }
  siteCa(a); writeJson('token.json', { ca: a }); log('CA posted: ' + a); return { ca: a, warn: warn.join(' ') };
}
export async function linkTx(me) { const c = addresses(), t = token().ca; if (!c) fail('Deploy the contracts first.'); if (!t) fail('Post the CA first.'); const tx = { to: c.watch, data: call('WatchHouse', 'setToken', [t]) }; return { tx: { ...tx, value: '0x0', gas: await gas(me, tx) } }; }
export async function pauseTx({ market, paused }, me) { const c = addresses(); if (!c) fail('Deploy the contracts first.'); const tx = { to: c.desk, data: call('VigilesDesk', 'pauseMarket', [+market, !!paused]) }; return { tx: { ...tx, value: '0x0', gas: await gas(me, tx) } }; }
// ------------------------------------------------------------------ buyback from the owner's wallet: ETH in, every VIGIL bought goes to 0x…dEaD
const MAX_BUY = Number(process.env.BUYBACK_MAX_USD || 1000), PY = new ethers.Interface(ART.Pyre.abi), EI = new ethers.Interface([...ERC, 'function approve(address,uint256) returns (bool)', 'function transfer(address,uint256) returns (bool)']), hx = (n) => '0x' + BigInt(n).toString(16);
const ETH_POOL = (() => { const c = ethers.AbiCoder.defaultAbiCoder(), id = ethers.keccak256(c.encode(['address', 'address', 'uint24', 'int24', 'address'], [ethers.ZeroAddress, USDG, 100, 1, ethers.ZeroAddress])); return ethers.keccak256(c.encode(['bytes32', 'uint256'], [id, 6])); })();
/** Dollars per ETH, read from the pool the Pyre itself uses. */
export async function ethUsd() { const v = await again(() => at('0x8366a39CC670B4001A1121B8F6A443A643e40951', ['function extsload(bytes32) view returns (bytes32)']).extsload(ETH_POOL)), q = Number(BigInt(v) & ((1n << 160n) - 1n)) / 2 ** 96, p = q * q * 1e12; if (!(p > 50 && p < 100_000)) fail('The ETH price could not be read. Try again in a moment.'); return p; }
async function pyreOf() { const c = addresses(); if (!c) fail('Deploy the contracts first.'); if ((await again(() => at(c.pyre, ART.Pyre.abi).vigil())) === ethers.ZeroAddress) fail('Link the token first.'); return c.pyre; }
/** Runs one call in a simulation and returns the VIGIL burned and the gas, or null when it would fail. */
async function dry(me, to, data, value = 0n) { const r = await again(() => provider.send('eth_simulateV1', [{ blockStateCalls: [{ stateOverrides: { [me]: { balance: hx(value + 10n ** 18n) } }, calls: [{ from: me, to, data, value: hx(value), gas: hx(3_000_000) }] }] }, 'latest'])), x = r?.[0]?.calls?.[0]; return x?.status === '0x1' ? { out: BigInt(x.returnData), gas: BigInt(x.gasUsed) } : null; }
export async function buybackQuote({ usd }, me) {
  const py = await pyreOf(), n = Number(String(usd ?? '').replace(/[$, ]/g, '')); if (!(n >= 1)) fail('Type an amount of at least $1.'); if (n > MAX_BUY) fail(`At most $${MAX_BUY} per buyback. Split bigger amounts so the price moves less.`);
  const [px, bal] = await Promise.all([ethUsd(), again(() => provider.getBalance(me))]), amt = BigInt(Math.round(n / px * 1e9)) * 10n ** 9n; if (bal < amt + 20_000_000_000_000n) fail(`$${n} is ${ethers.formatEther(amt)} ETH plus gas, and this wallet holds ${(+ethers.formatEther(bal)).toFixed(6)} ETH.`);
  const data = PY.encodeFunctionData('offer', [1n]), [full, tenth] = await Promise.all([dry(me, py, data, amt), dry(me, py, data, amt / 10n)]); if (!full?.out) fail('The dry run failed, so nothing was prepared. Try a smaller amount.');
  const impact = tenth?.out ? Math.max(0, 1 - Number(full.out) / (Number(tenth.out) * 10)) : 0;
  return { usd: n, eth: ethers.formatEther(amt), tokens: ethers.formatEther(full.out), impactPct: +(impact * 100).toFixed(2), tx: { to: py, data: PY.encodeFunctionData('offer', [full.out * 97n / 100n]), value: hx(amt), gas: hx(full.gas * 14n / 10n + 60_000n) } };
}
/** Buyback paid with the USDG in the owner's wallet: the USDG goes into the Pyre, and the Pyre swaps it to ETH, buys VIGIL and burns it.
 *  Two signatures. Uses the keeper's light(), so this wallet must be the keeper, at most $1,000, once an hour. */
async function dry2(me, calls) { const r = await again(() => provider.send('eth_simulateV1', [{ blockStateCalls: [{ stateOverrides: { [me]: { balance: hx(10n ** 18n) } }, calls: calls.map((c) => ({ from: me, to: c.to, data: c.data, value: '0x0', gas: hx(3_000_000) })) }] }, 'latest'])), xs = r?.[0]?.calls || []; return xs.every((x) => x.status === '0x1') ? xs : null; }
export async function buybackUsdgQuote({ usd }, me) {
  const py = await pyreOf(), p = at(py, ART.Pyre.abi), n = Number(String(usd ?? '').replace(/[$, ]/g, '')); if (!(n >= 1)) fail('Type an amount of at least $1.'); if (n > Math.min(MAX_BUY, 1000)) fail('At most $1,000 per buyback with USDG. Split bigger amounts, one an hour.');
  const amt = BigInt(Math.round(n * 1e6)), [bal, keeper, last, eth] = await Promise.all([again(() => at(USDG, ERC).balanceOf(me)), again(() => p.keeper()), again(() => p.lastLit()), again(() => provider.getBalance(me))]);
  if (lc(keeper) !== me) fail('Only the wallet that lights the Pyre can buy back with USDG. Set it under Roles, or pay with ETH.'); if (bal < amt) fail(`This wallet holds $${(Number(bal) / 1e6).toFixed(2)} USDG.`); if (eth < 20_000_000_000_000n) fail('This wallet needs a little ETH for gas.');
  const wait = Number(last) + 3600 - now(); if (wait > 0) fail(`The Pyre burns at most once an hour. Try again in ${Math.ceil(wait / 60)} minutes.`);
  const send = EI.encodeFunctionData('transfer', [py, amt]), x = await dry2(me, [{ to: USDG, data: send }, { to: py, data: PY.encodeFunctionData('light', [amt, 1n]) }]); if (!x) fail('The dry run failed, so nothing was prepared. Try a smaller amount.');
  const out = BigInt(x[1].returnData), g1 = BigInt(x[0].gasUsed), g2 = BigInt(x[1].gasUsed);
  return { usd: n, tokens: ethers.formatEther(out), steps: [{ label: `Send $${n} USDG to the Pyre`, tx: { to: USDG, data: send, value: '0x0', gas: hx(g1 * 14n / 10n + 20_000n) } }, { label: 'Buy and burn', burn: true, tx: { to: py, data: PY.encodeFunctionData('light', [amt, out * 97n / 100n]), value: '0x0', gas: hx(g2 * 14n / 10n + 60_000n) } }] };
}
/** Burns the 30% share of the desk fees that waits in the Pyre. Only this wallet can choose the moment. */
export async function lightTx(me) {
  const py = await pyreOf(), p = at(py, ART.Pyre.abi), [bal, last] = await Promise.all([again(() => at(USDG, ERC).balanceOf(py)), again(() => p.lastLit())]); if (bal < 1_000000n) fail(`The Pyre holds $${(Number(bal) / 1e6).toFixed(2)}. Wait until there is at least $1.`);
  const wait = Number(last) + 3600 - now(); if (wait > 0) fail(`The Pyre can burn once an hour. Try again in ${Math.ceil(wait / 60)} minutes.`); const amt = bal > 1_000_000000n ? 1_000_000000n : bal, r = await dry(me, py, PY.encodeFunctionData('light', [amt, 1n])); if (!r?.out) fail('The dry run failed, so nothing was prepared. Try again later.');
  return { usd: Number(amt) / 1e6, tokens: ethers.formatEther(r.out), tx: { to: py, data: PY.encodeFunctionData('light', [amt, r.out * 97n / 100n]), value: '0x0', gas: hx(r.gas * 14n / 10n + 60_000n) } };
}
/** Finished trades that nobody settled yet. */
export async function settlePlan(me) {
  const c = addresses(); if (!c) fail('Deploy the contracts first.'); forget('book'); const b = await book(), due = b.trades.filter((x) => !x.done && x.openAt <= now()); if (!due.length) fail('Nothing is waiting to be settled.'); const steps = [];
  for (const x of due.slice(0, 20)) { const p = await printFor(x.market, x.openAt); if (p) { const tx = { to: c.desk, data: call('VigilesDesk', 'settle', [x.id, p.roundId]) }; steps.push({ label: `Settle trade ${x.id}`, tx: { ...tx, value: '0x0', gas: await gas(me, tx) } }); } }
  if (!steps.length) fail('The opening print is not there yet. It can take 20 minutes after the bell.'); return { steps };
}
// ------------------------------------------------------------------ roles: desk fee, the wallet that picks burn times, handing the desk to another wallet
const isZero = (a) => !a || lc(a) === lc(ethers.ZeroAddress);
const txOf = async (me, to, data) => { const tx = { to, data }; return { tx: { ...tx, value: '0x0', gas: await gas(me, tx) } }; };
export async function rolesOf() {
  const c = addresses(); if (!c) return null; const k = at(c.desk, ART.VigilesDesk.abi), w = at(c.watch, ART.WatchHouse.abi), p = at(c.pyre, ART.Pyre.abi);
  const [owner, next, fee, founder, keeper] = await Promise.all([again(() => k.owner()), again(() => k.nextOwner()), again(() => k.feeBps()), again(() => w.founder()), again(() => p.keeper())]);
  return { owner, next: isZero(next) ? '' : next, feeBps: Number(fee), maxFeeBps: 30, founder, keeper };
}
export async function deskFeeTx({ pct }, me) { const c = addresses(); if (!c) fail('Deploy the contracts first.'); const v = num(pct, 0, 0.3, 'Desk fee in percent'), bps = Math.round(v * 100); const stake = await again(() => at(c.desk, ART.VigilesDesk.abi).discountStake()); return { bps, ...(await txOf(me, c.desk, call('VigilesDesk', 'setFee', [bps, stake]))) }; }
export async function keeperTx({ wallet }, me) { const c = addresses(); if (!c) fail('Deploy the contracts first.'); const w = String(wallet ?? '').trim() || me; if (!isAddr(w)) fail('That is not a wallet address.'); if (lc(await again(() => at(c.watch, ART.WatchHouse.abi).founder())) !== me) fail('Only the wallet that deployed the contracts can choose who lights the Pyre.'); return { wallet: ethers.getAddress(w), ...(await txOf(me, c.watch, call('WatchHouse', 'setKeeper', [ethers.getAddress(w)]))) }; }
export async function handTx({ wallet }, me) { const c = addresses(); if (!c) fail('Deploy the contracts first.'); const raw = String(wallet ?? '').trim(); if (raw && !isAddr(raw)) fail('That is not a wallet address.'); if (raw && lc(raw) === me) fail('That is this wallet already.'); const w = raw ? ethers.getAddress(raw) : ethers.ZeroAddress; return { wallet: raw ? w : '', ...(await txOf(me, c.desk, call('VigilesDesk', 'setOwner', [w]))) }; }
/** When a hand-over is accepted on chain, the panel follows the desk to its new owner. Only the chain can move it. */
export async function followOwner() {
  if ((process.env.OWNER_WALLETS || '').trim()) return; const c = addresses(), o = readJson('owner.json', null); if (!c || !o || !isAddr(o.wallet)) return;
  const now0 = lc(await again(() => at(c.desk, ART.VigilesDesk.abi).owner())); if (!isAddr(now0) || now0 === lc(o.wallet) || isZero(now0)) return;
  writeJson('owner.json', { wallet: now0, claimedAt: new Date().toISOString(), from: o.wallet }); sessions.clear(); writeJson('sessions.json', {}); log(`The desk moved to ${ethers.getAddress(now0)}, so the panel did too`);
}
setInterval(() => followOwner().catch(() => {}), +process.env.FOLLOW_EVERY || 300_000).unref();
export const burns = () => readJson('burns.json', []);
const TRANSFER = ethers.id('Transfer(address,address,uint256)');
/** Records only what the receipt proves reached 0x…dEaD. */
export async function recordBurn({ hash: h, via }, me) {
  const r = await receipt(h), c = addresses(), t = token().ca, list = burns(); const had = list.find((x) => x.tx === r.hash); if (had) return had; if (lc(r.from) !== me) fail('That transaction was not sent by the owner wallet.');
  const sum = (tok, f) => r.logs.filter((l) => lc(l.address) === lc(tok) && l.topics[0] === TRANSFER && l.topics.length === 3 && f('0x' + l.topics[1].slice(26), '0x' + l.topics[2].slice(26))).reduce((a, l) => a + BigInt(l.data), 0n);
  const burned = sum(t, (a, b) => lc(b) === lc(DEAD)); if (!burned) fail('No VIGIL reached 0x…dEaD in that transaction.'); const inPyre = c && lc(r.to) === lc(c.pyre), eth = inPyre ? BigInt((await again(() => provider.send('eth_getTransactionByHash', [r.hash]))).value || 0) : 0n, buy = inPyre && eth > 0n, usdgBuy = inPyre && !buy && via === 'usdg', e = { at: new Date().toISOString(), kind: buy || usdgBuy ? 'buyback' : inPyre ? 'desk fees' : 'dev burn', pay: buy ? 'ETH' : usdgBuy ? 'USDG' : '', burned: ethers.formatEther(burned), eth: buy ? ethers.formatEther(eth) : '', usd: buy ? Math.round(Number(ethers.formatEther(eth)) * (await ethUsd().catch(() => 0)) * 100) / 100 : inPyre ? Number(sum(USDG, (a) => lc(a) === lc(c.pyre))) / 1e6 : 0, tx: r.hash };
  forget('stats'); writeJson('burns.json', [e, ...list].slice(0, 500)); log(`${buy ? 'Buyback: ' + e.eth + ' ETH bought and burned' : usdgBuy ? 'Buyback: $' + e.usd.toFixed(2) + ' USDG bought and burned' : inPyre ? 'Desk fees: $' + e.usd.toFixed(2) + ' bought and burned' : 'Dev burn:'} ${Number(e.burned).toLocaleString('en-US')} VIGIL (${r.hash})`); return e;
}
export async function feeTx({ stake }, me) { const c = addresses(); if (!c) fail('Deploy the contracts first.'); const n = String(stake ?? '').replace(/[, ]/g, ''); if (!/^\d{1,10}$/.test(n)) fail('Type a whole number of VIGIL. 0 switches the discount off.'); const bps = Number(await at(c.desk, ART.VigilesDesk.abi).feeBps()), tx = { to: c.desk, data: call('VigilesDesk', 'setFee', [bps, ethers.parseEther(n)]) }; return { tx: { ...tx, value: '0x0', gas: await gas(me, tx) } }; }
export async function burnTx(me) { const t = token().ca; if (!t) fail('Post the CA first.'); const b = await again(() => at(t, ERC).balanceOf(me)); if (!b) fail('This wallet holds 0 VIGIL. On Pons the creator only holds tokens after a dev buy, so there is nothing to burn. Use the buyback instead.'); const tx = { to: t, data: new ethers.Interface(ERC).encodeFunctionData('transfer', [DEAD, b]) }; return { amount: ethers.formatUnits(b, 18), tx: { ...tx, value: '0x0', gas: await gas(me, tx) } }; }
export async function sent({ hash: h, what }) { const r = await receipt(h); forget('stats'); forget('book'); log(`${String(what || 'Transaction').slice(0, 60)}: ${r.hash}`); return { ok: true }; }
export async function status(me) { const s = await state(); if (s.live) s.markets = await Promise.all(s.markets.map(async (m) => ({ ...m, paused: (await again(() => desk().markets(m.id))).paused }))); return { owner: me, state: s, draft: draft(), total: 3 + MARKETS.length, token: token(), burns: burns().slice(0, 30), ownerUsdg: String(await at(USDG, ERC).balanceOf(me).catch(() => 0n)), ownerVigil: token().ca ? String(await at(token().ca, ERC).balanceOf(me).catch(() => 0n)) : '0', keeper: await keeperStatus(), ownerEth: ethers.formatEther(await provider.getBalance(me).catch(() => 0n)), chainId: CHAIN_ID, logs: logs.slice(0, 30), x: readJson('x.json', { x: '' }).x, repo: readJson('repo.json', { url: '' }).url, pyreUsdg: addresses() ? String(await at(USDG, ERC).balanceOf(addresses().pyre).catch(() => 0n)) : '0', ethUsd: await ethUsd().catch(() => 0), due: s.live ? (await book()).trades.filter((x) => !x.done && x.openAt <= now()).length : 0, verify: readJson('verify.json', {}), offers: s.live ? (await book()).quotes.filter((q) => lc(q.maker) === me).length : 0, roles: await rolesOf().catch(() => null), health: { nodes: nodes(), keeperAgo: keeperAlive() ? Math.round((Date.now() - keeperAlive()) / 1000) : null, diskMb: (() => { try { const f = fs.statfsSync(DIR); return Math.round(f.bavail * f.bsize / 1048576); } catch { return null; } })() } }; }
