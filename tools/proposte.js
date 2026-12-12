#!/usr/bin/env node
'use strict';
// Elenca le proposte per l'app (tab "Proposte"): `node tools/proposte.js [percorso/bauswi.db] [--tutte]`
// Per default mostra solo quelle ancora da fare (non "Fatta" e non "Scartata").
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const args = process.argv.slice(2);
const all = args.includes('--tutte');
const file = args.find((a) => !a.startsWith('--')) || path.join(__dirname, '..', 'data', 'bauswi.db');
const db = new DatabaseSync(file, { readOnly: true });
const rows = db.prepare(
  `SELECT i.id, i.title, i.notes, i.extra, i.done, i.created_at, u.display_name AS author,
     (SELECT COUNT(*) FROM reactions r WHERE r.item_id = i.id AND r.value = 'like') AS votes,
     (SELECT group_concat(u2.display_name, ', ') FROM reactions r JOIN users u2 ON u2.id = r.user_id WHERE r.item_id = i.id AND r.value = 'like') AS voters
   FROM items i JOIN users u ON u.id = i.user_id WHERE i.type = 'proposta' ORDER BY votes DESC, i.id`).all();
const comments = db.prepare('SELECT c.body, u.display_name AS author FROM comments c JOIN users u ON u.id = c.user_id WHERE c.item_id = ? ORDER BY c.id');
let shown = 0;
for (const r of rows) {
  const stato = r.done ? 'Fatta' : JSON.parse(r.extra).stato || 'Nuova';
  if (!all && (stato === 'Fatta' || stato === 'Scartata')) continue;
  shown++;
  console.log(`#${r.id}  [${stato}]  ${r.title}`);
  console.log(`    di ${r.author}, ${r.created_at.slice(0, 10)} · 👍 ${r.votes}${r.voters ? ' (' + r.voters + ')' : ''}`);
  if (r.notes) console.log('    ' + r.notes.replace(/\n/g, '\n    '));
  const nimg = db.prepare('SELECT COUNT(*) n FROM item_images WHERE item_id = ?').get(r.id).n;
  if (nimg) console.log(`    🖼 ${nimg} immagini allegate (nell'app, sotto la proposta)`);
  for (const c of comments.all(r.id)) console.log(`    💬 ${c.author}: ${c.body}`);
  console.log();
}
if (!shown) console.log(all ? 'Nessuna proposta.' : 'Nessuna proposta da fare. (--tutte per vedere anche quelle fatte o scartate)');
