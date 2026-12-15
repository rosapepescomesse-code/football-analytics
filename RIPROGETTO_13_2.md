# BetLab 13.2 — rifacimento controllato

Data: 15 dicembre 2026 · Base di partenza: 13.1 (commit del 15/12 alle 19:05)

## Come è stato fatto

1. **Base di riferimento (prima di toccare il codice).** Ho creato un generatore di dati simulati e deterministici (`tests/fixtures.mjs`, stesso seme → stessi numeri). Ci ho fatto girare il motore 13.1 in 7 scenari: calcio base, con quote API, con formazioni ufficiali e arbitro, con quote inserite, con quota minima 1,60, NBA base, NBA con quote. Le uscite sono salvate in `tests/golden.json`: per ogni selezione la classe, il grado, la probabilità, la quota giusta, il valore atteso e l'affidabilità.
2. **Struttura.** Ho tenuto i file "piatti" senza passaggio di compilazione, così il caricamento manuale su GitHub resta uguale. Il codice server in comune è in `api/_lib.js`: Vercel non pubblica i file che iniziano con il trattino basso.
3. **Ricostruzione in parallelo.** Ho lavorato su una copia. La 13.1 online non è stata toccata.
4. **Verifica.** Dopo ogni gruppo di modifiche ho rifatto il confronto con la base di riferimento, i test di unità e un test completo nel browser (desktop e telefono).

## Inventario delle funzioni (tutte presenti nella 13.2)

- **Calcio**
  - Lista partite per giorno, ricerca e preferiti.
  - Studio della partita: statistiche di squadra, giocatori, gol, cartellini e ritardi.
  - Top 10, Doppia della partita, quota giusta minima.
  - Filtri per classe e per mercato, ordinamento.
  - Formazioni: dall'API oppure incollate da Sky.
  - Arbitro, infortuni, H2H, Elo e quote Bet365 (API o Apify).
  - Quote inserite a mano.
- **NBA**
  - Partite, minutaggio previsto, injury report ESPN.
  - Stesse classi e stessi strumenti del calcio.
- **Scanner**
  - Viste selettiva / tutte.
  - Filtri per valore atteso, vantaggio, affidabilità e "solo con formazioni".
- **Selezioni e Storico**
  - Verifica automatica degli esiti.
  - Quota giocata.
  - Salvataggio online.
- **Verifica**
  - Registro delle previsioni.
  - Calibrazione.
  - Backtest walk-forward con intervalli di confidenza.
  - Tabella per competizione.
- **Sistema**
  - Servizi con latenza, connessione, dati sul dispositivo, aggiornamenti, guida.
- **Dati sul dispositivo e pulizia della cache.** Tutto invariato:
  - chiavi localStorage `fa-*` e `nba-*`;
  - copia di sicurezza in IndexedDB;
  - registro delle previsioni in IndexedDB.

## Cosa cambia

| Area | Modifica | Perché |
|---|---|---|
| Rete (app) | Tempo massimo di 25 s per ogni richiesta. Se l'errore è temporaneo (rete, 429, 502/503/504) l'app riprova una sola volta. Due richieste identiche in contemporanea diventano una. | Prima una richiesta bloccata restava appesa senza fine. Uno scanner o un doppio tocco potevano consumare quota API due volte. |
| Server | Tutte le chiamate a fonti esterne hanno un tempo massimo: 12–20 s, 55 s per Bet365/Apify. La password del sito è confrontata a tempo costante. | Una fonte lenta non deve bloccare la funzione fino al limite di Vercel. |
| Salvataggio online | Le richieste che arrivano da pagine di altri siti vengono rifiutate. Il formato dei dati inviati viene controllato. | Senza APP_PASSWORD, un sito esterno poteva sovrascrivere selezioni e storico con un modulo nascosto. |
| Classifica | Un "Interessante" con quota reale e valore atteso ≥ +2% ora sta sopra un Candidato senza quota. | Prima, inserire una quota con valore poteva far *sparire* quella selezione dalla Top 10. È l'unica modifica alla logica. Probabilità, quote giuste e valori attesi restano identici (vedi sotto). |
| ~~Grafica~~ | **Annullato su richiesta: grafica identica alla 13.1.** Era: corretto `--cyan`, che rimandava a sé stesso e quindi non aveva effetto. | Nel calcio il contorno di selezione da tastiera era assente (verificato: "none"), la rotellina di caricamento era senza colore e i numeri della Doppia erano invisibili. |
| ~~Accessibilità~~ | **Annullato su richiesta.** Era: testo secondario `--faint` da #5F6B7E a #7C8BA4 (contrasto da 3,1:1 a 4,9:1). Etichette sui link Calcio/NBA. Aree toccabili di "Dettagli" portate a 28 px. | Audit WCAG 2.1 AA. |
| Dati | Sistema → **Esporta copia / Ripristina da file**. Il file contiene selezioni, storico, quote inserite, impostazioni, calibrazione, parametri, verifiche e registro delle previsioni. La password non viene esportata. Il ripristino *unisce* i dati, non cancella nulla. | Un modo per non perdere i dati quando si cambia telefono o il browser svuota la memoria. |
| Versione | App 13.2, motore `calcio-13.2` / `nba-13.2`, cache `betlab-v13-2`. | Le previsioni registrate restano distinguibili per versione. |

## Risultati dei controlli (eseguiti, non stimati)

- **Confronto con la 13.1 sugli stessi input:**
  - 5 scenari su 7 sono identici.
  - Nei 2 scenari con quote vere entrano in Top 10 2 selezioni quotate con valore ed escono 2 Candidati.
  - Nessuna probabilità, quota giusta, valore atteso o affidabilità è cambiata.
- **Test di unità (`tests/engine.test.mjs`):** 8 gruppi superati. Coprono:
  - quota giusta, valore atteso, margine e vantaggio;
  - binomiale negativa;
  - intervallo di Wilson;
  - ROI e Brier;
  - classi e ordinamento;
  - scarto delle quote incoerenti.
- **Funzioni server (`tests/api.test.mjs`):** 11 controlli superati:
  - password giusta, errata e mancante;
  - percorso non consentito;
  - salvataggio dallo stesso sito / da un altro sito / con formato errato;
  - tempo massimo.
- **Test completo nel browser:** 17 controlli superati su desktop e 17 su telefono, senza errori JavaScript:
  - lista partite, scanner, backtest completo, studio partita;
  - quota inserita, selezione aggiunta;
  - esporta → cancella → ripristina;
  - riprova su errore temporaneo, richieste condivise, server bloccato, errore persistente;
  - pagina NBA.
- **Audit di accessibilità automatico** (contrasto, aree toccabili, nomi, etichette, alt, contorno del focus) su pagina iniziale, studio partita, Sistema e NBA: 0 problemi rilevati dopo le correzioni.

## Limiti dichiarati

- I test girano su dati **simulati** e con l'API finta. Non ho potuto chiamare le API vere da qui. Dopo il caricamento conviene aprire Sistema → Servizi e controllare che tutto sia verde.
- La pagina NBA nel test del browser si apre senza errori, ma il finto API non ha partite NBA. Il motore NBA è verificato dal confronto con la 13.1.
- L'audit di accessibilità è automatico. Non sostituisce una prova con VoiceOver.
- **Il salvataggio online resta leggibile da chi conosce l'indirizzo e usa strumenti come curl, finché su Vercel non imposti APP_PASSWORD.** È la protezione vera, e la consiglio.
- Nessuna modifica è stata fatta per migliorare i risultati delle scommesse: questa versione rende il sito più solido, non più "vincente".
