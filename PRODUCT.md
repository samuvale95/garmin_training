# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Prodotto multi-utente per sportivi e runner che si allenano con un orologio Garmin, dal principiante che costruisce l'abitudine (L1 — abitudine) a chi segue un piano strutturato (L2 — struttura) fino all'atleta evoluto (L3 — atleta), con supporto per corsa e multi-sport (ciclismo, calisthenics, forza, nuoto).

## Product Purpose

Passo trasforma i dati dell'orologio Garmin in una guida semplice che aiuta ad allenarsi con costanza e migliorare in sicurezza, dal primo allenamento fino a un obiettivo gara. Ogni schermata e funzionalità deve aiutare l'utente a rispondere a decisioni concrete: cosa fare oggi (svolgere, adattare o riposare), se il blocco di lavoro è coerente con l'obiettivo, se l'obiettivo è realistico, come mantenere la continuità evitando infortuni o sovraccarico e quanto è affidabile il dato su cui decide.

## Positioning

Coach digitale integrato con Garmin Connect in cui il codice calcola in modo deterministico tutti i limiti fisiologici e di carico, l'AI compone e spiega piani e varianti esclusivamente dentro quei limiti, e le modifiche manuali dell'utente vincono sempre. Riunisce in un unico flusso sincronizzazione automatica con l'orologio, adattamento e recupero delle sedute, prontezza giornaliera (sonno, HRV, check-in) e nutrizione/bilancio energetico.

## Operating Context

- Web app installabile (PWA) usata su smartphone prima e dopo gli allenamenti e su desktop per pianificazione e analisi.
- Sincronizzazione diretta con Garmin Connect (calendario allenamenti, attività registrate, prontezza/sonno/HRV) e integrazione opzionale in sola lettura con Strava (confronto previsto/eseguito e usura scarpe).
- Rituali ricorrenti: controllo giornaliero di Oggi e check-in rapido (10 secondi), pianificazione/spostamento delle sedute sul calendario settimanale (incluso il recupero di sedute passate non svolte), richiesta di varianti contestuali di una singola seduta, registrazione pasti/macro e verifica della progressione verso la gara obiettivo.

## Capabilities and Constraints

- **Funzionalità confermate**: generazione, import/export YAML e gestione multi-programma del piano; modifica, blocco, spostamento (anche da giorni passati non svolti) e variante AI/guidata di singole sedute; riconciliazione automatica con il calendario Garmin Connect; analisi esecuzione/carico/efficienza aerobica/previsione gara; prontezza giornaliera e check-in; diario e target nutrizionali; livelli progressivi automatici (L1–L3).
- **Vincolo lingua e tono**: prodotto esclusivamente in italiano, con linguaggio diretto, chiaro, motivante e privo di gergo tecnico superfluo.
- **Vincolo AI e dati**: ogni numero e limite (volumi, fasce di ritmo, soglie, carichi, fabbisogni) è calcolato in modo deterministico dal codice; l'AI non inventa mai metriche e le sue proposte passano sempre una validazione deterministica. Le sedute modificate manualmente dall'utente restano bloccate rispetto a sovrascritture automatiche.
- **Vincoli tecnici esterni**: autenticazione Garmin Connect tramite credenziali native email/password (con supporto MFA e protezione cooldown contro rate-limit IP); Strava è opzionale e in sola lettura.

## Brand Commitments

- Nome del prodotto: **Passo**.
- Slogan esistente: *"Il piano scritto una volta sola."*
- Voce: esclusivamente italiana, concreta, incoraggiante e comprensibile a ogni livello di esperienza.
- Asset esistenti: icone PWA in `web/public/icon-192.png`, `web/public/icon-512.png`, `web/public/icon-512-maskable.png`, `web/public/apple-touch-icon.png`.

## Evidence on Hand

- Applicazione reale e funzionante (`web/` in Next.js App Router e backend FastAPI in `training_plan/`) con integrazioni reali Garmin Connect e Strava.
- Documentazione interna di prodotto e architettura in `README.md`, `BRAINSTORM-miglioramenti-e-gamification.md`, `PIANO_RIPROGETTAZIONE_UX.md` e piani di esempio in `examples/`.
- **Assenze esplicite (da non inventare mai in lavori futuri)**: nessuna testimonianza pubblica di clienti, nessun case study, nessuna rassegna stampa, nessun piano prezzi/abbonamento pubblico e nessuno SLA commerciale dichiarato.

## Product Principles

1. **Costanza prima della complessità**: ogni funzionalità deve aiutare l'atleta a tornare ad allenarsi con regolarità senza sovraccaricarlo di attrito o dati opachi.
2. **Il codice fissa i limiti, l'AI compone, l'utente decide**: le regole fisiologiche sono deterministiche, l'AI spiega e adatta dentro quei confini, e gli interventi manuali vincono sempre.
3. **Salute e veridicità dei dati**: nessun suggerimento spinge verso sovraccarico o infortunio; ogni numero mostrato deve essere reale, spiegabile e verificabile.
4. **Guida calibrata sul livello reale**: l'app adatta profondità e strumenti al percorso dell'atleta (L1 abitudine, L2 struttura, L3 atleta) senza esporre complessità prematura.
