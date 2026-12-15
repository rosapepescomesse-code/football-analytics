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

## Versione 9 — Studio approfondito e schede animate
**Come lavora il motore (calcio)**
- Campione: ultime **15** partite per squadra, con finestre 5 / 10 / 15 e più peso alle gare recenti.
- Indici incrociati produzione/concessione con correttivo casa/trasferta (75/25 per tiri e corner, 85/15 per falli, fuorigioco e cartellini) e confronto con la **norma** (media di tutte le squadre nei dati).
- Giocatori: tasso ogni 90' × minuti previsti, riportato verso la media del suo ruolo se il campione è piccolo.
- Incrocio con l'avversario **per posizione**: quanti tiri concede ai giocatori di quel reparto e di quella fascia; per i falli, l'**avversario diretto** (falli subiti/commessi e dribbling).
- Arbitro: falli e **cartellini**. Precedenti: ultime 3 sfide dirette.
- Probabilità con la **binomiale negativa** (più realistica della Poisson: non sovrastima l'1+), unita alle frequenze reali e corretta in modo prudente.
- Ogni linea ha la **quota giusta** (1 / probabilità) e la quota da cui conviene giocare (+5% di valore atteso).
- Scala completa delle linee (1+, 2+, 3+… / over e under): la scheda mostra la linea più forte sopra la quota minima e la sezione **💰 Linee a quota più alta** quelle ambiziose ancora sostenute dai dati.

**Livelli** (misurano la forza dei dati, non la quota)
- 💎 **Top**: incrocio eccezionale (es. chi commette tanti falli contro chi ne subisce tantissimi, ×1,4 sopra la media del ruolo), probabilità ≥ 68%, forma confermata su 5/10/15, minuti sicuri, nessun fattore contrario. Massimo 2 per partita.
- ★ **Molto forte**: incrocio favorevole (×1,2), probabilità ≥ 63%, almeno 3 conferme, nessun fattore contrario.
- **Forte** / **Interessante**: supporto buono / evidenza più fragile.
- Mercati di squadra: Top e Molto forte solo se l'incrocio di oggi è almeno +20% / +10% rispetto alla norma.

**Interfaccia**: stelline che brillano e bordo arcobaleno solo sulle schede Top (si fermano quando la scheda non è visibile e si disattivano con "Riduci movimento").

**Richieste API**: circa 7-9 per la prima analisi di una partita (più partite e precedenti), poi restano in memoria.

## Versione 9.1 — Formazioni ufficiali più veloci
- Le risposte vuote di API-Football sulle formazioni non vengono più tenute in memoria (prima potevano restare "non disponibili" per 10 minuti anche se erano uscite).
- Basta che esca **una** delle due squadre: viene applicata subito, l'altra resta stimata.
- **Controllo automatico**: con la partita aperta, da 75' prima del calcio d'inizio l'app cerca le ufficiali ogni 3 minuti e le applica da sola (1 richiesta a controllo).
- **✍️ Incolla formazioni**: copia l'undici da Sky Sport (o da qualsiasi sito) e incollalo; l'app riconosce i giocatori per cognome, ignora panchina e allenatore, e applica le squadre con almeno 9 titolari riconosciuti.

## Versione 10 — Livello dell'avversario, precedenti e mercato
Corregge il caso "Bayern Under 6,5 corner Molto forte" con precedenti 18 · 7 · 9.
- **Livello dell'avversario**: prima i corner concessi dall'Hertha (misurati contro squadre di 2. Bundesliga) e quelli battuti dal Bayern (contro Bundesliga e Champions) venivano mediati come se fossero sulla stessa scala. Ora ogni campione viene riportato alla forza dell'avversario di oggi (corner, tiri, tiri in porta). La differenza di forza si legge dalle **quote 1X2 di Bet365** (metodo più affidabile); se mancano, da una tabella indicativa dei campionati su scala Elo.
- **Precedenti**: entrano nella probabilità (ogni sfida recente pesa come ~2 partite normali, metà peso ogni 3 anni) e contano come fattore contrario. Con 0 su 3 il segnale scende al massimo a Interessante.
- **Mercato**: se Bet365 offre le linee corner, il modello viene avvicinato alla media del bookmaker (40%) e, se se ne discosta di oltre il 28%, compare il bollino ✗ Mercato (al massimo Forte).
- **NBA**: ritmo partita (possessi stimati) nelle proiezioni e nuovo bollino "Ritmo".
- Nuova richiesta API per partita: `odds` (1 richiesta, resta in memoria 30 minuti).

## Versione 11 — Nuovo motore di studio (calcio e NBA)
Riscrittura completa dei calcoli. Dettagli tecnici, errori trovati e fonti in **AUDIT_MOTORE.md**.

**Cosa cambia per te**
- In ogni scheda: **probabilità con intervallo**, **affidabilità** (alta/media/bassa), motivi a favore ✓ e **contrari ✗**, e il campo **Quota Bet365**.
  Scrivi la quota che vedi su Bet365: l'app calcola valore atteso (EV), probabilità implicita ed edge e aggiorna la classe.
  Le quote che inserisci vengono usate esattamente così e restano salvate.
- **Classi**: Top · Forte · Interessante · Da evitare (calcio); Fortissimo · Forte · Medio · Interessante (NBA).
  Top e Forte solo con valore atteso positivo alla quota: senza quota una selezione resta "Interessante · ⏳ quota" e la scheda dice da che quota diventa Forte o Top.
- **Doppie in alto**, subito sotto il nome della partita: *Doppia della partita* (le due migliori selezioni combinabili, correlazione considerata)
  e *Doppia del giorno* (dalle selezioni dello scanner della giornata). La vecchia sezione doppie in fondo è stata tolta.
- Calcio, nuove schede: **Studio** (selezioni nell'ordine del manuale: tiri squadra, tiri giocatori, falli e duelli, tiri in porta, fuorigioco, corner, cartellini, gol),
  **GOAL / NO GOAL**, **Ammoniti**, **Ritardi** (card quadrate), **Dati**. Lo scanner ha le stesse aree con filtro per partita.
- Sezione **"Sembrano sicure, ma da evitare"**: frequenze alte ma contraddizioni o valore negativo (il caso Bayern Under corner).
- NBA: proiezioni da **minuti × opportunità** (tiri tentati, liberi, palloni da rimbalzo, canestri dei compagni) con simulazione; injury report ESPN;
  scheda **Opportunità**; tocca le linee (10+, 15+, 20+…) per cambiare soglia; anche stoppate, recuperi e P+R, P+A, R+A, PRA (solo over).
- **🧪 Verifica modello** (pagina iniziale): registro di tutte le previsioni, verifica esiti, Brier, log loss, curva di calibrazione,
  risultati per classe, mercato e fascia di quota (1,20–1,29 … 2,00+), ROI e CLV con le quote reali, simulazione su partite passate,
  calibrazione appresa e taratura del 75/25.

**Installazione**: carica tutti i file (anche i nuovi nella cartella `api`: `elo.js`, `nbainjuries.js`). Nessuna nuova variabile su Vercel.
Il file `score.js` non serve più: puoi cancellarlo. Alla prima apertura l'app riscarica le statistiche (formato nuovo): qualche richiesta in più una volta sola.
Richieste API-Football per la prima analisi di una partita: circa 10-14 (quote, allenatori, 20 partite per squadra), poi restano in memoria.

## Versione 12 — BetLab Intelligence
**Nuova identità visiva** (il motore statistico di calcolo delle probabilità resta quello della v11):
- logo, palette antracite / blu notte / blu elettrico / ciano / smeraldo, carattere Archivo incluso nel sito (funziona anche offline), icone proprie al posto delle emoji;
- schermata iniziale BETLAB INTELLIGENCE con i passi di avvio reali (versione, motore, calibrazione, rete, partite del giorno, registro); tocca per saltarla, appare una volta per apertura;
- pulsante **Sistema** (icona chip in alto a destra o pallino di stato): versione, servizi verificati davvero con la latenza (API-Football, API-NBA, ClubElo, ESPN), richieste rimaste, rete, funzionamento offline, dati salvati sul telefono, controllo aggiornamenti;
- pallino di stato: verde = online, giallo = errore recente o poche richieste rimaste, rosso = offline; pulsa solo mentre ci sono richieste in corso. Lo sfondo a rete si accende solo durante i download reali;
- su ogni scheda la **banda di probabilità**: punto = stima, fascia = intervallo all'80%, linea arancio = probabilità implicita nella quota Bet365 inserita (verde se la stima la supera).

**Studio più diretto**
- massimo **10 segnali per partita** in un'unica classifica (anche nello scanner, 10 per partita);
- la classe nasce dai **dati e dal metodo**, la quota Bet365 è facoltativa (la conferma o la ridimensiona). Metodo giocatori, falli fatti: media ≥ linea + 0,2 (1+ → 1,2) · avversario diretto che subisce ≥ 1,5 falli/90 · fallo in almeno 2 precedenti su 3 (senza precedenti: linea raggiunta 7 volte nelle ultime 10). Falli subiti: media ≥ 1,5 · avversario che commette ≥ 1,2. Tiri, tiri in porta, fuorigioco: media ≥ linea + 0,2 · avversario che concede più della media al ruolo · precedenti. Mercati di squadra: linea rispettata ≥ 70% dalla squadra, ≥ 70% nelle partite dell'avversario, precedenti 2 su 3. Top = 3 criteri su 3 (massimo 2 Top per partita); Forte = 3 su 3, oppure 2 su 3 con probabilità alta;
- **Ammonito** in una sezione a parte, senza classe;
- **quote alte** (quota giusta oltre 2,50) in fondo allo studio, mai Forte o Top;
- tolta la **doppia del giorno**; resta la doppia della partita.

## Versione 13.0 — Valore separato dalla probabilità, scanner selettivo, interfaccia «Terminal»
Dettagli completi in `AUDIT_V13.md`.
- Ogni scheda mostra tre misure separate: **probabilità**, **affidabilità**, **valore**.
- Classi di valore (**Fortissimo, Molto forte, Forte, Interessante**) solo con una quota reale; senza quota la selezione è un **Candidato** con grado A/B/C.
- Titolarità non confermata: al massimo Forte. Mercati con calibrazione storica debole: meno affidabilità.
- Le partite senza statistiche individuali non contano più come partite a zero; le partite eccezionali non gonfiano le medie.
- Scanner senza numero fisso, con vista Selettiva/Tutte e filtri su valore atteso, vantaggio, affidabilità e formazioni ufficiali.
- Verifica con intervalli di confidenza al 95%, campione minimo e tabella per competizione.
- Nuova interfaccia: navigazione Partite · Scanner · Verifica, cruscotto con il rendimento reale del modello, schede compatte.
- Test dei calcoli: `node tests/engine.test.mjs`.
