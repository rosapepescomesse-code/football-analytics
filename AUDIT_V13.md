# BetLab Intelligence · Audit e revisione v13

Versione analizzata: 12.1 (repository `rosapepescomesse-code/football-analytics`, commit del 10/12/2026), tutti i file letti.
Test eseguiti su una copia locale con API simulate: l'app non è stata provata con dati reali, perché le chiavi sono su Vercel.

## 1. Punti deboli trovati nella 12.1
| # | Area | Problema | Gravità |
|---|---|---|---|
| 1 | Valore | Le classi **Top/Forte** venivano assegnate anche **senza quota** (Top "provvisorio"). Probabilità alta = classe alta: è l'errore che il progetto vuole evitare. | alta |
| 2 | Valore | Con la quota, EV tra −4% e −10% restava "Interessante": il margine del bookmaker veniva tollerato come se non fosse un costo. | media |
| 3 | Formazioni | Un giocatore con titolarità stimata (non ufficiale) poteva essere Top. | alta |
| 4 | Calibrazione | La calibrazione appresa correggeva le probabilità, ma un mercato con calibrazione storica cattiva non perdeva fiducia. | media |
| 5 | Dati | Le partite senza statistiche individuali (copertura API-Football assente) entravano come partite **a zero** tiri/falli: un dato mancante trattato come zero. | alta |
| 6 | Corner/volumi | Una partita eccezionale (es. 18 corner contro una squadra di categoria inferiore) pesava per intero nella media, anche se già corretta per la forza. | media |
| 7 | Scanner | Numero fisso: le prime 4 di ogni partita, che ci fossero o no buone opportunità. Nessun filtro su valore atteso, vantaggio, affidabilità, formazioni. | alta |
| 8 | Verifica | Frequenze senza intervallo di confidenza: impossibile distinguere uno scarto reale dal caso. Nessuna soglia di campione minimo, nessuna vista per competizione. | media |
| 9 | Soglia | Quota giusta minima di base 1,50: le linee 1,28–1,45 (le più frequenti nei mercati di volume) venivano scartate. | bassa |
| 10 | Bug | Testo "M. Politano ([object Object])": la posizione del giocatore veniva scritta come oggetto. | bassa |
| 11 | Interfaccia | Gradienti, bagliori, vetro, grana di sfondo, schermata iniziale animata; schede alte con molte informazioni ripetute; nessuna navigazione diretta tra Partite, Scanner e Verifica. | media |

Funzionava già bene (ed è stato conservato): proxy server con chiavi nascoste, modelli per mercato con forza delle squadre (ClubElo/quote), 75/25 casa-trasferta con peso ridotto per piccoli campioni, binomiale negativa, Dixon-Coles per i gol, copula per le doppie, controllo delle contraddizioni, registro previsioni prima del calcio d'inizio, backtest cronologico (ogni partita usa solo dati precedenti, Elo del giorno prima: nessuna fuga di informazioni), Brier, log loss, ROI, CLV, calibrazione di Platt.

## 2. Modifiche al motore
- **Tre misure separate** in ogni selezione: probabilità (con intervallo 80%), affidabilità (qualità dei dati), valore (EV solo con quota reale).
- **Classi di valore** (calcio e NBA) solo con una quota verificata, API (dopo il controllo di coerenza) o inserita a mano:
  - Fortissimo: EV ≥ +8%, EV prudente ≥ +3%, vantaggio ≥ 4 punti sul bookmaker senza margine, affidabilità ≥ 0,72, nessuna contraddizione, dati di grado A;
  - Molto forte: EV ≥ +5%, EV prudente ≥ +1%, affidabilità ≥ 0,64, al massimo una contraddizione minore, grado A o B;
  - Forte: EV ≥ +3%, EV prudente ≥ −1%, affidabilità ≥ 0,55;
  - Interessante: prezzo in linea con la stima (EV tra −3% e +3%) o valore con dati deboli;
  - Da evitare: EV < −3% o contraddizione importante.
- **Senza quota → Candidato statistico**, con grado A/B/C che conserva la vecchia valutazione dei dati. La scheda indica la quota da cui conviene.
- **Tetto per le formazioni**: titolarità non ufficiale sotto l'85% → massimo Forte; sotto il 70% → massimo Interessante. NBA: minuti limitati, probabilità di giocare < 85% o minutaggio instabile → stesso tetto.
- **Calibrazione che peggiora**: se la calibrazione appresa di un mercato ha pendenza < 0,8 (stime storicamente troppo sicure) su almeno 150 esiti, la selezione riceve una contraddizione minore e l'affidabilità scende.
- **Dato mancante ≠ zero**: una partita in cui nessun giocatore della squadra ha duelli, contrasti, tiri o falli viene esclusa dai campioni individuali.
- **Partite eccezionali limitate**: ogni valore, già riportato a pari livello, viene limitato a max(2 × mediana, mediana + 3·√mediana) prima della media (corner, tiri, falli, fuorigioco, cartellini).
- **Quota giusta minima di base 1,30** (fascia 1,28–1,40 del manuale). La soglia filtra solo: non rende di valore una giocata.
- Corretto il testo "[object Object]".

## 3. Scanner
- Nessun numero fisso: entrano tutte le selezioni visibili di ogni partita, poi decidono i filtri.
- **Vista Selettiva** (classi di valore da Forte in su + candidati di grado A) e **Tutte**.
- Filtri: valore atteso minimo, vantaggio minimo sul bookmaker, affidabilità minima, solo giocatori con formazione ufficiale, mercato, classe, quota giusta minima.
- Con zero risultati compare un messaggio esplicito ("meglio nessuna giocata che una giocata debole").

## 4. Verifica del modello
- Intervallo di Wilson al 95% sull'esito reale per classe, mercato, fascia di quota e competizione. Asterisco quando la stima media cade fuori dall'intervallo: lo scarto non è spiegabile con il caso.
- Intervallo al 95% del ROI quando ci sono almeno 30 giocate con quota reale.
- Righe sotto 50 esiti indicate come "campione piccolo".
- Nuova tabella **Per competizione**; i candidati sono divisi per grado (A, B, C).
- Il registro salva anche competizione, grado statistico e vantaggio.

## 5. Interfaccia (design system v13 «Terminal»)
- Token unici: grafite, un solo colore d'accento per sport, tre colori semantici (positivo, negativo, attenzione), scala tipografica 11–26 px, spaziatura 4–32, raggi 4–8.
- Niente gradienti, bagliori, vetro, grana o schermata animata. La classe è indicata da una barra laterale colorata.
- **Navigazione principale** nella barra: Partite · Scanner · Verifica, con la vista attiva evidenziata (anche sul telefono, con le sole icone).
- **Cruscotto** in pagina iniziale: barra di ricerca, tabella partite, e tre riquadri con dati reali: rendimento del modello (esiti, stima media, riuscite con IC, Brier contro il riferimento, ROI), ultimi esiti verificati, stato di dati e motore (richieste API rimaste, ultimo dato, ultimo errore).
- **Scheda selezione compatta**: titolo e classe, linea con quota giusta e quota reale, tre barre (probabilità, affidabilità, valore), contesto, i 2 pro e contro principali, quota Bet365. Grafico, metodo, duello, scala delle linee e calcolo nei "Dettagli".
- Tabelle dense con intestazioni compatte; filtri a due colonne sul telefono.

## 6. Test eseguiti
- `tests/engine.test.mjs`: 8 gruppi di test con valori noti (quota giusta, EV, margine, edge, Poisson, binomiale negativa, Wilson, ROI, Brier, classi, ordinamento, controllo delle quote API). Tutti superati.
- Navigazione automatica (Chrome, desktop 1366 px e telefono 390 px) con API simulate: pagina iniziale, studio partita, quota inserita a mano (la classe passa da Candidato a una classe di valore), cassetto Selezioni, scanner (vista selettiva, tutte, filtro EV), Verifica con simulazione su partite passate, pagina NBA, errore API simulato. Nessun errore JavaScript.
- Controllo della sintassi di tutti i file JavaScript.

## 7. Fonti e limiti
| Fonte | Uso | Limite |
|---|---|---|
| API-Football | partite, statistiche, giocatori, formazioni, infortuni, arbitri, quote | quote solo per alcuni mercati (1X2, gol, corner, cartellini); statistiche individuali assenti in alcune competizioni (ora escluse invece che contate a zero) |
| Bet365 via Apify (facoltativo) | linee e quote di tiri, falli, giocatori | serve `APIFY_TOKEN`; formato non ufficiale, controllato con `checkApiOdds` |
| ClubElo | forza dei club europei | solo Europa |
| ESPN injury report | assenti NBA | non ufficiale NBA |

**Restano da fare** (servono fonti o accessi che il progetto non ha):
- **Quote Snai per i fuorigioco**: non esiste un'API pubblica o legale. Oggi si inserisce la quota a mano.
- **Quote storiche di chiusura** per corner, tiri e giocatori: non sono disponibili gratis. Il CLV si misura solo dove l'API ha la quota.
- Linea difensiva, palle filtranti e marcature reali richiedono dati di tracciamento (StatsBomb/Opta a pagamento).
- La calibrazione si stima sulle stesse simulazioni che poi mostra: per un test davvero fuori campione serve un registro reale abbastanza lungo (almeno 150 esiti per mercato).
- Non provato con dati reali dall'ambiente di sviluppo: dopo il caricamento conviene aprire 2-3 partite e lo scanner.

## 8. Pubblicazione
Carica tutti i file nella repository: Vercel pubblica da solo. `version.txt` = 13.0. Il service worker si aggiorna a `betlab-v13`.
Variabili su Vercel (come prima): `API_FOOTBALL_KEY` (obbligatoria), `APP_PASSWORD` (facoltativa), `APIFY_TOKEN` (facoltativa, quote Bet365 complete).
