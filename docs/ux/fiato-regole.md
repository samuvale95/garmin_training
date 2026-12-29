# Fiato v2: regole, numeri e forme

Proposta del 29/12, in attesa del giudizio utente.

Il prototipo è in `web/src/app/dev/screens/fiato/` con dati finti e senza salvataggio. Le regole sotto sono una proposta dell'agente: nulla è deciso. Vincolo utente del 29/12: ricompense vere e ripercussioni vere («il tamagochi era figo perché aveva delle ripercussioni»).

## Regole di gioco

| Cosa | Numeri |
|---|---|
| Ciclo | 28 giorni: Cucciolo, Piccolo, Ragazzo, Grande (7 giorni ciascuno) |
| Fiato guadagnato | seduta +10, riposo +5 (massimo 2 a settimana), check-in +3, pasto +3 (una volta al giorno) |
| Eccesso | seconda seduta, seduta nel riposo o oltre il 130%: niente premio, Riposo −40, −10 fiato una volta a settimana |
| Bisogni (0–100) | partenza Energia 60, Riposo 70, Pancia 60; ogni giorno −14, −8, −40 |
| Azioni sui bisogni | seduta: Energia +35, Riposo −10; riposo del piano +35 (in un giorno di seduta +20, senza premio); pasto: Pancia +45 |
| Conseguenze | sotto 25: sfinito, affamato o impigrito |
| Letargo | dopo 4 giorni senza gesti; si sveglia con 3 giorni buoni, anche non di fila; crescita ferma |
| Pausa (dolore, malattia, vacanza, piano fermo) | ciclo, bisogni e letargo fermi; pasti e check-in danno ancora fiato |
| Pacco | tutte le sedute e i riposi, almeno 5 giorni con pasto, nessun eccesso: prima la corona, poi palla, pianta, tappeto, lampada, poi +25 |
| Negozio | pianta 30, palla 40, tappeto 50, cappellino 60, lampada 70, scarpe 90 |

Moneta: «fiato». Tre bisogni: Energia, Riposo, Pancia.

## Forme

- **Cometa (rara):** sedute e riposi almeno all'85%, giorni con pasto all'80%, nessun eccesso né letargo.
- **Scatto:** sedute almeno al 75%, al massimo 1 giorno di eccesso.
- **Luna:** riposi almeno all'85% e sedute al 40%.
- **Pomo:** giorni con pasto almeno al 75%.
- **Patata (comune):** negli altri casi, e sempre con più di 2 giorni di eccesso.

Se valgono più forme fra Scatto, Luna e Pomo, vince quella con più margine sulla soglia.

Del cibo conta solo la registrazione: mai cosa o quanto.

Stadi: 4, con proporzioni diverse. Collezione: cinque forme; per completarla bisogna trascurare un ciclo e ottenere Patata.

## Scelte dell'agente da confermare

- **Riposo:** conta solo se confermato con il tasto Riposo o con il check-in. Altrimenti l'assenza varrebbe come riposo. Nota: `progress.py` oggi lo premia in automatico.
- **Sfinito:** ci si arriva solo strafacendo. Tempo e sedute normali non portano il Riposo sotto 30.
- **Vacanza:** limite ai giorni da decidere; oggi la pausa può servire a saltare i giorni storti, da accettare solo con segnali veri.

## Inserimento nell'app (da decidere)

Il prototipo non è ancora nell'app. Dove si inserisce (home, scheda dedicata, sezione gamification) è una domanda aperta per l'utente.

Proposta dell'agente, da confermare (non decisa):
- Fiato piccolo in alto in Oggi.
- «Casa di Fiato» come schermata dentro Progressi.
- Momenti brevi dopo un pasto registrato e dopo una seduta.

Nulla di questo è ancora nell'app.

## Backend necessario

- Salvare per utente ciclo, giorno, letargo, pacchi, collezione e oggetti.
- Un registro di entrate e spese di fiato: il solo ricalcolo di `progress.py` non basta per gli acquisti.
- Eventi: pasto (solo la data), seduta con minuti previsti e fatti, conferma del riposo, check-in, pause.
- Giorni di seduta e di riposo del piano, e chiusura della giornata nel fuso dell'utente.
- Stati malattia e vacanza: oggi il check-in segnala dolore e stanchezza, non questi due.

## Limiti noti del prototipo

- Piano finto (martedì, mercoledì, venerdì, domenica) e nessun salvataggio: ricaricando si riparte.
- Il letargo congela il ciclo, quindi i giorni di assenza successivi non pesano sulla forma.
- Una seduta spostata su un giorno di riposo conta come eccesso, se non viene spostata anche nel calendario.
- Senza WebGL restano i vecchi PNG, che non mostrano stadi e forme.
- Mai provato su telefono vero: i 60 fps sono misurati su Chromium su Mac.
