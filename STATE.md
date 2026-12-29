# Passo · 29 dicembre 2026

## Obiettivo

Completare il passaggio a database-first in calendario, onboarding e impostazioni, con quattro ingressi (AI guidata, YAML, MCP, manuale). Apertura immediata, animazioni di caricamento e per sport. Chiudere quando i flussi funzionano e i bug noti sono risolti.

Fonte di ripartenza: `.delegations/note/2026-12-27-chiusura-sessione.md` (nota di chiusura del 27/12; per quanto è successo dopo vale questo file).

## Feedback utente 26/12 dopo anteprima (vincolante)

1. UX da rifare: gerarchia visiva piatta, tutto sembra uguale; menu laterale su PC a barra in stile AI non piace; il sito non deve sembrare fatto dall'IA.
2. Serve un diagramma di flusso o schema con tutte le sezioni e funzionalità del sito.
3. Animazioni: vedi «Animazioni» sotto (decisione 27/12: tutte con Gemini Omni).
4. Serve l'elenco di ciò che manca e di ciò che è nascosto.
5. Analisi approfondita dell'onboarding: parte fondamentale dell'app.
6. Obiettivo UI/UX (28/12): Passo deve essere paragonabile per qualita alle migliori app di allenamento: WHOOP (la band senza schermo), Nike Run Club / Nike Training Club e simili.

Feedback utente 29/12 sul prototipo Tabellone (vincolante). Parole dell'utente: «la tua proposta snatura completamente quello che c'e adesso, perde completamente gerarchia visiva, e tutto molto difficile da capire. Non mi piace molto anche se alcune cose sono carine. Le animazioni alcune vanno sopra i numeri e non sono belle cosi.»
- Conseguenza: Tabellone bocciato come direzione; non va portato nell'app.
- Il ridisegno deve evolvere l'app attuale conservandone il carattere, non sostituirla.
- Le animazioni non devono mai coprire numeri o testi.
- Cosa gli è piaciuto (29/12): «mi piace la dinamicita che quando passo sopra con il cursore a determinate cose queste si animano e cambiano; capire pero come fare da smartphone».
- Requisito per la nuova Oggi: elementi che reagiscono al cursore su PC, con un gesto equivalente col dito su telefono (realizzata: dito in orizzontale; da provare su telefono vero).

Indicazione utente 29/12 sul tamagotchi Fiato (vincolante, sostituisce la proposta precedente «Fiato non perde mai nulla»): «deve esserci una sorta di reward per il fatto che ti alleni, che ti riposi, che inserisci il cibo, altrimenti non ha senso. Il tamagochi era figo perche aveva delle ripercussioni».
- Requisito: ricompense vere e ripercussioni vere.
- PROPOSTA dell'agente, da confermare (non decisa):
  - ripercussioni su Fiato, reversibili;
  - ciclo di 4 settimane in cui Fiato cresce e prende una forma diversa secondo la costanza; forme da collezionare;
  - il riposo vale quanto l'allenamento;
  - allenarsi troppo ha conseguenze;
  - del cibo conta solo averlo registrato, mai cosa o quanto;
  - dolore, malattia e pausa proteggono Fiato.

## Completato

- Backend: programmi e bozze revisionate, push Garmin dal DB, token MCP, storico periodico, impostazioni, export e cancellazione account, Web Push.
- Web: onboarding, quattro ingressi, impostazioni, stati di caricamento, animazioni sportive, attività manuali.
- Runbook di rilascio e architettura allineati al codice.
- PDF di panoramica `docs/panoramica/Passo-panoramica.pdf` (53 pagine, 18 animazioni, 169 funzionalità, 150 voci algoritmiche), rigenerabile con `node docs/panoramica/genera.mjs`.
- «Defaticamento» riconosciuto in `web/src/lib/sessionVisuals.ts` (figura allungamento); errore onboarding a 390 px corretto in `RunningStep.tsx`. Non riprovato nel browser.
- Sedute con fasi illeggibili: letture dal punto unico `training_plan/stored_session.py` (con `plan_store._out`), avviso in Oggi, giorno e dettaglio; query di conteggio nel runbook (sezione 2).
- Rinnovo del piano: `training_plan/renewal.py` + tabella `plan_renewal`. Percorso intero (gara) o 12 settimane (forma); sotto i 10 giorni aggiunge solo giorni nuovi, all'apertura e da un giro orario nel processo API (`PASSO_PLAN_RENEWAL=off` lo spegne). Nessun credito. `POST /plan/path-preview` senza scritture. Regole in `docs/DB_FIRST_SPEC.md`. Web minimo: scheda «nuove settimane» e avviso di calendario in esaurimento in Oggi.
- Limiti del piano (`training_plan/planning_basis.py`): anteprima, bozza, controllo e rinnovo partono dagli stessi dati; campi additivi (volume settimanale, corsa recente, minuti feriali/weekend, giorno del lungo) validati, in esportazione e cancellazione. Web: onboarding e Dati personali; Impostazioni → Disponibilità con limiti feriali/weekend separati (vale il minore). Onboarding invia solo i campi toccati. Dissolvenze entro 250 ms, movimento ridotto rispettato.
- Settimana della gara: 1–3 corse facili oltre alla gara (max 60/80/90 minuti), riposo il giorno prima. Sincronizzazione ferma o mai fatta: volume fermo, avviso semplice. Controllo 7/28 giorni sul calendario intero. Riattivazione e generazione AI confrontano il contenuto, non il contatore.
- Difetti dell'anteprima corretti: gara (`web/src/lib/raceSentence.ts`, tempo su due righe, righello, frase del passo); controllo bozza (livello e storico dell'utente, avvisi solo sui giorni che possono cambiare); 409 all'attivazione ora confronta ciò che è stato letto (`training_plan/draft_changes.py`), elenca le differenze e chiede di nuovo conferma.
- 29/12, difetti chiusi (commit d3c6223 e 882b4ab):
  - Bozza dell'onboarding fra due schede: restano le risposte più recenti e un campo cancellato non riemerge.
  - Profilo salvato altrove durante «Avanti»: non viene sovrascritto (`expected_updated_at`); per la corsa recente l'utente sceglie.
  - Onboarding concluso: bozza vecchia, voci del profilo e note tolte dal browser; se il salvataggio fallisce la bozza resta.
  - Sedute già salvate oltre i limiti di scrittura: accettate in riattivazione e reimportazione se identiche; una fase a durata zero non si sposta in un altro blocco.
  - Programmi spenti: fuori da riepiloghi e progressi, anche nelle settimane chiuse; le attività registrate restano.

## Verifiche

- 29/12, backend: 2464 passati, 0 falliti, 1 saltato. Web: 178/178, typecheck, lint 0 errori (1 avviso in `web/scripts/verify-calendar-drag.mjs`), `git diff --check` pulito. Non rifatte le prove nel browser né quelle su DB e servizi reali.
- 27/12, backend: 2404 passati, 0 falliti, 1 saltato. Web: 151/151 (nota di chiusura; le delibere intermedie riportano 150/150). Browser a 390 e 1280 px su dati finti (deleghe 1227-141854-code-9574, 1227-144913-code-98852, 1227-145342-hard-25954, 1227-145342-code-25955). Verifica finale su impronta `811cb7ecec2b2f5b`: browser sui quattro difetti nei tre temi a 320–1280 px; 1000 sequenze casuali di spostamenti Garmin su `25d755cd83442086`, doppio avvio su DB vuoto e da a58dfed.
- Non provato: con modello vero, sul DB reale, con Garmin, Strava, Supabase, notifiche e telefono reali (fluidità compresa). Il nuovo avviso delle sedute illeggibili non è stato guardato nel browser.
- I test backend richiedono lo schema già creato nel DB di `DATABASE_URL`, separato da `PASSO_TEST_DATABASE_URL`. Un worker ha installato `postgresql@17` con Homebrew (non richiesto dall'utente).
- I commit fino a 36d1336 sono su origin/feat/db-first (push del 29/12 verificato; development remoto resta a58dfed). MAI 'git push' semplice da development: farebbe partire autodeploy sul DB reale prima del backup. Comando giusto: `git push origin HEAD:refs/heads/feat/db-first`.
- Anteprima su 127.0.0.1:4310 con dati finti: non aggiornata alle modifiche di oggi (usare il server sulla 3039, vedi «Anteprima locale e macchina»).

## Animazioni

- Completate 28/12 con Google Flow (Gemini Omni): 14 su 14 (stretch, celebrate, laces, drink, finish, recover, strength, bike, swim, long, tempo, intervals, fartlek, race) nell'app. `easy` usa `run`. `run`, `walk`, `idle` ripristinati dagli originali (commit 7efb89a).
- Clip e pose: progetto Flow «Dec 27 - 18:27», 20 clip generate, 240 crediti usati, 810 rimasti.
- Pipeline: `scripts/anim-src/flow-batch/process_batch.py`, poi `~/personal/venvs/cad/bin/python scripts/pack_flow.py` (genera `web/public/anim` e `animAtlases.generated.ts`). `scripts/render_sports.py` superato, ancora nel repo.
- Verifiche 28/12: test web 153/153, typecheck, lint 0 errori, build ok, viste in movimento a 390 e 1280 px; atlanti 6,39 MB.
- Animazioni approvate in via ipotetica e in commit (a58dfed..682c8d1); clip Flow (circa 225 MB) solo in locale, ignorate da git.

## Feedback utente 29/12 sul prototipo Oggi (vincolante)

Parole dell'utente: «ok quello che hai fatto. Vorrei che anche il pasto fosse animato. Le animazioni in generale molto carine soprattutto quella della corsa. Molto bello. Forse la parte di inserimento del cibo ancora tutto troppo stesso colore e monotonia. Pensiamo alla parte del tamagoci che vogliamo fare per la gamification: come farlo, come inserirlo.»

- Nuova Oggi (`web/src/app/dev/screens/oggi-nuova/`): APPROVATA. Fatto, in locale.
- Pasto: animato (fatto).
- Animazione della corsa: apprezzata, prende come riferimento.
- Inserimento cibo: troppo uniforme di colore e monotono. Da ridisegnare con più varietà cromatica, senza perdere gerarchia.
- Tamagotchi per la gamification: da progettare e proporre (come funziona, dove si inserisce). Non ancora deciso.

## Nuova Oggi (approvata 29/12, INTEGRATA nell'app in locale)

- Componenti in `web/src/components/v2/oggi/`; su PC il menu è in alto. Pagine di prova: `/dev/screens/oggi/oggi_pre` (e gli altri stati), `/dev/screens/oggi-nuova`. Commit locali su development.
- Verifiche 29/12: 28 stati × 3 temi × 390/1280, dito e movimento ridotto, figure mai sopra i testi, 0 problemi; `npm test` 215/215; `tsc`, `eslint src`, `git diff --check` puliti. Dati finti: nessuna prova su telefono vero, con backend reale o accesso vero.
- Gesto da telefono: realizzato (dito in orizzontale, al rilascio tornano i totali), da provare su telefono vero.
- Cambiamento dal prototipo approvato: nei giorni di riposo il saluto è «Buongiorno», non più «Oggi riposi.».

## Cibo, pagina di prova (29/12, IN ATTESA del giudizio utente)

- `web/src/app/dev/screens/cibo-nuovo/` (confronto in `/dev/screens/cibo-nuovo/confronto`), dati finti, non portata nell'app. Più colore e piatto animato in inserimento e nel foglio, fermo con movimento ridotto.
- Animazione `meal`: nell'atlante (`web/public/anim/meal.png`, `meal-s.png`), provata in `/dev/anim` a 12 fps. 12 crediti Flow (circa 798 rimasti).
- Da migliorare: su PC il piatto animato è piccolo e un po' sfocato (celle 228 px); serve un atlante più grande.

## Fiato v2, prototipo (29/12, IN ATTESA del giudizio utente)

- Prototipo in `web/src/app/dev/screens/fiato/` (dati finti, nessun salvataggio). Regole, numeri, forme e backend necessario: `docs/ux/fiato-regole.md`.
- Ciclo 28 giorni in 4 stadi (Cucciolo, Piccolo, Ragazzo, Grande, 7 giorni ciascuno). Cinque forme: Cometa (rara), Scatto, Luna, Pomo, Patata (comune).
- Tre bisogni (Energia, Riposo, Pancia), moneta «fiato», negozio, pacco, collezione. Letargo dopo 4 giorni senza gesti; risveglio con 3 giorni buoni. Pausa (dolore, malattia, vacanza, piano fermo) ferma ciclo, bisogni e letargo.
- Cibo: conta solo la registrazione, mai cosa o quanto.
- Scelte dell'agente, da confermare: il riposo vale solo se confermato (tasto o check-in); «sfinito» solo strafacendo.
- Verifiche: `node --test` regole 18/18; browser a 390 e 1280 px nei tre temi, zero errori in console, 60 fps su Chromium (non su telefono).
- Inserimento (proposta dell'agente, da confermare): Fiato piccolo in alto in Oggi; «Casa di Fiato» in Progressi; momenti brevi dopo un pasto e dopo una seduta. Nulla è nell'app.
- Backend richiesto (non fatto): ciclo, giorno, letargo, pacchi, collezione e oggetti per utente; registro entrate e spese di fiato; eventi (pasto, seduta con minuti previsti e fatti, riposo confermato, check-in, pause); giorni di seduta e riposo del piano; stati malattia e vacanza, che oggi il check-in non segnala.

## Anteprima locale e macchina

- Un solo server di produzione di prova sulla porta 3039 (dati finti, accessibile in LAN). Riavvio: `zsh .delegations/fiato/server.sh` (script fuori da git). Mancano le chiavi Supabase: si entra solo nelle pagine `/dev`.
- Pagine da provare su http://localhost:3039: `/dev/screens/cibo-nuovo`, `/dev/screens/cibo-nuovo/confronto`, `/dev/screens/fiato`, `/dev/screens/oggi-nuova/oggi_pre`, `/dev/anim`. Server staccato dalla chat, PID 49804 al 29/12; se spento, riavviare con lo script sopra.
- Regola: sul Mac da 8 GB un solo lavoro pesante alla volta; niente `next dev` insieme ad altri lavori.

## Decisioni

- [DEC 2026-12-29] Tabellone bocciato come direzione. Il ridisegno evolve l'app attuale; le animazioni non coprono mai numeri o testi.
- [DEC 2026-12-29] Nuova Oggi (`dev/screens/oggi-nuova`) approvata: da completare e portare nell'app in locale (fatto). Pasto animato come le sedute; inserimento cibo con più colori (in prova, da giudicare).
- [OPEN 2026-12-29] Tamagotchi per la gamification: come funziona, dove si inserisce nell'app. Da proporre, non deciso.
- [OPEN 2026-12-29] Fiato v2 (prototipo `dev/screens/fiato`): regole e numeri in `docs/ux/fiato-regole.md`, proposta dell'agente, in attesa del giudizio utente. Riposo solo se confermato; sfinito solo strafacendo.
- [DEC 2026-12-27] Animazioni: l'utente approva lo stile Flow di corsa facile; `easy` usa `run` originale; le altre 14 con Google Flow (Gemini Omni), distinguibili tra loro e da `run`. Piano Google: Pro, 1.050 crediti Flow.

Del 27/12 (scelte dell'agente, da confermare):

- Storico «fermo» dopo 3 giorni senza dati da una sorgente collegata; il volume resta quello dell'ultima settimana normale scritta.
- Settimana della gara: tetti 60/80/90 minuti, corse di 35 minuti al massimo, allunghi dal livello 2. Cambia anche ciò che l'adattamento scrive nella settimana di gara di un programma importato.
- Programmi mai collegati a una sorgente: il piano cresce sulle settimane scritte (comportamento precedente).
- In Impostazioni → Disponibilità il limite generale non cancella i minuti feriali e weekend; vale il minore dei due.
- Soglia di rinnovo 10 giorni, avviso sotto 5, orizzonte «stare in forma» 12 settimane, giro orario dentro l'API (nessun nuovo timer).
- Disponibilità non dichiarata: nota, non conferma.
- Dopo un rifiuto o un annullo le nuove settimane si ripropongono dopo 3 giorni e si chiedono. Programma AI vecchio senza obiettivo o giorni noti: proposta, e il rifiuto è definitivo.

Del 26/12 (scelte dell'agente da confermare):

- DB fonte di verità anche per le azioni dal calendario Garmin.
- Programmi in pausa fuori da Oggi e Piano.
- Seduta fatta non spostabile. Per eliminarla serve una conferma che la nomina.
- Spostamento Garmin su un giorno già occupato dallo stesso allenamento: rifiutato. Spostamento a metà: altri giorni rifiutati finché non si completa o si elimina una voce; il push non toglie in background voci dell'utente senza seduta.
- La registrazione di forza completa anche calisthenics. Settimana completa solo da sedute fatte.
- Attività manuali modificabili.
- Allenamenti Garmin della versione precedente riconosciuti al primo giro con scritture attive.
- Ritorno ad a58dfed: prima bisogna togliere le credenziali Garmin dal DB (la sola lettura non basta). Per il primo rilascio niente `deploy.sh` né autodeploy. Sport fuori elenco scritti dalla versione vecchia si leggono come lo sport corrispondente (ignoti: `other`), senza riscrivere le righe; una seduta non preparabile per Garmin fallisce da sola.
- Seduta con fasi illeggibili: visibile senza fasi e con avviso, modificabile ed eliminabile; non va a Garmin (ciò che c'è resta), l'IA non la sostituisce, la riga cambia solo se l'utente salva fasi nuove o la elimina.

Stabili:

- AI, YAML e MCP preparano una bozza da confermare; la seduta manuale si salva subito. Un programma spento la riceve solo se scelto, e resta spento. Il backfill assegna le orfane a un programma attivo dello stesso utente.
- Push Garmin automatico dopo commit, anche da MCP, con lock PostgreSQL per utente. Si rimuove solo con marcatore Passo verificato; si adotta solo un riscontro univoco; i workout solo Garmin usano «Copia in Passo»; per gli esterni, conferma con titolo, data e ID esatti.
- MCP: token revocabili, 90 giorni, massimo dieci; scope `activate` separato e spento; `replace` e rimozioni confermati in app; niente OAuth web.
- Account: le copie del vecchio piano restano finché l'utente sceglie. RLS e revoche per `PUBLIC`, `anon`, `authenticated`.
- Interfaccia solo in italiano; conservare tre temi, animazioni runner e navigazione montata.
- Produzione offline (iMac spento). Per ora app in locale con DB e accesso Supabase attuali. Poi valutare solo Oracle Cloud o Google Cloud a 0 € al mese.

## Domande aperte (non decise)

1. Comando CLI `delete` scrive ancora su Garmin, contro la decisione presa: toglierlo?
2. Testo di termini e privacy mancante.
3. Vecchie pagine `/sync` e `/diff` irraggiungibili: eliminare o ricollegare?
4. Ridisegno: Tabellone bocciato il 29/12 come direzione; il ridisegno evolve l'app attuale. Il Diario va ancora considerato? Da chiedere all'utente.
5. Tamagotchi (gamification): come funziona e dove si inserisce. Da proporre, poi da decidere con l'utente.
6. Regola della settimana di gara anche per i programmi importati?
7. Rilascio: backup verificato e prova di ripristino.
8. Garmin, provenienza incerta: confermare la regola titolo+data (decisione aperta del 26/12).
9. Programma in pausa, spostamento su giorno occupato, forza e calisthenics, settimana completa: scelte dell'agente da confermare (vedi Decisioni del 26/12).
10. Salvare la data di pausa dei programmi, così mettere in pausa non cambia serie e badge passati? Serve una migrazione; consigliata.
11. Prototipo Tabellone (`docs/mockups/tabellone/`): giudicato il 29/12, bocciato come direzione; non integrato nell'app. Resta solo come riferimento di ciò che non fare.

## Limiti noti

- Bozza parziale di una versione precedente: cambiando la data della corsa recente, poi svuotandola e premendo «Avanti», la corsa salvata viene cancellata (riprodotto, caso raro).
- Fase a durata zero già salvata: cambiare un'altra fase dello stesso blocco dà 422 finché non si toglie la fase zero (riprodotto).
- «Avanti» quasi simultaneo in due schede può far riemergere in bozza la corsa appena salvata, identica a quella del server.
- Mettere in pausa un programma può cambiare serie e badge passati (vedi domanda aperta 10).
- Profilo, client senza `expected_updated_at` (pagine della versione precedente): possono solo creare il profilo o rimandare quello già salvato, altrimenti 409. Web e API vanno rilasciati insieme.
- Ripetizioni: in lettura e reimportazione di sedute già salvate il tetto è 999; le sedute nuove si fermano a 99.
- Freschezza dello storico: se la sincronizzazione periodica non gira e l'app resta chiusa, l'avviso compare anche a chi ha solo riposato. Un adattamento da check-in durante uno stop ignora i minuti non arrivati della settimana in corso.
- All'avvio dell'API sul DB reale (anche con `dev-local.sh`) il giro orario aggancia i programmi AI esistenti e scrive o propone dopo 60 secondi, chiamando il modello vero. Come tenerlo spento: in cima al runbook.
- Se Garmin non risponde né alla scrittura né alla rilettura, una copia aggiunta dall'utente nello stesso giorno può essere scambiata per lo spostamento.
- Spostamento a metà di una voce senza seduta: va ripetuto a mano.
- Card post-allenamento e «Settimana completa» in Oggi compaiono solo se la lettura live dell'orologio contiene la registrazione (comportamento preesistente).
- Riconoscimento dei vecchi link Garmin: le modifiche a soli campi fuori dal vecchio hash non vengono rilevate (vedi runbook).
- Job e MFA Garmin pendente si perdono al riavvio. Senza la `TOKEN_ENCRYPTION_KEY` originale i collegamenti salvati non si usano. La cancellazione account è provata solo con Auth simulata.
- Sedute illeggibili: un elemento del vecchio array senza `type` non viene migrato (resta in `user_plan`). Bozze o adattamenti salvati da a58dfed con sedute illeggibili non sono provati.
- Workflow GitHub keepalive verso Render ancora nel repo, disabilitato.
- Orchestrazione: `ask` automatico rifiuta tutte le CLI per l'indice di pressione con quote reali basse; `ask-claude`, `ask-codex`, `ask-gemini` funzionavano.
- Comando CLI `delete`: vedi domanda aperta 1.

## Non fatto

Rilascio, modifiche al DB remoto, prove con Garmin, Strava, Supabase, notifiche e telefono reali. Fatti (docs/ux/): difetti noti, confronto con le app di riferimento, schema del sito, mancanze e funzioni nascoste, analisi onboarding. Il ridisegno attende il giudizio su cibo e Fiato.

## Prossima azione

0. **Domanda inviata all'utente il 29/12, ANCORA SENZA RISPOSTA:** «Posso portare la nuova pagina del cibo nell'app e iniziare in locale il salvataggio dei progressi di Fiato?» (compresa la data di pausa dei programmi, domanda 10). Non iniziare senza il suo sì. Altre domande senza risposta su Fiato: ha già un modello 3D o si usa quello del prototipo? Il riposo confermato con un tocco? Il limite ai giorni di vacanza? La posta in gioco = forma dopo 4 settimane e letargo? Per l'utente sono stati mandati i link di «Anteprima locale e macchina».
1. Raccogliere il giudizio dell'utente sulla pagina cibo di prova e, se approvata, portarla nell'app. Rifare `meal` con un atlante più grande (piatto piccolo e sfocato su PC).
2. Raccogliere il giudizio dell'utente sul prototipo Fiato v2 (regole, forme, dove si inserisce): nulla è deciso.
3. Far provare la nuova Oggi su un telefono vero e confermare il gesto col dito.
4. Risposta dell'utente sulla data di pausa dei programmi (domanda 10): ancora senza risposta.
5. Poi rilascio secondo il [runbook](docs/RILASCIO_DB_FIRST.md), con web e API insieme: backup verificato e ripristino isolato prima di avviare l'API sul DB reale. Per le prove locali non usare `scripts/dev-local.sh` sul DB reale.
6. Da valutare: la festa «settimana completa» mostra «0 settimane di fila» con una sola seduta prevista.
