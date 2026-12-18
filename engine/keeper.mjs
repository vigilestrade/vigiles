// The automatic helper settles trades after the bell, which anyone may do. It holds only gas and has no rights in any contract.
// Without gas it stands by: traders settle from the desk page, or the owner does it from the panel.
import { ethers } from 'ethers';
import { addresses, desk, book, printFor, now, provider, readJson, writeJson, sleep, forget } from './chain.mjs';
const KEY = process.env.KEEPER_KEY || '';
export const wallet = /^0x[0-9a-fA-F]{64}$/.test(KEY) ? new ethers.Wallet(KEY, provider) : null;
let log = readJson('keeper.json', []); export const keeperLog = () => log.slice(0, 60);
const note = (t, tx) => { if (!tx && log.some((l) => l.t === t && Date.now() - Date.parse(l.at) < 3600_000)) return; log = [{ at: new Date().toISOString(), t, ...(tx ? { tx } : {}) }, ...log].slice(0, 200); writeJson('keeper.json', log); console.log('[keeper]', t, tx || ''); };
let busy = false, lastRound = 0; export const keeperAlive = () => lastRound;
async function send(label, c, fn, args) { await c[fn].staticCall(...args); const tx = await c[fn](...args); const r = await tx.wait(1, 60_000); if (r?.status !== 1) throw new Error(label + ' failed'); note(label, tx.hash); forget('book'); return r; }

export async function round() {
  if (busy || !wallet || !addresses()) return; busy = true;
  try {
    const t = now(), d = desk(wallet), b = await book(), due = b.trades.filter((x) => !x.done && x.openAt <= t);
    if (!due.length) return; if ((await provider.getBalance(wallet.address)) < 20_000_000_000_000n) return note(`${due.length} trade${due.length > 1 ? 's' : ''} ready to settle, but the helper has no gas. Settle from the panel or send it a little ETH.`);
    for (const x of due) try {
      const pr = await printFor(x.market, x.openAt);
      if (pr) await send(`Settled trade ${x.id} at $${(Number(pr.price) / 1e8).toFixed(2)}`, d, 'settle', [x.id, pr.roundId]);
      else if (t > x.openAt + 7 * 86400) note(`Trade ${x.id} has no opening print. Either side can take the margins back.`);
    } catch (e) { note(`Trade ${x.id}: ${(e.reason || e.shortMessage || e.message).slice(0, 120)}`); }
  } catch (e) { note('Waiting: ' + (e.shortMessage || e.message).slice(0, 140)); } finally { busy = false; lastRound = Date.now(); }
}
export async function keeperStatus() { return wallet ? { address: wallet.address, eth: ethers.formatEther(await provider.getBalance(wallet.address).catch(() => 0n)), log: keeperLog() } : { address: null, log: keeperLog() }; }
export async function start() { if (!wallet) return console.log('[keeper] standby: no KEEPER_KEY'); console.log('[keeper]', wallet.address); for (;;) { await round(); await sleep(+(process.env.KEEPER_EVERY || 30_000)); } }
