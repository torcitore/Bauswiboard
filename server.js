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
const CHAT_MAX = 1000; // messaggi conservati: oltre, i più vecchi vengono eliminati
const chatHits = new Map(); // anti-flood: utente -> orari ultimi messaggi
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
CREATE TABLE IF NOT EXISTS push_subs (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS push_prefs (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  new_item INTEGER NOT NULL DEFAULT 1,
  reminders INTEGER NOT NULL DEFAULT 1,
  comments INTEGER NOT NULL DEFAULT 1,
  digest INTEGER NOT NULL DEFAULT 1,
  chat INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS reminders_sent (
  item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  PRIMARY KEY (item_id, user_id, kind)
);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS fund_excluded ( -- raccolte fondi: chi è escluso non le vede
  item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (item_id, user_id)
);
CREATE TABLE IF NOT EXISTS fund_paid ( -- chi ha già versato la quota
  item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (item_id, user_id)
);
CREATE TABLE IF NOT EXISTS poll_options ( -- sondaggi: le risposte possibili
  id INTEGER PRIMARY KEY,
  item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  pos INTEGER NOT NULL DEFAULT 0,
  date TEXT NOT NULL DEFAULT '', -- solo nei sondaggi sulla data di un evento da organizzare
  time TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS poll_options_item ON poll_options(item_id);
CREATE TABLE IF NOT EXISTS poll_votes (
  option_id INTEGER NOT NULL REFERENCES poll_options(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (option_id, user_id)
);
CREATE TABLE IF NOT EXISTS proposal_ai ( -- parere automatico di Claude su una proposta e stato dell'eventuale implementazione (solo admin)
  item_id INTEGER PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE,
  state TEXT NOT NULL DEFAULT 'pending', -- pending reviewing reviewed approved implementing implemented failed declined | release_requested releasing released release_failed | rollback_requested rolling_back rolled_back
  effort TEXT NOT NULL DEFAULT '',
  parere TEXT NOT NULL DEFAULT '',
  admin_note TEXT NOT NULL DEFAULT '',
  branch TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS item_images ( -- disegni e immagini allegati alle proposte (solo PNG, JPEG, WebP)
  id INTEGER PRIMARY KEY,
  item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  mime TEXT NOT NULL,
  data BLOB NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS item_images_item ON item_images(item_id);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  item_id INTEGER REFERENCES items(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);

// ---------- Tipi di contenuto ----------
const KINDS = ['Cinema', 'Pranzo', 'Cena', 'Aperitivo', 'Brunch / colazione', 'Festa', 'Gita', 'Sport', 'Altro']; // tipi di evento
const TYPES = {
  evento: { extra: ['kind', 'da_org'], reactions: ['going', 'maybe', 'no'], push: '🎉 Nuovo evento' }, // da_org: da organizzare, ancora senza data
  sondaggio: { extra: ['multi'], reactions: [], push: '📊 Nuovo sondaggio' }, // extra.event_id (messo solo dal server): sondaggio sulla data di un evento
  colletta: { extra: ['quota', 'event_id'], reactions: [], push: '💰 Nuova raccolta fondi' },
  ristorante: { extra: ['cucina'], reactions: ['like'], push: '🍕 Nuovo ristorante' },
  posto: { extra: [], reactions: ['like'], push: '📍 Nuovo posto' },
  ricetta: { extra: ['ingredienti', 'procedimento'], reactions: ['like'], push: '🥘 Nuova ricetta' },
  film_serie: { extra: ['tipo', 'piattaforma'], reactions: ['like'], push: '🎬 Nuovo consiglio film / serie' },
  altro: { extra: [], reactions: ['like'], push: '💡 Nuova idea' },
  proposta: { extra: ['stato'], reactions: ['like'], push: '🚀 Nuova proposta per Bauswi' }, // idee per l'app: solo gli admin ne cambiano lo stato
};
// Migrazione: pranzi/cene e film "al cinema" con data diventano eventi con un tipo; i film restano consigli senza data.
function migrate() {
  db.exec('BEGIN');
  try {
    const cols = db.prepare('PRAGMA table_info(poll_options)').all().map((c) => c.name);
    for (const c of ['date', 'time']) if (!cols.includes(c)) db.exec(`ALTER TABLE poll_options ADD COLUMN ${c} TEXT NOT NULL DEFAULT ''`);
    // rilascio dal web: ultimo commit controllato, esito dei controlli, commit prima/dopo il rilascio
    const pcols = db.prepare('PRAGMA table_info(proposal_ai)').all().map((c) => c.name);
    for (const [c, def] of [['head', "TEXT NOT NULL DEFAULT ''"], ['files', "TEXT NOT NULL DEFAULT '[]'"], ['safe', 'INTEGER NOT NULL DEFAULT 0'],
      ['check_note', "TEXT NOT NULL DEFAULT ''"], ['prev_commit', "TEXT NOT NULL DEFAULT ''"], ['rel_commit', "TEXT NOT NULL DEFAULT ''"],
      ['release_note', "TEXT NOT NULL DEFAULT ''"], ['released_by', "TEXT NOT NULL DEFAULT ''"], ['released_at', 'INTEGER NOT NULL DEFAULT 0']]) {
      if (!pcols.includes(c)) db.exec(`ALTER TABLE proposal_ai ADD COLUMN ${c} ${def}`);
    }
    const upd = db.prepare("UPDATE items SET type = 'evento', extra = ? WHERE id = ?");
    const momento = { Pranzo: 'Pranzo', Cena: 'Cena', Aperitivo: 'Aperitivo', Colazione: 'Brunch / colazione', Brunch: 'Brunch / colazione' };
    for (const it of db.prepare("SELECT id, extra FROM items WHERE type = 'pranzo_cena'").all()) {
      let ex = {}; try { ex = JSON.parse(it.extra); } catch {}
      upd.run(JSON.stringify({ kind: momento[ex.momento] || 'Altro' }), it.id);
    }
    for (const it of db.prepare("SELECT id, extra, notes FROM items WHERE type = 'film_serie' AND date != ''").all()) {
      let ex = {}; try { ex = JSON.parse(it.extra); } catch {}
      const kind = /cinema/i.test(ex.piattaforma || '') ? 'Cinema' : 'Altro';
      upd.run(JSON.stringify({ kind }), it.id);
      if (ex.piattaforma && kind !== 'Cinema') db.prepare('UPDATE items SET notes = ? WHERE id = ?').run((it.notes ? it.notes + '\n' : '') + '📺 ' + ex.piattaforma, it.id);
      db.prepare("DELETE FROM reactions WHERE item_id = ? AND value = 'like'").run(it.id);
    }
    db.exec(`DELETE FROM reactions WHERE value != 'like' AND item_id IN (SELECT id FROM items WHERE type = 'film_serie');
             UPDATE items SET date = '', time = '', place = '' WHERE type = 'film_serie'`);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}
migrate();
const PROPOSAL_STATES = ['In valutazione', 'Pianificata', 'Scartata'];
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
    const f = (req.headers['x-forwarded-for'] || '').split(',')[0].trim();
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
// Immagini allegate alle proposte: si accettano solo file che sono davvero PNG, JPEG o WebP (si guarda il contenuto, non il nome)
const MAX_IMAGES = 4, MAX_IMAGE_BYTES = 4 * 1024 * 1024;
function readRaw(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new HttpError(413, 'Immagine troppo grande (massimo 4 MB)')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
function sniffImage(b) {
  if (b.length > 12 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.length > 12 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}
function sendImage(res, row) {
  res.writeHead(200, {
    'Content-Type': row.mime, 'Content-Length': row.data.length, 'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; sandbox", 'Cache-Control': 'private, max-age=31536000, immutable', // il contenuto di un id non cambia mai
  });
  res.end(row.data);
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
    const v = str(typeof src[k] === 'number' ? String(src[k]) : src[k], MAX.extra);
    if (v) out[k] = v;
  }
  if (type === 'evento' && !KINDS.includes(out.kind)) out.kind = 'Altro';
  if (type === 'evento' && out.da_org !== '1') delete out.da_org;
  if (type === 'sondaggio' && out.multi !== '1') delete out.multi;
  if (type === 'proposta' && !PROPOSAL_STATES.includes(out.stato)) delete out.stato;
  if (type === 'colletta') {
    const q = Math.round(Number(String(out.quota || '').replace(',', '.')) * 100) / 100;
    if (!(q > 0 && q <= 100000)) throw new HttpError(400, 'Indica la quota a testa (in euro)');
    out.quota = String(q);
    const ev = Number(out.event_id);
    if (Number.isInteger(ev) && db.prepare("SELECT 1 FROM items WHERE id = ? AND type = 'evento'").get(ev)) out.event_id = String(ev);
    else delete out.event_id;
  }
  return JSON.stringify(out);
}
// film e serie sono consigli senza data; le raccolte fondi hanno solo una scadenza
function typeRules(type, f) {
  if (type === 'film_serie') { f.date = ''; f.time = ''; f.place = ''; }
  if (type === 'colletta') { f.time = ''; f.place = ''; }
  if (type === 'sondaggio') {
    f.place = '';
    if (f.date && !f.time) throw new HttpError(400, 'Indica anche l\'ora di chiusura');
  }
  return f;
}
// ----- Sondaggi -----
// chiuso se l'ha chiuso chi l'ha creato o se è passata la scadenza (i vecchi sondaggi senza ora: fine giornata)
const pollDeadline = (it) => new Date(`${it.date}T${it.time || '23:59'}:${it.time ? '00' : '59'}`).getTime();
function pollClosed(it) {
  if (it.done) return true;
  return !!it.date && Date.now() > pollDeadline(it);
}
function parseOptions(raw) {
  if (!Array.isArray(raw)) throw new HttpError(400, 'Servono almeno due risposte');
  const out = [], seen = new Set();
  for (const o of raw) {
    const text = str(typeof o === 'string' ? o : o?.text, 100);
    if (!text) continue;
    if (seen.has(text.toLowerCase())) throw new HttpError(400, 'Due risposte sono uguali');
    seen.add(text.toLowerCase());
    out.push({ id: Number.isInteger(o?.id) ? o.id : null, text });
  }
  if (out.length < 2) throw new HttpError(400, 'Servono almeno due risposte');
  if (out.length > 10) throw new HttpError(400, 'Al massimo 10 risposte');
  return out;
}
// risposte di un sondaggio sulla data: giorno (obbligatorio) e ora (facoltativa)
function parseDateOptions(raw) {
  const out = [], seen = new Set();
  for (const o of Array.isArray(raw) ? raw : []) {
    const date = str(o?.date, 10), time = str(o?.time, 5);
    if (!date && !time) continue;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new HttpError(400, 'Indica il giorno di ogni proposta');
    if (time && !/^\d{2}:\d{2}$/.test(time)) throw new HttpError(400, 'Ora non valida');
    if (seen.has(date + time)) throw new HttpError(400, 'Due date sono uguali');
    seen.add(date + time);
    out.push({ id: Number.isInteger(o.id) ? o.id : null, date, time, text: prettyDate(date) + (time ? ' · ' + time : '') });
  }
  if (out.length < 2) throw new HttpError(400, 'Servono almeno due date');
  if (out.length > 10) throw new HttpError(400, 'Al massimo 10 date');
  return out;
}
function writeOptions(itemId, opts) {
  const cur = new Set(db.prepare('SELECT id FROM poll_options WHERE item_id = ?').all(itemId).map((o) => o.id));
  const keep = new Set();
  opts.forEach((o, i) => {
    const vals = [o.text, i, o.date || '', o.time || ''];
    if (o.id && cur.has(o.id) && !keep.has(o.id)) { db.prepare('UPDATE poll_options SET text = ?, pos = ?, date = ?, time = ? WHERE id = ?').run(...vals, o.id); keep.add(o.id); }
    else db.prepare('INSERT INTO poll_options (text, pos, date, time, item_id) VALUES (?,?,?,?,?)').run(...vals, itemId);
  });
  for (const id of cur) if (!keep.has(id)) db.prepare('DELETE FROM poll_options WHERE id = ?').run(id); // i voti di una risposta tolta spariscono con lei
}
// ----- Eventi da organizzare e sondaggi collegati sulla data -----
const toPlan = (it) => !!it && it.type === 'evento' && JSON.parse(it.extra).da_org === '1';
const datePolls = (eventId) => db.prepare("SELECT * FROM items WHERE type = 'sondaggio' AND json_extract(extra, '$.event_id') = ?").all(String(eventId));
const closeDatePolls = (eventId) => { for (const p of datePolls(eventId)) db.prepare('UPDATE items SET done = 1 WHERE id = ?').run(p.id); };
// ----- Raccolte fondi: chi è escluso non le vede -----
function canSee(it, userId) {
  if (it.type !== 'colletta' || it.user_id === userId) return true;
  return !db.prepare('SELECT 1 FROM fund_excluded WHERE item_id = ? AND user_id = ?').get(it.id, userId);
}
function setExcluded(itemId, ownerId, ids) {
  const valid = new Set(db.prepare('SELECT id FROM users').all().map((u) => u.id));
  const list = [...new Set((Array.isArray(ids) ? ids : []).filter((x) => Number.isInteger(x) && valid.has(x) && x !== ownerId))];
  db.prepare('DELETE FROM fund_excluded WHERE item_id = ?').run(itemId);
  const ins = db.prepare('INSERT INTO fund_excluded (item_id, user_id) VALUES (?,?)');
  for (const uid of list) ins.run(itemId, uid);
  db.prepare('DELETE FROM fund_paid WHERE item_id = ? AND user_id IN (SELECT user_id FROM fund_excluded WHERE item_id = ?)').run(itemId, itemId);
}
// chi deve versare: tutti tranne chi organizza e gli esclusi
function fundPayers(it) {
  return db.prepare(
    `SELECT u.id FROM users u WHERE u.id != ? AND u.id NOT IN (SELECT user_id FROM fund_excluded WHERE item_id = ?)`)
    .all(it.user_id, it.id).map((r) => r.id);
}
function listItems(user) {
  const all = db.prepare(
    `SELECT i.*, u.display_name AS author,
       (SELECT COUNT(*) FROM comments c WHERE c.item_id = i.id) AS comment_count
     FROM items i JOIN users u ON u.id = i.user_id ORDER BY i.created_at DESC, i.id DESC`).all();
  const users = db.prepare('SELECT id, display_name FROM users ORDER BY display_name COLLATE NOCASE').all();
  const excl = new Map(), paid = new Map();
  for (const r of db.prepare('SELECT item_id, user_id FROM fund_excluded').all()) (excl.get(r.item_id) || excl.set(r.item_id, new Set()).get(r.item_id)).add(r.user_id);
  for (const r of db.prepare('SELECT item_id, user_id FROM fund_paid').all()) (paid.get(r.item_id) || paid.set(r.item_id, new Set()).get(r.item_id)).add(r.user_id);
  const opts = new Map(), votesBy = new Map();
  for (const o of db.prepare('SELECT id, item_id, text, date, time FROM poll_options ORDER BY item_id, pos, id').all()) (opts.get(o.item_id) || opts.set(o.item_id, []).get(o.item_id)).push(o);
  for (const v of db.prepare('SELECT v.option_id, v.user_id, u.display_name AS name FROM poll_votes v JOIN users u ON u.id = v.user_id ORDER BY u.display_name COLLATE NOCASE').all()) {
    (votesBy.get(v.option_id) || votesBy.set(v.option_id, []).get(v.option_id)).push({ user_id: v.user_id, name: v.name });
  }
  const imgs = new Map();
  for (const r of db.prepare('SELECT id, item_id FROM item_images ORDER BY id').all()) (imgs.get(r.item_id) || imgs.set(r.item_id, []).get(r.item_id)).push(r.id);
  const reviews = user.is_admin ? new Map(db.prepare('SELECT * FROM proposal_ai').all().map((r) => [r.item_id, r])) : null;
  // tra i rilasci fatti dal web: quello più recente (l'unico che si può annullare)
  const lastRelease = new Map();
  if (reviews) { const rel = [...reviews.values()].filter((r) => r.state === 'released').sort((x, y) => y.released_at - x.released_at)[0]; if (rel) lastRelease.set(rel.item_id, rel.released_at); }
  const items = all.filter((i) => i.type !== 'colletta' || i.user_id === user.id || !excl.get(i.id)?.has(user.id));
  const reacts = db.prepare(
    `SELECT r.item_id, r.user_id, r.value, u.display_name AS name
     FROM reactions r JOIN users u ON u.id = r.user_id ORDER BY u.display_name`).all();
  const byItem = new Map();
  for (const r of reacts) {
    if (!byItem.has(r.item_id)) byItem.set(r.item_id, []);
    byItem.get(r.item_id).push({ user_id: r.user_id, name: r.name, value: r.value });
  }
  return items.map((i) => {
    const o = { ...i, extra: JSON.parse(i.extra), done: !!i.done, reactions: byItem.get(i.id) || [] };
    if (i.type === 'colletta') {
      const ex = excl.get(i.id) || new Set(), pd = paid.get(i.id) || new Set();
      o.fund = { payers: users.filter((u) => u.id !== i.user_id && !ex.has(u.id)).map((u) => ({ user_id: u.id, name: u.display_name, paid: pd.has(u.id) })) };
      // la lista degli esclusi la vede solo chi può modificare
      if (user.is_admin || user.id === i.user_id) o.fund.excluded = users.filter((u) => ex.has(u.id)).map((u) => ({ user_id: u.id, name: u.display_name }));
    }
    if (i.type === 'proposta') o.images = imgs.get(i.id) || [];
    if (i.type === 'proposta' && reviews) { // il parere lo vedono solo gli admin
      const r = reviews.get(i.id);
      o.review = r ? {
        state: r.state, effort: r.effort, parere: r.parere, note: r.admin_note, branch: r.branch, summary: r.summary,
        safe: !!r.safe, check: r.check_note, files: JSON.parse(r.files || '[]'), release_note: r.release_note, released_by: r.released_by,
        // si può tornare indietro solo dall'ultimo rilascio
        can_rollback: r.state === 'released' && lastRelease.get(r.item_id) === r.released_at,
      } : { state: 'pending' };
    }
    if (i.type === 'sondaggio') {
      o.poll = { closed: pollClosed(i), multi: o.extra.multi === '1', options: (opts.get(i.id) || []).map((p) => ({ id: p.id, text: p.text, date: p.date, time: p.time, votes: votesBy.get(p.id) || [] })) };
    }
    return o;
  });
}
// ----- Proposte: parere e implementazione automatici -----
const adminIds = (exceptId = 0) => db.prepare('SELECT id FROM users WHERE is_admin = 1 AND id != ?').all(exceptId).map((u) => u.id);
const REVIEW_COLS = ['state', 'effort', 'parere', 'admin_note', 'branch', 'summary', 'head', 'files', 'safe', 'check_note', 'prev_commit', 'rel_commit', 'release_note', 'released_by', 'released_at'];
function setReview(itemId, f) {
  const cur = db.prepare('SELECT * FROM proposal_ai WHERE item_id = ?').get(itemId) || { state: 'pending', effort: '', parere: '', admin_note: '', branch: '', summary: '', head: '', files: '[]', safe: 0, check_note: '', prev_commit: '', rel_commit: '', release_note: '', released_by: '', released_at: 0 };
  const n = { ...cur, ...f };
  db.prepare(
    `INSERT INTO proposal_ai (item_id, ${REVIEW_COLS.join(', ')}, updated_at) VALUES (?, ${REVIEW_COLS.map(() => '?').join(', ')}, ?)
     ON CONFLICT(item_id) DO UPDATE SET ${[...REVIEW_COLS, 'updated_at'].map((c) => `${c}=excluded.${c}`).join(', ')}`)
    .run(itemId, ...REVIEW_COLS.map((c) => n[c]), Date.now());
}
function getItemOr404(id, user) {
  const it = db.prepare('SELECT * FROM items WHERE id = ?').get(id);
  if (!it || !canSee(it, user.id)) throw new HttpError(404, 'Elemento non trovato');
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

// ---------- Notifiche push (Web Push + VAPID, senza librerie) ----------
const PUSH_HOSTS = ['googleapis.com', 'mozilla.com', 'apple.com', 'windows.com']; // push service dei browser
const PUSH_SUBJECT = process.env.PUSH_SUBJECT || 'https://nicchibau.ddns.net:9443';
const PUSH_DRY_RUN = process.env.PUSH_DRY_RUN === '1'; // solo per prove: stampa invece di inviare
const PREF_DEFAULTS = { new_item: 1, reminders: 1, comments: 1, digest: 1, chat: 1 };
const PREFS = Object.keys(PREF_DEFAULTS);
function getPrefs(userId) {
  const row = db.prepare(`SELECT ${PREFS.join(', ')} FROM push_prefs WHERE user_id = ?`).get(userId) || PREF_DEFAULTS;
  return Object.fromEntries(PREFS.map((k) => [k, !!row[k]]));
}

const vapidFile = path.join(DATA_DIR, 'vapid.json');
let vapid;
if (fs.existsSync(vapidFile)) {
  vapid = JSON.parse(fs.readFileSync(vapidFile, 'utf8'));
} else {
  const kp = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = kp.publicKey.export({ format: 'jwk' });
  vapid = {
    publicKey: Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]).toString('base64url'),
    privateJwk: kp.privateKey.export({ format: 'jwk' }),
  };
  fs.writeFileSync(vapidFile, JSON.stringify(vapid), { mode: 0o600 });
}
const vapidKey = crypto.createPrivateKey({ key: vapid.privateJwk, format: 'jwk' });

function validEndpoint(e) {
  try {
    const u = new URL(e);
    return u.protocol === 'https:' && e.length < 1000 && PUSH_HOSTS.some((h) => u.hostname === h || u.hostname.endsWith('.' + h));
  } catch { return false; }
}
function vapidAuth(endpoint) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const unsigned = b64({ typ: 'JWT', alg: 'ES256' }) + '.' +
    b64({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: PUSH_SUBJECT });
  const sig = crypto.sign('sha256', Buffer.from(unsigned), { key: vapidKey, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  return `vapid t=${unsigned}.${sig}, k=${vapid.publicKey}`;
}
// Cifratura del messaggio: RFC 8291 (aes128gcm)
function encryptPayload(sub, payload) {
  const ua = Buffer.from(sub.p256dh, 'base64url');
  const auth = Buffer.from(sub.auth, 'base64url');
  const ecdh = crypto.createECDH('prime256v1');
  const asPub = ecdh.generateKeys();
  const secret = ecdh.computeSecret(ua);
  const salt = crypto.randomBytes(16);
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), ua, asPub]);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', secret, auth, keyInfo, 32));
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, 'Content-Encoding: aes128gcm\0', 16));
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, 'Content-Encoding: nonce\0', 12));
  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const enc = Buffer.concat([cipher.update(Buffer.concat([payload, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const head = Buffer.alloc(21);
  salt.copy(head, 0); head.writeUInt32BE(4096, 16); head[20] = asPub.length;
  return Buffer.concat([head, asPub, enc]);
}
async function sendPush(sub, payload) {
  if (PUSH_DRY_RUN) { console.log('[push dry-run] user', sub.user_id, JSON.stringify(payload)); return; }
  const res = await fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream',
      TTL: '86400', Urgency: 'normal', Authorization: vapidAuth(sub.endpoint),
    },
    body: encryptPayload(sub, Buffer.from(JSON.stringify(payload))),
    signal: AbortSignal.timeout(10000),
  });
  if (res.status === 404 || res.status === 410) db.prepare('DELETE FROM push_subs WHERE id = ?').run(sub.id);
  else if (!res.ok) console.warn('push: risposta', res.status, 'da', new URL(sub.endpoint).hostname);
}
// Manda a una lista di utenti, rispettando le loro preferenze.
function notify(userIds, pref, payload) {
  const ids = [...new Set(userIds)];
  if (!ids.length || !PREFS.includes(pref)) return;
  const subs = db.prepare(
    `SELECT s.* FROM push_subs s LEFT JOIN push_prefs p ON p.user_id = s.user_id
     WHERE s.user_id IN (${ids.map(() => '?').join(',')}) AND COALESCE(p.${pref}, ${PREF_DEFAULTS[pref]}) = 1`).all(...ids);
  Promise.allSettled(subs.map((s) => sendPush(s, payload))).then((rs) => {
    for (const r of rs) if (r.status === 'rejected') console.warn('push: errore', r.reason?.message || r.reason);
  });
}
const localISO = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const prettyDate = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric', month: 'short' }); };
const clip = (t, n) => (t.length > n ? t.slice(0, n - 1) + '…' : t);

// Promemoria: il giorno prima (24 h; 6 h se non c'è l'ora) e 2 ore prima, a chi ha detto "ci sono"/"forse" e a chi l'ha organizzato.
function runReminders() {
  const now = Date.now();
  const items = db.prepare(
    "SELECT * FROM items WHERE date != '' AND type = 'evento' AND date >= ?").all(localISO(new Date(now - 864e5)));
  for (const it of items) {
    const start = new Date(`${it.date}T${it.time || '00:00'}:00`).getTime();
    if (!(start > now)) continue;
    const kinds = [];
    if (it.time && now >= start - 2 * 36e5) kinds.push('h2');
    if (now >= start - (it.time ? 24 : 6) * 36e5) kinds.push('d1');
    if (!kinds.length) continue;
    const kind = kinds[0];
    const people = new Map(); // user_id -> reazione
    for (const r of db.prepare('SELECT user_id, value FROM reactions WHERE item_id = ?').all(it.id)) people.set(r.user_id, r.value);
    if (!people.has(it.user_id)) people.set(it.user_id, 'going');
    const sent = db.prepare('SELECT user_id FROM reminders_sent WHERE item_id = ? AND kind = ?').all(it.id, kind).map((r) => r.user_id);
    const todayIso = localISO(new Date(now)), tomorrowIso = localISO(new Date(now + 864e5));
    const when = it.date === todayIso ? 'Oggi' : it.date === tomorrowIso ? 'Domani' : prettyDate(it.date);
    const where = it.place ? ` · ${it.place}` : '';
    const payload = kind === 'h2'
      ? { title: `⏰ Tra poco: ${clip(it.title, 60)}`, body: `Alle ${it.time}${where}`, url: `/#/${it.type}/${it.id}`, tag: `rem-${it.id}` }
      : { title: `📅 ${when}${it.time ? ' alle ' + it.time : ''}`, body: `${clip(it.title, 80)}${where}`, url: `/#/${it.type}/${it.id}`, tag: `rem-${it.id}` };
    const targets = [...people]
      .filter(([uid, v]) => (v === 'going' || v === 'maybe' || (uid === it.user_id && v !== 'no')) && !sent.includes(uid))
      .map(([uid]) => uid);
    if (!targets.length) continue;
    notify(targets, 'reminders', payload);
    const mark = db.prepare('INSERT OR IGNORE INTO reminders_sent (item_id, user_id, kind) VALUES (?,?,?)');
    for (const uid of targets) for (const k of kinds) mark.run(it.id, uid, k);
  }
}
// ----- Raccolte fondi: promemoria a chi non ha ancora versato la quota -----
const euro = (n) => Number(n).toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
function unpaidPayers(it) {
  const paid = new Set(db.prepare('SELECT user_id FROM fund_paid WHERE item_id = ?').all(it.id).map((r) => r.user_id));
  return fundPayers(it).filter((uid) => !paid.has(uid));
}
// quanti tra questi utenti hanno davvero le notifiche attive (per dirlo a chi sollecita)
function reachable(ids, pref) {
  if (!ids.length) return 0;
  return db.prepare(
    `SELECT COUNT(DISTINCT s.user_id) n FROM push_subs s LEFT JOIN push_prefs p ON p.user_id = s.user_id
     WHERE s.user_id IN (${ids.map(() => '?').join(',')}) AND COALESCE(p.${pref}, ${PREF_DEFAULTS[pref]}) = 1`).get(...ids).n;
}
// Con scadenza: 2 giorni prima, il giorno prima, il giorno stesso e il giorno dopo. Senza scadenza: dopo 3 giorni e poi ogni settimana (max 8).
// Solo di giorno (9-21) e solo finché la raccolta è aperta.
function runFundReminders() {
  const now = new Date();
  if (now.getHours() < 9 || now.getHours() >= 21) return;
  const today = new Date(localISO(now) + 'T00:00:00');
  const funds = db.prepare("SELECT * FROM items WHERE type = 'colletta' AND done = 0").all();
  for (const it of funds) {
    let kind = null, title;
    if (it.date) {
      const days = Math.round((new Date(it.date + 'T00:00:00') - today) / 864e5);
      kind = { 2: 'f-d2', 1: 'f-d1', 0: 'f-d0', [-1]: 'f-late' }[days] || null;
      title = { 2: 'Scade tra 2 giorni', 1: 'Scade domani', 0: 'Scade oggi', [-1]: 'Scaduta ieri' }[days];
    } else {
      const n = Math.floor(((now - new Date(it.created_at.replace(' ', 'T') + 'Z')) / 864e5 - 3) / 7);
      if (n >= 0 && n < 8) { kind = 'f-w' + n; title = 'Ricordati di versare la quota'; }
    }
    if (!kind) continue;
    const sent = new Set(db.prepare('SELECT user_id FROM reminders_sent WHERE item_id = ? AND kind = ?').all(it.id, kind).map((r) => r.user_id));
    const targets = unpaidPayers(it).filter((uid) => !sent.has(uid));
    if (!targets.length) continue;
    const q = euro(JSON.parse(it.extra).quota);
    notify(targets, 'reminders', {
      title: `💰 ${title}`, body: `${clip(it.title, 70)} · ${q} a testa`, url: `/#/colletta/${it.id}`, tag: `fund-${it.id}`,
    });
    const mark = db.prepare('INSERT OR IGNORE INTO reminders_sent (item_id, user_id, kind) VALUES (?,?,?)');
    for (const uid of targets) mark.run(it.id, uid, kind);
  }
}
// ----- Sondaggi: promemoria a chi non ha ancora votato -----
// Nelle 24 ore prima della chiusura, solo di giorno (9-21). Niente per i sondaggi che durano meno di un giorno,
// e mai nelle prime 6 ore dalla creazione (arriverebbe insieme all'avviso del nuovo sondaggio).
function runPollReminders() {
  const now = new Date();
  if (now.getHours() < 9 || now.getHours() >= 21) return;
  const polls = db.prepare("SELECT * FROM items WHERE type = 'sondaggio' AND done = 0 AND date != ''").all();
  for (const it of polls) {
    const end = pollDeadline(it), created = new Date(it.created_at.replace(' ', 'T') + 'Z').getTime();
    if (!(end > now && end - now <= 24 * 36e5)) continue;
    if (end - created < 24 * 36e5 || now - created < 6 * 36e5) continue;
    const targets = db.prepare(
      `SELECT id FROM users WHERE id NOT IN (SELECT v.user_id FROM poll_votes v JOIN poll_options o ON o.id = v.option_id WHERE o.item_id = ?)
         AND id NOT IN (SELECT user_id FROM reminders_sent WHERE item_id = ? AND kind = 'p-d1')`).all(it.id, it.id).map((u) => u.id);
    if (!targets.length) continue;
    const when = it.date === localISO(now) ? 'oggi' : 'domani';
    notify(targets, 'reminders', {
      title: '📊 Non hai ancora votato', body: `${clip(it.title, 70)} · chiude ${when}${it.time ? ' alle ' + it.time : ''}`,
      url: `/#/sondaggio/${it.id}`, tag: `poll-${it.id}`,
    });
    const mark = db.prepare("INSERT OR IGNORE INTO reminders_sent (item_id, user_id, kind) VALUES (?,?,'p-d1')");
    for (const uid of targets) mark.run(it.id, uid);
  }
}
// Riepilogo: la domenica dalle 18, gli appuntamenti dei prossimi 7 giorni.
function runDigest() {
  const now = new Date();
  if (now.getDay() !== 0 || now.getHours() < 18) return;
  const key = localISO(now);
  const last = db.prepare("SELECT value FROM meta WHERE key = 'digest_sent'").get();
  if (last && last.value === key) return;
  db.prepare("INSERT INTO meta (key, value) VALUES ('digest_sent', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key);
  const from = localISO(new Date(now.getTime() + 864e5)), to = localISO(new Date(now.getTime() + 7 * 864e5));
  const items = db.prepare(
    "SELECT * FROM items WHERE type = 'evento' AND date >= ? AND date <= ? ORDER BY date, time").all(from, to);
  if (!items.length) return;
  const lines = items.slice(0, 4).map((i) => `${prettyDate(i.date)}${i.time ? ' ' + i.time : ''}: ${clip(i.title, 40)}`);
  if (items.length > 4) lines.push(`…e altri ${items.length - 4}`);
  notify(db.prepare('SELECT id FROM users').all().map((u) => u.id), 'digest',
    { title: '🗓 Questa settimana', body: lines.join('\n'), url: '/#/home', tag: 'digest' });
}
function runScheduled() {
  try { runReminders(); runFundReminders(); runPollReminders(); runDigest(); } catch (e) { console.error('scheduler:', e); }
}

// ---------- Accesso riservato per lo script che legge le proposte (cron sul Raspberry) ----------
// Solo da localhost e con una chiave segreta (BOT_TOKEN); da fuori (Caddy aggiunge X-Forwarded-For) risponde come se non esistesse.
const BOT_TOKEN = process.env.BOT_TOKEN || '';
async function handleBot(req, res, p, method) {
  let m;
  const tok = String(req.headers['x-bot-token'] || '');
  const ok = BOT_TOKEN.length >= 32 && !req.headers['x-forwarded-for'] && tok.length === BOT_TOKEN.length &&
    crypto.timingSafeEqual(Buffer.from(tok), Buffer.from(BOT_TOKEN));
  if (!ok) throw new HttpError(404, 'Non trovato');
  const push = (title, body) => notify(adminIds(), 'new_item', { title, body, url: `/#/proposta/${id}`, tag: 'proposal-ai' });
  if (p === '/api/bot/queue' && method === 'GET') {
    const now = Date.now();
    // lavori rimasti a metà (riavvio, errore): si rimettono in coda o si segnano falliti
    db.prepare("UPDATE proposal_ai SET state = 'pending', updated_at = ? WHERE state = 'reviewing' AND updated_at < ?").run(now, now - 30 * 60e3);
    db.prepare("UPDATE proposal_ai SET state = 'failed', summary = 'Interrotta: tempo scaduto', updated_at = ? WHERE state = 'implementing' AND updated_at < ?").run(now, now - 2 * 36e5);
    db.prepare("UPDATE proposal_ai SET state = 'release_failed', release_note = 'Interrotto: tempo scaduto. Controlla a mano com’è il sito.', updated_at = ? WHERE state = 'releasing' AND updated_at < ?").run(now, now - 30 * 60e3);
    db.prepare("UPDATE proposal_ai SET state = 'released', release_note = 'Il ripristino si è interrotto: controlla a mano com’è il sito.', updated_at = ? WHERE state = 'rolling_back' AND updated_at < ?").run(now, now - 30 * 60e3);
    const jobs = (state) => db.prepare(`SELECT i.id, i.title, r.branch, r.head, r.prev_commit AS prev, r.rel_commit AS rel
      FROM items i JOIN proposal_ai r ON r.item_id = i.id WHERE i.type = 'proposta' AND r.state = ? ORDER BY i.id`).all(state);
    const base = `SELECT i.id, i.title, i.notes, u.display_name AS author, r.parere, r.admin_note AS note
      FROM items i JOIN users u ON u.id = i.user_id LEFT JOIN proposal_ai r ON r.item_id = i.id
      WHERE i.type = 'proposta' AND i.done = 0 AND i.extra NOT LIKE '%Scartata%'`;
    const withImages = (rows) => rows.map((r) => ({ ...r, images: db.prepare('SELECT id FROM item_images WHERE item_id = ? ORDER BY id').all(r.id).map((x) => x.id) }));
    return send(res, 200, {
      // si aspettano 90 secondi dalla creazione: le immagini si caricano subito dopo il testo
      review: withImages(db.prepare(`${base} AND COALESCE(r.state, 'pending') = 'pending' AND i.created_at <= datetime('now', '-90 seconds') ORDER BY i.id`).all()),
      implement: withImages(db.prepare(`${base} AND r.state = 'approved' ORDER BY i.id`).all()),
      release: jobs('release_requested'),
      rollback: jobs('rollback_requested'),
    });
  }
  if ((m = p.match(/^\/api\/bot\/image\/(\d+)$/)) && method === 'GET') {
    const row = db.prepare('SELECT * FROM item_images WHERE id = ?').get(Number(m[1]));
    if (!row) throw new HttpError(404, 'Non trovata');
    return sendImage(res, row);
  }
  const b = method === 'POST' ? await readBody(req) : {};
  const id = Number(b.item_id), it = Number.isInteger(id) ? db.prepare("SELECT * FROM items WHERE id = ? AND type = 'proposta'").get(id) : null;
  if (!it) throw new HttpError(404, 'Proposta non trovata');
  const row = db.prepare('SELECT state FROM proposal_ai WHERE item_id = ?').get(id) || { state: 'pending' };
  if (p === '/api/bot/claim' && method === 'POST') {
    const want = { reviewing: 'pending', implementing: 'approved', releasing: 'release_requested', rolling_back: 'rollback_requested' }[b.state];
    if (!want) throw new HttpError(400, 'Stato non valido');
    if (row.state !== want) throw new HttpError(409, 'Già in lavorazione o cambiata nel frattempo');
    setReview(id, { state: b.state });
    return send(res, 200, { ok: true });
  }
  if (p === '/api/bot/review' && method === 'POST') {
    if (row.state !== 'reviewing') throw new HttpError(409, 'Non era in lettura');
    const effort = ['piccola', 'media', 'grande'].includes(b.effort) ? b.effort : '';
    setReview(id, { state: 'reviewed', effort, parere: str(b.parere, 3000) || 'Nessun parere.' });
    push('🤖 Parere pronto su una proposta', `“${clip(it.title, 60)}”${effort ? ' · lavoro ' + effort : ''}: aprila per approvare`);
    return send(res, 200, { ok: true });
  }
  if (p === '/api/bot/result' && method === 'POST') {
    if (row.state !== 'implementing') throw new HttpError(409, 'Non era in lavorazione');
    const good = !!b.ok;
    const safe = good && !!b.safe;
    setReview(id, {
      state: good ? 'implemented' : 'failed', summary: str(b.summary, 3000), branch: str(b.branch, 100),
      head: good ? str(b.head, 64) : '', safe: safe ? 1 : 0, check_note: str(b.check, 1500),
      files: JSON.stringify(Array.isArray(b.files) ? b.files.slice(0, 60).map((f) => str(f, 200)) : []),
    });
    push(good ? (safe ? '🛠 Proposta pronta: puoi rilasciarla' : '🛠 Proposta pronta, ma serve un controllo') : '⚠️ Implementazione non riuscita',
      `“${clip(it.title, 60)}”: ${good ? (safe ? 'controlli superati, tocca “Rilascia”' : 'i controlli automatici hanno dubbi: apri per i dettagli') : 'apri per i dettagli'}`);
    return send(res, 200, { ok: true });
  }
  if (p === '/api/bot/released' && method === 'POST') { // esito del rilascio fatto dallo script
    if (row.state !== 'releasing') throw new HttpError(409, 'Non era in rilascio');
    if (b.ok) {
      setReview(id, { state: 'released', prev_commit: str(b.prev, 64), rel_commit: str(b.rel, 64), release_note: str(b.summary, 1000), released_at: Date.now() });
      db.prepare('UPDATE items SET done = 1 WHERE id = ?').run(id); // una proposta rilasciata è "fatta"
    } else setReview(id, { state: 'release_failed', release_note: str(b.summary, 1000) });
    push(b.ok ? '🚀 Proposta online!' : '⚠️ Rilascio non riuscito', `“${clip(it.title, 60)}”: ${b.ok ? 'ora è su Bauswi' : 'il sito è rimasto com’era, apri per i dettagli'}`);
    return send(res, 200, { ok: true });
  }
  if (p === '/api/bot/rolledback' && method === 'POST') { // esito del ripristino
    if (row.state !== 'rolling_back') throw new HttpError(409, 'Non era in ripristino');
    if (b.ok) {
      setReview(id, { state: 'rolled_back', release_note: str(b.summary, 1000) });
      db.prepare('UPDATE items SET done = 0 WHERE id = ?').run(id);
    } else setReview(id, { state: 'released', release_note: 'Ripristino non riuscito: ' + str(b.summary, 900) });
    push(b.ok ? '↩️ Versione precedente ripristinata' : '⚠️ Ripristino non riuscito', `“${clip(it.title, 60)}”: ${b.ok ? 'la proposta è tornata aperta' : 'apri per i dettagli'}`);
    return send(res, 200, { ok: true });
  }
  throw new HttpError(404, 'Non trovato');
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

  if (p.startsWith('/api/bot/')) return await handleBot(req, res, p, method);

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
    return send(res, 200, { items: listItems(user), chat_last_id: db.prepare('SELECT COALESCE(MAX(id), 0) m FROM messages').get().m });
  }
  if (p === '/api/users' && method === 'GET') {
    return send(res, 200, { users: db.prepare('SELECT id, display_name FROM users ORDER BY display_name COLLATE NOCASE').all() });
  }
  if (p === '/api/items' && method === 'POST') {
    const b = await readBody(req);
    const f = typeRules(b.type, validateItem(b, false));
    let extra = cleanExtra(b.type, b.extra);
    if (b.type === 'proposta' && !user.is_admin) { const e = JSON.parse(extra); delete e.stato; extra = JSON.stringify(e); f.done = 0; } // stato e "fatta" solo agli admin
    const isPoll = b.type === 'sondaggio';
    if (JSON.parse(extra).da_org) { f.date = ''; f.time = ''; }
    // sondaggio sulla data: lo apre chi ha creato l'evento (o un admin), uno aperto alla volta, sempre a scelta multipla
    const forEvent = isPoll && b.extra?.event_id ? Number(b.extra.event_id) : 0;
    if (forEvent) {
      const ev = db.prepare('SELECT * FROM items WHERE id = ?').get(forEvent);
      if (!toPlan(ev)) throw new HttpError(400, 'Questo evento non è da organizzare');
      assertCanEdit(user, ev.user_id);
      if (datePolls(ev.id).some((x) => !pollClosed(x))) throw new HttpError(400, 'C\'è già un sondaggio aperto sulla data di questo evento');
      extra = JSON.stringify({ multi: '1', event_id: String(ev.id) });
    }
    const pollOpts = isPoll ? (forEvent ? parseDateOptions : parseOptions)(b.options) : null;
    if (forEvent && pollOpts.some((o) => o.date < localISO(new Date()))) throw new HttpError(400, 'Una delle date è già passata');
    if (isPoll && pollClosed({ done: 0, date: f.date, time: f.time })) throw new HttpError(400, 'La scadenza è già passata');
    const r = db.prepare(
      `INSERT INTO items (type, title, notes, date, time, place, url, extra, done, user_id)
       VALUES (?,?,?,?,?,?,?,?,?,?)`)
      .run(b.type, f.title, f.notes, f.date, f.time, f.place, f.url, extra, f.done, user.id);
    const id = Number(r.lastInsertRowid);
    const isFund = b.type === 'colletta';
    if (isPoll) writeOptions(id, pollOpts);
    if (isFund) setExcluded(id, user.id, b.excluded);
    else if (Number.isInteger(b.from_message)) db.prepare('UPDATE messages SET item_id = ? WHERE id = ? AND item_id IS NULL').run(id, b.from_message);
    const it = db.prepare('SELECT * FROM items WHERE id = ?').get(id);
    const targets = isFund ? fundPayers(it) : b.type === 'proposta' ? db.prepare('SELECT id FROM users WHERE is_admin = 1 AND id != ?').all(user.id).map((u) => u.id) : db.prepare('SELECT id FROM users WHERE id != ?').all(user.id).map((u) => u.id);
    const quota = isFund ? ` · ${Number(JSON.parse(extra).quota).toLocaleString('it-IT', { minimumFractionDigits: 2 })} € a testa` : '';
    notify(targets, 'new_item', {
      title: JSON.parse(extra).da_org ? '🧭 Da organizzare: ci stai?' : TYPES[b.type].push,
      body: `${user.display_name}: “${clip(f.title, 80)}”${f.date ? (isPoll ? ' · chiude ' : ' · ') + prettyDate(f.date) : ''}${quota}`,
      url: `/#/${b.type}/${id}`, tag: `item-${id}`,
    });
    return send(res, 201, { id });
  }
  if ((m = p.match(/^\/api\/items\/(\d+)$/))) {
    const id = Number(m[1]);
    const it = getItemOr404(id, user);
    if (method === 'PUT') {
      assertCanEdit(user, it.user_id);
      const b = await readBody(req);
      const f = typeRules(it.type, validateItem(b, true));
      const forEvent = it.type === 'sondaggio' ? JSON.parse(it.extra).event_id : null; // il collegamento non si cambia
      const pollOpts = it.type === 'sondaggio' && b.options !== undefined ? (forEvent ? parseDateOptions : parseOptions)(b.options) : null;
      let extraJson = cleanExtra(it.type, b.extra);
      if (forEvent) extraJson = JSON.stringify({ multi: '1', event_id: forEvent });
      if (JSON.parse(extraJson).da_org) { f.date = ''; f.time = ''; }
      if (it.type === 'proposta' && !user.is_admin) { // chi non è admin non cambia lo stato
        const e = JSON.parse(extraJson), old = JSON.parse(it.extra);
        if (old.stato) e.stato = old.stato; else delete e.stato;
        extraJson = JSON.stringify(e); f.done = it.done;
      }
      db.prepare(
        `UPDATE items SET title=?, notes=?, date=?, time=?, place=?, url=?, extra=?, done=?, updated_at=datetime('now') WHERE id=?`)
        .run(f.title, f.notes, f.date, f.time, f.place, f.url, extraJson, f.done, id);
      if (pollOpts) writeOptions(id, pollOpts);
      if (toPlan(it) && !JSON.parse(extraJson).da_org) closeDatePolls(id); // non è più da organizzare: il sondaggio non serve più
      if (it.type === 'colletta' && Array.isArray(b.excluded)) setExcluded(id, it.user_id, b.excluded);
      if (f.date !== it.date || f.time !== it.time) db.prepare('DELETE FROM reminders_sent WHERE item_id = ?').run(id);
      return send(res, 200, { ok: true });
    }
    if (method === 'DELETE') {
      assertCanEdit(user, it.user_id);
      if (it.type === 'evento') { // il sondaggio sulla data si chiude e si scollega (l'id dell'evento potrebbe essere riusato)
        closeDatePolls(id);
        for (const x of datePolls(id)) db.prepare("UPDATE items SET extra = json_remove(extra, '$.event_id') WHERE id = ?").run(x.id);
      }
      db.prepare('DELETE FROM items WHERE id = ?').run(id);
      return send(res, 200, { ok: true });
    }
  }
  if ((m = p.match(/^\/api\/items\/(\d+)\/done$/)) && method === 'PUT') {
    // chiunque può segnare "provato / visto / visitato" (la raccolta fondi la chiude solo chi l'ha creata)
    const it = getItemOr404(Number(m[1]), user);
    if (it.type === 'colletta' || it.type === 'sondaggio') assertCanEdit(user, it.user_id);
    if (it.type === 'proposta' && !user.is_admin) throw new HttpError(403, 'Solo gli amministratori cambiano lo stato di una proposta');
    const b = await readBody(req);
    db.prepare("UPDATE items SET done=?, updated_at=datetime('now') WHERE id=?").run(b.done ? 1 : 0, it.id);
    return send(res, 200, { ok: true });
  }
  if ((m = p.match(/^\/api\/items\/(\d+)\/paid$/)) && method === 'PUT') {
    // "ho pagato": lo segna chi deve versare la quota, oppure chi ha creato la raccolta
    const it = getItemOr404(Number(m[1]), user);
    if (it.type !== 'colletta') throw new HttpError(400, 'Non è una raccolta fondi');
    const b = await readBody(req);
    const target = Number.isInteger(b.user_id) ? b.user_id : user.id;
    if (target !== user.id) assertCanEdit(user, it.user_id);
    if (!fundPayers(it).includes(target)) throw new HttpError(400, 'Questa persona non deve versare la quota');
    if (b.paid) db.prepare('INSERT OR IGNORE INTO fund_paid (item_id, user_id) VALUES (?,?)').run(it.id, target);
    else db.prepare('DELETE FROM fund_paid WHERE item_id = ? AND user_id = ?').run(it.id, target);
    return send(res, 200, { ok: true });
  }
  if ((m = p.match(/^\/api\/items\/(\d+)\/choose$/)) && method === 'PUT') {
    // chi organizza (o un admin) mette nell'evento la data scelta dal sondaggio: decide anche i pareggi
    const poll = getItemOr404(Number(m[1]), user);
    const eventId = poll.type === 'sondaggio' ? JSON.parse(poll.extra).event_id : null;
    const ev = eventId ? db.prepare('SELECT * FROM items WHERE id = ?').get(Number(eventId)) : null;
    if (!toPlan(ev)) throw new HttpError(400, 'Non c\'è un evento da organizzare collegato');
    assertCanEdit(user, ev.user_id);
    const b = await readBody(req);
    const o = Number.isInteger(b.option_id) ? db.prepare('SELECT date, time FROM poll_options WHERE id = ? AND item_id = ?').get(b.option_id, poll.id) : null;
    if (!o || !o.date) throw new HttpError(400, 'Risposta non valida');
    if (o.date < localISO(new Date())) throw new HttpError(400, 'Questa data è già passata');
    const extra = JSON.parse(ev.extra);
    delete extra.da_org;
    db.prepare("UPDATE items SET date = ?, time = ?, extra = ?, updated_at = datetime('now') WHERE id = ?").run(o.date, o.time, JSON.stringify(extra), ev.id);
    db.prepare('DELETE FROM reminders_sent WHERE item_id = ?').run(ev.id);
    closeDatePolls(ev.id);
    return send(res, 200, { ok: true });
  }
  if ((m = p.match(/^\/api\/items\/(\d+)\/vote$/)) && method === 'PUT') {
    // la mia scelta (sostituisce quella di prima): una sola risposta, o più di una se il sondaggio lo permette
    const it = getItemOr404(Number(m[1]), user);
    if (it.type !== 'sondaggio') throw new HttpError(400, 'Non è un sondaggio');
    if (pollClosed(it)) throw new HttpError(400, 'Il sondaggio è chiuso');
    const b = await readBody(req);
    const ids = [...new Set(Array.isArray(b.option_ids) ? b.option_ids.filter(Number.isInteger) : [])];
    const valid = new Set(db.prepare('SELECT id FROM poll_options WHERE item_id = ?').all(it.id).map((o) => o.id));
    if (!ids.every((id) => valid.has(id))) throw new HttpError(400, 'Risposta non valida');
    if (JSON.parse(it.extra).multi !== '1' && ids.length > 1) throw new HttpError(400, 'Si può scegliere una sola risposta');
    db.prepare('DELETE FROM poll_votes WHERE user_id = ? AND option_id IN (SELECT id FROM poll_options WHERE item_id = ?)').run(user.id, it.id);
    for (const id of ids) db.prepare('INSERT INTO poll_votes (option_id, user_id) VALUES (?,?)').run(id, user.id);
    return send(res, 200, { ok: true });
  }
  if ((m = p.match(/^\/api\/items\/(\d+)\/images$/)) && method === 'POST') {
    // disegni o immagini per una proposta: li allega chi l'ha scritta (o un admin); il corpo è il file stesso
    const it = getItemOr404(Number(m[1]), user);
    if (it.type !== 'proposta') throw new HttpError(400, 'Le immagini si allegano solo alle proposte');
    assertCanEdit(user, it.user_id);
    if (db.prepare('SELECT COUNT(*) n FROM item_images WHERE item_id = ?').get(it.id).n >= MAX_IMAGES) throw new HttpError(400, `Al massimo ${MAX_IMAGES} immagini`);
    const buf = await readRaw(req, MAX_IMAGE_BYTES);
    const mime = sniffImage(buf);
    if (!mime) throw new HttpError(400, 'Il file non è un\'immagine valida (servono PNG, JPEG o WebP)');
    const r = db.prepare('INSERT INTO item_images (item_id, mime, data) VALUES (?,?,?)').run(it.id, mime, buf);
    db.prepare("UPDATE items SET updated_at = datetime('now') WHERE id = ?").run(it.id);
    return send(res, 201, { id: Number(r.lastInsertRowid) });
  }
  if ((m = p.match(/^\/api\/images\/(\d+)$/)) && (method === 'GET' || method === 'DELETE')) {
    const row = db.prepare('SELECT * FROM item_images WHERE id = ?').get(Number(m[1]));
    const it = row ? getItemOr404(row.item_id, user) : null;
    if (!row || !it) throw new HttpError(404, 'Immagine non trovata');
    if (method === 'GET') return sendImage(res, row);
    assertCanEdit(user, it.user_id);
    db.prepare('DELETE FROM item_images WHERE id = ?').run(row.id);
    return send(res, 200, { ok: true });
  }
  if ((m = p.match(/^\/api\/items\/(\d+)\/review$/)) && method === 'PUT') {
    // l'admin decide sul parere di Claude: approva (con una nota facoltativa), non ora, o chiede una nuova valutazione
    if (!user.is_admin) throw new HttpError(403, 'Solo per amministratori');
    const it = getItemOr404(Number(m[1]), user);
    if (it.type !== 'proposta') throw new HttpError(400, 'Non è una proposta');
    const b = await readBody(req);
    const row = db.prepare('SELECT * FROM proposal_ai WHERE item_id = ?').get(it.id) || { state: 'pending' };
    const CLEAR = { summary: '', branch: '', head: '', files: '[]', safe: 0, check_note: '', release_note: '' }; // si riparte da capo
    if (b.action === 'approve') {
      if (!['reviewed', 'failed', 'release_failed', 'rolled_back'].includes(row.state)) throw new HttpError(400, 'Non c\'è un parere da approvare');
      setReview(it.id, { ...CLEAR, state: 'approved', admin_note: str(b.note, 1000) });
    } else if (b.action === 'decline') {
      if (!['pending', 'reviewed', 'failed', 'release_failed', 'rolled_back'].includes(row.state)) throw new HttpError(400, 'Non si può rifiutare adesso');
      setReview(it.id, { state: 'declined' });
    } else if (b.action === 'reevaluate') {
      if (!['reviewed', 'failed', 'declined', 'implemented', 'release_failed', 'rolled_back'].includes(row.state)) throw new HttpError(400, 'Non si può rivalutare adesso');
      setReview(it.id, { ...CLEAR, state: 'pending', parere: '' });
    } else if (b.action === 'release') {
      // il rilascio lo fa lo script sul Raspberry, solo se i controlli automatici sono passati
      if (!['implemented', 'release_failed'].includes(row.state) || !row.safe || !row.head) throw new HttpError(400, 'Non si può rilasciare adesso');
      setReview(it.id, { state: 'release_requested', released_by: user.display_name, release_note: '' });
    } else if (b.action === 'rollback') {
      if (row.state !== 'released') throw new HttpError(400, 'Non è stata rilasciata da qui');
      const later = db.prepare("SELECT 1 FROM proposal_ai WHERE state = 'released' AND released_at > ?").get(row.released_at);
      if (later) throw new HttpError(400, 'Dopo questa ne è stata rilasciata un\'altra: si può annullare solo l\'ultima');
      setReview(it.id, { state: 'rollback_requested', released_by: user.display_name, release_note: '' });
    } else throw new HttpError(400, 'Azione non valida');
    return send(res, 200, { ok: true });
  }
  if ((m = p.match(/^\/api\/items\/(\d+)\/nudge$/)) && method === 'POST') {
    // chi organizza sollecita a mano chi non ha ancora versato (al massimo una volta ogni 6 ore)
    const it = getItemOr404(Number(m[1]), user);
    if (it.type !== 'colletta') throw new HttpError(400, 'Non è una raccolta fondi');
    assertCanEdit(user, it.user_id);
    if (it.done) throw new HttpError(400, 'La raccolta è chiusa');
    const to = unpaidPayers(it);
    if (!to.length) throw new HttpError(400, 'Hanno già pagato tutti 🎉');
    const key = 'nudge_' + it.id, last = db.prepare('SELECT value FROM meta WHERE key = ?').get(key);
    if (last && Date.now() - Number(last.value) < 6 * 36e5) {
      throw new HttpError(429, `Hai già mandato un promemoria da poco: riprova tra ${Math.ceil((6 * 36e5 - (Date.now() - Number(last.value))) / 36e5)} ore`);
    }
    db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, String(Date.now()));
    const q = euro(JSON.parse(it.extra).quota);
    notify(to, 'reminders', {
      title: `💰 ${user.display_name} ti ricorda la quota`,
      body: `${clip(it.title, 70)} · ${q} a testa${it.date ? ' · entro ' + prettyDate(it.date) : ''}`, url: `/#/colletta/${it.id}`, tag: `fund-${it.id}`,
    });
    return send(res, 200, { to: to.length, reached: reachable(to, 'reminders') });
  }
  if ((m = p.match(/^\/api\/items\/(\d+)\/reaction$/)) && method === 'PUT') {
    const it = getItemOr404(Number(m[1]), user);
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
    const it = getItemOr404(Number(m[1]), user);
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
      const others = [it.user_id, ...db.prepare('SELECT DISTINCT user_id FROM comments WHERE item_id = ?').all(it.id).map((c) => c.user_id)]
        .filter((uid) => uid !== user.id && canSee(it, uid));
      notify(others, 'comments', {
        title: `💬 ${user.display_name} ha commentato`, body: `“${clip(it.title, 50)}”: ${clip(body, 100)}`,
        url: `/#/${it.type}/${it.id}/commenti`, tag: `comment-${it.id}`,
      });
      return send(res, 201, { ok: true });
    }
  }
  if ((m = p.match(/^\/api\/comments\/(\d+)$/)) && method === 'DELETE') {
    const c = db.prepare('SELECT * FROM comments WHERE id = ?').get(Number(m[1]));
    if (!c) throw new HttpError(404, 'Commento non trovato');
    getItemOr404(c.item_id, user);
    assertCanEdit(user, c.user_id);
    db.prepare('DELETE FROM comments WHERE id = ?').run(c.id);
    return send(res, 200, { ok: true });
  }

  // ----- Chat -----
  if (p === '/api/chat' && method === 'GET') {
    const after = Number(url.searchParams.get('after')) || 0, before = Number(url.searchParams.get('before')) || 0;
    const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 60, 1), CHAT_MAX);
    const base = `SELECT m.id, m.user_id, m.body, m.created_at, m.item_id, u.display_name AS author,
        i.type AS item_type, i.title AS item_title
      FROM messages m JOIN users u ON u.id = m.user_id LEFT JOIN items i ON i.id = m.item_id AND i.type != 'colletta'`;
    let rows;
    if (after > 0) rows = db.prepare(`${base} WHERE m.id > ? ORDER BY m.id LIMIT 200`).all(after);
    else if (before > 0) rows = db.prepare(`${base} WHERE m.id < ? ORDER BY m.id DESC LIMIT ?`).all(before, limit).reverse();
    else rows = db.prepare(`${base} ORDER BY m.id DESC LIMIT ?`).all(limit).reverse();
    return send(res, 200, { messages: rows, limit });
  }
  if (p === '/api/chat' && method === 'POST') {
    const b = await readBody(req);
    const body = str(b.body, 2000);
    if (!body) throw new HttpError(400, 'Scrivi qualcosa');
    const hits = (chatHits.get(user.id) || []).filter((t) => t > Date.now() - 10000);
    if (hits.length >= 15) throw new HttpError(429, 'Piano, stai scrivendo troppo in fretta');
    hits.push(Date.now()); chatHits.set(user.id, hits);
    const r = db.prepare('INSERT INTO messages (user_id, body) VALUES (?,?)').run(user.id, body);
    // tiene solo gli ultimi CHAT_MAX messaggi
    db.prepare('DELETE FROM messages WHERE id <= (SELECT id FROM messages ORDER BY id DESC LIMIT 1 OFFSET ?)').run(CHAT_MAX);
    notify(db.prepare('SELECT id FROM users WHERE id != ?').all(user.id).map((u) => u.id), 'chat',
      { title: `💬 ${user.display_name}`, body: clip(body, 120), url: '/#/chat', tag: 'chat' });
    return send(res, 201, { id: Number(r.lastInsertRowid) });
  }
  if ((m = p.match(/^\/api\/chat\/(\d+)$/)) && method === 'DELETE') {
    const msg = db.prepare('SELECT * FROM messages WHERE id = ?').get(Number(m[1]));
    if (!msg) throw new HttpError(404, 'Messaggio non trovato');
    assertCanEdit(user, msg.user_id);
    db.prepare('DELETE FROM messages WHERE id = ?').run(msg.id);
    return send(res, 200, { ok: true });
  }

  // ----- Notifiche push -----
  if (p === '/api/push/config' && method === 'GET') {
    return send(res, 200, { publicKey: vapid.publicKey, prefs: getPrefs(user.id) });
  }
  if (p === '/api/push/prefs' && method === 'PUT') {
    const b = await readBody(req);
    const cur = getPrefs(user.id);
    const v = Object.fromEntries(PREFS.map((k) => [k, (b[k] === undefined ? cur[k] : !!b[k]) ? 1 : 0]));
    db.prepare(
      `INSERT INTO push_prefs (user_id, ${PREFS.join(', ')}) VALUES (?,${PREFS.map(() => '?').join(',')})
       ON CONFLICT(user_id) DO UPDATE SET ${PREFS.map((k) => `${k}=excluded.${k}`).join(', ')}`)
      .run(user.id, ...PREFS.map((k) => v[k]));
    return send(res, 200, { ok: true });
  }
  if (p === '/api/push/subscribe' && method === 'POST') {
    const b = await readBody(req);
    const keys = b.keys || {};
    const endpoint = typeof b.endpoint === 'string' ? b.endpoint : '';
    const okKeys = typeof keys.p256dh === 'string' && typeof keys.auth === 'string' &&
      Buffer.from(keys.p256dh, 'base64url').length === 65 && Buffer.from(keys.auth, 'base64url').length === 16;
    if (!validEndpoint(endpoint) || !okKeys) throw new HttpError(400, 'Iscrizione non valida');
    const n = db.prepare('SELECT COUNT(*) n FROM push_subs WHERE user_id = ? AND endpoint != ?').get(user.id, endpoint).n;
    if (n >= 10) throw new HttpError(400, 'Troppi dispositivi collegati');
    db.prepare(
      `INSERT INTO push_subs (user_id, endpoint, p256dh, auth) VALUES (?,?,?,?)
       ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth`)
      .run(user.id, endpoint, keys.p256dh, keys.auth);
    return send(res, 200, { ok: true });
  }
  if (p === '/api/push/unsubscribe' && method === 'POST') {
    const b = await readBody(req);
    db.prepare('DELETE FROM push_subs WHERE user_id = ? AND endpoint = ?').run(user.id, str(b.endpoint, 1000));
    return send(res, 200, { ok: true });
  }
  if (p === '/api/push/test' && method === 'POST') {
    const n = db.prepare('SELECT COUNT(*) n FROM push_subs WHERE user_id = ?').get(user.id).n;
    if (!n) throw new HttpError(400, 'Nessun dispositivo collegato');
    const subs = db.prepare('SELECT * FROM push_subs WHERE user_id = ?').all(user.id);
    await Promise.allSettled(subs.map((s) => sendPush(s, { title: '🔔 Bauswi', body: 'Le notifiche funzionano!', url: '/#/home', tag: 'test' })));
    return send(res, 200, { ok: true, devices: n });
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
    'Cache-Control': ['.html', '.js', '.css', '.webmanifest'].includes(ext) ? 'no-cache' : 'public, max-age=86400',  // codice sempre aggiornato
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
setInterval(runScheduled, 60e3).unref();
setTimeout(runScheduled, 15e3).unref();
server.listen(PORT, () => console.log(`Bauswi in ascolto su http://0.0.0.0:${PORT}`));
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { server.close(); db.close(); process.exit(0); });
