# Football Analytics — guida all'installazione

Il sito funziona così: scegli il giorno, cerchi la squadra e clicchi la partita. Il sito scarica da API-Football le ultime 10 partite delle due squadre (statistiche di squadra e dei singoli giocatori) e applica il metodo del progetto:
- medie fatti/concessi (ultime 10, ultime 5, casa/trasferta) e indici incrociati;
- frequenze individuali 1+/2+/3+… calcolate sulle presenze **da titolare** (tiri, tiri in porta, falli commessi e subiti, fuorigioco);
- soglia prudente, alternativa aggressiva, mercati di squadra over/under, duelli potenziali sui falli, doppie suggerite;
- etichette Interessante / Forte / Molto forte con criteri rigidi.

Per ogni analisi servono circa 3-5 richieste. Le partite già scaricate restano salvate nel browser e non consumano altre richieste.

## 1. Prendi la chiave API (gratis)
1. Registrati su **dashboard.api-football.com** (non serve la carta di credito).
2. Copia la tua **API key** dalla dashboard.
3. Piano gratuito: 100 richieste al giorno. Se il piano gratuito non copre la stagione in corso o certi parametri, il sito te lo dice con un messaggio d'errore. In quel caso serve il piano Pro (7.500 richieste al giorno).

## 2. Metti il sito online con Vercel (gratis)
1. Crea un account su **github.com** e un nuovo repository, per esempio `football-analytics`.
2. Carica dentro **tutti i file di questa cartella** (pulsante "Add file → Upload files"), mantenendo la cartella `api`.
3. Crea un account su **vercel.com** usando "Continue with GitHub".
4. Clicca **Add New → Project**, scegli il repository e poi **Deploy**.
5. Nel progetto apri **Settings → Environment Variables** e aggiungi:
   - `API_FOOTBALL_KEY` = la tua chiave
   - (facoltativo) `APP_PASSWORD` = una password a tua scelta, così nessun altro consuma le tue richieste
6. Vai su **Deployments → ⋯ → Redeploy** per attivare le variabili.
7. Apri il link `https://….vercel.app`: è il tuo sito, funziona anche dal telefono.

## Limiti da conoscere
- **Titolarità**: viene stimata dalla continuità nelle ultime 5 gare (titolare in almeno 4 su 5 e nell'ultima partita). Il sito non conosce infortuni, squalifiche o probabili formazioni: controllale tu prima di giocare.
- **Duelli**: l'API non dice su che fascia gioca un calciatore, quindi i duelli sono "potenziali" e vanno verificati.
- **Competizioni**: di default il campione mescola campionato e coppe. Con la spunta "solo stessa competizione" usi solo partite del torneo in questione (campione più piccolo).
- Le frequenze storiche non sono probabilità. Le quote non vengono cercate: le controlli tu.

## Sezione NBA
In alto c'è il selettore **⚽ Calcio / 🏀 NBA**. La sezione NBA usa la stessa chiave (`API_FOOTBALL_KEY`): serve però l'abbonamento API-NBA attivo sulla stessa dashboard.
Mercati: punti, rimbalzi, assist, triple, PRA (punti+rimbalzi+assist), punti di squadra e totali over/under.
Il sito non conosce infortuni e riposi: controlla sempre l'injury report.

## Quota minima (versione 3)
Ogni segnale mostra una **quota stimata (≈)** calcolata dai dati: frequenza osservata + modello statistico sulla media, meno il margine tipico del bookmaker (~7%).
Le giocate sotto la **quota minima** (default 1,20, modificabile in alto nell'analisi) sono nascoste e la soglia sale da sola (es. da 1+ tiro a 2+ tiri).
È una stima: la quota reale va sempre controllata sul bookmaker.

## Versione 5
- **📋 Aggiorna con le ufficiali** (calcio): circa 1 ora prima della partita ricalcola i segnali solo sui titolari confermati.
- **Storico**: nel pannello Selezioni premi "Salva nello storico" quando giochi; poi "Verifica esiti" controlla da solo i risultati e mostra le percentuali per livello e mercato. Lo storico resta su questo dispositivo.
- **Arbitro** (calcio): media falli dell'arbitro nella competizione; sulle schede dei falli compare "Arbitro ▲/▼".
- **⚡ Scanner**: classifica unica dei segnali di un campionato (calcio) o di tutta la notte (NBA).
- **⭐ Preferiti**: tocca la stella accanto a un campionato.
- **Dettaglio giocatore**: tocca il nome per vedere le ultime 10 partite una per una.
- **App**: da Safari → Condividi → "Aggiungi alla schermata Home".

## Versione 6 — Punteggio e convergenza
Ogni giocata ha un **punteggio 0-100** e un livello: 💎 **Top** (80+) · **Forte** (65-79) · **Buona** (50-64) · **Interessante** (<50).
- Base: frequenza ultime 10, forma ultime 5, minuti, rendimento casa/trasferta, margine della media sulla soglia, campione.
- Fattori di contesto (bollini ✓/–/✗): **Avversario**, **Indice** incrociato, **Arbitro** (falli), **Duello** diretto (falli, dalle posizioni in campo).
- 2 fattori favorevoli = bonus, 3 o più = bonus maggiore. Un fattore contrario impedisce il Top; due fattori contrari limitano a Buona.
- Top richiede almeno un fattore favorevole e nessuno contrario.
