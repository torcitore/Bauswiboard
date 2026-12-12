'use strict';
// Bauswi — frontend. Nessun innerHTML: tutto il testo passa da textContent (sicuro contro XSS).

const KINDS = [ // tipi di evento (si sceglie alla creazione)
  ['Cinema', '🎬'], ['Pranzo', '🍽️'], ['Cena', '🌙'], ['Aperitivo', '🍹'], ['Brunch / colazione', '🥐'],
  ['Festa', '🎉'], ['Gita', '🚶'], ['Sport', '⚽'], ['Altro', '✨'],
];
const TYPES = {
  evento: {
    label: 'Eventi', one: 'Evento', icon: '🎉', dated: true, hint: 'Cinema, pranzi e cene, feste, gite…',
    rsvp: true, kinds: true, fields: ['date', 'time', 'place', 'url', 'notes'],
  },
  sondaggio: {
    label: 'Sondaggi', one: 'Sondaggio', icon: '📊', hint: 'Decidiamo insieme (anche più risposte)',
    poll: true, doneLabel: 'Chiuso', todoLabel: 'Aperti', defaultFilter: 'todo', by: 'Creato da',
    labels: { date: 'Chiude il (facoltativo)', time: 'Alle ore (se c’è la data)', notes: 'Dettagli' },
    fields: ['date', 'time', 'notes'],
  },
  colletta: {
    label: 'Raccolte fondi', one: 'Raccolta fondi', icon: '💰', hint: 'Quanto a testa per un evento o un regalo',
    fund: true, doneLabel: 'Chiusa', todoLabel: 'Aperte', defaultFilter: 'todo', by: 'Organizza',
    labels: { date: 'Entro il (facoltativo)', notes: 'Come si paga / dettagli' },
    fields: ['quota', 'event_id', 'date', 'notes'],
  },
  ristorante: {
    label: 'Ristoranti', one: 'Ristorante', icon: '🍕', hint: 'Da provare',
    like: 'Ci voglio andare', doneLabel: 'Provato', todoLabel: 'Da provare', fields: ['place', 'cucina', 'url', 'notes'],
  },
  posto: {
    label: 'Posti', one: 'Posto', icon: '📍', hint: 'Dove andare',
    like: 'Ci voglio andare', doneLabel: 'Visitato', todoLabel: 'Da visitare', fields: ['place', 'url', 'notes'],
  },
  ricetta: {
    label: 'Ricette', one: 'Ricetta', icon: '🥘', hint: 'Da condividere',
    like: 'Da provare', fields: ['ingredienti', 'procedimento', 'url', 'notes'],
  },
  film_serie: {
    label: 'Film & serie', one: 'Film / serie', icon: '🎬', hint: 'Consigli da guardare',
    like: 'Lo voglio vedere', doneLabel: 'Visto', todoLabel: 'Da vedere', defaultFilter: 'todo', by: 'Consigliato da',
    fields: ['tipo', 'piattaforma', 'url', 'notes'],
  },
  proposta: {
    label: 'Proposte', one: 'Proposta', icon: '🚀', hint: 'Una funzione che vorresti nell’app',
    like: 'La voglio anch’io', doneLabel: 'Fatta', todoLabel: 'Da fare', doneFilter: 'Chiuse', defaultFilter: 'todo', adminDone: true, by: 'Proposta da',
    labels: { title: 'Cosa vorresti?', notes: 'Spiegami meglio (a cosa serve, come la immagini…)' },
    fields: ['notes'], adminFields: ['stato'],
  },
  altro: {
    label: 'Altro', one: 'Idea', icon: '💡', hint: 'Tutto il resto',
    like: 'Mi piace', fields: ['date', 'url', 'notes'],
  },
};
// Barra in basso: Home, Chat, ＋ al centro, Eventi e Sondaggi. Tutte le altre sezioni sono riquadri in home.
const BAR_TYPES = ['evento', 'sondaggio'];
const PLUS_TYPES = ['evento', 'sondaggio', 'colletta', 'ristorante', 'posto', 'ricetta', 'film_serie']; // cosa si aggiunge dal ＋ (il resto dalla sua sezione)
const HOME_TYPES = Object.keys(TYPES).filter((k) => !BAR_TYPES.includes(k));
const kindIcon = (k) => (KINDS.find(([n]) => n === k) || [0, '🎉'])[1];
const iconOf = (it) => (it.type === 'evento' ? kindIcon(it.extra.kind) : TYPES[it.type].icon);
const labelOf = (it) => (it.type === 'evento' && it.extra.kind && it.extra.kind !== 'Altro' ? it.extra.kind : TYPES[it.type].one);
const money = (n) => Number(n).toLocaleString('it-IT', { style: 'currency', currency: 'EUR' });
const FIELD = {
  date: { label: 'Data', input: 'date' },
  time: { label: 'Ora', input: 'time' },
  place: { label: 'Luogo / indirizzo', input: 'text', ph: 'es. Da Mario, via Roma 3' },
  url: { label: 'Link (facoltativo)', input: 'url', ph: 'https://…' },
  notes: { label: 'Note', input: 'textarea', ph: 'Scrivi qui i dettagli…' },
  cucina: { label: 'Tipo di cucina', input: 'text', extra: true, ph: 'es. pizza, sushi, trattoria' },
  ingredienti: { label: 'Ingredienti', input: 'textarea', extra: true, ph: 'Uno per riga' },
  procedimento: { label: 'Procedimento', input: 'textarea', extra: true },
  tipo: { label: 'Cos’è?', input: 'select', extra: true, options: () => ['Film', 'Serie TV', 'Documentario', 'Altro'] },
  piattaforma: { label: 'Dove si guarda (facoltativo)', input: 'text', extra: true, ph: 'es. Netflix, Prime', list: ['Netflix', 'Prime Video', 'Disney+', 'Sky', 'NOW', 'Apple TV+', 'RaiPlay', 'YouTube'] },
  stato: { label: 'Stato (solo admin)', input: 'select', extra: true, options: () => ['In valutazione', 'Pianificata', 'Scartata'] },
  quota: { label: 'Quota a testa (€)', input: 'number', extra: true, ph: 'es. 12,50', step: '0.01', min: '0.01' },
  event_id: { label: 'Per quale evento? (facoltativo)', input: 'select', extra: true, options: () => eventChoices() },
};
// eventi tra cui scegliere per collegare una raccolta fondi: prima i prossimi, poi i passati
function eventChoices() {
  const t = today();
  const ev = state.items.filter((i) => i.type === 'evento');
  const next = ev.filter((i) => i.date >= t).sort((a, b) => a.date.localeCompare(b.date));
  const rest = ev.filter((i) => !(i.date >= t)).sort((a, b) => b.date.localeCompare(a.date));
  return [...next, ...rest].map((i) => [String(i.id), `${i.date ? fmtDate(i.date).replace(/^\S+ /, '') + ' · ' : ''}${i.title}`]);
}
const RSVP = [
  ['going', '✅ Ci sono'],
  ['maybe', '🤔 Forse'],
  ['no', '❌ Non posso'],
];
const RSVP_PLAN = [ // eventi da organizzare: la data ancora non c'è
  ['going', '✋ Ci sto'],
  ['maybe', '🤔 Forse'],
  ['no', '❌ Non ci sto'],
];
const eventOf = (it) => (it.extra.event_id ? state.items.find((i) => i.type === 'evento' && String(i.id) === it.extra.event_id) : null);
// il sondaggio sulla data di un evento: quello aperto, altrimenti il più recente
function datePollOf(ev) {
  const polls = state.items.filter((i) => i.type === 'sondaggio' && i.extra.event_id === String(ev.id));
  return polls.find((p) => !p.poll.closed) || polls[0];
}

const isClosed = (i) => i.done || (!!TYPES[i.type].adminDone && i.extra.stato === 'Scartata'); // una proposta scartata è chiusa come una fatta

const state = { focus: null, expanded: new Set(), user: null, items: [], chatLast: 0, chat: { msgs: [], draft: '' }, route: 'home', search: '', filter: {}, openComments: new Set(), busy: false };
const app = document.getElementById('app');

// ---------- Utilità ----------
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v == null) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}
async function api(method, url, body) {
  const res = await fetch(url, {
    method, credentials: 'same-origin',
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = {};
  try { data = await res.json(); } catch {}
  if (res.status === 401 && url !== '/api/login' && state.user) { state.user = null; render(); throw new Error('Sessione scaduta, accedi di nuovo'); }
  if (!res.ok) throw new Error(data.error || 'Errore imprevisto');
  return data;
}
function toast(msg) {
  const t = h('div', { class: 'toast', role: 'status' }, msg);
  document.body.append(t);
  setTimeout(() => t.remove(), 2600);
}
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
function fmtDate(date, time) {
  if (!date) return '';
  const [y, m, d] = date.split('-').map(Number);
  const s = new Date(y, m - 1, d).toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric', month: 'long', year: y === new Date().getFullYear() ? undefined : 'numeric' });
  return time ? `${s} · ${time}` : s;
}
// 28/12 (con l'anno, 28/12/27, se non è quello in corso)
function shortDate(date) {
  const [y, m, d] = date.split('-');
  return `${d}/${m}` + (Number(y) === new Date().getFullYear() ? '' : '/' + y.slice(2));
}
const initial = (u) => (u.display_name || u.username || '?').trim().charAt(0).toUpperCase();
function safeUrl(u) { return /^https?:\/\//i.test(u) ? u : null; }
function hostOf(u) { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } }

// ---------- Dati ----------
async function loadItems() {
  const { items, chat_last_id } = await api('GET', '/api/items');
  state.items = items;
  state.chatLast = chat_last_id || 0;
}
async function refresh() {
  try { await loadItems(); render(); } catch (e) { toast(e.message); }
}
const typing = () => /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '');
// aggiornamento automatico, senza disturbare: niente se c'è una finestra aperta o si sta scrivendo
async function autoRefresh() {
  if (!state.user || document.hidden || document.querySelector('.overlay') || typing()) return;
  const before = JSON.stringify([state.items, state.chatLast]);
  try { await loadItems(); } catch { return; }
  // ridisegno solo se è cambiato qualcosa (o se ci sono commenti aperti, da ricaricare)
  if (state.route !== 'chat' && (state.openComments.size || before !== JSON.stringify([state.items, state.chatLast]))) render();
}

// ---------- Indirizzi: #/sezione, #/sezione/id, #/sezione/id/commenti (le notifiche portano alla singola scheda) ----------
function parseHash() {
  const [r, id, sub] = (location.hash.slice(2) || 'home').split('/');
  return { route: r === 'pranzo_cena' ? 'evento' : r || 'home', id: Number(id) || 0, comments: sub === 'commenti' }; // pranzo_cena: vecchi link
}
async function openHash() {
  const hash = location.hash;
  const { route, id, comments } = parseHash();
  state.route = route; state.search = ''; state.focus = null;
  window.scrollTo(0, 0);
  render();
  if (!id || !state.user) return; // senza accesso l'indirizzo resta: ci si va dopo il login
  let fresh = true;
  try { await loadItems(); } catch (e) { if (!state.user) return; fresh = false; toast(e.message); }
  if (location.hash !== hash) return; // nel frattempo si è andati altrove
  history.replaceState(null, '', '#/' + route); // così la stessa notifica funziona anche la volta dopo
  const it = state.items.find((i) => i.id === id && i.type === route);
  if (!it) { render(); if (fresh) toast('Non c’è più: forse è stato eliminato'); return; }
  // la scheda non deve restare nascosta dai filtri
  state.kindFilter = '';
  const hidden = TYPES[route].dated ? !!it.date && it.date < today() : TYPES[route].defaultFilter === 'todo' && isClosed(it);
  state.filter[route] = hidden ? 'all' : '';
  state.openComments.clear();
  if (comments) state.openComments.add(id);
  const focus = state.focus = { id, comments };
  render();
  app.querySelector(`article[data-id="${id}"]`)?.scrollIntoView({ block: 'start' });
  setTimeout(() => {
    if (state.focus !== focus) return;
    state.focus = null;
    app.querySelector('.card.focus')?.classList.remove('focus');
  }, 4000);
}

// Notifica toccata: l'indirizzo arriva dal service worker (messaggio, o appunto lasciato in cache)
let lastTap = 0;
function openNotification(tap, starting) {
  if (!tap?.url || !(tap.at > lastTap) || Date.now() - tap.at > 2 * 60e3) return;
  lastTap = tap.at;
  const hash = new URL(tap.url, location.origin).hash || '#/home';
  if (starting) return history.replaceState(null, '', hash);
  // chiudo menu e finestre, ma non un modulo che si sta compilando
  document.querySelectorAll('.overlay:not(.entry-overlay):not(.keep-overlay)').forEach((o) => o.remove());
  if (location.hash === hash) openHash(); else location.hash = hash;
}
async function takeNotification(starting) {
  try {
    const cache = await caches.open('bauswi-notifica');
    const res = await cache.match('/notifica-toccata');
    if (!res) return;
    await cache.delete('/notifica-toccata');
    openNotification(await res.json(), starting);
  } catch {}
}

// ---------- Notifiche push ----------
const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
let swRegistered = null;
async function getReg() {
  if (!swRegistered) swRegistered = navigator.serviceWorker.register('/sw.js');
  await swRegistered;
  return navigator.serviceWorker.ready;
}
function b64uToBytes(s) {
  const b = atob((s + '='.repeat((4 - (s.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}
async function currentSub() {
  if (!pushSupported()) return null;
  return (await getReg()).pushManager.getSubscription();
}
// Dopo il login: se questo dispositivo è già iscritto, lo collega all'utente che ha appena fatto l'accesso.
async function syncPush() {
  try {
    const sub = await currentSub();
    if (sub && Notification.permission === 'granted') await api('POST', '/api/push/subscribe', sub.toJSON());
  } catch {}
}
async function enablePush() {
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Permesso negato: abilita le notifiche per questo sito dalle impostazioni del browser.');
  const reg = await getReg();
  const { publicKey } = await api('GET', '/api/push/config');
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uToBytes(publicKey) });
  await api('POST', '/api/push/subscribe', sub.toJSON());
}
async function disablePush() {
  const sub = await currentSub();
  if (!sub) return;
  try { await api('POST', '/api/push/unsubscribe', { endpoint: sub.endpoint }); } catch {}
  await sub.unsubscribe();
}
const PREF_LABELS = [
  ['new_item', 'Nuovi eventi e contenuti aggiunti dagli altri'],
  ['reminders', 'Promemoria: eventi a cui vai, quote da pagare e sondaggi da votare'],
  ['comments', 'Commenti a ciò che ho aggiunto o commentato'],
  ['digest', 'Riepilogo della settimana (domenica sera)'],
  ['chat', 'Messaggi della chat (un solo avviso alla volta)'],
];
function notifSection() {
  const box = h('div', { class: 'notif' }, h('h3', {}, '🔔 Notifiche'));
  const body = h('div', {}, h('p', { class: 'muted' }, 'Caricamento…'));
  box.append(body);
  (async () => {
    if (!pushSupported()) {
      body.replaceChildren(h('p', { class: 'muted' }, isIOS && !isStandalone
        ? 'Su iPhone/iPad: tocca Condividi → “Aggiungi alla schermata Home”, apri Bauswi da lì e torna qui per attivare le notifiche.'
        : 'Questo browser non supporta le notifiche.'));
      return;
    }
    const { prefs } = await api('GET', '/api/push/config');
    const draw = async () => {
      const sub = await currentSub();
      const on = !!sub && Notification.permission === 'granted';
      const parts = [];
      if (Notification.permission === 'denied') {
        parts.push(h('p', { class: 'muted' }, 'Le notifiche sono bloccate per questo sito: sbloccale dalle impostazioni del browser.'));
      } else {
        const btn = h('button', {
          class: 'btn small ' + (on ? 'ghost' : ''), type: 'button',
          onclick: async () => {
            btn.disabled = true;
            try { on ? await disablePush() : await enablePush(); } catch (e) { toast(e.message); }
            draw();
          },
        }, on ? '🔕 Disattiva su questo dispositivo' : '🔔 Attiva su questo dispositivo');
        parts.push(h('div', { class: 'modal-actions notif-actions' }, btn,
          on ? h('button', {
            class: 'btn small ghost', type: 'button',
            onclick: async () => { try { await api('POST', '/api/push/test'); toast('Notifica inviata'); } catch (e) { toast(e.message); } },
          }, 'Invia prova') : null));
      }
      for (const [k, label] of PREF_LABELS) {
        parts.push(h('label', { class: 'check', for: 'pref-' + k }, h('input', {
          type: 'checkbox', id: 'pref-' + k, checked: prefs[k],
          onchange: async (e) => {
            prefs[k] = e.target.checked;
            try { await api('PUT', '/api/push/prefs', { [k]: e.target.checked }); } catch (ex) { toast(ex.message); }
          },
        }), label));
      }
      body.replaceChildren(...parts);
    };
    await draw();
  })().catch((e) => body.replaceChildren(h('p', { class: 'error' }, e.message)));
  return box;
}

// Il colore della barra del telefono segue sempre l'header (chiaro/scuro, anche se scelto a mano)
function syncThemeColor() {
  const c = getComputedStyle(document.documentElement).getPropertyValue('--top-bg').trim();
  const m = document.querySelector('meta[name=theme-color]');
  if (m && c) m.setAttribute('content', c);
}
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', syncThemeColor);
syncThemeColor();

// ---------- Aspetto: automatico (come il telefono), chiaro o scuro ----------
function themeSection() {
  const cur = (() => { try { return localStorage.getItem('bauswi_theme') || 'auto'; } catch { return 'auto'; } })();
  const box = h('div', { class: 'notif' }, h('h3', {}, '🎨 Aspetto'));
  const row = h('div', { class: 'theme-pick' });
  const paint = (v) => { for (const b of row.children) b.classList.toggle('on', b.dataset.v === v); };
  for (const [v, l] of [['auto', 'Come il telefono'], ['light', '☀️ Chiaro'], ['dark', '🌙 Scuro']]) {
    row.append(h('button', {
      class: 'chip', type: 'button', 'data-v': v,
      onclick: () => {
        try { v === 'auto' ? localStorage.removeItem('bauswi_theme') : localStorage.setItem('bauswi_theme', v); } catch {}
        if (v === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = v;
        paint(v); syncThemeColor();
      },
    }, l));
  }
  paint(cur);
  box.append(row);
  return box;
}

// ---------- Altezza visibile (con la tastiera aperta) ----------
// Android/Chrome: nella chat la tastiera "copre" la pagina (VirtualKeyboard API) e ne leggo l'altezza esatta:
// così non c'è doppio ridimensionamento (che lasciava uno spazio vuoto sopra la tastiera nelle app installate).
// Altri browser (iPhone): uso la visualViewport.
const vk = navigator.virtualKeyboard || null;
function syncViewport() {
  const root = document.documentElement;
  const inChat = document.body.classList.contains('in-chat');
  if (vk) vk.overlaysContent = inChat;
  if (vk && inChat) {
    const kb = Math.round(vk.boundingRect.height);
    root.classList.add('vk');
    root.style.setProperty('--kb', kb + 'px');
    document.body.classList.toggle('kb-open', kb > 100);
    return;
  }
  root.classList.remove('vk');
  const vv = window.visualViewport;
  root.style.setProperty('--app-h', (vv ? vv.height : window.innerHeight) + 'px');
  root.style.setProperty('--app-top', (vv ? vv.offsetTop : 0) + 'px');
  document.body.classList.toggle('kb-open', !!vv && window.innerHeight - vv.height > 150);
}
if (vk) vk.addEventListener('geometrychange', syncViewport);
if (window.visualViewport) {
  window.visualViewport.addEventListener('resize', syncViewport);
  window.visualViewport.addEventListener('scroll', syncViewport);
}
window.addEventListener('resize', syncViewport);

// ---------- Novità: finestra mostrata una volta sola dopo un aggiornamento ----------
// Per annunciare qualcosa di nuovo: aggiungi una voce IN CIMA all'elenco (id crescente: la data, poi '.2', '.3'… max 9 al giorno).
// Con `admin: true` la voce la vedono solo gli admin.
// Non cancellare le voci vecchie: chi salta degli aggiornamenti le vede tutte.
const NEWS = [
  {
    id: '2026-12-12.9',
    admin: true,
    items: [
      ['🚀', 'Rilascio dal web', 'Quando Claude finisce una proposta e i controlli di sicurezza automatici passano, nel riquadro 🤖 compare “Rilascia ora”: un tocco e va online (prima fa la copia dei dati, e se qualcosa non va torna da solo alla versione di prima). Dopo, “Torna alla versione di prima” annulla l’ultimo rilascio.'],
    ],
  },
  {
    id: '2026-12-12.8',
    items: [
      ['🎯', 'Dalla notifica alla scheda', 'Toccando una notifica si apre proprio l’evento, il sondaggio o la raccolta di cui parla (con i commenti, se è un commento). E tornando sull’app i contenuti si aggiornano subito, senza chiuderla.'],
    ],
  },
  {
    id: '2026-12-12.7',
    items: [
      ['🖼', 'Disegni nelle proposte', 'Quando scrivi una proposta puoi allegare fino a 4 disegni, schizzi o screenshot: foto dal telefono o file. Toccali per ingrandirli.'],
    ],
  },
  {
    id: '2026-12-12.6',
    items: [
      ['🧭', 'Barra in basso', 'Home, Chat, un ＋ per aggiungere, Eventi e Sondaggi: tutto a portata di pollice. Le altre sezioni sono riquadri in Home.'],
      ['👤', 'Impostazioni nel profilo', 'Tocca il cerchio con la tua iniziale in alto a destra: password, aspetto, notifiche e uscita sono lì.'],
      ['💬', 'Chat e inserimenti rinnovati', 'La chat ha un aspetto più familiare, stile WhatsApp. Aggiungere qualcosa è più guidato: campi grandi e un solo tasto in basso.'],
    ],
  },
  {
    id: '2026-12-12.5',
    items: [
      ['🧭', 'Eventi da organizzare', 'Hai un’idea ma non ancora una data? Crea un evento e spunta “Da organizzare”: gli altri dicono se ci stanno, poi chi l’ha creato apre un sondaggio su giorno e ora e sceglie la data con un tocco.'],
    ],
  },
  {
    id: '2026-12-12.4',
    items: [
      ['⏳', 'Promemoria per i sondaggi', 'Se non hai ancora votato, ricevi un avviso nelle 24 ore prima della chiusura (di giorno, con le notifiche attive). Chi mette una data di chiusura ora indica anche l’ora.'],
    ],
  },
  {
    id: '2026-12-12.3',
    admin: true, // solo per gli admin
    items: [
      ['🤖', 'Pareri di Claude sulle proposte', 'Quando qualcuno scrive una proposta, entro 5 minuti Claude ne scrive un parere (solo voi admin lo vedete) e vi arriva una notifica. Dalla scheda della proposta puoi toccare “Approva”, con una nota se vuoi: Claude prepara la funzione su un ramo a parte. Non va online da sola: per pubblicarla si rivede in una sessione con Claude.'],
    ],
  },
  {
    id: '2026-12-12.2',
    items: [
      ['🚀', 'Proposte per l’app', 'Hai un’idea per migliorare Bauswi? Scrivila nella nuova tab Proposte: gli altri possono appoggiarla con 👍 e noi le valutiamo una a una.'],
    ],
  },
  {
    id: '2026-12-12',
    items: [
      ['📊', 'Sondaggi', 'Crea un sondaggio con le risposte che vuoi, anche a scelta multipla e con una scadenza. Tutti ricevono una notifica e vedono chi ha votato cosa. In home trovi “Da votare”.'],
    ],
  },
  {
    id: '2026-12-11.3',
    items: [
      ['🔔', 'Promemoria per le quote', 'Chi non ha ancora pagato una raccolta fondi riceve un avviso (vicino alla scadenza, o ogni settimana se non c’è). Chi organizza può anche sollecitare a mano con un tocco.'],
    ],
  },
  {
    id: '2026-12-11.2',
    items: [
      ['🎨', 'Nuovo look', 'Palette havana e blu navy, con il tema scuro (si adatta al telefono, oppure scegli tu da “Il mio account” → Aspetto). E il logo ora brilla ✨'],
    ],
  },
  {
    id: '2026-12-11',
    items: [
      ['🎉', 'Eventi per tutto', 'Quando crei un evento scegli che tipo è: cinema, pranzo, cena, festa, gita… Pranzi & cene e cinema ora stanno qui, e puoi filtrare per tipo.'],
      ['💰', 'Raccolte fondi', 'Segna quanto si deve dare a testa per un evento o un regalo. Ognuno tocca “Ho pagato”, e chi organizza può escludere chi non deve vederla (perfetta per le sorprese).'],
      ['🎬', 'Film & serie da vedere', 'Ora sono una lista di consigli: quando l’hai guardato lo segni “Visto”.'],
    ],
  },
];
function maybeShowNews() {
  if (!state.user || document.querySelector('.overlay')) return;
  const key = 'bauswi_news_' + state.user.id;
  let seen;
  try { seen = localStorage.getItem(key) || ''; localStorage.setItem(key, NEWS[0].id); } catch { return; } // senza localStorage non la mostro, per non ripeterla sempre
  const fresh = NEWS.filter((n) => n.id > seen && (!n.admin || state.user.is_admin)); // tutte le novità uscite dall'ultima volta che ha aperto l'app, mai solo l'ultima
  if (!fresh.length) return;
  const close = modal([
    h('h2', {}, '✨ Novità'),
    h('p', { class: 'muted' }, 'Bauswi è stato aggiornato. Ecco cosa c’è di nuovo:'),
    h('ul', { class: 'news' }, fresh.flatMap((n) => n.items).map(([ic, t, d]) => h('li', {},
      h('span', { class: 'news-ic', 'aria-hidden': 'true' }, ic), h('div', {}, h('b', {}, t), h('p', {}, d))))),
    h('div', { class: 'modal-actions' }, h('button', { class: 'btn', type: 'button', onclick: () => close() }, 'Ok, capito')),
  ], 'keep'); // toccando una notifica non si chiude
}

// ---------- Avvio ----------
async function boot() {
  try {
    const { user } = await api('GET', '/api/me');
    state.user = user;
    await loadItems();
    syncPush();
  } catch { state.user = null; }
  window.addEventListener('hashchange', () => {
    const { id } = parseHash();
    openHash();
    if (!id) autoRefresh(); // cambiando sezione si vedono subito le novità
  });
  await takeNotification(true);
  await openHash();
  maybeShowNews();
  navigator.serviceWorker?.addEventListener('message', (e) => { if (e.data?.type === 'notifica') openNotification(e.data); });
  navigator.serviceWorker?.startMessages();
  // tornando sull'app (senza chiuderla) si aggiorna subito
  let woke = 0;
  const wake = () => {
    if (document.hidden) return;
    takeNotification();
    setTimeout(takeNotification, 1000); // a volte l'app torna davanti prima che il service worker abbia scritto
    if (Date.now() - woke < 2000) return; // più eventi insieme: aggiorno una volta
    woke = Date.now();
    autoRefresh();
  };
  document.addEventListener('visibilitychange', wake);
  for (const ev of ['pageshow', 'focus', 'online']) window.addEventListener(ev, wake);
  setInterval(autoRefresh, 30000);
}

// ---------- Render ----------
function render() {
  document.body.classList.toggle('in-chat', !!state.user && state.route === 'chat');
  syncViewport();
  app.replaceChildren();
  if (!state.user) return app.append(loginView());
  app.append(shell());
}

function loginView() {
  const err = h('div', { class: 'error hidden', role: 'alert' });
  const user = h('input', { type: 'text', id: 'u', autocomplete: 'username', autocapitalize: 'none', autocorrect: 'off', required: true, autofocus: true });
  const pass = h('input', { type: 'password', id: 'p', autocomplete: 'current-password', required: true });
  const btn = h('button', { class: 'btn block', type: 'submit' }, 'Entra');
  const form = h('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      btn.disabled = true; err.classList.add('hidden');
      try {
        const { user: u } = await api('POST', '/api/login', { username: user.value, password: pass.value });
        state.user = u;
        await loadItems();
        await openHash();
        syncPush();
        maybeShowNews();
      } catch (ex) {
        err.textContent = ex.message; err.classList.remove('hidden'); btn.disabled = false; pass.value = ''; pass.focus();
      }
    },
  },
  h('label', { for: 'u' }, 'Nome utente'), user,
  h('label', { for: 'p' }, 'Password'), pass,
  err, btn);
  return h('div', { class: 'login-wrap' },
    h('div', { class: 'login-brand' }, h('div', { class: 'logo' }, 'Bauswi'), h('p', {}, 'La bacheca di tutti noi')),
    h('div', { class: 'login-card' }, form));
}

function bottomNav() {
  const route = state.route;
  const unread = state.chatLast > chatSeen() && route !== 'chat';
  const link = (k, icon, label) => {
    // le sezioni che si aprono dai riquadri fanno parte della Home
    const on = k === route || (k === 'home' && HOME_TYPES.includes(route));
    return h('a', { href: `#/${k}`, class: on ? 'active' : '', 'aria-current': k === route ? 'page' : false },
      h('span', { class: 'nav-ic', 'aria-hidden': 'true' }, icon, k === 'chat' && unread ? h('span', { class: 'dot', title: 'Nuovi messaggi' }) : null),
      h('span', {}, label));
  };
  return h('nav', { class: 'bottom', 'aria-label': 'Menu principale' },
    h('div', { class: 'bottom-inner' },
      link('home', '🏠', 'Home'),
      link('chat', '💬', 'Chat'),
      h('button', { class: 'plus', type: 'button', 'aria-label': 'Aggiungi', title: 'Aggiungi', onclick: createMenu }, h('span', {}, '＋')),
      BAR_TYPES.map((k) => link(k, TYPES[k].icon, TYPES[k].label))));
}

function shell() {
  const route = state.route;
  const header = h('header', { class: 'top' },
    h('div', { class: 'top-inner' },
      h('a', { class: 'logo', href: '#/home' }, 'Bauswi'),
      h('div', { class: 'who' },
        h('span', { class: 'muted' }, state.user.display_name),
        h('button', { class: 'avatar', title: 'Profilo e impostazioni', 'aria-label': 'Profilo e impostazioni', onclick: accountModal }, initial(state.user)))));
  let main;
  if (route === 'chat') main = chatView();
  else if (route === 'admin' && state.user.is_admin) main = adminView();
  else if (TYPES[route]) main = listView(route);
  else main = homeView();
  const wrap = h('div', { class: route === 'chat' ? 'chat-shell' : false }, header, h('main', { class: route === 'chat' ? 'chat-main' : false }, main));
  wrap.append(bottomNav());
  return wrap;
}

// ---------- Chat ----------
const chatSeenKey = () => 'bauswi_chat_seen_' + state.user.id;
function chatSeen() { try { return Number(localStorage.getItem(chatSeenKey())) || 0; } catch { return 0; } }
function markChatSeen(id) { try { if (id > chatSeen()) localStorage.setItem(chatSeenKey(), String(id)); } catch {} }
const coarse = window.matchMedia('(pointer: coarse)').matches;
const msgTime = (m) => new Date(m.created_at.replace(' ', 'T') + 'Z');
function dayLabel(d) {
  const t = new Date(); t.setHours(0, 0, 0, 0);
  const x = new Date(d); x.setHours(0, 0, 0, 0);
  const diff = Math.round((t - x) / 864e5);
  if (diff === 0) return 'Oggi';
  if (diff === 1) return 'Ieri';
  return d.toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' });
}
// testo con link cliccabili (solo http/https), sempre come nodi di testo: nessun HTML
function linkify(text) {
  const out = [];
  let last = 0;
  for (const m of text.matchAll(/https?:\/\/[^\s<]+/g)) {
    out.push(text.slice(last, m.index));
    const url = m[0].replace(/[.,;:!?)]+$/, '');
    out.push(h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, url));
    last = m.index + url.length;
  }
  out.push(text.slice(last));
  return out;
}

function chatView() {
  const C = state.chat;
  const list = h('div', { class: 'msgs', role: 'log', 'aria-live': 'polite' });
  const more = h('button', { class: 'chip more hidden', type: 'button' }, '⬆ Messaggi precedenti');
  let hasMore = false, busy = false;

  const nearBottom = () => list.scrollHeight - list.scrollTop - list.clientHeight < 140;
  const toBottom = () => { list.scrollTop = list.scrollHeight; };

  function draw(stick) {
    const nodes = [];
    let prevDay = '', prevUser = null;
    for (const m of C.msgs) {
      const d = msgTime(m);
      const day = d.toDateString();
      if (day !== prevDay) { nodes.push(h('div', { class: 'day' }, h('span', {}, dayLabel(d)))); prevDay = day; prevUser = null; }
      nodes.push(msgNode(m, prevUser !== m.user_id));
      prevUser = m.user_id;
    }
    if (!nodes.length) nodes.push(h('div', { class: 'empty' }, 'Ancora nessun messaggio. Scrivi il primo! 👋'));
    list.replaceChildren(more, h('p', { class: 'chat-hint' }, 'Tieni premuto un messaggio per trasformarlo in evento. Restano gli ultimi 1000.'), ...nodes);
    more.classList.toggle('hidden', !hasMore);
    if (C.msgs.length) markChatSeen(C.msgs[C.msgs.length - 1].id);
    if (stick) toBottom();
  }

  function msgNode(m, first) {
    const mine = m.user_id === state.user.id;
    // come su WhatsApp: nome e ora stanno dentro il fumetto
    const bubble = h('div', { class: 'bubble', tabindex: '0', title: 'Tieni premuto per le opzioni' },
      !mine && first ? h('span', { class: 'msg-name' }, m.author) : null,
      linkify(m.body),
      h('span', { class: 'msg-time' }, msgTime(m).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })));
    let timer = null, sx = 0, sy = 0;
    const cancel = () => { if (timer) { clearTimeout(timer); timer = null; } };
    bubble.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      sx = e.clientX; sy = e.clientY;
      timer = setTimeout(() => { timer = null; if (navigator.vibrate) navigator.vibrate(15); msgMenu(m); }, 450);
    });
    bubble.addEventListener('pointermove', (e) => { if (timer && Math.hypot(e.clientX - sx, e.clientY - sy) > 10) cancel(); });
    for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) bubble.addEventListener(ev, cancel);
    bubble.addEventListener('contextmenu', (e) => { e.preventDefault(); cancel(); msgMenu(m); });
    bubble.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target === bubble) { e.preventDefault(); msgMenu(m); } });
    return h('div', { class: 'msg ' + (mine ? 'mine' : 'other') + (first ? ' first' : '') },
      bubble,
      m.item_id && m.item_title ? h('a', { class: 'msg-link', href: `#/${m.item_type}` }, `${TYPES[m.item_type]?.icon || '📌'} ${m.item_title}`) : null);
  }

  async function load(opts = {}) {
    if (busy) return;
    busy = true;
    try {
      const last = C.msgs.length ? C.msgs[C.msgs.length - 1].id : 0;
      if (opts.older) {
        const { messages, limit } = await api('GET', `/api/chat?before=${C.msgs[0].id}&limit=60`);
        C.msgs = [...messages, ...C.msgs]; hasMore = messages.length >= limit;
        const h0 = list.scrollHeight, t0 = list.scrollTop;
        draw(false);
        list.scrollTop = t0 + list.scrollHeight - h0;
      } else if (opts.full || !last) {
        const keep = Math.max(60, C.msgs.length);
        const stick = !last || nearBottom();
        const { messages, limit } = await api('GET', `/api/chat?limit=${Math.min(keep, 1000)}`);
        const changed = JSON.stringify(messages.map((x) => [x.id, x.item_id])) !== JSON.stringify(C.msgs.map((x) => [x.id, x.item_id]));
        C.msgs = messages; hasMore = messages.length >= limit && limit < 1000;
        if (changed || !last) draw(stick);
      } else {
        const { messages } = await api('GET', `/api/chat?after=${last}`);
        if (messages.length) { const stick = nearBottom(); C.msgs = [...C.msgs, ...messages]; draw(stick); }
      }
    } catch (e) { if (!opts.quiet) toast(e.message); } finally { busy = false; }
  }
  more.addEventListener('click', () => load({ older: true }));

  // composer
  const input = h('textarea', {
    rows: '1', maxlength: '2000', placeholder: 'Scrivi un messaggio…', 'aria-label': 'Messaggio', value: C.draft,
    enterkeyhint: 'send', autocapitalize: 'sentences',
  });
  const fit = () => { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 140) + 'px'; };
  input.addEventListener('input', () => { C.draft = input.value; fit(); });
  const send = h('button', { class: 'btn send', type: 'submit', 'aria-label': 'Invia', onmousedown: (e) => e.preventDefault() }, '➤');
  const form = h('form', {
    class: 'composer',
    onsubmit: async (e) => {
      e.preventDefault();
      const body = input.value.trim();
      if (!body || send.disabled) return;
      send.disabled = true;
      try {
        await api('POST', '/api/chat', { body });
        input.value = ''; C.draft = ''; fit();
        busy = false; await load(); toBottom();
      } catch (ex) { toast(ex.message); } finally { send.disabled = false; input.focus(); }
    },
  }, input, send);
  // Invio = invia; Maiusc+Invio = a capo. Su Android la tastiera spesso non manda "keydown" affidabili,
  // quindi intercetto anche l'inserimento dell'a-capo.
  let shiftHeld = false;
  input.addEventListener('keyup', (e) => { if (e.key === 'Shift') shiftHeld = false; });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Shift') shiftHeld = true;
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); }
  });
  input.addEventListener('beforeinput', (e) => {
    if (e.inputType === 'insertLineBreak' && !shiftHeld) { e.preventDefault(); form.requestSubmit(); }
  });

  // aggiornamento: nuovi messaggi ogni 3 s, riallineamento completo ogni 15 s
  let ticks = 0;
  const timer = setInterval(() => {
    if (!list.isConnected) return clearInterval(timer);
    if (document.hidden) return;
    ticks++;
    load({ full: ticks % 5 === 0, quiet: true });
  }, 3000);

  const wrap = h('div', { class: 'chat' }, list, form);
  if (C.msgs.length) draw(true);
  load({ full: true }).then(() => { if (!coarse && !C.draft) input.focus({ preventScroll: true }); });
  setTimeout(fit, 0);
  return wrap;
}

function msgMenu(m) {
  if (document.querySelector('.overlay')) return;
  const me = state.user;
  const first = m.body.split('\n').find((l) => l.trim()) || m.body;
  const convert = (type) => {
    close();
    const long = m.body.trim().includes('\n') || m.body.trim().length > 120;
    itemModal(type, null, { messageId: m.id, values: { title: first.trim().slice(0, 120), notes: long ? m.body.trim() : '' } });
  };
  const btn = (label, fn, cls = 'ghost') => h('button', { class: 'btn ' + cls, type: 'button', onclick: fn }, label);
  const items = [];
  if (m.item_id && m.item_title) {
    items.push(btn(`${TYPES[m.item_type]?.icon || '📌'} Vai a “${m.item_title}”`, () => { close(); location.hash = `#/${m.item_type}`; }, 'soft'));
  } else {
    items.push(btn('🎉 Trasforma in evento', () => convert('evento'), 'soft'));
  }
  items.push(btn('📋 Copia testo', async () => { close(); try { await navigator.clipboard.writeText(m.body); toast('Copiato ✓'); } catch { toast('Copia non riuscita'); } }));
  if (me.is_admin || me.id === m.user_id) {
    items.push(btn('🗑 Elimina messaggio', async () => {
      if (!confirm('Eliminare questo messaggio?')) return;
      close();
      try {
        await api('DELETE', `/api/chat/${m.id}`);
        state.chat.msgs = state.chat.msgs.filter((x) => x.id !== m.id);
        render();
      } catch (ex) { toast(ex.message); }
    }, 'danger'));
  }
  items.push(btn('Chiudi', () => close()));
  const close = modal([
    h('h2', {}, m.author),
    h('p', { class: 'msg-preview' }, clipText(m.body, 160)),
    h('div', { class: 'sheet' }, items),
  ]);
}
const clipText = (t, n) => (t.length > n ? t.slice(0, n - 1) + '…' : t);

// ---------- Menu "Aggiungi" (tasto ＋ della barra in basso) ----------
function createMenu() {
  if (document.querySelector('.overlay')) return;
  const close = modal([
    h('h2', {}, 'Cosa vuoi aggiungere?'),
    h('div', { class: 'sheet' }, [
      ...PLUS_TYPES.map((k) => h('button', {
        class: 'btn soft', type: 'button', onclick: () => { close(); itemModal(k); },
      }, `${TYPES[k].icon} ${TYPES[k].one}`, h('small', { class: 'sheet-hint' }, TYPES[k].hint))),
      h('button', { class: 'btn ghost', type: 'button', onclick: () => close() }, 'Annulla'),
    ]),
  ]);
}

// ---------- Home ----------
const isEventLike = (i) => i.type === 'evento';
function upcoming() {
  const t = today();
  return state.items
    .filter((i) => isEventLike(i) && i.date >= t)
    .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
}
// raccolte fondi aperte in cui devo ancora versare la quota
// sondaggi aperti a cui non ho ancora risposto
const toVote = () => state.items.filter((i) => i.type === 'sondaggio' && !i.poll.closed && !i.poll.options.some((o) => o.votes.some((v) => v.user_id === state.user.id)));
const toPay = () => state.items.filter((i) => i.type === 'colletta' && !i.done && i.fund?.payers.some((p) => p.user_id === state.user.id && !p.paid));
// Riga compatta (solo titolo e tipo): al tocco si apre la scheda completa
function compactRow(it, list) {
  const key = list + it.id; // la stessa scheda può stare in due elenchi: si aprono separatamente
  let open = state.expanded.has(key);
  const wrap = h('div', { class: 'row-item' });
  const body = h('div', { class: 'row-body' });
  const btn = h('button', {
    class: 'row-btn', type: 'button',
    onclick: () => {
      open = !open;
      open ? state.expanded.add(key) : state.expanded.delete(key);
      fill();
    },
  },
  h('span', { class: 'row-ic', 'aria-hidden': 'true' }, iconOf(it)),
  h('span', { class: 'row-title' }, it.title),
  it.date ? h('span', { class: 'row-date' }, (it.type === 'colletta' || it.type === 'sondaggio' ? '⏳' : '') + shortDate(it.date)) : null,
  h('span', { class: 'row-type' }, labelOf(it)),
  h('span', { class: 'row-chev', 'aria-hidden': 'true' }, '▾'));
  function fill() {
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    wrap.classList.toggle('open', open);
    body.replaceChildren(...(open ? [card(it, { hideTitle: true })] : []));
  }
  fill();
  wrap.append(btn, body);
  return wrap;
}
function homeView() {
  const frag = h('div', {});
  const first = state.user.display_name.split(' ')[0];
  frag.append(h('h1', {}, `Ciao ${first}! 👋`));
  frag.append(h('nav', { class: 'tiles', 'aria-label': 'Sezioni' }, HOME_TYPES.map((k) => h('a', { class: 'tile', href: `#/${k}` },
    h('span', { class: 'tile-ic', 'aria-hidden': 'true' }, TYPES[k].icon),
    h('span', {}, TYPES[k].label)))));
  const due = toPay();
  if (due.length) {
    frag.append(h('h2', { class: 'section' }, '💰 Da pagare'));
    frag.append(h('div', { class: 'list compact' }, due.map((i) => compactRow(i, 'd'))));
  }
  const vote = toVote();
  if (vote.length) {
    frag.append(h('h2', { class: 'section' }, '🗳 Da votare'));
    frag.append(h('div', { class: 'list compact' }, vote.map((i) => compactRow(i, 'v'))));
  }
  const plan = state.items.filter((i) => i.type === 'evento' && i.extra.da_org);
  if (plan.length) {
    frag.append(h('h2', { class: 'section' }, '🧭 Da organizzare'));
    frag.append(h('div', { class: 'list compact' }, plan.map((i) => compactRow(i, 'o'))));
  }
  const up = upcoming().slice(0, 6);
  frag.append(h('h2', { class: 'section' }, '📅 Prossimi appuntamenti'));
  frag.append(up.length ? h('div', { class: 'list compact' }, up.map((i) => compactRow(i, 'u'))) : h('div', { class: 'empty' }, 'Niente in programma. Organizza qualcosa! 🎉'));

  const shown = new Set([...up, ...due, ...vote, ...plan].map((i) => i.id));
  const recent = state.items.filter((i) => !shown.has(i.id) && i.type !== 'proposta').slice(0, 8); // senza ripetere quelli già sopra
  frag.append(h('h2', { class: 'section' }, '🆕 Ultime novità'));
  frag.append(recent.length ? h('div', { class: 'list compact' }, recent.map((i) => compactRow(i, 'r'))) : h('div', { class: 'empty' }, 'Ancora nessun contenuto: aggiungi il primo!'));
  return frag;
}

// ---------- Liste ----------
function listView(type) {
  const T = TYPES[type];
  const inPlus = PLUS_TYPES.includes(type);
  const f = state.filter[type] ||(T.dated ? 'next' : T.defaultFilter || 'all');
  const setF = (v) => { state.filter[type] = v; render(); };
  const chips = T.dated
    ? [['next', 'Prossimi'], ['past', 'Passati'], ['all', 'Tutti']]
    : T.doneLabel ? [['all', 'Tutti'], ['todo', T.todoLabel || 'Da fare'], ['done', T.doneFilter || T.doneLabel]] : [];
  const search = h('input', {
    type: 'text', placeholder: 'Cerca…', value: state.search, 'aria-label': 'Cerca',
    oninput: (e) => { state.search = e.target.value; renderList(); },
  });
  const kindSel = T.kinds ? h('select', {
    class: 'kind-sel', 'aria-label': 'Tipo di evento',
    onchange: (e) => { state.kindFilter = e.target.value; renderList(); },
  }, h('option', { value: '' }, 'Tutti i tipi'), KINDS.map(([k, ic]) => h('option', { value: k, selected: state.kindFilter === k }, `${ic} ${k}`))) : null;
  const listBox = h('div', {});
  const renderList = () => {
    const q = state.search.trim().toLowerCase();
    const t = today();
    let items = state.items.filter((i) => i.type === type);
    if (T.kinds && state.kindFilter) items = items.filter((i) => i.extra.kind === state.kindFilter);
    if (T.dated) {
      if (f === 'next') items = items.filter((i) => !i.date || i.date >= t);
      if (f === 'past') items = items.filter((i) => i.date && i.date < t);
      items.sort((a, b) => f === 'past' ? (b.date + b.time).localeCompare(a.date + a.time) : (a.date || '9').concat(a.time).localeCompare((b.date || '9').concat(b.time)));
    } else {
      if (f === 'todo') items = items.filter((i) => !isClosed(i));
      if (f === 'done') items = items.filter(isClosed);
      items.sort((a, b) => isClosed(a) - isClosed(b)); // quelli già fatti/visti in fondo (l'ordine resta dal più recente)
    }
    if (q) items = items.filter((i) => [i.title, i.notes, i.place, i.author, ...Object.values(i.extra)].join(' ').toLowerCase().includes(q));
    listBox.replaceChildren(items.length
      ? h('div', { class: 'list' }, items.map(card))
      : h('div', { class: 'empty' }, q ? 'Nessun risultato.' : `Ancora nulla qui. Premi ${inPlus ? 'il ＋ in basso' : `“＋ ${T.one}”`} per aggiungere!`));
  };
  renderList();
  return h('div', {},
    h('div', { class: 'page-head' }, h('h1', {}, `${T.icon} ${T.label}`),
      inPlus ? null : h('button', { class: 'btn small', type: 'button', onclick: () => itemModal(type) }, `＋ ${T.one}`)),
    h('div', { class: 'filters' }, search, kindSel, chips.map(([k, l]) => h('button', { class: 'chip' + (f === k ? ' on' : ''), onclick: () => setF(k) }, l))),
    listBox);
}

// ---------- Raccolta fondi: chi deve versare, chi ha già pagato ----------
function fundBox(it) {
  const me = state.user, payers = it.fund.payers;
  const isOwner = me.id === it.user_id, canManage = isOwner || me.is_admin;
  const quota = Number(it.extra.quota);
  const nPaid = payers.filter((p) => p.paid).length;
  const setPaid = async (uid, paid) => {
    try { await api('PUT', `/api/items/${it.id}/paid`, { user_id: uid, paid }); toast(paid ? 'Segnato come pagato ✓' : 'Pagamento annullato'); await refresh(); } catch (e) { toast(e.message); }
  };
  const bar = h('div', { class: 'bar', role: 'img', 'aria-label': `${nPaid} su ${payers.length} hanno pagato` }, h('span', {}));
  bar.firstChild.style.width = (payers.length ? Math.round((nPaid / payers.length) * 100) : 0) + '%';
  const box = h('div', { class: 'fund' },
    h('div', { class: 'fund-sum' }, h('b', {}, money(quota)), ' a testa',
      payers.length ? h('span', { class: 'muted' }, ` · pagato ${money(quota * nPaid)} su ${money(quota * payers.length)}`) : h('span', { class: 'muted' }, ' · nessuno deve versare')),
    payers.length ? bar : null);
  const mine = payers.find((p) => p.user_id === me.id);
  if (mine) {
    box.append(h('div', { class: 'fund-me' + (mine.paid ? ' ok' : '') },
      h('span', {}, mine.paid ? `✅ Hai pagato ${money(quota)}` : `Tu devi versare ${money(quota)}`),
      h('button', { class: 'btn small ' + (mine.paid ? 'ghost' : ''), type: 'button', onclick: () => setPaid(me.id, !mine.paid) }, mine.paid ? 'Annulla' : '✅ Ho pagato')));
  } else if (isOwner) {
    box.append(h('p', { class: 'muted fund-note' }, 'Raccogli tu: gli altri segnano quando hanno versato, ma puoi segnarlo anche tu.'));
  }
  if (payers.length) {
    box.append(h('ul', { class: 'payers' }, payers.map((p) => h('li', { class: p.paid ? 'paid' : '' },
      h('span', {}, (p.paid ? '✅ ' : '⏳ ') + p.name),
      canManage && p.user_id !== me.id
        ? h('button', { class: 'chip small', type: 'button', onclick: () => setPaid(p.user_id, !p.paid) }, p.paid ? 'Annulla' : 'Segna pagato')
        : null))));
  }
  const unpaid = payers.filter((p) => !p.paid).length;
  if (canManage && unpaid && !it.done) {
    box.append(h('button', {
      class: 'btn small soft nudge', type: 'button',
      onclick: async (e) => {
        e.currentTarget.disabled = true;
        try {
          const r = await api('POST', `/api/items/${it.id}/nudge`, {});
          toast(r.reached >= r.to ? `Promemoria inviato a ${r.to} ${r.to === 1 ? 'persona' : 'persone'} ✓` : `Inviato a ${r.reached} su ${r.to}: gli altri non hanno le notifiche attive`);
        } catch (ex) { toast(ex.message); }
        e.currentTarget.disabled = false;
      },
    }, `🔔 Sollecita chi non ha pagato (${unpaid})`));
  }
  if (it.fund.excluded?.length) box.append(h('p', { class: 'muted fund-note' }, '🙈 Non la vedono: ' + it.fund.excluded.map((e) => e.name).join(', ')));
  return box;
}

// ---------- Sondaggio: risposte, voti, chi ha votato cosa ----------
function pollBox(it) {
  const me = state.user, P = it.poll;
  const total = new Set(P.options.flatMap((o) => o.votes.map((v) => v.user_id))).size;
  const mine = new Set(P.options.filter((o) => o.votes.some((v) => v.user_id === me.id)).map((o) => o.id));
  const max = Math.max(0, ...P.options.map((o) => o.votes.length));
  const vote = async (id) => {
    let sel = new Set(mine);
    if (P.multi) { sel.has(id) ? sel.delete(id) : sel.add(id); } else sel = sel.has(id) ? new Set() : new Set([id]);
    try { await api('PUT', `/api/items/${it.id}/vote`, { option_ids: [...sel] }); await refresh(); } catch (e) { toast(e.message); refresh(); }
  };
  const box = h('div', { class: 'poll' }, h('p', { class: 'muted poll-note' }, P.closed ? '🔒 Sondaggio chiuso' : P.multi ? 'Puoi scegliere più risposte' : 'Scegli una risposta'));
  // sondaggio sulla data: chi organizza l'evento (o un admin) sceglie quella buona
  const ev = eventOf(it);
  const canPick = !!ev?.extra.da_org && (me.is_admin || me.id === ev.user_id);
  const pick = async (o) => {
    if (!confirm(`Fissare “${ev.title}” per ${fmtDate(o.date, o.time)}?`)) return;
    try { await api('PUT', `/api/items/${it.id}/choose`, { option_id: o.id }); toast('Data fissata ✓'); await refresh(); } catch (e) { toast(e.message); refresh(); }
  };
  for (const o of P.options) {
    const n = o.votes.length, on = mine.has(o.id);
    const bar = h('span', { class: 'poll-bar', 'aria-hidden': 'true' });
    bar.style.width = (total ? Math.round((n / total) * 100) : 0) + '%';
    box.append(h('div', { class: 'poll-opt' + (on ? ' on' : '') + (P.closed && n === max && n > 0 ? ' win' : '') },
      h('button', { class: 'poll-btn', type: 'button', disabled: P.closed, 'aria-pressed': on, onclick: () => vote(o.id) },
        bar,
        h('span', { class: 'poll-mark', 'aria-hidden': 'true' }, P.multi ? (on ? '☑' : '☐') : (on ? '◉' : '○')),
        h('span', { class: 'poll-text' }, o.text),
        h('span', { class: 'poll-n' }, n ? String(n) : '')),
      n ? h('div', { class: 'poll-who' }, o.votes.map((v) => v.name).join(', ')) : null,
      canPick && o.date >= today() ? h('button', { class: 'chip small poll-pick', type: 'button', onclick: () => pick(o) }, '📌 Scegli questa data') : null));
  }
  box.append(h('p', { class: 'muted poll-note' }, total ? `${total} ${total === 1 ? 'persona ha votato' : 'persone hanno votato'}` : 'Nessun voto ancora'));
  return box;
}

// ---------- Proposta: parere di Claude e OK dell'admin (solo admin) ----------
let reviewPoll = 0;
function reviewBox(it) {
  const R = it.review;
  const act = async (action, extra = {}) => {
    try { await api('PUT', `/api/items/${it.id}/review`, { action, ...extra }); await refresh(); } catch (e) { toast(e.message); }
  };
  const box = h('div', { class: 'review' }, h('b', { class: 'review-h' }, '🤖 Claude (solo admin)'));
  const msg = (t) => box.append(h('p', { class: 'muted review-note' }, t));
  const btn = (label, fn, cls = '') => h('button', { class: 'btn small ' + cls, type: 'button', onclick: fn }, label);
  if (R.state === 'pending') {
    msg('In coda: Claude leggerà la proposta entro pochi minuti e scriverà un parere.');
    box.append(h('div', { class: 'review-actions' }, btn('Non serve', () => act('decline'), 'ghost')));
  } else if (R.state === 'reviewing') msg('Claude la sta leggendo…');
  else if (R.state === 'reviewed' || R.state === 'failed') {
    if (R.state === 'failed') box.append(h('p', { class: 'review-fail' }, '⚠️ Implementazione non riuscita: ' + (R.summary || 'errore sconosciuto')));
    if (R.parere) box.append(h('p', { class: 'review-text' }, (R.effort ? `Lavoro ${R.effort}. ` : '') + R.parere));
    const note = h('textarea', { placeholder: 'Nota per Claude (facoltativa): “sì, ma senza…”, “solo per gli admin”…', maxlength: 1000, 'aria-label': 'Nota per Claude' });
    box.append(note, h('div', { class: 'review-actions' },
      btn(R.state === 'failed' ? '🔁 Riprova' : '✅ Approva: implementala', () => act('approve', { note: note.value })),
      btn('Non ora', () => act('decline'), 'ghost'),
      btn('Rivaluta', () => act('reevaluate'), 'ghost')));
  } else if (R.state === 'approved') {
    msg('✅ Approvata. Claude la prepara entro pochi minuti, su una copia di prova: nulla va online da solo.');
    if (R.note) box.append(h('p', { class: 'review-text' }, 'Tua nota: ' + R.note));
  } else if (R.state === 'implementing') msg('🛠 Claude ci sta lavorando…');
  else if (R.state === 'implemented' || R.state === 'release_failed') {
    const legacy = !R.check && !R.safe; // proposte preparate prima del rilascio dal web
    if (R.state === 'release_failed') box.append(h('p', { class: 'review-fail' }, '⚠️ Rilascio non riuscito: ' + (R.release_note || 'errore sconosciuto')));
    box.append(h('p', { class: 'review-text' }, '🛠 Pronta in anteprima' + (R.branch ? ` (ramo ${R.branch})` : '') + '. ' + (R.summary || '')));
    if (R.files?.length) box.append(h('p', { class: 'muted review-note' }, 'File toccati: ' + R.files.join(', ')));
    const actions = [];
    if (R.safe) {
      box.append(h('p', { class: 'review-ok' }, '✅ Controlli automatici superati. ' + R.check));
      actions.push(btn('🚀 Rilascia ora', () => {
        if (confirm('Metto online questa proposta?\n\nPrima faccio una copia dei dati. Il sito si riavvia per qualche secondo; se qualcosa non va torna da solo alla versione di prima.')) act('release');
      }));
    } else if (legacy) {
      box.append(h('p', { class: 'muted review-note' }, `Per metterla online, in una sessione con Claude scrivi: “rilascia ${R.branch || '#' + it.id}”. Prima la rivede e prova.`));
    } else {
      box.append(h('p', { class: 'review-fail' }, '⚠️ Serve un controllo a mano. ' + R.check),
        h('p', { class: 'muted review-note' }, `Per metterla online, in una sessione con Claude scrivi: “rilascia ${R.branch || '#' + it.id}”: la rivede e prova lui.`));
    }
    actions.push(btn('Rivaluta', () => act('reevaluate'), 'ghost'));
    box.append(h('div', { class: 'review-actions' }, actions));
  } else if (R.state === 'release_requested') msg('🚀 Rilascio in coda: parte entro un minuto. Il sito si riavvia per qualche secondo.');
  else if (R.state === 'releasing') msg('🚀 Rilascio in corso… se la pagina non risponde per un attimo, è normale.');
  else if (R.state === 'released') {
    box.append(h('p', { class: 'review-ok' }, '🚀 Online' + (R.released_by ? ` (rilasciata da ${R.released_by})` : '') + '. ' + (R.release_note || '')));
    if (R.can_rollback) box.append(h('div', { class: 'review-actions' }, btn('↩️ Torna alla versione di prima', () => {
      if (confirm('Annullo questo rilascio e torno alla versione di prima?\n\nLe schede e i dati restano, cambia solo il codice. Il sito si riavvia per qualche secondo.')) act('rollback');
    }, 'ghost')));
  } else if (R.state === 'rollback_requested' || R.state === 'rolling_back') msg('↩️ Ripristino della versione precedente in corso…');
  else if (R.state === 'rolled_back') {
    box.append(h('p', { class: 'review-text' }, '↩️ ' + (R.release_note || 'Versione precedente ripristinata.')));
    box.append(h('div', { class: 'review-actions' }, btn('🔁 Rifai da capo', () => act('approve', { note: R.note || '' })), btn('Rivaluta', () => act('reevaluate'), 'ghost'), btn('Non ora', () => act('decline'), 'ghost')));
  } else if (R.state === 'declined') {
    msg('Non approvata.');
    box.append(h('div', { class: 'review-actions' }, btn('Rivaluta', () => act('reevaluate'), 'ghost')));
  }
  // mentre l'amministratore aspetta, la pagina si aggiorna da sola più spesso
  if (['approved', 'implementing', 'release_requested', 'releasing', 'rollback_requested', 'rolling_back'].includes(R.state)) {
    clearTimeout(reviewPoll);
    reviewPoll = setTimeout(autoRefresh, 8000);
  }
  return box;
}

// ---------- Scheda ----------
function card(it, opts = {}) {
  const T = TYPES[it.type];
  const rsvp = !!T.rsvp;
  const me = state.user;
  const canEdit = me.is_admin || me.id === it.user_id;
  const past = isEventLike(it) && it.date && it.date < today();
  const meta = [];
  if (it.type === 'evento' && it.extra.kind && it.extra.kind !== 'Altro') meta.push(h('span', {}, `${kindIcon(it.extra.kind)} ${it.extra.kind}`));
  if (it.date) meta.push(h('span', {}, T.fund ? '⏳ Entro il ' + fmtDate(it.date) : T.poll ? '⏳ Chiude ' + fmtDate(it.date, it.time) : '🗓 ' + fmtDate(it.date, it.time)));
  if (it.place) meta.push(h('span', {}, '📍 ' + it.place));
  if (it.extra.cucina) meta.push(h('span', {}, '🍴 ' + it.extra.cucina));
  if (it.extra.tipo) meta.push(h('span', {}, '🎞 ' + it.extra.tipo));
  if (it.extra.piattaforma) meta.push(h('span', {}, '📺 ' + it.extra.piattaforma));
  const linked = T.fund || T.poll ? eventOf(it) : null;
  const planning = it.type === 'evento' && !!it.extra.da_org;
  const datePoll = planning ? datePollOf(it) : null;
  if (linked) meta.push(h('span', {}, `${iconOf(linked)} ${linked.title}${linked.date ? ' · ' + fmtDate(linked.date) : ''}`));
  const link = safeUrl(it.url);
  const badges = [planning ? h('span', { class: 'badge' }, 'Da organizzare') : null, it.extra.stato ? h('span', { class: 'badge' }, it.extra.stato) : null, it.done && T.doneLabel ? h('span', { class: 'badge ok' }, '✓ ' + T.doneLabel) : null, past ? h('span', { class: 'badge' }, 'passato') : null, it.poll?.closed && !it.done ? h('span', { class: 'badge' }, 'Chiuso') : null];

  const el = h('article', { class: 'card' + (it.done ? ' done' : '') + (state.focus?.id === it.id ? ' focus' : ''), 'data-id': it.id },
    h('div', { class: 'card-head' },
      opts.hideTitle ? null : h('div', { class: 'card-ic', 'aria-hidden': 'true' }, iconOf(it)),
      h('div', { class: 'card-title' },
        opts.hideTitle ? null : h('h3', {}, it.title, ...badges),
        meta.length || (opts.hideTitle && badges.some(Boolean)) ? h('div', { class: 'meta' }, opts.hideTitle ? badges : null, meta) : null),
      canEdit ? h('button', { class: 'menu-btn', 'aria-label': 'Modifica', title: 'Modifica', onclick: () => itemModal(it.type, it) }, '✏️') : null),
    T.fund && it.fund ? fundBox(it) : null,
    T.poll && it.poll ? pollBox(it) : null,
    it.notes ? h('p', { class: 'notes' }, it.notes) : null,
    it.images?.length ? h('div', { class: 'prop-imgs' }, it.images.map((id) => h('button', { class: 'prop-img', type: 'button', 'aria-label': 'Ingrandisci l’immagine', onclick: () => lightbox(id) },
      h('img', { src: `/api/images/${id}`, alt: 'Immagine della proposta', loading: 'lazy' })))) : null,
    datePoll ? h('div', { class: 'date-poll' },
      h('b', {}, '🗳 Quando? Vota giorno e ora' + (datePoll.date && !datePoll.poll.closed ? ' · chiude ' + fmtDate(datePoll.date, datePoll.time) : '')),
      pollBox(datePoll)) : null,
    planning && !datePoll ? h('p', { class: 'muted poll-note date-poll' }, canEdit ? 'Quando hai visto chi ci sta, tocca “Proponi le date”.' : 'Di’ se ci stai: poi chi organizza aprirà un sondaggio sulla data.') : null,
    it.review && (!it.done || ['released', 'rollback_requested', 'rolling_back'].includes(it.review.state)) ? reviewBox(it) : null, // anche da "fatta": serve per annullare il rilascio
    it.extra.ingredienti ? h('div', { class: 'extra' }, h('b', {}, 'Ingredienti'), h('div', {}, it.extra.ingredienti)) : null,
    it.extra.procedimento ? h('div', { class: 'extra' }, h('b', {}, 'Procedimento'), h('div', {}, it.extra.procedimento)) : null,
    link ? h('p', { class: 'notes' }, h('a', { href: link, target: '_blank', rel: 'noopener noreferrer' }, '🔗 ' + hostOf(link))) : null);

  // Reazioni
  const actions = h('div', { class: 'actions' });
  const react = async (value) => {
    const mine = it.reactions.find((r) => r.user_id === me.id);
    try { await api('PUT', `/api/items/${it.id}/reaction`, { value: mine && mine.value === value ? null : value }); await refresh(); } catch (e) { toast(e.message); }
  };
  if (rsvp) {
    for (const [v, label] of planning ? RSVP_PLAN : RSVP) {
      const n = it.reactions.filter((r) => r.value === v).length;
      const on = it.reactions.some((r) => r.user_id === me.id && r.value === v);
      actions.append(h('button', { class: 'chip' + (on ? ' on' : ''), onclick: () => react(v), 'aria-pressed': on }, n ? `${label} · ${n}` : label));
    }
  } else if (T.like) {
    const likes = it.reactions.filter((r) => r.value === 'like');
    const on = likes.some((r) => r.user_id === me.id);
    actions.append(h('button', { class: 'chip' + (on ? ' on' : ''), onclick: () => react('like'), 'aria-pressed': on }, `👍 ${T.like}${likes.length ? ' · ' + likes.length : ''}`));
  }
  if (T.doneLabel && (T.adminDone ? me.is_admin : (!(T.fund || T.poll) || canEdit))) { // raccolta fondi e sondaggio li chiude solo chi li ha creati
    actions.append(h('button', {
      class: 'chip' + (it.done ? ' on-ok' : ''), 'aria-pressed': it.done,
      onclick: async () => { try { await api('PUT', `/api/items/${it.id}/done`, { done: !it.done }); await refresh(); } catch (e) { toast(e.message); } },
    }, (it.done ? '✓ ' : '') + T.doneLabel));
  }
  const open = state.openComments.has(it.id);
  actions.append(h('button', {
    class: 'chip' + (open ? ' on' : ''),
    onclick: () => { open ? state.openComments.delete(it.id) : state.openComments.add(it.id); render(); },
  }, `💬 ${it.comment_count || 'Commenta'}`));
  if (planning && canEdit && (!datePoll || datePoll.poll.closed)) {
    actions.append(h('button', {
      class: 'chip', type: 'button', title: 'Apri un sondaggio su giorno e ora',
      onclick: () => itemModal('sondaggio', null, { values: { title: clipText('Quando: ' + it.title, 120), extra: { event_id: String(it.id) } } }),
    }, datePoll ? '🗳 Proponi altre date' : '🗳 Proponi le date'));
  }
  if (it.type === 'evento') {
    actions.append(h('button', {
      class: 'chip', type: 'button', title: 'Quanto si deve dare a testa',
      onclick: () => itemModal('colletta', null, { values: { title: it.title, extra: { event_id: String(it.id) } } }),
    }, '💰 Raccolta fondi'));
  }
  el.append(actions);
  if (it.type === 'evento') {
    for (const f of state.items.filter((i) => i.type === 'colletta' && i.extra.event_id === String(it.id))) {
      const mine = f.fund?.payers.find((p) => p.user_id === me.id);
      el.append(h('a', { class: 'fund-link', href: '#/colletta' },
        `💰 ${f.title} · ${money(f.extra.quota)} a testa`, f.done ? ' · chiusa' : mine && !mine.paid ? ' · da pagare' : ''));
    }
  }

  const names = (v) => it.reactions.filter((r) => r.value === v).map((r) => r.name);
  if (rsvp) {
    const lines = [['going', planning ? 'Ci stanno' : 'Ci sono'], ['maybe', 'Forse'], ['no', planning ? 'Non ci stanno' : 'Non possono']].map(([v, l]) => names(v).length ? `${l}: ${names(v).join(', ')}` : null).filter(Boolean);
    if (lines.length) el.append(h('div', { class: 'people' }, lines.join(' — ')));
  } else if (names('like').length) {
    el.append(h('div', { class: 'people' }, names('like').join(', ')));
  }
  el.append(h('div', { class: 'byline' }, `${T.by || 'Aggiunto da'} ${it.author}`));
  if (open) el.append(commentsBox(it));
  return el;
}

function commentsBox(it) {
  const box = h('div', { class: 'comments' }, h('small', { class: 'muted' }, 'Caricamento…'));
  const load = async () => {
    try {
      const { comments } = await api('GET', `/api/items/${it.id}/comments`);
      const input = h('input', { type: 'text', placeholder: 'Scrivi un commento…', maxlength: 1000, 'aria-label': 'Commento' });
      const form = h('form', {
        class: 'comment-form',
        onsubmit: async (e) => {
          e.preventDefault();
          if (!input.value.trim()) return;
          try { await api('POST', `/api/items/${it.id}/comments`, { body: input.value }); await refresh(); } catch (ex) { toast(ex.message); }
        },
      }, input, h('button', { class: 'btn small', type: 'submit' }, 'Invia'));
      box.replaceChildren(
        ...comments.map((c) => h('div', { class: 'comment' },
          h('div', {}, h('small', {}, c.author + ' · ' + new Date(c.created_at.replace(' ', 'T') + 'Z').toLocaleString('it-IT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })), h('p', {}, c.body)),
          (state.user.is_admin || state.user.id === c.user_id)
            ? h('button', { class: 'menu-btn', 'aria-label': 'Elimina commento', onclick: async () => { try { await api('DELETE', `/api/comments/${c.id}`); await refresh(); } catch (ex) { toast(ex.message); } } }, '🗑')
            : null)),
        form);
      if (state.focus?.comments && state.focus.id === it.id && box.isConnected) { // arrivo da una notifica di commento
        state.focus.comments = false;
        box.scrollIntoView({ block: 'end' });
      }
    } catch (e) { box.textContent = e.message; }
  };
  load();
  return box;
}

// ---------- Immagini nelle proposte ----------
const MAX_IMAGES = 4;
// la foto del telefono pesa troppo: si riduce (lato lungo 1600 px, JPEG) prima di inviarla
async function shrinkImage(file) {
  const bmp = await createImageBitmap(file).catch(() => null);
  if (!bmp) throw new Error(`“${file.name}” non sembra un'immagine`);
  const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bmp.width * k)); canvas.height = Math.max(1, Math.round(bmp.height * k));
  const g = canvas.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, canvas.width, canvas.height); // i disegni trasparenti diventano su fondo bianco
  g.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  let blob = null;
  for (const q of [0.88, 0.72, 0.55]) {
    blob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', q));
    if (blob && blob.size <= 3.5e6) return { blob, canvas };
  }
  throw new Error(`“${file.name}” è troppo pesante`);
}
function lightbox(id) {
  const close = modal([
    h('img', { class: 'lightbox-img', src: `/api/images/${id}`, alt: 'Immagine della proposta' }),
    h('div', { class: 'modal-actions' }, h('button', { class: 'btn', type: 'button', onclick: () => close() }, 'Chiudi')),
  ]);
}
// scelta delle immagini nel modulo: restituisce il blocco da mostrare e commit(id) per salvarle dopo la proposta
function imagePicker(existingIds) {
  const kept = new Set(existingIds), added = [];
  const row = h('div', { class: 'thumbs' });
  const msg = h('p', { class: 'error hidden' });
  const input = h('input', { type: 'file', accept: 'image/*', multiple: true, class: 'hidden', 'aria-label': 'Scegli le immagini' });
  const addBtn = h('button', { class: 'btn small soft', type: 'button', onclick: () => input.click() }, '🖼 Aggiungi un disegno o un’immagine');
  const thumb = (node, onRemove) => h('div', { class: 'thumb' }, node, h('button', { class: 'thumb-x', type: 'button', 'aria-label': 'Togli questa immagine', onclick: onRemove }, '✕'));
  const paint = () => {
    row.replaceChildren(
      ...[...kept].map((id) => thumb(h('img', { src: `/api/images/${id}`, alt: 'Immagine allegata' }), () => { kept.delete(id); paint(); })),
      ...added.map((a) => thumb(a.canvas, () => { added.splice(added.indexOf(a), 1); paint(); })));
    addBtn.classList.toggle('hidden', kept.size + added.length >= MAX_IMAGES);
  };
  input.addEventListener('change', async () => {
    msg.classList.add('hidden');
    for (const f of [...input.files]) {
      if (kept.size + added.length >= MAX_IMAGES) { msg.textContent = `Al massimo ${MAX_IMAGES} immagini`; msg.classList.remove('hidden'); break; }
      try { added.push(await shrinkImage(f)); } catch (ex) { msg.textContent = ex.message; msg.classList.remove('hidden'); }
    }
    input.value = ''; paint();
  });
  paint();
  return {
    node: h('div', {}, h('label', {}, 'Disegni o immagini (facoltativo)'), row, addBtn, input, msg),
    async commit(itemId) {
      for (const id of existingIds) if (!kept.has(id)) await api('DELETE', `/api/images/${id}`);
      for (const a of added) {
        const res = await fetch(`/api/items/${itemId}/images`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/octet-stream' }, body: a.blob })
          .catch(() => { throw new Error('un’immagine non è stata caricata (connessione interrotta o file troppo pesante)'); });
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'immagine non caricata');
      }
    },
  };
}

// ---------- Modali ----------
function modal(content, kind) {
  const overlay = h('div', { class: 'overlay' + (kind ? ` ${kind}-overlay` : ''), onmousedown: (e) => { if (e.target === overlay) close(); } }, h('div', { class: 'modal' + (kind ? ` ${kind}` : ''), role: 'dialog', 'aria-modal': 'true' }, content));
  const close = () => { overlay.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  document.body.append(overlay);
  const first = overlay.querySelector('input:not([type=checkbox]), textarea, select');
  if (first) first.focus();
  return close;
}

function itemModal(type, existing, prefill) {
  const T = TYPES[type];
  const inputs = {};
  const err = h('div', { class: 'error hidden', role: 'alert' });
  const rows = [];
  for (const key of ['title', ...T.fields, ...(state.user.is_admin ? T.adminFields || [] : [])]) {
    const F = key === 'title'
      ? { label: T.labels?.title || (type === 'colletta' ? 'Per cosa?' : type === 'sondaggio' ? 'Domanda' : 'Titolo'), input: 'text', ph: type === 'ricetta' ? 'es. Carbonara della nonna' : type === 'colletta' ? 'es. Regalo per Marco, Cena di sabato' : type === 'sondaggio' ? 'es. Dove andiamo sabato sera?' : type === 'proposta' ? 'es. Calendario con tutti gli eventi' : '' }
      : { ...FIELD[key], label: T.labels?.[key] || FIELD[key].label };
    const src = existing || prefill?.values;
    const val = key === 'title' ? src?.title : F.extra ? src?.extra?.[key] : src?.[key];
    let el;
    if (F.input === 'textarea') el = h('textarea', { id: 'f-' + key, placeholder: F.ph || false, value: val || '', maxlength: 5000 });
    else if (F.input === 'select') {
      el = h('select', { id: 'f-' + key }, h('option', { value: '' }, '—'),
        F.options().map((o) => { const [v, l] = Array.isArray(o) ? o : [o, o]; return h('option', { value: v, selected: v === val }, l); }));
    } else el = h('input', {
      id: 'f-' + key, type: F.input, placeholder: F.ph || false, value: val || '', maxlength: key === 'title' ? 120 : 500,
      required: key === 'title' || key === 'quota', list: F.list ? 'dl-' + key : false, autocomplete: F.list ? 'off' : false,
      step: F.step || false, min: F.min || false, inputmode: F.input === 'number' ? 'decimal' : false,
    });
    inputs[key] = el;
    rows.push([key, h('div', { class: key === 'title' || key === 'quota' ? `big big-${key}` : false }, h('label', { for: 'f-' + key }, F.label), el, F.list ? h('datalist', { id: 'dl-' + key }, F.list.map((o) => h('option', { value: o }))) : null)]);
  }
  const body = [];
  // evento: prima di tutto si sceglie di che tipo è (cinema, cena, festa…)
  let kind = existing?.extra?.kind || prefill?.values?.extra?.kind || '';
  if (T.kinds) {
    const kb = h('div', { class: 'kinds', role: 'radiogroup', 'aria-label': 'Tipo di evento' });
    const paint = () => {
      for (const b of kb.children) { const on = b.dataset.kind === kind; b.classList.toggle('on', on); b.setAttribute('aria-checked', on ? 'true' : 'false'); }
      inputs.title.placeholder = kind === 'Cinema' ? 'es. titolo del film' : '';
    };
    for (const [k, ic] of KINDS) {
      kb.append(h('button', { class: 'chip', type: 'button', role: 'radio', 'data-kind': k, onclick: () => { kind = kind === k ? '' : k; paint(); } }, `${ic} ${k}`));
    }
    body.push(h('div', {}, h('label', {}, 'Che tipo di evento è?'), kb));
    setTimeout(paint, 0);
  }
  let whenRow = null;
  for (let i = 0; i < rows.length; i++) {
    const [k, node] = rows[i];
    if (k === 'date' && rows[i + 1]?.[0] === 'time') { whenRow = h('div', { class: 'row' }, node, rows[i + 1][1]); body.push(whenRow); i++; } else body.push(node);
  }
  // proposte: disegni o immagini da allegare (Claude le guarda quando scrive il parere)
  const pics = type === 'proposta' ? imagePicker(existing?.images || []) : null;
  if (pics) body.push(pics.node);
  // evento "da organizzare": niente data e ora, si decidono poi con un sondaggio
  let planBox = null;
  if (type === 'evento') {
    planBox = h('input', { type: 'checkbox', id: 'f-da-org', checked: !!existing?.extra?.da_org });
    const note = h('p', { class: 'muted excl-note' }, 'Gli altri dicono se ci stanno, poi apri un sondaggio per scegliere giorno e ora.');
    const sync = () => { whenRow.classList.toggle('hidden', planBox.checked); note.classList.toggle('hidden', !planBox.checked); };
    planBox.addEventListener('change', sync);
    sync();
    body.splice(body.indexOf(whenRow), 0, h('div', {}, h('label', { class: 'check', for: 'f-da-org' }, planBox, '🧭 Da organizzare (ancora senza data)'), note));
  }
  // sondaggio: le risposte (da 2 a 10) e se se ne può scegliere più di una; se è sulla data di un evento, le risposte sono giorno e ora
  let pollOpts = null, multiBox = null;
  const eventId = T.poll ? (existing || prefill?.values)?.extra?.event_id : null;
  if (T.poll) {
    pollOpts = [];
    const list = h('div', { class: 'poll-edit' });
    const addBtn = h('button', { class: 'btn small soft', type: 'button' }, eventId ? '＋ Aggiungi una data' : '＋ Aggiungi una risposta');
    const sync = () => {
      addBtn.classList.toggle('hidden', pollOpts.length >= 10);
      pollOpts.forEach((o) => o.rm.classList.toggle('hidden', pollOpts.length <= 2));
    };
    const addOpt = (o = {}) => {
      const el = eventId
        ? h('input', { type: 'date', value: o.date || '', min: existing ? false : today(), 'aria-label': 'Giorno' })
        : h('input', { type: 'text', maxlength: 100, placeholder: `Risposta ${pollOpts.length + 1}`, value: o.text || '', 'aria-label': 'Risposta' });
      const time = eventId ? h('input', { type: 'time', value: o.time || '', 'aria-label': 'Ora' }) : null;
      const rm = h('button', { class: 'menu-btn', type: 'button', 'aria-label': 'Togli questa risposta', onclick: () => { pollOpts.splice(pollOpts.findIndex((x) => x.el === el), 1); row.remove(); sync(); } }, '✕');
      const row = h('div', { class: 'poll-edit-row' }, el, time, rm);
      pollOpts.push({ id: o.id || null, el, time, rm });
      list.append(row); sync();
      return el;
    };
    addBtn.onclick = () => addOpt().focus();
    const start = existing?.poll?.options || [];
    if (start.length) start.forEach(addOpt); else { addOpt(); addOpt(); }
    multiBox = h('input', { type: 'checkbox', id: 'f-multi', checked: existing ? !!existing.poll?.multi : false });
    body.splice(1, 0, h('div', {}, h('label', {}, eventId ? 'Giorni e orari possibili (l’ora è facoltativa)' : 'Risposte possibili'), list, addBtn,
      eventId ? h('p', { class: 'muted excl-note' }, 'Ognuno può votarne più di una.') : h('label', { class: 'check', for: 'f-multi' }, multiBox, 'Si possono scegliere più risposte')));
  }
  // raccolta fondi: chi escludere (non la vedrà e non dovrà versare)
  let exclBox = null;
  const excluded = new Set((existing?.fund?.excluded || []).map((e) => e.user_id));
  if (T.fund) {
    const owner = existing ? existing.user_id : state.user.id;
    exclBox = h('div', { class: 'excl-list' }, h('small', { class: 'muted' }, 'Caricamento…'));
    body.push(h('div', { class: 'excl' },
      h('label', {}, '🙈 Escludi qualcuno (facoltativo)'),
      h('p', { class: 'muted excl-note' }, 'Chi escludi non vedrà questa raccolta e non deve versare la quota: utile per i regali a sorpresa. Chi organizza non versa.'),
      exclBox));
    api('GET', '/api/users').then(({ users }) => {
      exclBox.replaceChildren(...users.filter((u) => u.id !== owner).map((u) => h('label', { class: 'check excl-item', for: 'x-' + u.id },
        h('input', { type: 'checkbox', id: 'x-' + u.id, 'data-uid': u.id, checked: excluded.has(u.id) }), u.display_name)));
    }).catch((e) => { exclBox.replaceChildren(h('small', { class: 'error' }, e.message)); });
  }
  let doneBox = null;
  if (T.doneLabel && (!T.adminDone || state.user.is_admin)) {
    doneBox = h('input', { type: 'checkbox', id: 'f-done', checked: !!existing?.done });
    body.push(h('label', { class: 'check', for: 'f-done' }, doneBox, `Già ${T.doneLabel.toLowerCase()}`));
  }
  const save = h('button', { class: 'btn block', type: 'submit' }, existing ? 'Salva' : 'Aggiungi');
  let close, saving = false;
  // il tasto in basso si accende quando i campi indispensabili sono compilati
  const ready = () => { save.disabled = saving || !inputs.title.value.trim() || (!!inputs.quota && !inputs.quota.value); };
  // raccolta fondi: scegliendo l'evento il titolo si compila da solo (se non l'hai scritto tu)
  if (inputs.event_id) {
    let auto = '';
    inputs.event_id.addEventListener('change', () => {
      if (inputs.title.value && inputs.title.value !== auto) return;
      auto = state.items.find((i) => String(i.id) === inputs.event_id.value)?.title || '';
      inputs.title.value = auto;
      ready();
    });
  }
  const remove = existing ? h('button', {
    class: 'btn danger entry-delete', type: 'button',
    onclick: async () => {
      if (!confirm(`Eliminare “${existing.title}”?`)) return;
      try { await api('DELETE', `/api/items/${existing.id}`); close(); toast('Eliminato'); await refresh(); } catch (ex) { toast(ex.message); }
    },
  }, '🗑 Elimina') : null;
  const form = h('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      const payload = { type, extra: {}, done: doneBox ? doneBox.checked : false };
      if (prefill?.messageId) payload.from_message = prefill.messageId;
      for (const [k, el] of Object.entries(inputs)) {
        if (k === 'title' || !FIELD[k]?.extra) payload[k] = el.value; else payload.extra[k] = el.value;
      }
      if (T.kinds) payload.extra.kind = kind || 'Altro';
      if (planBox) payload.extra.da_org = planBox.checked ? '1' : '';
      if (T.poll) {
        payload.options = pollOpts.map((o) => (eventId ? { id: o.id, date: o.el.value, time: o.time.value } : { id: o.id, text: o.el.value }));
        payload.extra.multi = eventId || multiBox.checked ? '1' : '';
        if (eventId) payload.extra.event_id = eventId;
      }
      if (T.fund && exclBox) { // se l'elenco persone non si è caricato non tocco gli esclusi
        const boxes = [...exclBox.querySelectorAll('input[data-uid]')];
        if (boxes.length) payload.excluded = boxes.filter((b) => b.checked).map((b) => Number(b.dataset.uid));
      }
      saving = true; save.disabled = true; err.classList.add('hidden');
      try {
        const saved = existing ? await api('PUT', `/api/items/${existing.id}`, payload) : await api('POST', '/api/items', payload);
        let upErr = '';
        if (pics) { try { await pics.commit(existing ? existing.id : saved.id); } catch (ex) { upErr = ex.message; } }
        close();
        toast(upErr ? `Salvato, ma ${upErr}` : existing ? 'Salvato ✓' : prefill?.messageId ? 'Creato dal messaggio ✓' : 'Aggiunto ✓');
        if (!existing && !prefill?.messageId && !eventId && state.route !== type) location.hash = `#/${type}`; // il sondaggio sulla data si vede già nell'evento
        await refresh();
      } catch (ex) { err.textContent = ex.message; err.classList.remove('hidden'); saving = false; ready(); }
    },
  }, ...body, remove,
  h('div', { class: 'entry-foot' }, err, save)); // errore e tasto restano sempre in vista, in fondo
  form.addEventListener('input', ready);
  ready();
  close = modal([
    h('div', { class: 'entry-head' },
      h('button', { class: 'menu-btn', type: 'button', 'aria-label': 'Annulla', title: 'Annulla', onclick: () => close() }, '✕'),
      h('h2', {}, `${T.icon} ${existing ? 'Modifica' : 'Nuovo'}: ${T.one.toLowerCase()}`)),
    form,
  ], 'entry');
}

function accountModal() {
  const err = h('div', { class: 'error hidden', role: 'alert' });
  const oldp = h('input', { type: 'password', id: 'op', autocomplete: 'current-password', required: true });
  const newp = h('input', { type: 'password', id: 'np', autocomplete: 'new-password', required: true, minlength: 8 });
  let close;
  const form = h('form', {
    onsubmit: async (e) => {
      e.preventDefault(); err.classList.add('hidden');
      try { await api('POST', '/api/me/password', { old_password: oldp.value, new_password: newp.value }); close(); toast('Password cambiata ✓'); }
      catch (ex) { err.textContent = ex.message; err.classList.remove('hidden'); }
    },
  },
  h('label', { for: 'op' }, 'Password attuale'), oldp,
  h('label', { for: 'np' }, 'Nuova password (min. 8 caratteri)'), newp, err,
  h('div', { class: 'modal-actions' }, h('button', { class: 'btn', type: 'submit' }, 'Cambia password')));
  close = modal([
    h('h2', {}, state.user.display_name), h('p', { class: 'muted' }, `@${state.user.username}${state.user.is_admin ? ' · amministratore' : ''}`),
    state.user.is_admin ? h('button', { class: 'btn soft block', type: 'button', onclick: () => { close(); location.hash = '#/admin'; } }, '⚙️ Gestione utenti') : null,
    form,
    themeSection(),
    notifSection(),
    h('div', { class: 'modal-actions' },
      h('button', { class: 'btn ghost', onclick: async () => { try { const s = await currentSub(); if (s) await api('POST', '/api/push/unsubscribe', { endpoint: s.endpoint }); } catch {} try { await api('POST', '/api/logout'); } catch {} state.user = null; state.items = []; close(); render(); } }, 'Esci'),
      h('button', { class: 'btn ghost', onclick: () => close() }, 'Chiudi')),
  ]);
}

function passwordModal(username, password, title) {
  const full = `Bauswi\nUtente: ${username}\nPassword: ${password}`;
  const close = modal([
    h('h2', {}, title),
    h('p', { class: 'muted' }, `Utente: ${username}. Questa password viene mostrata una sola volta: copiala e mandala alla persona.`),
    h('div', { class: 'pwbox' }, password),
    h('div', { class: 'modal-actions' },
      h('button', { class: 'btn soft', onclick: async () => { try { await navigator.clipboard.writeText(full); toast('Copiato ✓'); } catch { toast('Seleziona e copia a mano'); } } }, '📋 Copia credenziali'),
      h('button', { class: 'btn', onclick: () => close() }, 'Fatto')),
  ], 'keep'); // la password si vede una volta sola: toccando una notifica non si chiude
}

// ---------- Admin ----------
function adminView() {
  const box = h('div', {}, h('div', { class: 'page-head' }, h('h1', {}, '⚙️ Utenti')), h('p', { class: 'muted' }, 'Caricamento…'));
  const load = async () => {
    try {
      const { users } = await api('GET', '/api/admin/users');
      const err = h('div', { class: 'error hidden', role: 'alert' });
      const un = h('input', { type: 'text', id: 'nu', placeholder: 'es. mario', autocapitalize: 'none', required: true, maxlength: 32 });
      const dn = h('input', { type: 'text', id: 'nd', placeholder: 'es. Mario Rossi', maxlength: 60 });
      const adm = h('input', { type: 'checkbox', id: 'na' });
      const form = h('form', {
        class: 'card',
        onsubmit: async (e) => {
          e.preventDefault(); err.classList.add('hidden');
          try {
            const r = await api('POST', '/api/admin/users', { username: un.value, display_name: dn.value, is_admin: adm.checked });
            passwordModal(r.username, r.password, 'Utente creato ✓');
            load();
          } catch (ex) { err.textContent = ex.message; err.classList.remove('hidden'); }
        },
      },
      h('h3', {}, 'Nuovo utente'),
      h('label', { for: 'nu' }, 'Nome utente (per l’accesso)'), un,
      h('label', { for: 'nd' }, 'Nome da mostrare'), dn,
      h('label', { class: 'check', for: 'na' }, adm, 'Amministratore'),
      err,
      h('button', { class: 'btn block', type: 'submit' }, 'Crea e genera password'));
      const list = h('div', { class: 'card' }, users.map((u) => h('div', { class: 'user-row' },
        h('div', {}, h('b', {}, u.display_name), u.is_admin ? h('span', { class: 'badge' }, 'admin') : null, h('div', { class: 'muted' }, '@' + u.username)),
        h('div', { class: 'user-actions' },
          h('button', {
            class: 'btn small ghost',
            onclick: async () => {
              if (!confirm(`Generare una nuova password per ${u.username}? Quella vecchia smetterà di funzionare.`)) return;
              try { const r = await api('POST', `/api/admin/users/${u.id}/reset`); passwordModal(r.username, r.password, 'Nuova password'); } catch (ex) { toast(ex.message); }
            },
          }, '🔑 Reset'),
          h('button', {
            class: 'btn small ghost',
            onclick: async () => { try { await api('PATCH', `/api/admin/users/${u.id}`, { is_admin: !u.is_admin }); load(); } catch (ex) { toast(ex.message); } },
          }, u.is_admin ? 'Togli admin' : 'Rendi admin'),
          u.id === state.user.id ? null : h('button', {
            class: 'btn small danger',
            onclick: async () => {
              if (!confirm(`Eliminare ${u.username}? Verranno eliminati anche tutti i suoi contenuti.`)) return;
              try { await api('DELETE', `/api/admin/users/${u.id}`); load(); } catch (ex) { toast(ex.message); }
            },
          }, 'Elimina')))));
      box.replaceChildren(h('div', { class: 'page-head' }, h('h1', {}, '⚙️ Utenti')), form, h('h2', { class: 'section' }, `Utenti (${users.length})`), list);
    } catch (e) { box.replaceChildren(h('div', { class: 'error' }, e.message)); }
  };
  load();
  return box;
}

boot();
