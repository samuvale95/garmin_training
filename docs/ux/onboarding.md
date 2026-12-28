# Analisi approfondita dell'Onboarding — Passo

Fonti verificate: `web/src/app/page.tsx`, `web/src/app/login/page.tsx`, `web/src/components/v2/onboarding/*`, `training_plan/athlete.py`, `training_plan/planning_basis.py`, `training_plan/nutrition.py`.

---

## 1. Ingresso e gating iniziale
1. **`/login` (`Welcome.tsx:20-78`)**: accesso con Google (o dev login). Alla conferma torna su `/`.
2. **`/` (`EntryPage` in `web/src/app/page.tsx:20-42`)**:
   - Se esiste un piano attivo → `/today`.
   - Se non esiste un piano ed è un nuovo account (`athlete == null`) o l'onboarding era a metà (`reached !== "su-di-te"` o ci sono bozze non attive) e `!onboarding.finished` → `/onboarding`.
   - Altrimenti → `/today` (stato vuoto).

---

## 2. Sequenza attuale passo per passo

L'ingresso `/onboarding` (`ChoiceStep.tsx:11-64`) **non è lineare**: mostra subito 4 strade (`AddChoices.tsx:31-40`: AI, YAML, MCP, Manuale), eventuali bozze da riprendere, il pulsante «Più tardi» (che chiude l'onboarding e porta a `/today` vuoto) e in fondo «Piano guidato» (che avvia i passi 1–5 sotto).

| # | Rotta e componente | Cosa chiede | Obbligatorio? | A cosa serve davvero nel codice |
| --- | --- | --- | --- | --- |
| **0** | `/onboarding`<br>`ChoiceStep.tsx:11-64` | Scelta iniziale: 4 ingressi (`AI`, `YAML`, `MCP`, `Manuale`), bozze aperte, «Piano guidato» o «Più tardi». | **No** (può saltare con «Più tardi») | Smista verso `/week/programs/new/*` (`?from=onboarding`) o `/onboarding/su-di-te`. |
| **1** | `/onboarding/su-di-te`<br>`AboutStep.tsx:19-65`<br>*(Passo 1 di 5)* | Anno di nascita (`birthYear`), Altezza cm (`height`), Peso kg (`weight`), Sesso (`sex`). | **No** (tutti i campi accettano vuoto; validazione solo sul formato se compilati, `onboardingStore.ts:210-217`). | Salvato al passo 2 con `PUT /profile/athlete`.<br>• `weight_kg` → nutrizione/BMR (`nutrition.py:389-417`), energia (`energy.py:130-174`).<br>• `birth_year` → stima FC max (`athlete.py:136-142`) e BMR (`nutrition.py:182`).<br>• `height_cm`, `sex` → solo formula BMR (`nutrition.py:184-185`).<br>**Nessuno di questi 4 entra nei calcoli del piano/livello (`planning_basis.py`).** |
| **2** | `/onboarding/come-corri`<br>`RunningStep.tsx:41-156`<br>*(Passo 2 di 5)* | Da quanto corri (`experience`), uscite/settimana (`runsPerWeek`, default `3`), infortuni ultimi 6 mesi (`injuries`), e blocco **Corsa recente** (`PlanningProfileFields.tsx:15-31`: minuti settimanali, distanza/tempo/data di una corsa). | **No** (default `runsPerWeek=3`, `injuries=[]`, `experience=null`; corsa recente facoltativa). | `PUT /profile/athlete` (`RunningStep.tsx:64-67`).<br>• `runs_per_week`, `experience`, `injuries`, `weekly_minutes`, `recent_*` → usati direttamente da `planning_basis.py:154-174` per calcolare livello iniziale e limiti del piano.<br>• `runsPerWeek` preimposta i giorni al passo 5 (`DAYS_FOR_RUNS`, `RunningStep.tsx:37`). |
| **3a** | `/onboarding/orologio`<br>`WatchConnect.tsx:29-201`<br>*(Passo 3 di 5)* | Email e password Garmin Connect (+ eventuale codice 2FA a 6 cifre). | **No** («Continua senza orologio»). | `POST /garmin/connect` (+ `/mfa`): salva token cifrato per leggere storico/benessere e inviare allenamenti. |
| **3b** | `/onboarding/storico`<br>`HistoryRead.tsx:58-103` | Nessun input: schermo di attesa animato (`Stage`) mentre legge 12 settimane di corse e calcola il livello. | Automatico se Garmin collegato; ha pulsante «Continua» per non aspettare. | Chiama `POST /history/sync` e fa polling su `GET /activities` (84 gg) + `GET /profile/level`. |
| **3c** | `/onboarding/strava`<br>`StravaConnect.tsx:29-92`<br>*(Passo 3 di 5)* | Collegamento OAuth Strava (sola lettura). | **No** («Più tardi»). | `GET /strava/authorize`: scarpe e confronto corse. |
| **4** | `/onboarding/obiettivo`<br>`GoalStep.tsx:16-81`<br>*(Passo 4 di 5)* | Tipo (`Mezza`, `10 km`, `Maratona`, `Stare in forma`); se gara: nome, data futura, tempo obiettivo. | **Parziale**: per premere «Avanti» serve scegliere un tipo (e data se gara), ma in alto c'è **«Salta»** (`GoalStep.tsx:36-40`). | Tenuto in `localStorage` fino al passo 6; crea l'obiettivo via `POST /goals` (`PlanGeneration.tsx:48-68`). |
| **5** | `/onboarding/livello`<br>`AvailabilityStep.tsx:28-129`<br>*(Passo 5 di 5)* | Giorni disponibili (`L..D`), giorno del lungo (`Sabato`/`Domenica`), tempo feriale (`45′`, `60′`, `75′+`), mostra `Livello 1–3`, poi sheet di conferma spesa **1 credito AI**. | **Sì** per generare (almeno 1 giorno; default `3` giorni + `60′` + `Domenica`). | Salva `PUT /plan/constraints`, legge crediti, poi lancia la generazione AI (`PlanGeneration.tsx:73-77` passa lungo e tempo feriale anche nel `user_prompt`). |
| **6** | `/onboarding/generazione`<br>`PlanGeneration.tsx:83-282` | Nessun input: `Stage` animato («Disegno il tuo piano»). | Automatico | Esegue in sequenza: `POST /goals` → `PUT /plan/constraints` → `POST /plan/drafts` + `/generate` (spende 1 credito AI) → polling → `POST /validate`. |
| **7** | `/week/programs/drafts/[id]?from=onboarding`<br>`DraftPreview.tsx:102` | Revisione bozza, avvisi, eventuale spunta conferma, pulsante **«Attiva»**. | **Sì** per avere un piano attivo nel calendario. | `POST /plan/drafts/{id}/activate`: scrive `user_training_plan` e `plan_session`, avvia push Garmin. |

---

## 3. Domande raccolte e uso reale (cosa è superfluo o fuori posto)

- **Anno di nascita, altezza, sesso (`AboutStep.tsx`)**: nessun calcolo del piano li usa (`planning_basis.py` li ignora). Servono solo per BMR in nutrizione (`nutrition.py:182-185`) e stima FC max (`athlete.py:136`). Chiederli **al Passo 1** prima ancora che l'utente abbia visto l'app o scelto un obiettivo crea attrito inutile.
- **Peso (`AboutStep.tsx`)**: utile per nutrizione/energia, ma non per generare la prima settimana di corsa. Può stare in Cibo o Profilo.
- **Infortuni e «Corsa recente» (`RunningStep.tsx`)**: molto utili per la sicurezza del piano (`planning_basis.py`), ma il form di `RunningStep` è lungo (3 gruppi di chip + 4 campi numerici/data sotto la piega, tanto che l'errore richiede `scrollIntoView` in `RunningStep.tsx:80`).
- **Tempo feriale (`45′ / 60′ / 75′+`) in `AvailabilityStep.tsx`**: è salvato sia nei vincoli che nel `user_prompt` testuale (`PlanGeneration.tsx:73-77`), ma non chiede il limite del weekend (aggiunto solo in `/settings/disponibilita`).

---

## 4. Punti di abbandono e momento del «primo valore»

- **Punti di abbandono principali**:
  1. **Schermata `/onboarding` (`ChoiceStep`)**: 4 scelte tecniche («YAML», «MCP», «AI», «Inserisco a mano») + «Piano guidato» in fondo possono spiazzare chi vuole solo iniziare.
  2. **Passo 1 (`su-di-te`) e Passo 2 (`come-corri`)**: 11 campi anagrafici/storici prima di aver visto qualsiasi piano o schermata dell'app.
  3. **Passo 3 (`orologio` + `storico` + `strava`)**: fino a **3 schermate consecutive** di login/OAuth esterni e attesa sincronizzazione nel mezzo del percorso.
  4. **Passo 5 → 6 (`livello` → `generazione` → `drafts/[id]`)**: prima conferma spesa credito, poi attesa generazione (~30-60s), poi un'altra schermata di revisione/attivazione.
- **Quando l'utente vede il primo valore**: solo **dopo 8–9 schermate** (alla fine di `/onboarding/generazione`, dentro `/week/programs/drafts/[id]`), quando finalmente vede le sedute proposte. Chi clicca «Più tardi» vede invece subito un `/today` vuoto.

---

## 5. Proposta di sequenza più corta (3 passi + sfondo)

Obiettivo: portare l'utente al **primo piano visibile in 3 tocchi** (~30–45 secondi), spostando anagrafica e collegamenti a dopo o su richiesta.

1. **Passo 1 — Obiettivo e giorni** (unisce attuali `obiettivo` + `livello`):
   - Cosa vuoi fare? (`10 km`, `Mezza`, `Maratona`, `Stare in forma` + data se gara)
   - Quali giorni puoi correre e quanto tempo hai di solito? (`L..D`, `45′ / 60′ / 75′+`)
2. **Passo 2 — Livello rapido** (versione compatta dell'attuale `come-corri` senza anagrafica):
   - Da quanto corri + eventuali infortuni + (opzionale collassato) corsa recente.
   - *Oppure* un pulsante rapido «Collega Garmin per leggerlo in automatico» per chi vuole saltare la stima manuale.
3. **Passo 3 — Anteprima immediata e attivazione**:
   - Genera la bozza AI e la mostra subito nel calendario/anteprima; l'attivazione porta direttamente a `/today` con la prima seduta pronta.
- **Cosa spostare dopo (in-app, contestuale)**:
  - **Garmin e Strava**: banner/invito in `Oggi` o al momento di inviare la prima seduta sull'orologio (non obbligatorio al minuto 0).
  - **Anno, altezza, peso, sesso**: chiesti solo quando l'utente apre **Cibo** (per calcolare il fabbisogno) o in **Profilo → Dati personali**.
