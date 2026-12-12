#!/usr/bin/env node
'use strict';
// Prova rapida di Bauswi: controlla la sintassi, avvia un server di prova con un database temporaneo
// e prova le funzioni principali (accesso, ogni tipo di contenuto, chat, utenti). Esce con codice 1 se qualcosa non va.
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const ROOT = path.join(__dirname, '..');
let failures = 0;
const ok = (c, m) => { if (!c) { failures++; console.log('FAIL ' + m); } else if (process.env.VERBOSE) console.log('ok   ' + m); };

for (const f of ['server.js', 'public/app.js', 'public/sw.js', 'public/theme.js', 'tools/proposals-bot.js']) {
  if (!fs.existsSync(path.join(ROOT, f))) continue;
  const r = spawnSync(process.execPath, ['--check', path.join(ROOT, f)], { encoding: 'utf8' });
  ok(r.status === 0, `sintassi di ${f} ${r.stderr || ''}`);
}

const freePort = () => new Promise((res) => { const s = net.createServer().listen(0, () => { const p = s.address().port; s.close(() => res(p)); }); });
(async () => {
  const port = await freePort();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bauswi-smoke-'));
  const srv = spawn(process.execPath, ['server.js'], {
    cwd: ROOT, env: { ...process.env, PORT: String(port), DATA_DIR: dir, ADMIN_PASSWORD: 'smoke-test-password', PUSH_DRY_RUN: '1', BOT_TOKEN: '' }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = ''; srv.stdout.on('data', (d) => (log += d)); srv.stderr.on('data', (d) => (log += d));
  const BASE = `http://127.0.0.1:${port}`;
  try {
    for (let i = 0; i < 50 && !/in ascolto/.test(log); i++) await new Promise((r) => setTimeout(r, 100));
    ok(/in ascolto/.test(log), 'il server parte ' + log.slice(0, 300));
    for (const f of ['/', '/app.js', '/style.css', '/manifest.webmanifest', '/sw.js']) ok((await fetch(BASE + f)).status === 200, `file statico ${f}`);
    const login = async (username, password) => {
      const r = await fetch(BASE + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) });
      if (r.status !== 200) return null;
      const cookie = r.headers.get('set-cookie').split(';')[0];
      return async (method, url, body) => {
        const x = await fetch(BASE + url, { method, headers: { cookie, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
        return { s: x.status, j: await x.json().catch(() => ({})) };
      };
    };
    ok(!(await login('admin', 'sbagliata')), 'una password sbagliata viene rifiutata');
    const admin = await login('admin', 'smoke-test-password');
    ok(!!admin, 'accesso come admin');
    if (!admin) throw new Error('senza accesso non si può continuare');
    const u = await admin('POST', '/api/admin/users', { username: 'prova', display_name: 'Prova' });
    ok(u.s === 201, 'creazione utente');
    const user = await login('prova', u.j.password);
    ok(!!user, 'accesso come utente normale');
    const day = '2099-01-01';
    const samples = {
      evento: { date: day, extra: { kind: 'Cena' } }, colletta: { extra: { quota: '5' } }, sondaggio: { options: ['A', 'B'] },
      ristorante: {}, posto: {}, ricetta: {}, film_serie: { extra: { tipo: 'Film' } }, altro: {}, proposta: {},
    };
    for (const [type, extra] of Object.entries(samples)) {
      const r = await user('POST', '/api/items', { type, title: 'Prova ' + type, ...extra });
      ok(r.s === 201, `crea ${type} (${r.s} ${r.j.error || ''})`);
    }
    const list = await user('GET', '/api/items');
    ok(list.s === 200 && list.j.items.length === Object.keys(samples).length, 'elenco contenuti completo');
    const poll = list.j.items.find((i) => i.type === 'sondaggio');
    ok((await user('PUT', `/api/items/${poll.id}/vote`, { option_ids: [poll.poll.options[0].id] })).s === 200, 'voto in un sondaggio');
    const dated = { type: 'sondaggio', title: 'Con scadenza', options: ['A', 'B'], date: day };
    ok((await user('POST', '/api/items', dated)).s === 400, 'un sondaggio con data chiede anche l\'ora');
    ok((await user('POST', '/api/items', { ...dated, time: '18:00' })).s === 201, 'sondaggio con data e ora');
    ok((await user('POST', '/api/chat', { body: 'ciao' })).s === 201 && (await user('GET', '/api/chat')).j.messages.length === 1, 'chat');
    ok((await user('GET', '/api/users')).s === 200, 'elenco utenti');
    ok((await user('GET', '/api/push/config')).s === 200, 'configurazione notifiche');
    ok((await fetch(BASE + '/api/bot/queue')).status === 404, 'accesso riservato chiuso senza chiave');
    ok((await fetch(BASE + '/api/items')).status === 401, 'senza accesso non si vede nulla');
  } catch (e) { ok(false, 'errore: ' + e.message); }
  srv.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 300));
  fs.rmSync(dir, { recursive: true, force: true }); // solo la cartella temporanea creata qui sopra
  console.log(failures ? `\n${failures} controlli falliti` : 'Smoke test: tutto ok');
  process.exit(failures ? 1 : 0);
})();
