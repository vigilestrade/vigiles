document.addEventListener('submit', (e) => e.preventDefault());   // forms here only talk to the page
(() => {
  const $ = (i) => document.getElementById(i), C = window.VIGILES || {}, PT = 'America/Los_Angeles';
  const usd = (v, d = 2) => (v < 0 ? '−' : '') + '$' + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  const pct = (v, d = 1) => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(d) + '%';
  const toast = (t) => { const e = $('toast'); e.textContent = t; e.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => e.classList.remove('on'), 2200); };
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ---------------------------------------------------------------- live: exchange state and prices, from our server
  let LIVE = null; const price = { NVDA: 128.16, TSLA: 369.66, GOOGL: 266.0, SNDK: 92.0 }; let priced = false;
  const when = (t) => new Date(t * 1000).toLocaleString('en-US', { timeZone: PT, weekday: 'short', hour: 'numeric', minute: '2-digit' }) + ' PT';
  async function load() {
    try {
      const r = await fetch('/api/state', { cache: 'no-store' }); if (!r.ok) throw 0; LIVE = await r.json();
      for (const m of LIVE.markets || []) if (m.price) { price[m.symbol] = m.price; priced = true; }
      $('stState').textContent = LIVE.open ? 'Open' : 'Closed'; $('stNext').textContent = LIVE.open ? 'Closing bell in' : 'Opening bell in';
      $('stNext').title = when(LIVE.open ? LIVE.close : LIVE.next); $('stNvda').textContent = usd(price.NVDA); tick(); sim();
    } catch { if (!LIVE) { $('stState').textContent = '—'; $('stNvda').textContent = '—'; } }
  }
  function tick() {
    if (!LIVE) return; const s = Math.max(0, (LIVE.open ? LIVE.close : LIVE.next) - Math.floor(Date.now() / 1000)); if (s === 0) return load();
    const d = Math.floor(s / 86400), p = (n) => String(n).padStart(2, '0'); $('stClock').textContent = (d ? d + 'd ' : '') + [s / 3600 % 24, s / 60 % 60, s % 60].map((x) => p(Math.floor(x))).join(':');
  }
  load(); setInterval(load, 60000); setInterval(tick, 1000);

  const ca = C.ca || ''; if (ca) { $('ca').textContent = 'CA: ' + ca.slice(0, 6) + '…' + ca.slice(-4); }
  $('ca').addEventListener('click', async () => { if (!ca) return toast('The contract address is posted here at launch.'); try { await navigator.clipboard.writeText(ca); toast('Copied'); } catch { prompt('Contract', ca); } });
  if (/^https:\/\/x\.com\/\w+/.test(C.x || '')) { $('xlink').href = C.x; $('xlink').hidden = false; }

  // ---------------------------------------------------------------- scroll: hero parts, the weekend rod
  const cap = document.querySelector('.captain'), h1 = document.querySelector('h1'), over = document.querySelector('.over'), settle = $('price');
  let par = [0, 0];
  if (!calm && matchMedia('(pointer:fine)').matches) (function drift() { requestAnimationFrame(drift); const f = window.FRESCO; if (!f || scrollY > innerHeight) return; const n = [(f.mx - 0.5) * 26, (f.my - 0.5) * 12]; if (Math.abs(n[0] - par[0]) + Math.abs(n[1] - par[1]) < 0.05) return; par = n; onScroll(); })();
  function onScroll() {
    const y = scrollY, H = innerHeight; document.body.classList.toggle('past', y > H * 0.45);
    if (!calm && y < H * 1.2) { const k = y / H; cap.style.transform = `translateX(calc(-11.9% + ${par[0]}px)) translateY(calc(${k * 9}% - ${par[1]}px)) scale(${1 + k * 0.07})`; h1.style.transform = `translate(${-par[0] * 0.45}px, calc(${-k * 22}% + ${par[1] * 0.45}px))`; over.style.opacity = 1 - k * 2.4; }
    const end = settle.offsetTop; $('torch').style.top = Math.min(100, Math.max(0, (y / (end - H * 0.2)) * 100)) + '%';
  }
  addEventListener('scroll', onScroll, { passive: true }); addEventListener('resize', onScroll); onScroll();

  // ---------------------------------------------------------------- the week: 7 days x 48 half hours, Pacific time
  (function week() {
    const D = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], box = $('week');
    D.forEach((d, i) => { const l = document.createElement('span'); l.textContent = d; const r = document.createElement('div'); r.className = 'day'; for (let h = 0; h < 48; h++) { const c = document.createElement('i'); if (i < 5 && h >= 13 && h < 26) c.className = 'o'; c.dataset.k = i + '-' + h; r.appendChild(c); } box.append(l, r); });
    const a = document.createElement('div'); a.className = 'axis'; a.innerHTML = '<span>12 AM</span><span>6 AM</span><span>Noon PT</span><span>6 PM</span><span>12 AM</span>'; box.append(a);
    const now = () => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: PT, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()).map((x) => [x.type, x.value])); box.querySelectorAll('.n').forEach((x) => x.classList.remove('n')); const c = box.querySelector(`[data-k="${D.indexOf(p.weekday)}-${+p.hour * 2 + (+p.minute >= 30 ? 1 : 0)}"]`); if (c) c.classList.add('n'); };
    now(); setInterval(now, 60000);
  })();

  // ---------------------------------------------------------------- opening gaps
  let G = null, tk = 'NVDA', grow = 1; const cv = $('gapc'), cx = cv.getContext('2d'); let hit = -1;
  const rows = () => G.tickers[tk].gaps.filter((g) => !$('wkOnly').checked || g[2]);
  const collar = () => (tk === 'SNDK' ? 15 : 8);
  function draw() {
    if (!G) return; const w = cv.clientWidth, h = cv.clientHeight, d = Math.min(devicePixelRatio || 1, 2); cv.width = w * d; cv.height = h * d; cx.setTransform(d, 0, 0, d, 0, 0);
    const r = rows(), mx = Math.max(12, ...r.map((g) => Math.abs(g[1]))) * 1.06, up = Math.max(...r.map((g) => g[1]), 12) * 1.08, dn = Math.max(...r.map((g) => -g[1]), 12) * 1.08, L = 46, y0 = h * up / (up + dn), Y = (v) => y0 - v * h / (up + dn), bw = (w - L) / r.length;
    const c = collar(); cx.font = '15px "Alegreya Sans",sans-serif'; cx.textBaseline = 'middle';
    cx.fillStyle = 'rgba(226,166,85,.09)'; cx.fillRect(L, Y(c), w - L, Y(-c) - Y(c));
    cx.strokeStyle = 'rgba(226,166,85,.75)'; cx.setLineDash([5, 5]); for (const v of [c, -c]) { cx.beginPath(); cx.moveTo(L, Y(v)); cx.lineTo(w, Y(v)); cx.stroke(); cx.fillStyle = '#e2a655'; cx.fillText((v > 0 ? '+' : '−') + Math.abs(v) + '%', 2, Y(v)); } cx.setLineDash([]);
    cx.strokeStyle = 'rgba(245,233,210,.4)'; cx.beginPath(); cx.moveTo(L, y0); cx.lineTo(w, y0); cx.stroke();
    r.forEach((g, i) => { const past = Math.abs(g[1]) > c, v = g[1] * grow; cx.fillStyle = i === hit ? '#fff3da' : past ? '#f0743a' : 'rgba(203,185,149,.72)'; const y = Y(v); cx.fillRect(L + i * bw + bw * 0.14, Math.min(y, y0), Math.max(1, bw * 0.72), Math.max(1, Math.abs(y - y0))); });
    cv._g = { r, L, bw, Y };
  }
  function facts() {
    const r = rows().map((g) => Math.abs(g[1])).sort((a, b) => a - b), all = rows(), c = collar(), big = all.reduce((a, b) => (Math.abs(b[1]) > Math.abs(a[1]) ? b : a)), dd = (s) => new Date(s + 'T12:00Z').toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
    const past = r.filter((x) => x > c).length;
    $('gapFacts').innerHTML = [['Openings counted', r.length], ['Average gap', (r.reduce((a, b) => a + b, 0) / r.length).toFixed(2) + '%'], ['Largest', pct(big[1]) + ', ' + dd(big[0])], [`Past the ${c}% collar`, past]].map(([a, b]) => `<div><dt>${a}</dt><dd class="num">${b}</dd></div>`).join('');
    $('gapTitle').textContent = `On ${dd(big[0]).replace(/, \d+$/, '')}, ${tk} opened ${Math.round(Math.abs(big[1]))}% ${big[1] > 0 ? 'above' : 'below'} its ${big[2] ? 'last' : 'previous'} close.`;
    cv.setAttribute('aria-label', `${tk}: ${r.length} openings, ${past} of them past the ${c}% collar. Largest ${pct(big[1])} on ${dd(big[0])}.`);
  }
  function anim() { if (calm) { grow = 1; return draw(); } const t0 = performance.now(); (function f(t) { const k = Math.min(1, Math.max(0, (t - t0) / 900)); grow = 1 - Math.pow(1 - k, 3); draw(); if (k < 1) requestAnimationFrame(f); })(t0); }
  function pick(x) { if (!cv._g) return; const g = cv._g, i = Math.floor((x - g.L) / g.bw); hit = i >= 0 && i < g.r.length ? i : -1; draw(); const t = $('tip'); if (hit < 0) { t.hidden = true; return; } const e = g.r[hit]; t.hidden = false; t.textContent = new Date(e[0] + 'T12:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }) + ': ' + pct(e[1], 2); t.style.left = Math.min(cv.clientWidth - 110, Math.max(110, g.L + (hit + 0.5) * g.bw)) + 'px'; }
  cv.addEventListener('pointermove', (e) => pick(e.offsetX)); cv.addEventListener('pointerdown', (e) => pick(e.offsetX)); cv.addEventListener('pointerleave', () => pick(-1));
  cv.addEventListener('keydown', (e) => { if (!/Arrow(Left|Right)/.test(e.key) || !cv._g) return; e.preventDefault(); const n = cv._g.r.length, i = Math.min(n - 1, Math.max(0, hit + (e.key === 'ArrowRight' ? 1 : -1))); pick(cv._g.L + (i + 0.5) * cv._g.bw); });
  fetch('/assets/gaps.json').then((r) => r.json()).then((j) => {
    G = j; const T = $('tickers'); Object.keys(price).forEach((s) => { const b = document.createElement('button'); b.type = 'button'; b.role = 'tab'; b.textContent = s; b.setAttribute('aria-selected', s === tk); b.onclick = () => { tk = s; hit = -1; $('tip').hidden = true; [...T.children].forEach((x) => x.setAttribute('aria-selected', x === b)); facts(); anim(); }; T.appendChild(b); });
    $('wkOnly').onchange = () => { hit = -1; facts(); anim(); }; facts(); draw(); if (document.fonts) document.fonts.ready.then(draw);
  }).catch(() => { $('gapFacts').textContent = 'The chart could not load. Refresh the page to try again.'; });
  addEventListener('resize', draw);

  // ---------------------------------------------------------------- the simulator: same arithmetic as VigilesDesk.correction
  const sel = $('sStock'); Object.keys(price).forEach((s) => sel.add(new Option(s, s)));
  function sim() {
    const s = sel.value, p0 = price[s], q = Math.max(0, +$('sQty').value || 0), gap = +$('sGap').value, cover = +$('sCover').value / 100, c = s === 'SNDK' ? 15 : 8;
    const N = q * p0, m = N * cover * c / 100, mv = Math.max(-c, Math.min(c, gap)) / 100, k = N * cover * mv, fin = q ? p0 + k / q : p0, open = p0 * (1 + gap / 100);
    $('sGapO').textContent = pct(gap); $('sCoverO').textContent = Math.round(cover * 100) + '%';
    $('aS').textContent = 'gets ' + usd(N); $('aB').textContent = 'gets ' + q.toLocaleString('en-US', { maximumFractionDigits: 4 }) + ' ' + s; $('bS').textContent = $('bB').textContent = usd(m);
    $('cS').textContent = k === 0 ? 'margin back' : k > 0 ? 'receives ' + usd(k) : 'pays ' + usd(-k); $('cB').textContent = k === 0 ? 'margin back' : k > 0 ? 'pays ' + usd(k) : 'receives ' + usd(-k);
    $('dS').textContent = $('dB').textContent = usd(fin);
    const rest = Math.abs(open - fin);
    $('say').textContent = cover === 0 ? `No settlement: the trade stands at tonight's price and whoever the gap goes against carries it.` : rest < 0.005 ? `${s} opens at ${usd(open)}, and that is the price both sides end up with.` : `${s} opens at ${usd(open)}. The desk settles to ${usd(fin)}; the ${gap < 0 ? 'buyer' : 'seller'} carries the last ${usd(rest)} a share.`;
  }
  ['sStock', 'sQty', 'sGap', 'sCover'].forEach((i) => $(i).addEventListener('input', sim)); sim();

  // ---------------------------------------------------------------- things that draw themselves once seen
  const io = new IntersectionObserver((es) => es.forEach((e) => { if (!e.isIntersecting) return; io.unobserve(e.target); if (e.target === cv) anim(); else e.target.classList.add('seen'); }), { threshold: 0.35 });
  io.observe(document.querySelector('.flow')); io.observe(cv);
})();
