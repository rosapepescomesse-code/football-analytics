# BetLab · Audit del motore e riscrittura (versione 11)

## 1. Accesso al codice
Repository `rosapepescomesse-code/football-analytics`, versione online 9.2 (commit "software versione 2.0"): 21 file, tutti letti
(analysis.js, app.js, nba-analysis.js, nba.js, prob.js, score.js, slip.js, ui.js, style.css, index.html, nba.html, sw.js, api/football.js, api/nba.js, manifest, icone, LEGGIMI.md, version.txt, package.json).
La versione 10 (correzione livello avversario) preparata in precedenza non era ancora stata caricata: è stata assorbita nella 11.

## 2. Errori metodologici trovati nel motore 9.2

### Calcio
1. **Probabilità gonfiate dalle frequenze grezze.** p = 60% frequenza storica della squadra + 40% binomiale negativa. La frequenza
   ("ha fatto Under 6,5 in 9 partite su 15") non dipende dall'avversario di oggi: con avversari diversi la stima resta sbagliata
   e sembra solida. È la causa principale delle quote basse "sicure" che perdono.
2. **Incrocio come media aritmetica** (prodotto + concesso)/2, senza modello della relazione produzione/concessione.
3. **Nessuna correzione per la forza degli avversari.** I corner concessi dall'Hertha in 2. Bundesliga valevano come quelli contro il Bayern.
   La "norma" mescolava Bundesliga, Champions e 2. Bundesliga.
4. **Precedenti solo decorativi**: il bollino ✗ Precedenti non entrava né nella probabilità né nel livello (caso Bayern 18 · 7 · 9).
5. **Livelli senza quota.** "Molto forte" dipendeva da probabilità e "conferme", mai dal prezzo: una 1,35 poteva essere Molto forte con valore negativo.
6. **Calibrazione fissa mai verificata** (restringimento del 7-12%), nessun registro delle previsioni non giocate: impossibile sapere se il 74% era davvero 74%.
7. **Doppie**: prodotto delle probabilità meno una correzione fissa.
8. **Dati**: 15 partite, gol e primo tempo non salvati, niente xG, possesso, tiri in area, tiri ribattuti.

### NBA
1. Probabilità = 50% frequenza + 50% normale con la deviazione dei risultati: nessuna distribuzione reale (asimmetria, zeri).
2. Minutaggio solo ±6% su tre segnali; nessun injury report; nessun ritmo nelle proiezioni; nessuna opportunità (tiri tentati, rimbalzi disponibili).
3. Una media "di lega" da 10 partite; punti di squadra = (segnati + concessi)/2.
4. Stagione precedente usata solo se mancavano partite.

## 3. Il nuovo motore (componenti indipendenti)
| File | Ruolo |
|---|---|
| fb-data.js | raccolta e normalizzazione dati API-Football (formato v4: gol 90', primo tempo, xG se presente, possesso, tiri in area, ribattuti, dribbling, duelli, gol/assist) |
| fb-strength.js | forza squadre su scala Elo: quote 1X2 Bet365 > ClubElo > livello campionato |
| fb-models.js | modelli per mercato: statistiche di squadra (moltiplicativo + bayesiano + binomiale negativa), gol (Dixon-Coles), fit sul mercato |
| fb-players.js | titolarità (probabilità), posizione reale, duelli, proiezioni minuti × tasso × incrocio × contesto |
| fb-cards.js | modulo Giocatore ammonito |
| fb-streaks.js | modulo Ritardo statistico |
| analysis.js | selezioni, controllo delle contraddizioni, affidabilità, classi, doppia della partita |
| value.js | valore atteso, edge, margine, calibrazione (Platt), classi, doppie con copula, metriche |
| nba-model.js / nba-analysis.js | NBA: opportunità, minuti a scenari, infortuni, Monte Carlo, classi |
| predlog.js / resolve.js / lab.js | registro previsioni, esiti, backtest, calibrazione e taratura |

### Modelli scelti e perché
- **Statistiche di squadra**: μ = g(Δ) · a_T · d_O / B (produzione × concessione su base "pari livello"). Ogni partita passata viene riportata
  a un avversario di pari forza con il suo Δ Elo. Stima bayesiana (ristretta verso la media con pochi dati), 75/25 generale/casa-trasferta
  come nel manuale, distribuzione binomiale negativa (equivale alla Poisson composta per i corner) + incertezza della media.
  Corner e tiri in porta: secondo canale tattico (tiri attesi × corner-per-tiro dello stile di attacco e di difesa) in ensemble.
- **Gol**: Dixon-Coles su gol + xG (o tiri in porta), corretti per forza; combinato 50/50 con le linee Bet365 (1X2, U/O 2,5, Goal/No Goal) quando disponibili.
- **Ensemble con il mercato** (corner, cartellini, gol): il modello viene avvicinato alla media del bookmaker; scarto > 28% = contraddizione importante.
- **Regressione logistica (Platt)** per la calibrazione, stimata dal backtest per famiglia di mercato.
- Elo/Glicko non vengono ricalcolati in casa: ClubElo è già un Elo aggiornato quotidianamente su migliaia di club e il backtest usa i valori del giorno prima.
- **NBA**: tassi per minuto e per opportunità ristretti verso il ruolo e la stagione precedente (peso decrescente con il campione), Monte Carlo
  (tentativi binomiale negativa, canestri binomiali con percentuali incerte), scenari di minuti e di partita a senso unico.

### Contraddizioni (obbligatorie)
Per ogni selezione il motore cerca i motivi per cui potrebbe essere sbagliata: campioni riportati al livello di oggi dal lato sbagliato
della linea, dati grezzi contrari, precedenti tutti contrari con margine, scarto dal mercato, squadra nettamente più forte (attenzione agli
Under), casa/trasferta e tendenza recente opposte, linea vicinissima all'atteso, titolarità incerta, frequenza reale bassa, campione piccolo.
Contraddizione importante → "Da evitare"; minori → affidabilità ridotta e niente Top con più di una.

### Classi
- Calcio: **Top** (EV ≥ +6%, EV prudente ≥ +2%, affidabilità ≥ 0,70, al massimo una contraddizione minore), **Forte** (EV ≥ +3%),
  **Interessante** (valore piccolo o quota non ancora inserita), **Da evitare** (EV negativo, dati insufficienti, contraddizione importante).
- NBA: **Fortissimo / Forte / Medio / Interessante** (+ Da evitare), provvisorie finché il backtest non ha almeno 300 esiti.
- Senza quota Bet365 nessuna selezione può essere Top/Forte: la scheda indica la quota minima per diventarlo.

## 4. Fonti
| Fonte | Uso | Stato |
|---|---|---|
| API-Football (piano attuale) | partite, statistiche, giocatori, formazioni, infortuni, arbitri, quote Bet365, allenatori | integrata |
| API-NBA (stessa chiave) | partite e box score | integrata |
| ClubElo (api.clubelo.com) | forza di tutti i club europei, gratis, anche per data | **nuova** (api/elo.js) |
| ESPN injury report | assenti NBA, gratis (non ufficiale NBA) | **nuova** (api/nbainjuries.js) |
| Football-Data.co.uk | storico gratuito con quote Bet365 anche di chiusura, ma solo 1X2, U/O 2,5 e handicap asiatico (niente corner/props) | valutata, utile per un futuro backtest dei gol con CLV |
| StatsBomb Open Data | eventi dettagliati solo di alcune competizioni passate, uso non commerciale | valutata, non utile per le partite di oggi |
| NBA.com tracking (touches, potential assists) | dati di opportunità avanzati | non usabile in modo affidabile da un server cloud gratuito: sostituiti da stime dal box score |

## 5. Operativo e limitato
Operativo: tutto quanto sopra, registro, verifica, backtest calcio (per campionato) e NBA (ultimi giorni), calibrazione appresa, taratura 75/25 e forza.
Limitato: quote storiche per corner/tiri/giocatori (non esistono gratis: il ROI reale si misura con le quote che inserisci), mappe di calore,
cross e linea difensiva (non nelle fonti gratuite), importanza della partita e derby (non stimati), statistiche ai supplementari incluse
quando una partita va ai supplementari (segnalato), injury report NBA non ufficiale.

## 6. Test eseguiti (dati simulati, nessuna chiamata reale)
- Motore calcio: caso Bayern–Hertha (Under 6,5 "Molto forte" → ora Over; l'Under finisce tra le giocate da evitare), assenza di NaN, quote API e quote inserite.
- Interfaccia calcio completa con DOM simulato: 5 schede, scanner con 4 schede, doppia della partita e del giorno, quote utente → EV e classe.
- Motore e interfaccia NBA: proiezione punti 22,4 contro media reale 22,1; infortuni; scanner; scala delle linee.
- Backtest calcio su campionato simulato: Brier 0,204 contro 0,238 di riferimento; la taratura ritrova i parametri veri (25% e ×1,00).
- Backtest NBA: Brier 0,220 contro 0,245.
- Storico: esiti di giocatore, squadra, GOAL, Under 2,5, GOAL primo tempo verificati correttamente.
