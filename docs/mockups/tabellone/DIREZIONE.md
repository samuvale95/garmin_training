# Passo · direzione «Tabellone»

Il tabellone di gara: in ogni schermata una cosa sola domina, il resto è didascalia.

## Firma
- Figura a pennello animata, grande, senza riquadro, esce dai margini. Sta davanti ai numeri:
  dove li attraversa le linee si invertono (inchiostro sul fondo, fondo sul numero).
- Numeri enormi condensati, a cifre tabellari, che scorrono una volta come su un tabellone.
- Seduta = blocchi in scala: larghezza = tempo vero, altezza e colore = sforzo.

## Tipografia
Barlow Condensed (numeri e titoli) · Inter (testo). Font già nel progetto, copiati in `fonts/`.

| ruolo | telefono | PC | peso |
|---|---|---|---|
| protagonista | 100–164 px | 200–340 px | Barlow 800 |
| titolo schermata | 44 px | 72 px | Barlow 700, minuscolo naturale |
| numero secondario | 30 px | 40 px | Barlow 700 |
| testo | 16 px | 17 px | Inter 400/600 |
| etichetta | 13 px | 14 px | Inter 500, tenue |

Salto protagonista/etichetta: da 8:1 (telefono) a 20:1 (PC). Niente maiuscoletto spaziato.
Passi e tempi si scrivono `4:35`, durate `15 min`: niente segni primi.
Sotto numeri e titoli grandi si riserva 0,1–0,14em: virgole, p, g e q non toccano mai il testo sotto.

## Griglia
- Telefono 390×844: margine 20 px, una colonna, barra in basso 72 px.
- PC 1280–1600: barra in alto 64 px, 12 colonne, margine 56 px, massimo 1600 px.
  Ogni schermata ha una composizione PC propria, non il telefono allargato.
- Spazi: 4, 8, 12, 16, 24, 32, 48, 72.

## Colore (contrasto su fondo, calcolato WCAG)
| token | carta (iniziale) | grafite | notte |
|---|---|---|---|
| fondo | #F4F5F3 | #1C1E21 | #04060C |
| testo | #101214 · 17,2 | #F1F2F0 · 14,9 | #E9EEFC · 17,5 |
| tenue | #545A62 · 6,4 | #A9AFB6 · 7,6 | #929CB5 · 7,4 |
| accento | #1F3FD9 · 6,9 | #97ABFF · 7,6 | #6F8DFF · 6,7 |
| recupero | #7D858D · 3,4 | #808891 · 4,7 | #6E778C · 4,5 |
| facile | #127A61 · 4,8 | #3FBE9B · 7,2 | #2FB892 · 8,1 |
| medio | #A86800 · 4,1 | #EFAE2E · 8,6 | #E5A526 · 9,4 |
| veloce | #CF331A · 4,6 | #FF6B4F · 5,9 | #FF6347 · 6,9 |

- Accento (blu pista): solo azione principale, oggi, selezione.
- Seduta mista: colore dello sforzo prevalente, punta rossa per i tratti veloci (allunghi). Legenda nel Piano.
- I quattro colori dello sforzo: solo blocchi e tacche (≥3:1), sempre con altezza o parola.
- Carta è il tema iniziale: la figura è inchiostro e lì rende al meglio.

## Regole
- Struttura con spazio, filetti e allineamenti. Riquadri solo per ciò che si tocca o si sposta.
- Raggio 4 px sui comandi, 2 px sui blocchi. Nessuna ombra.
- Al più un bottone pieno per schermata; se non c'è un'azione principale (riposo, seduta già inviata), nessuno.
- Testi brevi, del tu, sportivi e asciutti.
- Movimento: elemento condiviso Oggi → seduta, rulli dei numeri, blocchi che salgono; 250–400 ms,
  una volta sola. Con «movimento ridotto» tutto è fermo, figura compresa.
- Focus 3 px in accento, bersagli ≥44 px, tastiera ovunque.

## Prodotto
- L'invio al Garmin è automatico. La seduta dice solo dove sta: «Sul tuo Garmin», «Invio in corso»,
  «Non inviata» (l'unico caso con il bottone «Riprova»).
- Oggi: seduta, poi il registro del giorno a righe (seconda attività, come stai, cibo). Sopra la seduta
  un solo avviso alla volta: la proposta di adattamento vince sull'orologio fermo.
- Azioni sulla seduta sempre in vista: Sposta, Modifica, Versione breve, Elimina. Niente menu «…».
- Onboarding: obiettivo · quanto corri ora (minuti a settimana, uscita più lunga) · giorni e dolori
  (con «Nessuno»). Poi bozza da confermare; Garmin facoltativo.

## Stati
Caricamento: tabellone che si compone, mai una rotellina. Vuoto: un titolo e una strada. Senza rete:
ultima lettura nota. Settimana chiusa: il momento più forte, il tabellone si inverte (scuro su Carta),
figura che salta, serie di settimane che si girano una alla volta.

## Vietato
Crema + serif corsivo + terracotta · font manoscritti · gradienti viola · vetro sfocato ·
arrotondamento uguale su tutto · icone in cerchietti colorati · griglie di 3 card · card impilate ·
emoji · badge · frasi motivazionali vuote · menu laterale su PC · figure dentro riquadri · spinner.

## Prove
`node tools/shots.mjs` (schermate a 390, 360, 1440, 1280 con controllo di scorrimento, bersagli, testo e
inchiostro) · `node tools/prova.mjs` (comportamenti). Stati: `#oggi-avviso` (`?tipo=orologio`), `#oggi-doppia`,
`#seduta?garmin=invio|errore`, `#nuovo-pronto`, `#settimana`, `#caricamento`, `#vuoto`, `#errore`.
