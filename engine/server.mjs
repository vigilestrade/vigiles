// Vigiles server: public API, owner panel at OWNER_PATH, keeper loop. nginx serves the site on the VPS;
// set SITE_STATIC=<dir> to serve it from here too.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as C from './chain.mjs';
import * as P from './panel.mjs';
import * as K from './keeper.mjs';
import * as PF from './proof.mjs';
const ROOT = path.dirname(fileURLToPath(import.meta.url)), PORT = +(process.env.PORT || 5751), STATIC = process.env.SITE_STATIC ? path.resolve(process.env.SITE_STATIC) : '';
const OWNER = String(process.env.OWNER_PATH || '').replace(/\/+$/, ''); if (!/^\/owner-[a-f0-9]{16,}$/.test(OWNER)) { console.error('Set OWNER_PATH to /owner-<at least 16 hex chars>'); process.exit(1); }
const hits = new Map(), over = (k, max) => { const n = Date.now(), v = hits.get(k) || { n: 0, t: n }; if (n - v.t > 60_000) { v.n = 0; v.t = n; } v.n++; hits.set(k, v); if (hits.size > 5000) hits.clear(); return v.n > max; };
const H = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY', 'cache-control': 'no-store' };
const send = (res, code, body, type = 'application/json', more = {}) => { res.writeHead(code, { 'content-type': type, ...H, ...more }); res.end(body); }, json = (res, code, v) => send(res, code, JSON.stringify(v));
const bodyOf = (req) => new Promise((ok, no) => { let s = ''; req.on('data', (c) => { s += c; if (s.length > 32_000) { no(new Error('Too large.')); req.destroy(); } }); req.on('end', () => { try { ok(s ? JSON.parse(s) : {}); } catch { no(new Error('Bad JSON.')); } }); req.on('error', no); });
const SITE_CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";   // same text as in deploy.sh
const CSP = { 'content-security-policy': SITE_CSP, 'x-robots-tag': 'noindex, nofollow' };
const status = (m, s) => Object.assign(new Error(m), { status: s });
const PANEL = { status: (b, me) => P.status(me), 'deploy-step': (b, me) => P.deployStep(me), 'deploy-done': (b, me) => P.deployDone(b, me), token: (b) => P.saveToken(b), link: (b, me) => P.linkTx(me), light: (b, me) => P.lightTx(me), settle: (b, me) => P.settlePlan(me), pause: (b, me) => P.pauseTx(b, me), fee: (b, me) => P.feeTx(b, me), 'desk-fee': (b, me) => P.deskFeeTx(b, me), keeper: (b, me) => P.keeperTx(b, me), hand: (b, me) => P.handTx(b, me), offers: (b, me) => P.offersPlan(b, me), 'offers-cancel': (b, me) => P.offersCancel(me), x: (b) => P.saveX(b), repo: (b) => P.saveRepo(b), verify: () => P.verifyAll(), buyback: (b, me) => P.buybackQuote(b, me), 'buyback-usdg': (b, me) => P.buybackUsdgQuote(b, me), record: (b, me) => P.recordBurn(b, me), burn: (b, me) => P.burnTx(me), sent: (b) => P.sent(b) };
async function api(p, req, ip, url) {
  if (p.startsWith(OWNER + '/api/')) {   // only reachable through the secret path, so nobody can guess it and claim the panel first
    if (over('panel:' + ip, 60)) throw status('Too many requests. Wait a minute.', 429); const f = p.slice(OWNER.length + 5), b = req.method === 'POST' ? await bodyOf(req) : {};
    if (f === 'open') return { claim: P.claimOpen(), owner: P.ownerWallets().map((w) => w.slice(0, 6) + '…' + w.slice(-4)).join(' or ') }; if (req.method !== 'POST') throw status('Not found.', 404);
    if (f === 'nonce') return P.authNonce(b.wallet); if (f === 'verify') return P.authVerify(b.wallet, b.nonce, b.signature);
    const me = P.sessionWallet(req.headers['x-panel-key']); if (!me) throw status('Your session ended. Connect the wallet again.', 401); if (!Object.hasOwn(PANEL, f)) throw status('Not found.', 404); const out = await PANEL[f](b, me); if (f !== 'status') { C.forget('proof'); PF.stamp(); } return out;
  }
  if (over('pub:' + ip, 180)) throw status('Slow down.', 429);
  if (p === '/api/state') return C.state();
  if (p === '/api/desk') return C.book().then((b) => ({ quotes: b.quotes, trades: b.trades.slice(-60).reverse() }));
  if (p === '/api/me') { const a = url.searchParams.get('a') || ''; if (!/^0x[0-9a-fA-F]{40}$/.test(a)) throw new Error('Bad address.'); return C.me(a); }
  if (p === '/api/print') { const m = +url.searchParams.get('m'), o = +url.searchParams.get('o'); if (!(Number.isInteger(m) && m >= 0 && m < C.MARKETS.length) || C.session(Math.floor((o - 18000) / 86400))?.[0] !== o) throw new Error('Unknown session.'); return { print: await C.printFor(m, o) }; }
  if (p === '/api/proof') return PF.proof();
  if (p === '/api/burns') return P.burns().slice(0, 20);
  if (p === '/api/keeper') return K.keeperStatus();
  if (p === '/api/health') return { ok: C.nodes().some((n) => n.up), now: C.now(), keeper: K.keeperAlive() ? Math.round((Date.now() - K.keeperAlive()) / 1000) : null };
  throw status('Not found.', 404);
}
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.json': 'application/json', '.txt': 'text/plain', '.sol': 'text/plain; charset=utf-8', '.xml': 'application/xml' };
function file(p, res) { let f = path.join(STATIC, p.endsWith('/') ? p + 'index.html' : p); if (!f.startsWith(STATIC + path.sep)) return send(res, 403, 'no', 'text/plain'); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { const nf = path.join(STATIC, '404.html'); return send(res, 404, fs.existsSync(nf) ? fs.readFileSync(nf) : 'Not found', 'text/html; charset=utf-8'); } res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-cache', 'content-security-policy': SITE_CSP }); fs.createReadStream(f).pipe(res); }
process.on('unhandledRejection', (e) => console.error('unhandled', String(e?.message || e).slice(0, 200)));      // one bad request must never stop the keeper
http.createServer(async (req, res) => {
  const ip = String(req.headers['x-real-ip'] || req.socket.remoteAddress || ''), 
    host = 'http://x'; let url; try { url = new URL(host + String(req.url).replace(/^\/+/, '/')); } catch { return json(res, 400, { error: 'Bad URL.' }); }   // a broken address must never stop the server
  try {
    const p = decodeURIComponent(url.pathname);
    if (p.startsWith('/api/') || p.startsWith(OWNER + '/api/')) return json(res, 200, await api(p, req, ip, url));
    if (p === OWNER || p === OWNER + '/') return send(res, 200, fs.readFileSync(path.join(ROOT, 'owner/index.html'), 'utf8').replaceAll('__BASE__', OWNER), 'text/html; charset=utf-8', CSP);
    if (p === OWNER + '/owner.js') return send(res, 200, fs.readFileSync(path.join(ROOT, 'owner/owner.js')), 'text/javascript; charset=utf-8');
    if (['/proof', '/proof/', '/proof.json', '/llms.txt'].includes(p)) { if (over('pub:' + ip, 180)) throw status('Slow down.', 429); if (p === '/proof.json') return send(res, 200, JSON.stringify(await PF.proof(), null, 1)); if (p === '/llms.txt') return send(res, 200, await PF.llms(), 'text/plain; charset=utf-8'); return send(res, 200, await PF.page(), 'text/html; charset=utf-8', { 'content-security-policy': SITE_CSP }); }
    if (STATIC && req.method === 'GET') return file(p, res); return json(res, 404, { error: 'Not found.' });
  } catch (e) { const code = e.status || (e.code === 'SERVER_ERROR' || e.code === 'TIMEOUT' || e.code === 'NETWORK_ERROR' ? 502 : 400); if (!e.status) console.error(url.pathname, (e.shortMessage || e.message || '').slice(0, 200)); return json(res, code, { error: code === 502 ? 'Robinhood Chain is slow to answer. Try again in a moment.' : String(e.reason || e.shortMessage || e.message || e).slice(0, 300) }); }
}).listen(PORT, '127.0.0.1', () => { console.log('vigiles on 127.0.0.1:' + PORT); K.start(); PF.stamp(); setInterval(PF.stamp, 60_000).unref(); });
