# Bauswi

Bacheca condivisa per amici/famiglia: eventi, pranzi e cene, ristoranti da provare, posti, ricette, film e serie, idee varie.
Accesso con nome utente + password; gli utenti li crea l'amministratore dall'app.

Zero dipendenze npm: Node 22.13+ (usa `node:sqlite`), database SQLite in `data/`.

## Avvio con Docker
    mkdir -p data   # creala tu, così resta di tuo utente (il container usa l'uid 1000)
    docker compose up -d --build
    docker compose logs bauswi   # al primo avvio mostra la password di "admin"

Poi apri `http://<ip>:3000` (porta cambiabile con `BAUSWI_PORT`). Entra come `admin`, cambia la password
da "Il mio account" e crea gli utenti dalla scheda ⚙️ Utenti: la password generata viene mostrata una sola volta.

## Variabili
- `BAUSWI_PORT` porta esposta (default 3000)
- `COOKIE_SECURE=1` se è dietro HTTPS · `TRUST_PROXY=1` se è dietro proxy/tunnel (blocco anti-brute-force per IP)
- `ADMIN_PASSWORD` password iniziale dell'admin (altrimenti generata)

## Backup
Tutto è in `data/bauswi.db` (con i file `-wal`/`-shm`): copia la cartella `data/` a container fermo.

## Sviluppo
    PORT=3000 DATA_DIR=./data node server.js
