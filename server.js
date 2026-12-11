'use strict';
// Bauswi — server senza dipendenze esterne (Node >= 22.13: node:sqlite integrato).
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const COOKIE_SECURE = process.env.COOKIE_SECURE === '1';
const TRUST_PROXY = process.env.TRUST_PROXY === '1';
const SESSION_DAYS = 30;
const PUBLIC_DIR = path.join(__dirname, 'public');

fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'bauswi.db'));
db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  is_admin INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS items (
  id INTEGER PRIMARY KEY,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  date TEXT NOT NULL DEFAULT '',
  time TEXT NOT NULL DEFAULT '',
  place TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT '',
  extra TEXT NOT NULL DEFAULT '{}',
  done INTEGER NOT NULL DEFAULT 0,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS items_type ON items(type);
CREATE TABLE IF NOT EXISTS reactions (
  item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  value TEXT NOT NULL,
  PRIMARY KEY (item_id, user_id)
);
CREATE TABLE IF NOT EXISTS comments (
  id INTEGER PRIMARY KEY,
  item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS comments_item ON comments(item_id);
`);

// ---------- Tipi di contenuto ----------
const TYPES = {
  evento: { extra: [], reactions: ['going', 'maybe', 'no'] },
  pranzo_cena: { extra: ['momento'], reactions: ['going', 'maybe', 'no'] },
  ristorante: { extra: ['cucina'], reactions: ['like'] },
  posto: { extra: [], reactions: ['like'] },
  ricetta: { extra: ['ingredienti', 'procedimento'], reactions: ['like'] },
  film_serie: { extra: ['tipo', 'piattaforma'], reactions: ['like'] },
  altro: { extra: [], reactions: ['like'] },
};
const MAX = { title: 120, notes: 5000, place: 200, url: 500, extra: 5000, comment: 1000 };

// ---------- Password ----------
function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(pw, salt, 64);
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}
function verifyPassword(pw, stored) {
  const [alg, s, k] = String(stored).split('$');
  if (alg !== 'scrypt') return false;
  const key = crypto.scryptSync(pw, Buffer.from(s, 'base64'), 64);
  const want = Buffer.from(k, 'base64');
  return want.length === key.length && crypto.timingSafeEqual(key, want);
}
const DUMMY_HASH = hashPassword('dummy-password'); // per non rivelare se l'utente esiste (timing)
const PW_ALPHABET = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789';
function generatePassword(len = 12) {
  let out = '';
  for (let i = 0; i < len; i++) out += PW_ALPHABET[crypto.randomInt(PW_ALPHABET.length)];
  return out;
}

// ---------- Sessioni ----------
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
function createSession(userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const exp = Date.now() + SESSION_DAYS * 864e5;
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?,?,?)').run(sha(token), userId, exp);
  return { token, exp };
}
function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function currentUser(req) {
  const token = parseCookies(req).bauswi_sid;
  if (!token) return null;
  const row = db.prepare(
    `SELECT u.id, u.username, u.display_name, u.is_admin, s.expires_at
     FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`).get(sha(token));
  if (!row) return null;
  if (row.expires_at < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha(token));
    return null;
  }
  return { id: row.id, username: row.username, display_name: row.display_name, is_admin: !!row.is_admin };
}
function setSessionCookie(res, token, exp) {
  const maxAge = token ? Math.floor((exp - Date.now()) / 1000) : 0;
  res.setHeader('Set-Cookie',
    `bauswi_sid=${token || ''}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${COOKIE_SECURE ? '; Secure' : ''}`);
}
setInterval(() => db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now()), 36e5).unref();

// ---------- Rate limit login ----------
const failures = new Map(); // chiave -> {n, until}
const LOCK_AFTER = 6, LOCK_MS = 15 * 60e3;
function clientIp(req) {
  if (TRUST_PROXY) {
    const f = req.headers['cf-connecting-ip'] || (req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    if (f) return f;
  }
  return req.socket.remoteAddress || '?';
}
function lockedFor(key) {
  const f = failures.get(key);
  return f && f.until > Date.now() ? Math.ceil((f.until - Date.now()) / 60e3) : 0;
}
function noteFailure(key) {
  const f = failures.get(key) || { n: 0, until: 0 };
  if (f.until && f.until <= Date.now()) { f.n = 0; f.until = 0; }
  f.n++;
  if (f.n >= LOCK_AFTER) f.until = Date.now() + LOCK_MS;
  failures.set(key, f);
}
setInterval(() => { for (const [k, f] of failures) if (f.until < Date.now() && f.n < LOCK_AFTER) failures.delete(k); }, 6e5).unref();

// ---------- HTTP helpers ----------
class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
function send(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(data);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > 100e3) { reject(new HttpError(413, 'Richiesta troppo grande')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!size) return resolve({});
      try {
        const v = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (v === null || typeof v !== 'object' || Array.isArray(v)) throw 0;
        resolve(v);
      } catch { reject(new HttpError(400, 'JSON non valido')); }
    });
    req.on('error', reject);
  });
}
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

// ---------- Elementi ----------
function validateItem(body, partial) {
  const type = body.type;
  if (!partial && !TYPES[type]) throw new HttpError(400, 'Tipo non valido');
  const title = str(body.title, MAX.title);
  if (!title) throw new HttpError(400, 'Il titolo è obbligatorio');
  const date = str(body.date, 10);
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new HttpError(400, 'Data non valida');
  const time = str(body.time, 5);
  if (time && !/^\d{2}:\d{2}$/.test(time)) throw new HttpError(400, 'Ora non valida');
  const url = str(body.url, MAX.url);
  if (url && !/^https?:\/\//i.test(url)) throw new HttpError(400, 'Il link deve iniziare con http:// o https://');
  return { title, date, time, url, notes: str(body.notes, MAX.notes), place: str(body.place, MAX.place), done: body.done ? 1 : 0 };
}
function cleanExtra(type, extra) {
  const out = {};
  const src = extra && typeof extra === 'object' ? extra : {};
  for (const k of TYPES[type].extra) {
    const v = str(src[k], MAX.extra);
    if (v) out[k] = v;
  }
  return JSON.stringify(out);
}
function listItems() {
  const items = db.prepare(
    `SELECT i.*, u.display_name AS author,
       (SELECT COUNT(*) FROM comments c WHERE c.item_id = i.id) AS comment_count
     FROM items i JOIN users u ON u.id = i.user_id ORDER BY i.created_at DESC, i.id DESC`).all();
  const reacts = db.prepare(
    `SELECT r.item_id, r.user_id, r.value, u.display_name AS name
     FROM reactions r JOIN users u ON u.id = r.user_id ORDER BY u.display_name`).all();
  const byItem = new Map();
  for (const r of reacts) {
    if (!byItem.has(r.item_id)) byItem.set(r.item_id, []);
    byItem.get(r.item_id).push({ user_id: r.user_id, name: r.name, value: r.value });
  }
  return items.map((i) => ({ ...i, extra: JSON.parse(i.extra), done: !!i.done, reactions: byItem.get(i.id) || [] }));
}
function getItemOr404(id) {
  const it = db.prepare('SELECT * FROM items WHERE id = ?').get(id);
  if (!it) throw new HttpError(404, 'Elemento non trovato');
  return it;
}
function assertCanEdit(user, ownerId) {
  if (!user.is_admin && user.id !== ownerId) throw new HttpError(403, 'Puoi modificare solo ciò che hai aggiunto tu');
}

// ---------- Utenti (admin) ----------
const USERNAME_RE = /^[a-z0-9._-]{2,32}$/i;
function adminCount() { return db.prepare('SELECT COUNT(*) n FROM users WHERE is_admin = 1').get().n; }
function bootstrapAdmin() {
  if (db.prepare('SELECT COUNT(*) n FROM users').get().n > 0) return;
  const pw = process.env.ADMIN_PASSWORD || generatePassword();
  db.prepare('INSERT INTO users (username, display_name, password_hash, is_admin) VALUES (?,?,?,1)')
    .run('admin', 'Admin', hashPassword(pw));
  console.log('\n==============================================');
  console.log(' Primo avvio: creato l\'utente amministratore');
  console.log('   utente:   admin');
  console.log(`   password: ${pw}`);
  console.log(' Accedi e cambiala da "Il mio account".');
  console.log('==============================================\n');
}

// ---------- Router API ----------
async function handleApi(req, res, url) {
  const method = req.method;
  const p = url.pathname;
  let m;

  if (method !== 'GET' && method !== 'HEAD') {
    // difesa CSRF: l'Origin, se presente, deve coincidere con l'host
    const origin = req.headers.origin;
    if (origin) {
      let ok = false;
      try { ok = new URL(origin).host === req.headers.host; } catch {}
      if (!ok) throw new HttpError(403, 'Origine non consentita');
    }
  }

  if (p === '/api/login' && method === 'POST') {
    const b = await readBody(req);
    const username = str(b.username, 64), password = typeof b.password === 'string' ? b.password.slice(0, 200) : '';
    const keyIp = 'ip:' + clientIp(req), keyUser = 'u:' + username.toLowerCase();
    const wait = Math.max(lockedFor(keyIp), lockedFor(keyUser));
    if (wait) throw new HttpError(429, `Troppi tentativi. Riprova tra ${wait} minuti.`);
    const u = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
    const ok = verifyPassword(password, u ? u.password_hash : DUMMY_HASH) && !!u;
    if (!ok) {
      noteFailure(keyIp); noteFailure(keyUser);
      throw new HttpError(401, 'Nome utente o password errati');
    }
    failures.delete(keyUser);
    const { token, exp } = createSession(u.id);
    setSessionCookie(res, token, exp);
    return send(res, 200, { user: { id: u.id, username: u.username, display_name: u.display_name, is_admin: !!u.is_admin } });
  }

  const user = currentUser(req);
  if (p === '/api/me' && method === 'GET') {
    if (!user) throw new HttpError(401, 'Non autenticato');
    return send(res, 200, { user });
  }
  if (!user) throw new HttpError(401, 'Non autenticato');

  if (p === '/api/logout' && method === 'POST') {
    const token = parseCookies(req).bauswi_sid;
    if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha(token));
    setSessionCookie(res, null);
    return send(res, 200, { ok: true });
  }

  if (p === '/api/me/password' && method === 'POST') {
    const b = await readBody(req);
    const cur = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(user.id);
    if (!verifyPassword(String(b.old_password || ''), cur.password_hash)) throw new HttpError(400, 'La password attuale non è corretta');
    const np = String(b.new_password || '');
    if (np.length < 8 || np.length > 200) throw new HttpError(400, 'La nuova password deve avere almeno 8 caratteri');
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(np), user.id);
    // chiude le altre sessioni
    const keep = sha(parseCookies(req).bauswi_sid);
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(user.id, keep);
    return send(res, 200, { ok: true });
  }

  if (p === '/api/items' && method === 'GET') {
    return send(res, 200, { items: listItems(), users: db.prepare('SELECT COUNT(*) n FROM users').get().n });
  }
  if (p === '/api/items' && method === 'POST') {
    const b = await readBody(req);
    const f = validateItem(b, false);
    const r = db.prepare(
      `INSERT INTO items (type, title, notes, date, time, place, url, extra, done, user_id)
       VALUES (?,?,?,?,?,?,?,?,?,?)`)
      .run(b.type, f.title, f.notes, f.date, f.time, f.place, f.url, cleanExtra(b.type, b.extra), f.done, user.id);
    return send(res, 201, { id: Number(r.lastInsertRowid) });
  }
  if ((m = p.match(/^\/api\/items\/(\d+)$/))) {
    const id = Number(m[1]);
    const it = getItemOr404(id);
    if (method === 'PUT') {
      assertCanEdit(user, it.user_id);
      const b = await readBody(req);
      const f = validateItem(b, true);
      db.prepare(
        `UPDATE items SET title=?, notes=?, date=?, time=?, place=?, url=?, extra=?, done=?, updated_at=datetime('now') WHERE id=?`)
        .run(f.title, f.notes, f.date, f.time, f.place, f.url, cleanExtra(it.type, b.extra), f.done, id);
      return send(res, 200, { ok: true });
    }
    if (method === 'DELETE') {
      assertCanEdit(user, it.user_id);
      db.prepare('DELETE FROM items WHERE id = ?').run(id);
      return send(res, 200, { ok: true });
    }
  }
  if ((m = p.match(/^\/api\/items\/(\d+)\/done$/)) && method === 'PUT') {
    // chiunque può segnare "provato / visto / visitato"
    const it = getItemOr404(Number(m[1]));
    const b = await readBody(req);
    db.prepare("UPDATE items SET done=?, updated_at=datetime('now') WHERE id=?").run(b.done ? 1 : 0, it.id);
    return send(res, 200, { ok: true });
  }
  if ((m = p.match(/^\/api\/items\/(\d+)\/reaction$/)) && method === 'PUT') {
    const it = getItemOr404(Number(m[1]));
    const b = await readBody(req);
    if (b.value === null || b.value === '') {
      db.prepare('DELETE FROM reactions WHERE item_id=? AND user_id=?').run(it.id, user.id);
    } else {
      if (!TYPES[it.type].reactions.includes(b.value)) throw new HttpError(400, 'Reazione non valida');
      db.prepare(
        `INSERT INTO reactions (item_id, user_id, value) VALUES (?,?,?)
         ON CONFLICT(item_id, user_id) DO UPDATE SET value = excluded.value`).run(it.id, user.id, b.value);
    }
    return send(res, 200, { ok: true });
  }
  if ((m = p.match(/^\/api\/items\/(\d+)\/comments$/))) {
    const it = getItemOr404(Number(m[1]));
    if (method === 'GET') {
      const rows = db.prepare(
        `SELECT c.id, c.body, c.created_at, c.user_id, u.display_name AS author
         FROM comments c JOIN users u ON u.id = c.user_id WHERE c.item_id = ? ORDER BY c.id`).all(it.id);
      return send(res, 200, { comments: rows });
    }
    if (method === 'POST') {
      const b = await readBody(req);
      const body = str(b.body, MAX.comment);
      if (!body) throw new HttpError(400, 'Scrivi qualcosa');
      db.prepare('INSERT INTO comments (item_id, user_id, body) VALUES (?,?,?)').run(it.id, user.id, body);
      return send(res, 201, { ok: true });
    }
  }
  if ((m = p.match(/^\/api\/comments\/(\d+)$/)) && method === 'DELETE') {
    const c = db.prepare('SELECT * FROM comments WHERE id = ?').get(Number(m[1]));
    if (!c) throw new HttpError(404, 'Commento non trovato');
    assertCanEdit(user, c.user_id);
    db.prepare('DELETE FROM comments WHERE id = ?').run(c.id);
    return send(res, 200, { ok: true });
  }

  // ----- Admin -----
  if (p.startsWith('/api/admin/')) {
    if (!user.is_admin) throw new HttpError(403, 'Solo per amministratori');
    if (p === '/api/admin/users' && method === 'GET') {
      const users = db.prepare('SELECT id, username, display_name, is_admin, created_at FROM users ORDER BY username').all();
      return send(res, 200, { users: users.map((u) => ({ ...u, is_admin: !!u.is_admin })) });
    }
    if (p === '/api/admin/users' && method === 'POST') {
      const b = await readBody(req);
      const username = str(b.username, 32);
      if (!USERNAME_RE.test(username)) throw new HttpError(400, 'Nome utente: 2-32 caratteri tra lettere, numeri, . _ -');
      if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) throw new HttpError(409, 'Nome utente già esistente');
      const display = str(b.display_name, 60) || username;
      const pw = generatePassword();
      db.prepare('INSERT INTO users (username, display_name, password_hash, is_admin) VALUES (?,?,?,?)')
        .run(username, display, hashPassword(pw), b.is_admin ? 1 : 0);
      return send(res, 201, { username, password: pw });
    }
    if ((m = p.match(/^\/api\/admin\/users\/(\d+)(\/reset)?$/))) {
      const id = Number(m[1]);
      const target = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
      if (!target) throw new HttpError(404, 'Utente non trovato');
      if (m[2] && method === 'POST') {
        const pw = generatePassword();
        db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(pw), id);
        db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
        return send(res, 200, { username: target.username, password: pw });
      }
      if (!m[2] && method === 'PATCH') {
        const b = await readBody(req);
        const display = b.display_name !== undefined ? str(b.display_name, 60) || target.display_name : target.display_name;
        const isAdmin = b.is_admin !== undefined ? (b.is_admin ? 1 : 0) : target.is_admin;
        if (target.is_admin && !isAdmin && adminCount() <= 1) throw new HttpError(400, 'Deve esistere almeno un amministratore');
        db.prepare('UPDATE users SET display_name = ?, is_admin = ? WHERE id = ?').run(display, isAdmin, id);
        return send(res, 200, { ok: true });
      }
      if (!m[2] && method === 'DELETE') {
        if (id === user.id) throw new HttpError(400, 'Non puoi eliminare te stesso');
        if (target.is_admin && adminCount() <= 1) throw new HttpError(400, 'Deve esistere almeno un amministratore');
        db.prepare('DELETE FROM users WHERE id = ?').run(id);
        return send(res, 200, { ok: true });
      }
    }
  }

  throw new HttpError(404, 'Non trovato');
}

// ---------- File statici ----------
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json',
};
function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/') rel = '/index.html';
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Non trovato');
  }
  const ext = path.extname(file);
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300',
  });
  fs.createReadStream(file).pipe(res);
}

const server = http.createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy',
    "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  try {
    const url = new URL(req.url, 'http://x');
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Metodo non consentito');
    return serveStatic(req, res, url);
  } catch (e) {
    if (e instanceof HttpError) return send(res, e.status, { error: e.message });
    console.error(e);
    return send(res, 500, { error: 'Errore interno' });
  }
});

bootstrapAdmin();
server.listen(PORT, () => console.log(`Bauswi in ascolto su http://0.0.0.0:${PORT}`));
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { server.close(); db.close(); process.exit(0); });
