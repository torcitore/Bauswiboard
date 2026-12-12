#!/usr/bin/env node
'use strict';
// Prova rapida di Bauswi: controlla la sintassi, avvia un server di prova con un database temporaneo
// e prova le funzioni principali (accesso, ogni tipo di contenuto, chat, utenti). Esce con codice 1 se qualcosa non va.
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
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
  // parte da una tabella dei sondaggi "vecchia" (senza data e ora), per provare anche l'aggiornamento del database
  const old = new DatabaseSync(path.join(dir, 'bauswi.db'));
  old.exec('CREATE TABLE poll_options (id INTEGER PRIMARY KEY, item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE, text TEXT NOT NULL, pos INTEGER NOT NULL DEFAULT 0)');
  old.close();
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
      const call = async (method, url, body) => {
        const x = await fetch(BASE + url, { method, headers: { cookie, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
        return { s: x.status, j: await x.json().catch(() => ({})) };
      };
      call.raw = async (method, url, body) => { // corpo binario (immagini)
        const x = await fetch(BASE + url, { method, headers: { cookie, ...(body ? { 'Content-Type': 'application/octet-stream' } : {}) }, body });
        return { s: x.status, type: x.headers.get('content-type'), nosniff: x.headers.get('x-content-type-options') === 'nosniff', j: await x.json().catch(() => ({})) };
      };
      return call;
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
    const plan = await user('POST', '/api/items', { type: 'evento', title: 'Da fare', date: day, extra: { da_org: '1' } });
    const find = async (id) => (await user('GET', '/api/items')).j.items.find((i) => i.id === id);
    ok(plan.s === 201 && (await find(plan.j.id)).date === '', 'evento da organizzare, senza data');
    const when = { type: 'sondaggio', title: 'Quando', extra: { event_id: String(plan.j.id) }, options: [{ date: day, time: '20:00' }, { date: '2099-01-02' }] };
    const dp = await user('POST', '/api/items', when);
    ok(dp.s === 201, `sondaggio sulla data (${dp.s} ${dp.j.error || ''})`);
    ok((await user('POST', '/api/items', when)).s === 400, 'un solo sondaggio aperto sulla data');
    ok((await user('PUT', `/api/items/${dp.j.id}`, { title: 'Quando?', extra: {} })).s === 200, 'modifica del sondaggio sulla data');
    const p1 = await find(dp.j.id);
    ok(p1.extra.event_id === String(plan.j.id) && p1.poll.multi, 'il collegamento resta, a scelta multipla');
    ok((await user('PUT', `/api/items/${dp.j.id}/vote`, { option_ids: p1.poll.options.map((o) => o.id) })).s === 200, 'voto a più date');
    ok((await user('PUT', `/api/items/${dp.j.id}/choose`, { option_id: p1.poll.options[0].id })).s === 200, 'scelta della data');
    const ev = await find(plan.j.id);
    ok(ev.date === day && ev.time === '20:00' && !ev.extra.da_org && (await find(dp.j.id)).poll.closed, 'data nell\'evento e sondaggio chiuso');
    const other = await admin('POST', '/api/items', { type: 'evento', title: 'Di admin', extra: { da_org: '1' } });
    ok((await user('POST', '/api/items', { ...when, extra: { event_id: String(other.j.id) } })).s === 403, 'le date le propone solo chi organizza');
    const dp2 = await admin('POST', '/api/items', { ...when, extra: { event_id: String(other.j.id) } });
    const opt = (await find(dp2.j.id)).poll.options[0].id;
    ok((await user('PUT', `/api/items/${dp2.j.id}/choose`, { option_id: opt })).s === 403, 'la data la sceglie solo chi organizza');
    ok((await admin('DELETE', `/api/items/${other.j.id}`)).s === 200 && !(await find(dp2.j.id)).extra.event_id, 'evento eliminato: sondaggio scollegato');
    // immagini nelle proposte
    const prop = list.j.items.find((i) => i.type === 'proposta');
    const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40)]);
    const up = async (id, body, who = user) => who.raw('POST', `/api/items/${id}/images`, body);
    const im = await up(prop.id, PNG);
    ok(im.s === 201, `caricamento immagine (${im.s})`);
    ok((await up(prop.id, Buffer.from('<svg onload=alert(1)></svg>'))).s === 400, 'un file che non è un\'immagine viene rifiutato');
    const got = await user.raw('GET', `/api/images/${im.j.id}`);
    ok(got.s === 200 && got.type === 'image/png' && got.nosniff, 'immagine scaricabile, con il tipo giusto e nosniff');
    ok((await user('GET', '/api/items')).j.items.find((i) => i.id === prop.id).images.length === 1, 'la proposta elenca le sue immagini');
    ok((await user('DELETE', `/api/images/${im.j.id}`)).s === 200 && (await user.raw('GET', `/api/images/${im.j.id}`)).s === 404, 'immagine eliminata');
    ok((await up(list.j.items.find((i) => i.type === 'evento').id, PNG)).s === 400, 'le immagini si allegano solo alle proposte');
    ok((await user('POST', '/api/chat', { body: 'ciao' })).s === 201 && (await user('GET', '/api/chat')).j.messages.length === 1, 'chat');
    // le notifiche portano alla singola scheda (iscrizione finta: con PUSH_DRY_RUN finiscono nel log)
    const sub = { endpoint: 'https://web.push.apple.com/prova', keys: { p256dh: 'A'.repeat(87), auth: 'A'.repeat(22) } };
    const subbed = await admin('POST', '/api/push/subscribe', sub);
    ok(subbed.s < 300, `iscrizione alle notifiche (${subbed.s} ${subbed.j.error || ''})`);
    const meal = await user('POST', '/api/items', { type: 'evento', title: 'Con notifica', date: day });
    await admin('POST', `/api/items/${meal.j.id}/comments`, { body: 'io sì' }); // chi ha commentato riceve i commenti successivi
    await user('POST', `/api/items/${meal.j.id}/comments`, { body: 'ci siete?' });
    await new Promise((r) => setTimeout(r, 200));
    ok(log.includes(`"/#/evento/${meal.j.id}"`), 'la notifica di un nuovo evento porta alla sua scheda');
    ok(log.includes(`"/#/evento/${meal.j.id}/commenti"`), 'la notifica di un commento apre i commenti');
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
