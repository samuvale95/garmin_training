# Passo · valutazione 0–5 (griglia di `docs/ux/benchmark-app.md`, §5) · 28/12/2026

**App attuale 24/50** (fascia «funzionale ma piatta») · **Prototipo Tabellone 37/50** (fascia «prodotto curato», nella parte bassa).

## Come è stata fatta, e quanto vale

- Voti dati da chi ha costruito il prototipo: non è una valutazione indipendente. Nessun utente l'ha provato.
- App attuale: codice in `web/`, `docs/ux/mancanze-e-nascoste.md`, `docs/ux/onboarding.md`, schermate
  `scripts/anim-src/flow-batch/work/verify/schermata-*` (28/12, dati di prova scarni) e
  `openspec/changes/passo-redesign-v2/shots` (12/12, possono essere superate). Non ho avviato l'app.
  Nel working tree ci sono modifiche non mie in corso (onboarding, settimana completa) non valutate.
- Prototipo: statico, dati finti e pieni, 390 · 360 · 1440 · 1280 in Chromium. Niente Safari, iPhone o rete veri.
  Il confronto lo favorisce: è più facile essere chiari con un solo atleta finto e senza casi sporchi.

| # | Criterio | Attuale | Prototipo |
|---|---|:-:|:-:|
| 1 | Gerarchia della Home | 2 | 4 |
| 2 | Navigazione telefono + PC | 2 | 4 |
| 3 | Tipografia e numeri | 3 | 4 |
| 4 | Colore, superfici, identità | 2 | 4 |
| 5 | Dettaglio seduta | 2 | 4 |
| 6 | Calendario e flessibilità | 3 | 3 |
| 7 | Onboarding | 2 | 4 |
| 8 | Stati, orologio, errori | 3 | 3 |
| 9 | Dopo corsa e progresso | 2 | 4 |
| 10 | Movimento e cura | 3 | 3 |
| | **Totale** | **24** | **37** |

## Motivi

**1 · Home.** Attuale 2: scheda Prontezza (anche vuota, «non disponibile») sopra la seduta, con peso simile;
sotto, bottone e righe. Sul PC è la colonna del telefono al centro di uno schermo vuoto.
Prototipo 4: «6×800», passo, stato Garmin e settimana si leggono subito. Non 5: sul telefono la figura copre
parte di «00», e con un avviso o una seconda attività a 360 px il numero si riduce e la pagina si affolla.

**2 · Navigazione.** Attuale 2: tre voci stabili, ma barra laterale su PC (bocciata dall'utente) e Aggiungi,
Obiettivi, Orologio a 3 tocchi dentro Programmi. Prototipo 4: barra sotto e barra sopra, «Aggiungi» sempre lì,
sposta/modifica/elimina a un tocco dalla seduta. Non 5: Profilo e Impostazioni sono appena abbozzati, e
Programmi, Obiettivi, Corse, Scarpe e diario non hanno ancora un posto disegnato.

**3 · Tipografia.** Attuale 3: gerarchia leggibile, Barlow per i titoli, ma numeri piccoli e tre voci tipografiche
(Inter, Barlow, serif corsivo) che si contendono la pagina. Prototipo 4: salto netto, cifre tabellari, virgole e
discendenti controllati carattere per carattere. Non 5: mai letto al sole; etichette da 12–13 px in grigio.

**4 · Identità.** Attuale 2: crema, serif corsivo, arancio-terracotta, schede da 26 px, mascotte 3D accanto alle
figure a penna: è il repertorio «fatto dall'IA» del §3. Prototipo 4: bianco e nero da tabellone, figura a penna,
colore solo per sforzo e azione, tre temi. Non 5: il blu è prevedibile; il grigio del recupero è al limite (3,4:1).

**5 · Dettaglio.** Attuale 2: fasi in una scheda, versione salva-tempo richiusa, «Adatta» occupa mezza pagina,
lo stato dell'orologio compare solo quando qualcosa è andato storto nello spostamento. Prototipo 4: durata,
fasi, passi, Garmin e quattro azioni in una schermata a 390×844 e sul PC. Non 5: manca la richiesta libera
«Adatta» (esiste oggi) e nuoto, bici e forza hanno solo un foglio minimo; la versione breve non ridisegna le fasi.

**6 · Calendario.** Attuale 3: settimana chiara, trascinamento con pressione lunga anche sul telefono, «saltata,
puoi recuperarla» senza colpe; nessuna panoramica su più settimane. Prototipo 3: su PC le 12 settimane insieme
sono nettamente meglio, ma **sul telefono dal Piano non si sposta nulla** (il trascinamento è solo da mouse e
non salva): si passa dalla seduta, e solo per quella di esempio. È un passo indietro da chiudere.

**7 · Onboarding.** Attuale 2: scelta iniziale con YAML e MCP, 5 passi con dati anagrafici che il piano non usa,
primo valore dopo 8–9 schermate, nessuna anteprima. Prototipo 4: 3 passi, anteprima viva, «quanto corri ora»,
dolori con «Nessuno», bozza da confermare, Garmin dopo. Non 5: non valida il realismo dell'obiettivo, i numeri
dell'anteprima sono una formula finta, mancano tempo del weekend e corsa recente per i passi.

**8 · Stati ed errori.** Attuale 3: scheletri, stati vuoti, offline, differenze e conferme Garmin, avvisi in
italiano; stato dell'orologio lontano dalla seduta. Prototipo 3: caricamento, vuoto, senza rete con ultima
lettura, invio in corso/fallito, orologio fermo. Ma mancano senza Garmin (prontezza inesistente), conflitto
alla conferma (409), seduta con fasi illeggibili, ricollegamento Garmin: sono i casi che fanno il 4.

**9 · Dopo corsa.** Attuale 2: «Fatta, 5 km» e poco altro; la festa ha mostrato «0 settimane di fila».
Prototipo 4: previsto e fatto, ripetute una per una, sforzo in un tocco, settimana chiusa con serie. Non 5:
la proposta che segue lo sforzo è una frase, non un cambio confermabile; record nuovi non segnalati.

**10 · Movimento.** Attuale 3: animazioni sportive, dissolvenze entro 250 ms, movimento ridotto; non provato su
telefono. Prototipo 3: transizione Oggi → seduta, rulli, tabellone che si compone, movimento ridotto provato.
Non 4: mai misurato su un telefono vero, atlanti pesanti (ripetute 4010 px di lato), figure morbide su retina.

## Per arrivare a 44

1. Piano sul telefono: toccare una seduta e scegliere il giorno (criterio 6, +2).
2. Stati mancanti: senza Garmin, conflitto, fasi illeggibili, ricollegamento (8, +1).
3. Disegnare Profilo/Impostazioni, Programmi, Obiettivi, Corse (2, +1).
4. Provare su iPhone vero: peso, fluidità, leggibilità al sole (3 e 10, +1 ciascuno).
5. Campo «uscita più lunga» nel backend: oggi il lungo recente è stimato da una quota dei minuti settimanali.
