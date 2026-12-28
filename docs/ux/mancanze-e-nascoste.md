# Mancanze, parti nascoste e problemi UX — Passo

Fonti verificate: `web/src/app/`, `web/src/components/v2/`, `web/src/lib/queries.ts`, `web/src/lib/navigation.ts`, `docs/panoramica/funzionalita.json`.

---

## 1. Funzioni presenti ma difficili da trovare (tocchi da Oggi)

| Funzione | Dove si trova | Tocchi da `/today` | Problema | Gravità | Proposta |
| --- | --- | --- | --- | --- | --- |
| **Aggiungi allenamento (4 ingressi)** | `/week` → `Programmi` → `Aggiungi allenamento` (`WeekScreen.tsx:147`, `ProgramScreens.tsx:96`) | **3 tocchi** (Piano → Programmi → Aggiungi) | Nascosto dentro `Programmi` anziché accessibile dal calendario `/week` o da Oggi. | **Alta** | Mettere azione `+` / «Aggiungi» direttamente in `/week` (e nello stato vuoto di Oggi). |
| **Obiettivi** | `/week` → `Programmi` → `Obiettivi` (`ProgramScreens.tsx:101`) oppure `Profilo` → `Obiettivo` | **3 tocchi** (Piano → Programmi → Obiettivi) o **2 tocchi** (Profilo → Obiettivo) | `PlanNavigation` (`Workspace.tsx:58-68`) esiste ma non è montata (`funzionalita.json:1113`): gli obiettivi non sono visibili in cima a Piano. | **Alta** | Portare Obiettivi/Programmi in evidenza in Piano (es. tab segmentato in cima a `/week`). |
| **Sull'orologio (`/watch-sync`)** | `/week` → `Programmi` → `Sull'orologio` (`ProgramScreens.tsx:102`) | **3 tocchi** | L'utente cerca lo stato invio orologio vicino al calendario o al profilo orologio, non dentro Programmi. | **Media** | Collegare `/watch-sync` anche da `OrologioView` (`/profile/orologio`) e dal sheet Garmin in Oggi. |
| **Inserisci corsa manuale (senza orologio)** | `Oggi` fondo pagina (`TodayScreen.tsx:128`) o `Forma` → `Corse` | **1 tocco** (ma sotto la piega in Oggi) | In Oggi è un link testuale piccolo in fondo alla pagina, facile da perdere. | **Media** | Promuoverlo in un'azione rapida chiara o nel flusso `+` unico. |
| **Impostazioni (`/settings`)** | `Oggi` → `Avatar` → `Ingranaggio` (`ProfileView.tsx:81`) | **2 tocchi** (su PC: sidebar Profilo → Ingranaggio) | Doppia gerarchia Profilo vs Impostazioni poco chiara: alcune impostazioni (Zone, Dati, Collegamenti) stanno in entrambi i posti con percorsi diversi. | **Media** | Unificare Profilo e Impostazioni o separare chiaramente «I miei numeri» da «Preferenze e collegamenti». |
| **Disponibilità (`/settings/disponibilita`)** | `Profilo` → `Impostazioni` → `Disponibilità` | **3 tocchi** | Parametro fondamentale per il rinnovo del piano e i limiti feriali/weekend, ma sepolto a 3 livelli. | **Media** | Link diretto anche da Programmi / Piano. |
| **Diario del cibo (`/today/cibo/diario`)** | `Oggi` → riga Cibo (`FoodSheet`) → link `Diario` (`Sheets.tsx:113`) | **2–3 tocchi** | Accessibile solo aprendo il foglio cibo. | **Bassa** | Aggiungere accesso diretto dal riepilogo Cibo in Oggi. |
| **Scarpe (`/shoes`)** | `Profilo` → `Scarpe` (`ProfileView.tsx:161`) o `Forma` → `Corse` → `Corsa` | **2–4 tocchi** | Coerente come voce secondaria, ma visibile solo con Strava collegato. | **Bassa** | Lasciare in Profilo/Corse, migliorando la visibilità dello stato Strava. |

---

## 2. Funzioni del backend senza interfaccia web

Verificate in `web/src/lib/queries.ts` e `docs/panoramica/funzionalita.json:1007-1097`:

| Funzione / Endpoint | Riferimento codice | Gravità | Proposta |
| --- | --- | --- | --- |
| **Progressi, punti e serie (`/progress`)** | `routes_progress.py:52`, `queries.ts:1541-1546` (`useProgress`), `navigation.ts:18` | **Alta** | Decidere se integrare serie/punti nella nuova UX (es. in Profilo o Forma) oppure rimuovere `useProgress` e la rotta se superati. |
| **Conflitto stato fisico / seduta (`/body/conflict`)** | `useBodyConflict` (`funzionalita.json:455,1030`) | **Alta** | Integrare l'avviso di conflitto nella scheda di Oggi (o decidere se è sostituito dalle proposte di adattamento). |
| **Energia del giorno (`/energy/day`)** | `energy.py`, `useDayEnergy` (`funzionalita.json:492,1013`) | **Media** | Mostrare in Oggi o in Cibo/Forma se utile al bilancio calorico; altrimenti rimuovere hook inutilizzato. |
| **Andamento per sport & esecuzione (`/coach/trend`, `/coach/execution`)** | `useSportTrend`, `useExecutionBlock` (`funzionalita.json:475,1017-1021`) | **Media** | Integrare in `/forma/coach` per dare profondità all'analisi multi-settimana. |
| **Commenti AI narrativi (`/body/readiness/narrative`, `/coach/.../narrative`, `/summary/week/narrative`, `/nutrition/narrative`)** | `useDayVerdictNarrative`, `useCoachNarrative`, `useWorkoutAnalysisNarrative`, `useWeekSummaryNarrative`, `useFuelNarrative` | **Media** | Decidere quali testi AI generano valore reale (es. verdetto del giorno) e collegarli, eliminando gli hook orfani. |
| **Stato/config/conferma nutrizione (`/nutrition/status`, `/config`, `/confirm`, `/entries`, `POST /entry`)** | `useFuelStatus`, `useFuelTargetsForDates`, `useFoodEntries`, `useAddManualEntry` | **Bassa** | Pulire gli endpoint/hook duplicati rispetto a `/today/cibo` e `/today/cibo/diario`. |
| **Collegamento programma ↔ obiettivi (`/plan/{id}/goals`, `GET /goals/{id}`)** | `useProgramGoalLinks`, `useSaveProgramGoalLinks` | **Media** | Esporre il collegamento obiettivo nella scheda del programma in `/week/programs`. |
| **Percorso piano & anteprima (`/plan/skeleton`, `/plan/path-preview`, `/plan/parse`, `/plan/validate`)** | `funzionalita.json:360-380` | **Bassa** | `path-preview` è usato dal rinnovo; gli altri sono legacy/servizio: tenerli solo lato API o pulire. |
| **Anteprima cancellazione multipla Garmin (`/garmin/deletions/preview`)** | `useDeletionPreview`, `DeletionsView` (`funzionalita.json:556,1101`) | **Bassa** | Ricollegare solo se serve conferma batch, altrimenti rimuovere codice morto. |

---

## 3. Pagine irraggiungibili o parziali

| Rotta | File | Stato attuale | Gravità | Proposta |
| --- | --- | --- | --- | --- |
| `/sync`, `/sync/result`, `/diff` | `web/src/app/sync/`, `web/src/app/diff/page.tsx` | **Irraggiungibili**: vecchio flusso di invio manuale a Garmin sostituito da `/watch-sync`. | **Media** | Eliminare le 3 rotte e i componenti associati (domanda aperta #3 in `STATE.md:85`). |
| `/confirm-deletions` | `web/src/app/confirm-deletions/page.tsx` | **Irraggiungibile**: nessun link porta qui (`DeletionsView`). | **Media** | Eliminare se sostituita da `GarminConfirmation` globale (`AppShell`/`AuthGate`). |
| `/week/new` | `web/src/app/week/new/page.tsx` | **Irraggiungibile**: vecchia scelta nuova seduta, sostituita da `/week/programs/new` e `/week/new/libera`. | **Bassa** | Eliminare o redirigere a `/week/programs/new`. |
| `/workout/[id]/edit` | `web/src/app/workout/[id]/edit/page.tsx` | **Irraggiungibile**: fa solo redirect al dettaglio `/workout/[id]`. | **Bassa** | Eliminare. |
| `/onboarding/import`, `/onboarding/pronto` | `web/src/app/onboarding/import/`, `pronto/` | **Irraggiungibili**: redirect verso `/storico` e `/week/programs/drafts/[id]`. | **Bassa** | Tenere solo se servono per vecchi bookmark localStorage, altrimenti rimuovere dopo migrazione. |
| `/import`, `/rate-limit` | `web/src/app/import/page.tsx`, `rate-limit/page.tsx` | **Parziali**: solo su redirect guard o errore 429 Garmin. | **Bassa** | `/import` può redirigere direttamente; `/rate-limit` va bene come pagina di errore dedicata. |

---

## 4. Parti mancanti, bug e problemi UX strutturali

| Elemento | Dettaglio verificato | Gravità | Proposta |
| --- | --- | --- | --- |
| **Navigazione PC a sidebar stile AI** | `Workspace.tsx:22-35`, `globals.css:373-384`: su `>=1024px` usa una sidebar fissa da 248px con brand in alto, 3 voci e Profilo in basso, percepita dall'utente come «barra laterale da chat AI» (`STATE.md:11`). | **Alta** | Sostituire su desktop con navigazione superiore editoriale/sportiva (barra in alto o intestazione integrata) coerente col tema scelto. |
| **Gerarchia visiva piatta** | Quasi tutto vive dentro `.ui-card` identiche (`Card.tsx:26`, `globals.css:989`: stesso `border-radius: 26px`, padding 16px, sfondo `--surface-fill`) e `Row` uniformi. In `Oggi` pre-corsa ci sono fino a 5-6 blocchi impilati con peso simile; in `Forma` 6 card consecutive (`FormaView.tsx:62-186`). | **Alta** | Differenziare nettamente l'elemento primario (es. seduta di oggi / verdetto forma) dalle azioni secondarie e dai metadati; ridurre le card annidate/ripetute. |
| **Testi Termini e Privacy mancanti** | `Welcome.tsx:73` mostra «Continuando accetti i termini e la privacy.» come testo piatto senza link né pagine legali. | **Alta** | Creare `/termini` e `/privacy-policy` (o modali/pagine statiche) e linkarle da `Welcome.tsx:73`. |
| **Bug festa «0 settimane di fila»** | `TodayScreen.tsx:354-367`, `shared.md:27`, `STATE.md:107`: con una sola seduta prevista completata mostra «0 settimane di fila». | **Media** | Correggere il calcolo streak in backend/viewModel quando la settimana corrente è la prima completata. |
| **18 illustrazioni 3D inutilizzate** | `web/public/illustrazioni/` e `Illustration.tsx` non sono usate da nessuna schermata (`funzionalita.json:1129`). | **Bassa** | Rimuovere gli asset 3D inutilizzati per alleggerire il repo/build, tenendo solo `la/` (line art) e le 14+3 animazioni Flow. |
| **Timer periodici non in git** | Storico periodico e notifiche programmate (`funzionalita.json:775-788`, `STATE.md:62`) non sono salvati in git né abilitati da `install.sh`. | **Alta (rilascio)** | Versionare i file systemd/timer prima del rilascio. |
| **Componenti orfani (`NoPlanState`, `OfflineState`, `RaceForm`, `LoadingIndicator3D`, `PlanNavigation`)** | Presenti in `web/src/components/` ma scollegati dalle rotte attuali (`funzionalita.json:1100-1127`). | **Bassa** | Ripulire nel refactor UX per evitare confusione. |
