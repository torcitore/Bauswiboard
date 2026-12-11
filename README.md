# Bauswi

Bacheca condivisa per amici/famiglia: eventi, raccolte fondi, ristoranti da provare, posti, ricette, film e serie, idee varie.

- **Eventi**: alla creazione si sceglie di che tipo sono (cinema, pranzo, cena, aperitivo, festa, gita, sport…) e si può filtrare per tipo.
- **Raccolte fondi**: si indica la quota a testa (anche collegandola a un evento) e si possono **escludere** delle persone:
  chi è escluso non la vede affatto (utile per i regali a sorpresa) e non deve versare. Chi organizza non versa.
  Ognuno segna "Ho pagato"; anche chi organizza può segnarlo per gli altri e chiudere la raccolta.
- **Promemoria quote**: chi non ha pagato riceve un avviso (2 giorni prima, il giorno prima, il giorno stesso e il giorno dopo la scadenza; senza scadenza dopo 3 giorni e poi ogni settimana, di giorno). Chi organizza può anche sollecitare a mano.
- **Film & serie**: lista di consigli da guardare, da segnare come "Visto". Il cinema è un tipo di evento.

Accesso con nome utente + password; gli utenti li crea l'amministratore dall'app.

Zero dipendenze npm: Node 22.13+ (usa `node:sqlite`), database SQLite in `data/`.

## Avvio con Docker
    mkdir -p data   # creala tu, così resta di tuo utente (il container usa l'uid 1000)
    docker compose up -d --build
    docker compose logs bauswi   # al primo avvio mostra la password di "admin"

Il compose avvia due container: `bauswi` (l'app, non esposta) e `bauswi-caddy`, che sta davanti e fa HTTPS
con certificato Let's Encrypt automatico. Dominio e porte sono nel `Caddyfile` (porta 80 per la verifica del
certificato, 9443 per il sito): il router deve girarle entrambe al Raspberry.
Entra come `admin`, cambia la password da "Il mio account" e crea gli utenti dalla scheda ⚙️ Utenti:
la password generata viene mostrata una sola volta.

## Variabili (dell'app)
- `COOKIE_SECURE=1` cookie solo HTTPS · `TRUST_PROXY=1` IP reale dal proxy (blocco anti-brute-force per IP)
- `ADMIN_PASSWORD` password iniziale dell'admin (altrimenti generata)

## Notifiche push
Ognuno le attiva dal proprio account (🔔 Notifiche → "Attiva su questo dispositivo"): nuovi contenuti, promemoria
(24 h e 2 h prima degli eventi, per chi ha detto "ci sono"/"forse"), commenti, riepilogo della domenica sera e,
i messaggi della chat (tutte disattivabili una per una). Su iPhone vanno attivate dopo "Aggiungi alla schermata Home".
Sono Web Push con chiavi VAPID generate al primo avvio in `data/vapid.json` (non perderle, o i dispositivi vanno ri-iscritti).
Per provare senza inviare: `PUSH_DRY_RUN=1`.

## Chat
Tab 💬 Chat: solo messaggi, restano gli ultimi 1000. Tenendo premuto un messaggio (o tasto destro) si può trasformarlo
in evento: il messaggio poi mostra il link alla scheda creata.

## Backup
Tutto è in `data/bauswi.db` (con i file `-wal`/`-shm`): copia la cartella `data/` a container fermo.

## Sviluppo
    PORT=3000 DATA_DIR=./data node server.js
