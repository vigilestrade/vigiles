document.addEventListener('submit', (e) => e.preventDefault());   // forms here only talk to the page
// The trading desk. Reads come from our server, every transaction is built here and signed in the visitor's wallet.
(() => {
  const $ = (i) => document.getElementById(i), E = window.ethers, PT = 'America/Los_Angeles', esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const usd = (v, d = 2) => '$' + Number(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }), u6 = (v) => usd(Number(v) / 1e6), num = (v, d = 4) => Number(v).toLocaleString('en-US', { maximumFractionDigits: d }), short = (a) => a.slice(0, 6) + '…' + a.slice(-4);
  const when = (t) => new Date(t * 1000).toLocaleString('en-US', { timeZone: PT, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' PT';
  const toast = (t) => { const e = $('toast'); e.textContent = t; e.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => e.classList.remove('on'), Math.max(3600, t.length * 70)); };
  let S = null, B = { quotes: [], trades: [] }, ME = null, ABI = null, skew = 0, m = 0, buy = true, pick = null, own = false, busy = false, auto = false, wallet = null, me = '';
  const now = () => Math.floor(Date.now() / 1000) + skew, M = () => S.markets[m];
  const get = async (u) => { const r = await fetch(u, { cache: 'no-store' }), j = await r.json(); if (!r.ok) throw new Error(j.error || 'The server did not answer.'); return j; };
  // the chain counts tokens; one token stands for `mult` shares. People see shares everywhere.
  const shares = (raw, i = m) => Number(raw) / 1e18 * S.markets[i].mult, toRaw = (n) => BigInt(Math.floor(n / M().mult * 1e9)) * 10n ** 9n, perShare = (p8, i = m) => Number(p8) / 1e8 / S.markets[i].mult;

  // ---------------------------------------------------------------- load
  async function load() {
    try {
      const [s, b] = await Promise.all([get('/api/state'), get('/api/desk')]); S = s; B = b; skew = s.now - Math.floor(Date.now() / 1000);
      const who = me; if (who) { const x = await get('/api/me?a=' + who); if (who === me) ME = x; }
      if (pick) pick = B.quotes.find((q) => q.id === pick.id) || null;
      const sc = $('scene'), p = S.open ? '4' : '3'; if (sc.dataset.p !== p) { sc.dataset.p = p; sc.dataset.dim = S.open ? '0.34' : '0.66'; dispatchEvent(new Event('scroll')); }
      clock(); render();
    } catch (e) { if (!S) $('dState').textContent = e.message; }
  }
  let rolling = false;
  function clock() {
    if (!S) return; const s = (S.open ? S.close : S.next) - now();
    if (s <= 0) { if (!rolling) { rolling = true; setTimeout(() => { rolling = false; load(); }, 4000); } return; }
    const d = Math.floor(s / 86400), f = (n) => String(Math.floor(n)).padStart(2, '0');
    $('dState').textContent = (S.open ? 'NYSE is open. The desk opens at the closing bell, in ' : 'NYSE is closed. Trades made now settle at the opening bell, in ') + (d ? d + 'd ' : '') + `${f(s / 3600 % 24)}:${f(s / 60 % 60)}:${f(s % 60)}`;
  }
  const shut = () => (!S.live ? 'The desk opens at launch' : S.open ? 'Opens at the closing bell' : S.next - now() < 600 ? 'Closed until after the opening bell' : '');

  // ---------------------------------------------------------------- render
  function render() {
    const n = $('notice'); n.hidden = S.live; n.textContent = 'The contracts are not on mainnet yet, so nothing can be traded today. The clock and the prices below are live.';
    $('mk').innerHTML = S.markets.map((x, i) => { const a = Math.max(0, now() - x.at), t = a < 5400 ? Math.max(1, Math.round(a / 60)) + ' min ago' : Math.round(a / 3600) + ' h ago'; return `<button type="button" role="radio" aria-checked="${i === m}" data-i="${i}"><b>${esc(x.symbol)}</b><b class="p">${usd(x.price)}</b><span>${esc(x.name)}</span><span class="a">${t}</span></button>`; }).join('');
    $('sBuy').setAttribute('aria-selected', buy); $('sSell').setAttribute('aria-selected', !buy);
    const L = B.quotes.filter((q) => q.market === m && q.sells === buy && BigInt(q.fillable) > 0n).sort((a, b) => (buy ? a.spreadBps - b.spreadBps : b.spreadBps - a.spreadBps));
    $('bookT').textContent = buy ? `People selling ${M().symbol}` : `People buying ${M().symbol}`;
    const row = (q) => `<tr class="off${pick?.id === q.id ? ' sel' : ''}" data-q="${q.id}"><td class="num">${usd(perShare(BigInt(M().token) * BigInt(10000 + q.spreadBps) / 10000n))}</td><td class="num">${num(shares(q.fillable))}</td><td>${q.coverBps / 100}%</td><td>${q.maker === me ? 'You' : q.maker === S.house ? 'Vigiles team' : short(q.maker)}</td><td>${q.maker === me ? '' : `<button class="mini" type="button" data-q="${q.id}">${buy ? 'Buy' : 'Sell'}</button>`}</td></tr>`;
    $('offers').innerHTML = L.length ? `<div class="tw"><table><thead><tr><th>Price</th><th>Shares</th><th>Gap settled</th><th>From</th><th></th></tr></thead><tbody>${L.map(row).join('')}</tbody></table></div>` : `<p class="empty">Nobody is ${buy ? 'selling' : 'buying'} ${esc(M().symbol)} right now. Post an offer and it stays here until someone takes it.</p>`;
    if (!pick && !own && !L.length) own = auto = true; else if (auto && L.length && !busy) { own = auto = false; }
    ticket(); mine(); watchbox(); all();
  }
  function calc() {
    const n = +$('qty').value, raw = n > 0 ? toRaw(n) : 0n, t = M(), p0 = BigInt(t.token); let sp, cov;
    if (own) { sp = Math.round((+$('spread').value || 0) * 100); cov = +$('cover').value; } else if (pick) { sp = pick.spreadBps; cov = pick.coverBps; } else return null;
    const px = p0 * BigInt(10000 + sp) / 10000n, cost = raw * px / 10n ** 20n, notional = raw * p0 / 10n ** 20n, margin = notional * BigInt(cov) * BigInt(t.collarBps) / 100000000n;
    let fee = own ? 0n : notional * BigInt(S.feeBps ?? 10) / 10000n; const ds = BigInt(S.discountStake || 0); if (ds > 0n && ME?.watch && BigInt(ME.watch.onWatch) >= ds) fee /= 2n;
    return { n, raw, p0, sp, cov, px, cost, margin, fee, needUsd: (buy ? cost : 0n) + margin + fee, needStock: buy ? 0n : raw };
  }
  function ticket() {
    const t = M(), c = calc(); $('ownFields').hidden = !own; $('limL').textContent = buy ? 'Never pay more than, $' : 'Never sell below, $'; $('tkBody').hidden = !c;
    if (!c) { $('tkT').textContent = 'Pick an offer, or post your own'; return; }
    $('tkT').textContent = own ? `Offer to ${buy ? 'buy' : 'sell'} ${t.symbol}` : `${buy ? 'Buy' : 'Sell'} ${t.symbol}`;
    const row = (a, b, k) => `<div${k ? ' class="t"' : ''}><dt>${a}</dt><dd>${b}</dd></div>`, later = own ? (buy ? 'You pay when taken' : 'You get when taken') : buy ? 'You pay now' : 'You get now';
    $('sum').innerHTML = row('Price per share', usd(perShare(c.px))) + row(later, u6(c.cost), 1) + row('Margin, returned at the bell', u6(c.margin)) + (own ? '' : row('Desk fee', u6(c.fee))) + row('Settles', own ? 'The bell after it is taken' : when(S.next));
    $('tkFine').textContent = c.cov ? `If ${t.symbol} opens ${buy ? 'lower' : 'higher'}, the other side pays you the difference. If it opens ${buy ? 'higher' : 'lower'}, you pay it out of your margin. ${t.collarBps / 100}% is the most either side can owe.` : 'This offer settles none of the gap. The night price is final.';
    const st = ME?.stocks[m], lim = !own && pick ? BigInt(pick.fillable) : null; let msg = '', lab = '', ok = true;
    if (!S.live || (!own && shut())) { lab = shut(); ok = false; } else if (!me) lab = 'Connect wallet'; else if (!ME) { lab = 'Reading your wallet…'; ok = false; } else if (!c.raw) { lab = 'Enter a number of shares'; ok = false; } else {
      if (lim !== null && c.raw > lim) { msg = `This offer has ${num(shares(lim))} shares left.`; ok = false; }
      else if (own && Math.abs(c.sp) >= 1000) { msg = 'Stay within 9.9% of the Chainlink price.'; ok = false; }
      else if (own && +$('lim').value > 0 && (buy ? perShare(c.px) > +$('lim').value : perShare(c.px) < +$('lim').value)) { msg = `The price is already ${buy ? 'above' : 'below'} your limit, so the offer would stay closed for now.`; }
      if (!ok) { /* shown above */ } else if (c.needStock > BigInt(st.balance)) { msg = `You hold ${num(shares(st.balance))} ${t.symbol}.`; ok = false; }
      else if (c.needUsd > BigInt(ME.usdg.balance)) { msg = `You need ${u6(c.needUsd)} in USDG and hold ${u6(ME.usdg.balance)}.`; ok = false; }
      const ap = need(c); lab = ap.length ? `Approve ${ap[0].sym}` : own ? 'Post the offer' : `${buy ? 'Buy' : 'Sell'} ${num(c.n)} ${t.symbol}`;
    }
    $('err').textContent = $('err').dataset.tx || msg; const g = $('go'); g.textContent = busy ? 'Waiting for your wallet…' : lab; g.disabled = busy || !ok;
  }
  // what still has to be approved. The desk pulls tokens when an offer is taken, so a new offer adds to what earlier ones use.
  function need(c) {
    let usedU = 0n, usedS = 0n;
    for (const q of ME?.quotes || []) { const k = S.markets[q.market], no = BigInt(q.qty) * BigInt(k.token) / 10n ** 20n; usedU += no * BigInt(q.coverBps) * BigInt(k.collarBps) / 100000000n + (q.sells ? 0n : no * BigInt(10000 + q.spreadBps) / 10000n); if (q.sells && q.market === m) usedS += BigInt(q.qty); }
    const out = [], u = c.needUsd + usedU, s = c.needStock + usedS;
    if (c.needStock && BigInt(ME.stocks[m].allowance) < s) out.push({ sym: M().symbol, to: M().stock, v: s });
    if (c.needUsd && BigInt(ME.usdg.allowance) < u * (own ? 105n : 101n) / 100n) out.push({ sym: 'USDG', to: S.usdg, v: u * (own ? 115n : 103n) / 100n });   // room for the price to move
    return out;
  }
  function corr(t, p1) { const p0 = BigInt(t.p0), cap = BigInt(t.collarBps) * 100n; let mv = (p1 - p0) * 1000000n / p0; if (mv > cap) mv = cap; if (mv < -cap) mv = -cap; const c = BigInt(t.notional) * BigInt(t.coverBps) * mv / 10000000000n, g = BigInt(t.margin); return c > g ? g : c < -g ? -g : c; }
  function mine() {
    const el = $('mineBody'); if (!me) { el.innerHTML = '<p class="empty">Connect a wallet to see them.</p>'; return; } if (!ME) return;
    const ql = ME.quotes.map((x) => `<tr><td>Offer to ${x.sells ? 'sell' : 'buy'}</td><td class="num">${num(shares(x.qty, x.market))} ${S.markets[x.market].symbol}</td><td>${x.spreadBps ? Math.abs(x.spreadBps / 100) + '% ' + (x.spreadBps > 0 ? 'above' : 'below') + ' Chainlink' : 'At the Chainlink price'}</td><td>Open until ${when(x.expiry)}</td><td><button class="mini" type="button" data-cancel="${x.id}">Withdraw</button></td></tr>`);
    const tl = ME.trades.map((x) => {
      const b = x.buyer === me, pr = x.print; let st, act = '';
      if (x.margin === '0') st = 'Final at the night price';
      else if (pr) { const c = corr(x, BigInt(pr.price)), k = b ? -c : c; st = `Opened at ${usd(perShare(pr.price, x.market))}. ` + (k === 0n ? 'Nothing owed' : k > 0n ? (x.done ? 'You received ' : 'You receive ') + u6(k) : (x.done ? 'You paid ' : 'You pay ') + u6(-k)); if (!x.done) act = `<button class="mini" type="button" data-settle="${x.id}" data-r="${pr.roundId}">Settle now</button>`; }
      else st = x.done ? 'Margin returned' : now() < x.openAt ? 'Settles ' + when(x.openAt) : 'Waiting for the opening print';
      if (!x.done && !pr && now() > x.openAt + 7 * 86400) act = `<button class="mini" type="button" data-refund="${x.id}">Take the margins back</button>`;
      if (x.done && pr && x.margin !== '0') act = `<button class="mini" type="button" data-share="${x.id}">Share</button>`;
      return `<tr><td>${b ? 'Bought' : 'Sold'}</td><td class="num">${num(shares(x.qty, x.market))} ${S.markets[x.market].symbol}, gap counted from ${usd(perShare(x.p0, x.market))}</td><td>Margin ${u6(x.margin)}</td><td>${st}</td><td>${act || (x.done ? 'Done' : 'Open')}</td></tr>`;
    });
    if (ME.held && ME.held !== '0') ql.unshift(`<tr><td colspan="4">${u6(ME.held)} is waiting for you. It could not be delivered at settlement.</td><td><button class="mini" type="button" data-held="1">Withdraw</button></td></tr>`);
    el.innerHTML = ql.length || tl.length ? `<div class="tw"><table><tbody>${ql.join('')}${tl.join('')}</tbody></table></div>` : '<p class="empty">Nothing yet. Trades and offers from this wallet show up here.</p>';
  }
  let wSig = '';
  function watchbox() {
    const s = S.stats, r = (a, b) => `<div><dt>${a}</dt><dd>${b}</dd></div>`, k = (v) => num(Number(v) / 1e18, 0) + ' VIGIL';
    $('pyre').innerHTML = s ? r('Burned so far', k(s.burned)) + r('Spent on it', u6(s.spent)) + r('Paid to the watch', u6(s.paidToWatch)) : r('Burned so far', '0') + r('Starts', 'At launch');
    const el = $('wBody'), w = ME?.watch; if (!S.live || !S.vigil || !w) { wSig = ''; el.innerHTML = `<p class="empty">${!S.live || !S.vigil ? 'Opens when $VIGIL launches.' : 'Connect a wallet to join.'}</p>`; return; }
    const sig = JSON.stringify([w, busy, S.next]); if (sig === wSig) return; wSig = sig; const keep = $('wAmt')?.value || '', off = (x) => (busy || x ? ' disabled' : '');
    el.innerHTML = `<dl class="sum">${r('On watch', k(w.onWatch))}${r('In your wallet', k(w.balance))}${r('Earned', u6(w.earned))}</dl><div class="wrow"><input id="wAmt" type="number" step="any" min="0" placeholder="Amount of VIGIL" aria-label="Amount of VIGIL" inputmode="decimal"><button class="btn small" type="button" data-w="join"${off(0)}>Join</button><button class="btn line small" type="button" data-w="leave"${off(!w.canLeave || w.onWatch === '0')}>Leave</button><button class="btn line small" type="button" data-w="claim"${off(w.earned === '0')}>Claim USDG</button></div><p class="fine">${w.canLeave ? 'NYSE is open, so you can leave now.' : 'You can leave from ' + when(Math.max(w.until, S.open ? 0 : S.next)) + '.'}</p>`;
    $('wAmt').value = keep;
  }
  function all() {
    const a = B.trades.slice(0, 12); $('allBody').innerHTML = a.length ? `<div class="tw"><table><thead><tr><th>Stock</th><th>Shares</th><th>Night price</th><th>Gap settled</th><th>Status</th></tr></thead><tbody>${a.map((x) => `<tr><td>${S.markets[x.market].symbol}</td><td class="num">${num(shares(x.qty, x.market))}</td><td class="num">${usd(perShare(x.p0, x.market))}</td><td>${x.coverBps / 100}%</td><td>${x.done ? 'Settled' : 'Settles ' + when(x.openAt)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="empty">No trades yet.</p>';
  }

  // ---------------------------------------------------------------- wallet
  const found = new Map(); addEventListener('eip6963:announceProvider', (e) => found.set(e.detail.info.uuid, e.detail)); dispatchEvent(new Event('eip6963:requestProvider'));
  async function connect() {
    const L = [...found.values()]; if (!L.length && window.ethereum) return use(window.ethereum); if (!L.length) return toast('No wallet found. Open this page inside your wallet app, or install a wallet.'); if (L.length === 1) return use(L[0].provider);
    $('wl').innerHTML = L.map((x, i) => `<button type="button" data-n="${i}"><img src="${esc(x.info.icon)}" alt="">${esc(x.info.name)}</button>`).join('');
    $('wl').onclick = (e) => { const b = e.target.closest('button'); if (b) { $('wallets').close(); use(L[+b.dataset.n].provider); } }; $('wallets').showModal();
  }
  $('wx').onclick = () => $('wallets').close();
  const RPCS = ['https://robinhood-rpc.publicnode.com', 'https://robinhood.drpc.org', 'https://rpc.mainnet.chain.robinhood.com'], NET = (id) => ({ chainId: id, chainName: 'Robinhood Chain', nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: RPCS, blockExplorerUrls: ['https://robinhoodchain.blockscout.com'] });
  // some internet providers block the official endpoint, so ask the wallet if it can really reach the chain
  const reach = (req) => Promise.race([req({ method: 'eth_getBlockByNumber', params: ['latest', false] }).then((b) => !!b, () => false), new Promise((r) => setTimeout(r, 9000, false))]);
  const NOREACH = 'Your wallet cannot reach Robinhood Chain. Open the network settings in the wallet, set the RPC URL of Robinhood Chain to ' + RPCS[0] + ' and try again.';
  let reached = false;
  async function onChain() {
    const id = '0x' + S.chainId.toString(16); if (String(await wallet.request({ method: 'eth_chainId' })).toLowerCase() !== id) { reached = false; await move(id); }
    if (reached) return; if (!(await reach((r) => wallet.request(r)))) { try { await wallet.request({ method: 'wallet_addEthereumChain', params: [NET(id)] }); } catch (e) { if (e.code === 4001) throw e; } if (!(await reach((r) => wallet.request(r)))) throw new Error(NOREACH); } reached = true;
  }
  async function move(id) {
    try { await wallet.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: id }] }); }
    catch (e) { if (e.code === 4001) throw e; await wallet.request({ method: 'wallet_addEthereumChain', params: [NET(id)] }); }
  }
  async function use(p) {
    if (!S) return toast('Still loading. Try again in a second.');
    try {
      wallet = p; reached = false; const a = await p.request({ method: 'eth_requestAccounts' }); if (!a?.[0]) return; await onChain(); me = E.getAddress(a[0]); ME = null; $('connect').textContent = short(me);
      if (!p._vig) { p._vig = 1; p.on?.('accountsChanged', (x) => { me = x[0] ? E.getAddress(x[0]) : ''; ME = null; wSig = ''; $('connect').textContent = me ? short(me) : 'Connect wallet'; load(); }); } await load();
    } catch (e) { toast(nice(e)); }
  }
  const WHY = { 'NYSE is open': 'NYSE just opened. The desk is closed until the closing bell.', 'price moved': 'The price moved while you were signing. Check the new price and try again.', quote: 'Someone took this offer first, or it ran out.', 'too close to the bell': 'The desk stops 10 minutes before the bell.', 'market paused': 'New trades in this stock are paused.', 'stale price': 'The Chainlink price is too old to trade on right now.', 'oracle paused': 'This stock has a corporate action in progress. Try again later.', TokenCallFailed: 'A token transfer failed. The other side may have moved its tokens or its approval.', 'own quote': 'That is your own offer.', 'feeds disagree': 'The two price feeds of this stock disagree, so the desk is not trading it now.', 'maker limit': 'The price crossed the limit the other side set. This offer is closed for now.', 'the watch ends at the opening bell': 'You can leave once NYSE opens.' };
  function nice(e) {
    if (e?.code === 4001 || e?.info?.error?.code === 4001 || e?.code === 'ACTION_REJECTED') return 'You closed the request in your wallet. Nothing was sent.';
    const r = e?.reason || e?.revert?.name || ''; if (WHY[r]) return WHY[r]; const t = String(r || e?.shortMessage || e?.message || e); for (const k in WHY) if (k.length > 6 && t.includes(k)) return WHY[k];
    if (t === NOREACH) return t; return /insufficient funds/i.test(t) ? 'This wallet needs a little ETH on Robinhood Chain for gas.' : 'That did not go through: ' + t.slice(0, 140);
  }
  async function tx(label, to, abi, fn, args) {
    busy = true; $('err').dataset.tx = ''; render(); let ok = false;
    try {
      await onChain(); const s = await new E.BrowserProvider(wallet, 'any').getSigner(me), c = new E.Contract(to, abi, s), g = await c[fn].estimateGas(...args), t = await c[fn](...args, { gasLimit: g * 125n / 100n });
      toast(label + ': sent, waiting for the chain'); const r = await t.wait(1, 90000); if (r.status !== 1) throw new Error('the transaction failed on chain'); toast(label + ': done'); ok = true;
    } catch (e) { const t = nice(e); $('err').dataset.tx = t; toast(t); }
    await load(); busy = false; wSig = ''; render(); for (const w of [4500, 9000]) setTimeout(load, w); return ok;      // our server caches reads for a few seconds
  }
  const APPROVE = ['function approve(address,uint256) returns (bool)'];
  async function approve(sym, token, who, v) { const ok = await tx(`Approve ${sym}`, token, APPROVE, 'approve', [who, v]); if (ok) { for (let i = 0; i < 8; i++) { const x = sym === 'VIGIL' ? ME?.watch : sym === 'USDG' ? ME?.usdg : ME?.stocks[m]; if (x && BigInt(x.allowance) >= v) break; await new Promise((r) => setTimeout(r, 1500)); await load(); } } return ok; }
  async function go() {
    if (!me) return connect(); const c = calc(), a = need(c); if (a.length) return approve(a[0].sym, a[0].to, S.contracts.desk, a[0].v);
    if (own) { const d = +$('life').value, exp = d === 0 ? S.next : now() + d * 86400; if (await tx('Offer', S.contracts.desk, ABI.desk, 'post', [m, !buy, c.raw, c.cov, c.sp, exp, BigInt(Math.round((+$('lim').value || 0) / 1 * M().mult * 1e8))])) { own = false; $('qty').value = ''; render(); } return; }
    const lim = c.px * (buy ? 10050n : 9950n) / 10000n; if (await tx(buy ? 'Purchase' : 'Sale', S.contracts.desk, ABI.desk, 'fill', [pick.id, c.raw, lim])) { pick = null; $('qty').value = ''; render(); $('mine').scrollIntoView({ behavior: 'smooth', block: 'center' }); }
  }

  // ---------------------------------------------------------------- a picture of a settled trade, drawn in the browser
  async function share(x) {
    const c = document.createElement('canvas'), g = c.getContext('2d'), s = S.markets[x.market], b = x.buyer === me, k = corr(x, BigInt(x.print.price)), win = b ? -k : k; c.width = 1200; c.height = 675;
    const im = new Image(); im.src = win >= 0n ? '/assets/dawn.webp' : '/assets/night.webp'; await im.decode(); await Promise.all(['400 70px "Josefin Sans"', '500 30px "Alegreya Sans"'].map((f) => document.fonts.load(f)));
    g.drawImage(im, 0, 0, im.width, im.height, 0, 0, 1200, 675); const d = g.createLinearGradient(0, 0, 1200, 0); d.addColorStop(0, 'rgba(18,11,6,.94)'); d.addColorStop(0.55, 'rgba(18,11,6,.72)'); d.addColorStop(1, 'rgba(18,11,6,.1)'); g.fillStyle = d; g.fillRect(0, 0, 1200, 675);
    const t = (v, y, f, col) => { g.font = f; g.fillStyle = col; g.fillText(v, 72, y); }, n = num(shares(x.qty, x.market)), at = new Date(x.openAt * 1000).toLocaleDateString('en-US', { timeZone: PT, weekday: 'long', month: 'long', day: 'numeric' });
    t('VIGILES', 108, '400 34px "Josefin Sans"', '#fbf1dc'); t(`${b ? 'Bought' : 'Sold'} ${n} ${s.symbol} while NYSE slept`, 232, '400 52px "Josefin Sans"', '#fbf1dc'); t(`Night price ${usd(perShare(x.p0, x.market))}`, 306, '500 34px "Alegreya Sans"', '#dccaa6'); t(`Opened at ${usd(perShare(x.print.price, x.market))} on ${at}`, 354, '500 34px "Alegreya Sans"', '#dccaa6');
    t(win > 0n ? `The bell paid me ${u6(win)}` : win < 0n ? `I paid ${u6(-win)} at the bell` : 'Nothing owed at the bell', 478, '400 74px "Josefin Sans"', '#e2a655'); t(location.host, 606, '500 28px "Alegreya Sans"', '#fbf1dc');
    const a = document.createElement('a'); a.download = `vigiles-trade-${x.id}.png`; a.href = c.toDataURL('image/png'); a.click(); toast('Picture saved');
  }

  // ---------------------------------------------------------------- events
  const clr = () => { $('err').dataset.tx = ''; }, show = () => { if (innerWidth < 1150) $('ticket').scrollIntoView({ behavior: 'smooth', block: 'center' }); };
  $('connect').onclick = connect; $('go').onclick = go;
  $('mk').onclick = (e) => { const b = e.target.closest('button'); if (b) { m = +b.dataset.i; pick = null; own = auto = false; clr(); render(); } };
  for (const [id, v] of [['sBuy', true], ['sSell', false]]) $(id).onclick = () => { buy = v; pick = null; own = auto = false; clr(); if (S) render(); };
  $('offers').onclick = (e) => { const r = e.target.closest('[data-q]'), q = r && B.quotes.find((x) => x.id === +r.dataset.q); if (!q || q.maker === me) return; pick = q; own = false; clr(); if (!+$('qty').value) $('qty').value = Math.min(1, Math.floor(shares(q.fillable) * 1e4) / 1e4); render(); show(); };
  $('makeOwn').onclick = () => { if (!S) return; own = true; auto = false; pick = null; clr(); if (!+$('qty').value) $('qty').value = 1; render(); show(); $('qty').focus(); };
  ['qty', 'spread', 'cover', 'life', 'lim'].forEach((i) => $(i).addEventListener('input', () => { clr(); if (S) ticket(); }));
  $('max').onclick = () => {
    const c = S && calc(); if (!c) return; let v = !own && pick ? shares(pick.fillable) : Infinity;
    if (ME) { if (!buy) v = Math.min(v, shares(ME.stocks[m].balance)); const t = M(), per = t.price * ((buy ? 1 + c.sp / 1e4 : 0) + c.cov / 1e4 * t.collarBps / 1e4 + (own ? 0 : 0.002)); if (per > 0) v = Math.min(v, Number(ME.usdg.balance) / 1e6 / per); }
    if (Number.isFinite(v)) { $('qty').value = Math.floor(v * 1e4) / 1e4; ticket(); }
  };
  $('mineBody').onclick = (e) => { const b = e.target.closest('button'); if (!b || busy) return; if (b.dataset.cancel) tx('Taking the offer back', S.contracts.desk, ABI.desk, 'cancel', [+b.dataset.cancel]); if (b.dataset.refund) tx('Margins', S.contracts.desk, ABI.desk, 'refund', [+b.dataset.refund]); if (b.dataset.share) share(ME.trades.find((t) => t.id === +b.dataset.share)); if (b.dataset.held) tx('Withdrawal', S.contracts.desk, ABI.desk, 'withdraw', []); if (b.dataset.settle) tx('Settlement', S.contracts.desk, ABI.desk, 'settle', [+b.dataset.settle, b.dataset.r]); };
  $('wBody').onclick = async (e) => {
    const k = e.target.closest('[data-w]')?.dataset.w; if (!k || busy) return; if (k === 'claim') return tx('Claim', S.contracts.watch, ABI.watch, 'claim', []);
    let v = 0n; try { v = E.parseEther($('wAmt').value || '0'); } catch { /* not a number */ } if (v <= 0n) return toast('Type an amount first.');
    if (k === 'leave') return v > BigInt(ME.watch.onWatch) ? toast('You have less than that on watch.') : tx('Leaving the watch', S.contracts.watch, ABI.watch, 'leave', [v]);
    if (v > BigInt(ME.watch.balance)) return toast('You do not hold that much VIGIL.');
    if (BigInt(ME.watch.allowance) < v && !(await approve('VIGIL', S.vigil, S.contracts.watch, v))) return; if (await tx('Joining the watch', S.contracts.watch, ABI.watch, 'join', [v])) { const a = $('wAmt'); if (a) a.value = ''; }
  };
  const burnl = () => fetch('/api/burns').then((r) => r.json()).then((L) => { $('burnl').innerHTML = L.length ? `<div class="tw" style="margin-top:16px"><table><tbody>${L.slice(0, 4).map((b) => `<tr><td>${b.kind === 'buyback' ? 'Buyback' : b.kind === 'desk fees' ? 'Desk fees' : 'Dev burn'}</td><td>${num(b.burned, 0)} VIGIL</td><td><a href="https://robinhoodchain.blockscout.com/tx/${esc(b.tx)}" target="_blank" rel="noopener">Transaction</a></td></tr>`).join('')}</tbody></table></div>` : ''; }).catch(() => {}); burnl(); setInterval(burnl, 60000);
  fetch('/abi.json').then((r) => r.json()).then((j) => { ABI = j; }); load(); setInterval(() => { if (!busy && !document.hidden) load(); }, 15000); setInterval(clock, 1000);
})();
