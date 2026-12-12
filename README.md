# Bauswi

Bacheca condivisa per amici/famiglia: eventi, raccolte fondi, ristoranti da provare, posti, ricette, film e serie, idee varie.

- **Eventi**: alla creazione si sceglie di che tipo sono (cinema, pranzo, cena, aperitivo, festa, gita, sport…) e si può filtrare per tipo.
- **Da organizzare**: un evento si può creare senza data spuntando "Da organizzare". Gli altri dicono se ci stanno (non serve un numero minimo di sì) e in home compare nello spazio "Da organizzare".
  Quando vuole, chi l'ha creato (o un admin) apre un sondaggio collegato con 2–10 proposte di giorno e ora (si può votarne più di una), poi sceglie quella buona con un tocco, anche in caso di pareggio:
  la data finisce nell'evento, il sondaggio si chiude e l'evento torna tra i prossimi appuntamenti.
- **Raccolte fondi**: si indica la quota a testa (anche collegandola a un evento) e si possono **escludere** delle persone:
  chi è escluso non la vede affatto (utile per i regali a sorpresa) e non deve versare. Chi organizza non versa.
  Ognuno segna "Ho pagato"; anche chi organizza può segnarlo per gli altri e chiudere la raccolta.
- **Sondaggi**: una domanda con 2–10 risposte, anche a scelta multipla e con scadenza, data e ora (o chiusura a mano). Tutti ricevono una notifica, si vede chi ha votato cosa e si può cambiare voto finché è aperto. In home c'è "Da votare". Chi non ha votato riceve un promemoria nelle 24 ore prima della scadenza (tra le 9 e le 21; non per sondaggi che durano meno di un giorno, né nelle prime 6 ore).
- **Proposte**: sezione dove chiunque scrive idee per l'app; gli altri le appoggiano con 👍. Solo gli admin ne cambiano lo stato (in valutazione, pianificata, fatta, scartata) e ricevono una notifica per ogni nuova proposta. Si possono allegare fino a 4 disegni, schizzi o screenshot (PNG, JPEG o WebP; sul telefono vengono ridotti prima dell'invio): li vedono tutti, toccandoli si ingrandiscono, e Claude li guarda quando scrive il parere. Sono salvati nel database (tabella `item_images`, fanno parte del backup). Per leggerle da terminale: `node tools/proposte.js` (`--tutte` per anche quelle chiuse).
- **Promemoria quote**: chi non ha pagato riceve un avviso (2 giorni prima, il giorno prima, il giorno stesso e il giorno dopo la scadenza; senza scadenza dopo 3 giorni e poi ogni settimana, di giorno). Chi organizza può anche sollecitare a mano.
- **Film & serie**: lista di consigli da guardare, da segnare come "Visto". Il cinema è un tipo di evento.

Accesso con nome utente + password; gli utenti li crea l'amministratore dall'app.

## Come si usa
- **Barra in basso**: Home, Chat, **＋** (nuovo evento, sondaggio, raccolta fondi, ristorante, posto, ricetta, film o serie), Eventi, Sondaggi.
- **Home**: riquadri per Raccolte fondi, Ristoranti, Posti, Ricette, Film & serie, Proposte e Altro, poi le cose da fare e le novità.
  Proposte e idee "Altro" si aggiungono dal tasto in cima alla loro sezione.
- **Profilo** (il cerchio con l'iniziale in alto a destra): tutte le impostazioni (password, aspetto, notifiche, uscita e, per gli admin, gestione utenti).
- **Inserimento**: a tutto schermo sul telefono; il tasto in fondo si attiva quando i campi indispensabili sono compilati.

Zero dipendenze npm: Node 22.13+ (usa `node:sqlite`), database SQLite in `data/`.

## Avvio con Docker
    mkdir -p data   # creala tu, così resta di tuo utente (il container usa l'uid 1000)
    docker compose up -d --build
    docker compose logs bauswi   # al primo avvio mostra la password di "admin"

Il compose avvia due container: `bauswi` (l'app, non esposta) e `bauswi-caddy`, che sta davanti e fa HTTPS
con certificato Let's Encrypt automatico. Dominio e porte sono nel `Caddyfile` (porta 80 per la verifica del
certificato, 9443 per il sito): il router deve girarle entrambe al Raspberry.
Entra come `admin`, cambia la password dal profilo e crea gli utenti da "⚙️ Gestione utenti" (sempre nel profilo):
la password generata viene mostrata una sola volta.

## Variabili (dell'app)
- `COOKIE_SECURE=1` cookie solo HTTPS · `TRUST_PROXY=1` IP reale dal proxy (blocco anti-brute-force per IP)
- `ADMIN_PASSWORD` password iniziale dell'admin (altrimenti generata)

## Notifiche push
Ognuno le attiva dal proprio profilo (🔔 Notifiche → "Attiva su questo dispositivo"): nuovi contenuti, promemoria
(24 h e 2 h prima degli eventi, per chi ha detto "ci sono"/"forse"; quote da pagare; sondaggi da votare), commenti, riepilogo della domenica sera e,
i messaggi della chat (tutte disattivabili una per una). Su iPhone vanno attivate dopo "Aggiungi alla schermata Home".
Sono Web Push con chiavi VAPID generate al primo avvio in `data/vapid.json` (non perderle, o i dispositivi vanno ri-iscritti).
Per provare senza inviare: `PUSH_DRY_RUN=1`.

Toccando una notifica si apre la scheda di cui parla, messa in evidenza (per i commenti, con i commenti aperti); chat e riepilogo della domenica aprono la chat e la Home.
L'app aperta si aggiorna da sola: ogni 30 secondi, cambiando sezione e appena ci si torna sopra (senza chiuderla).

## Chat
💬 Chat (nella barra in basso), con un aspetto stile WhatsApp: solo messaggi, restano gli ultimi 1000. Tenendo premuto un messaggio (o tasto destro) si può trasformarlo
in evento: il messaggio poi mostra il link alla scheda creata.

## Backup
Tutto è in `data/bauswi.db` (con i file `-wal`/`-shm`): copia la cartella `data/` a container fermo.

## Sviluppo
    PORT=3000 DATA_DIR=./data node server.js

## Bot delle proposte (parere e implementazione automatici)
Quando qualcuno scrive una proposta, un controllo da cron fa scrivere a Claude un parere (solo agli admin, nella scheda della proposta) e manda loro una notifica.
L'admin può **approvare** dalla pagina: Claude implementa allora la funzione su un **ramo git separato** (`proposta-N`, in `~/bauswi-bot-work/`), la prova
con `node tools/smoke-test.js` e la sottopone a **controlli di sicurezza automatici** (vedi sotto). Se passano, nel riquadro compare **🚀 Rilascia ora**:
un tocco e lo script mette la proposta online (backup dei dati → unione del ramo → prove → `docker compose up -d --build` → controllo che il sito serva davvero
il codice nuovo; se qualcosa fallisce torna da solo alla versione precedente). **↩️ Torna alla versione di prima** annulla l'ultimo rilascio (con un `git revert`: la storia resta intera, i dati non si toccano).
Se i controlli hanno dubbi il pulsante non compare e il rilascio si fa a mano in una sessione con Claude (“rilascia proposta-N”). **Non fa mai push su GitHub**: quello resta a una persona.

- Script: `tools/proposals-bot.js` (lanciato da cron ogni minuto, con `flock`); log in `~/.local/state/bauswi-bot.log`. Se non ci sono proposte nuove non fa nulla e non costa nulla.
- Sicurezza: il testo delle proposte è dato non fidato. Il parere usa solo Read/Grep/Glob su una copia del codice **senza** `.env`, `data/` e `.git`.
  L'implementazione ha solo comandi git/node precisi, non può toccare `.env`, Docker, Caddy né lo script stesso (controllato dopo).
- Le immagini allegate arrivano a Claude in una cartella a parte (`proposta-immagini/` per il parere, `.proposta-img/` nel ramo, ignorata da git e cancellata a fine lavoro); il testo scritto dentro le immagini è trattato come dato, come il resto. Il bot aspetta 90 secondi dalla creazione di una proposta, così le immagini fanno in tempo ad arrivare.
- L'app parla con lo script tramite `/api/bot/*`: serve la chiave `BOT_TOKEN` (file `.env`, non su GitHub), la porta è aperta solo su `127.0.0.1` e Caddy la blocca da internet.
- Controlli prima del pulsante (`scanDiff` e `aiCheck` in `tools/proposals-bot.js`): (1) analisi del diff scritta nello script, **prima** di eseguire qualsiasi codice nuovo: file fuori dall'elenco normale, avvio di programmi, moduli di rete, eval/codice offuscato, segreti (`.env`, VAPID, token), indirizzi esterni, invio di dati dal browser, HTML grezzo, scrittura di file, login/sessioni/CSP, controlli di accesso tolti, prove tolte, modifiche enormi: se segnala qualcosa, le prove non partono e serve un controllo a mano; (2) seconda lettura di Claude, in sola lettura, solo sul diff e con l'ordine di non fidarsi di ciò che c'è scritto lì dentro; nel dubbio dice “sospetto”. Per rilasciare devono passare entrambe e le prove.
- Limiti noti: i controlli automatici riducono il rischio, non lo azzerano (un admin che tocca “Rilascia” si fida del controllo). Il rilascio dal web richiede che l'utente del cron possa usare Docker e che il ramo sia ancora quello controllato (altrimenti rifiuta). Annullare si può solo l'ultimo rilascio e solo se dopo non ci sono altre modifiche.
- Cron: `* * * * * flock -n /tmp/bauswi-bot.lock /usr/bin/node /home/niccopi/calendamici/tools/proposals-bot.js`
