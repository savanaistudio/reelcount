// Kalo Dental – zero-dependency Node.js server (Node 18+)
// Serves the website, stores content + appointments in data.json, admin auth, license check.
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const DIR = __dirname;
const DATA = process.env.DATA_FILE || path.join(DIR, 'data.json');
const LICENSE_KEY = (process.env.LICENSE_KEY || '').trim();
const LICENSE_SECRET = process.env.LICENSE_SECRET || 'change-this-vendor-secret';

// ---------- storage ----------
const DEFAULT = { content: null, appts: [], admin: { salt: '', hash: '' } };
function load() { try { return JSON.parse(fs.readFileSync(DATA, 'utf8')); } catch { return structuredClone(DEFAULT); } }
let db = load();
function persist() { const tmp = DATA + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(db, null, 2)); fs.renameSync(tmp, DATA); }
const hashPw = (pw, salt) => crypto.scryptSync(pw, salt, 64).toString('hex');
if (!db.admin || !db.admin.hash) { const salt = crypto.randomBytes(16).toString('hex'); db.admin = { salt, hash: hashPw(process.env.ADMIN_PASSWORD || 'admin123', salt) }; persist(); }

// ---------- license ----------
// Key format: KALO-<base64url payload>.<sig>   payload = {"d":"domain","e":"YYYY-MM-DD","p":"plan"}
function checkLicense(host) {
  if (!LICENSE_KEY) return { ok: false, reason: 'No license key configured' };
  const m = LICENSE_KEY.match(/^KALO-([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/);
  if (!m) return { ok: false, reason: 'Malformed license key' };
  const sig = crypto.createHmac('sha256', LICENSE_SECRET).update(m[1]).digest('base64url');
  if (sig.length !== m[2].length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(m[2]))) return { ok: false, reason: 'Invalid license signature' };
  let p; try { p = JSON.parse(Buffer.from(m[1], 'base64url').toString()); } catch { return { ok: false, reason: 'Corrupt license' }; }
  if (new Date(p.e + 'T23:59:59') < new Date()) return { ok: false, reason: 'License expired on ' + p.e, lic: p };
  const h = (host || '').split(':')[0].toLowerCase();
  if (p.d !== '*' && h && h !== p.d && h !== 'localhost' && h !== '127.0.0.1' && !h.endsWith('.' + p.d)) return { ok: false, reason: 'License not valid for ' + h, lic: p };
  return { ok: true, lic: p };
}

// ---------- sessions ----------
const sessions = new Map(); // token -> expiry
const newToken = () => { const t = crypto.randomBytes(24).toString('hex'); sessions.set(t, Date.now() + 12 * 3600e3); return t; };
const authed = req => { const t = (req.headers.authorization || '').replace('Bearer ', ''); const e = sessions.get(t); return e && e > Date.now(); };
const hits = new Map(); // simple rate limit per IP
function limited(ip, max = 20) { const now = Date.now(), r = hits.get(ip) || { n: 0, t: now }; if (now - r.t > 60e3) { r.n = 0; r.t = now; } r.n++; hits.set(ip, r); return r.n > max; }

// ---------- helpers ----------
const send = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
const body = req => new Promise((ok, bad) => { let s = ''; req.on('data', c => { s += c; if (s.length > 1e6) req.destroy(); }); req.on('end', () => { try { ok(s ? JSON.parse(s) : {}); } catch { bad(); } }); });
const clip = (v, n = 500) => String(v ?? '').slice(0, n);
const lockedPage = reason => `<!DOCTYPE html><meta name=viewport content="width=device-width,initial-scale=1"><title>License required</title><body style="font-family:system-ui;background:#2b0f22;color:#fff;display:grid;place-items:center;min-height:100vh;margin:0;text-align:center"><div><h1 style="font-weight:400">Website locked</h1><p style="color:#e8c2ad">${reason.replace(/[<>&]/g, '')}</p><p style="opacity:.7">Please contact your website provider to renew the license.</p></div>`;

// ---------- routes ----------
http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x'), p = url.pathname, ip = req.socket.remoteAddress;
  const lic = checkLicense(req.headers.host);
  try {
    if (p === '/api/license') return send(res, 200, { ok: lic.ok, reason: lic.reason || '', plan: lic.lic?.p, expires: lic.lic?.e, domain: lic.lic?.d });
    if (!lic.ok) { if (p.startsWith('/api/')) return send(res, 402, { error: lic.reason }); res.writeHead(402, { 'Content-Type': 'text/html' }); return res.end(lockedPage(lic.reason)); }

    if (p === '/api/content' && req.method === 'GET') return send(res, 200, db.content || {});
    if (p === '/api/content' && req.method === 'PUT') { if (!authed(req)) return send(res, 401, { error: 'Login required' }); const b = await body(req); db.content = { site: b.site, stats: b.stats, services: b.services, doctors: b.doctors, reviews: b.reviews }; persist(); return send(res, 200, { ok: true }); }

    if (p === '/api/appointments' && req.method === 'POST') {
      if (limited(ip, 5)) return send(res, 429, { error: 'Too many requests, try again in a minute' });
      const b = await body(req); if (!b.name || !b.phone) return send(res, 400, { error: 'Name and phone are required' });
      const a = { id: Date.now() + '' + Math.floor(Math.random() * 1000), name: clip(b.name, 100), phone: clip(b.phone, 30), service: clip(b.service, 100), date: clip(b.date, 20), msg: clip(b.msg), status: 'New', created: new Date().toISOString() };
      db.appts.unshift(a); persist(); return send(res, 201, { ok: true });
    }
    if (p === '/api/appointments' && req.method === 'GET') { if (!authed(req)) return send(res, 401, { error: 'Login required' }); return send(res, 200, db.appts); }
    const am = p.match(/^\/api\/appointments\/(\w+)$/);
    if (am) {
      if (!authed(req)) return send(res, 401, { error: 'Login required' });
      const i = db.appts.findIndex(a => a.id === am[1]); if (i < 0) return send(res, 404, { error: 'Not found' });
      if (req.method === 'PATCH') { const b = await body(req); if (['New', 'Confirmed', 'Completed', 'Cancelled'].includes(b.status)) db.appts[i].status = b.status; persist(); return send(res, 200, { ok: true }); }
      if (req.method === 'DELETE') { db.appts.splice(i, 1); persist(); return send(res, 200, { ok: true }); }
    }
    if (p === '/api/login' && req.method === 'POST') {
      if (limited(ip, 10)) return send(res, 429, { error: 'Too many attempts' });
      const b = await body(req); const h = hashPw(String(b.password || ''), db.admin.salt);
      if (crypto.timingSafeEqual(Buffer.from(h), Buffer.from(db.admin.hash))) return send(res, 200, { token: newToken() });
      return send(res, 401, { error: 'Wrong password' });
    }
    if (p === '/api/password' && req.method === 'POST') { if (!authed(req)) return send(res, 401, { error: 'Login required' }); const b = await body(req); if (String(b.password || '').length < 6) return send(res, 400, { error: 'At least 6 characters' }); db.admin.salt = crypto.randomBytes(16).toString('hex'); db.admin.hash = hashPw(b.password, db.admin.salt); persist(); return send(res, 200, { ok: true }); }
    if (p.startsWith('/api/')) return send(res, 404, { error: 'Not found' });

    // static: only index.html is public
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'SAMEORIGIN' });
    res.end(fs.readFileSync(path.join(DIR, 'index.html')));
  } catch (e) { send(res, 400, { error: 'Bad request' }); }
}).listen(PORT, () => console.log('Kalo Dental on :' + PORT, '| license:', checkLicense('').ok ? 'OK' : checkLicense('').reason));
