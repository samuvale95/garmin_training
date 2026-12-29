# Passo · 15 schede per Google Flow

1. In Nano Banana 3, allegare [ref-1.png](../flow-easy/ref-1.png) e [start-end.png](../flow-easy/start-end.png) e incollare il prompt immagine. Scegliere una posa con silhouette leggibile e margine per tutta l’escursione del movimento.
2. In Google Flow, usare Gemini Omni 1.2 Flash con durata **4 s**, **720p**, **9:16** e il prompt video. Caricare la posa appena creata come fotogramma iniziale e, per tutti i cicli indicati qui, anche come finale.
3. Il target della clip è **24 fps / 96 fotogrammi**, come nel pilota `easy`. Dopo l’estrazione della maschera alpha, ricomporre ogni movimento con un riquadro comune a tutti i fotogrammi e senza deformazioni. Verificare che il raccordo conservi la cadenza. Escludere l’ultimo fotogramma dall’atlante se coincide con il primo, per evitare una pausa doppia.

Per le figure sportive il riquadro CSS è **393:521**, con altezza proporzionale alla larghezza riportata sotto. Gli atlanti sportivi usano celle immagine **228 × 302 px** e, dove disponibili, **168 × 223 px**. Ogni cella ha altri 4 px trasparenti per lato. Bici e nuoto mantengono il **9:16** in Flow e una sagoma orizzontale dentro il riquadro, anche dove il CSS del nuoto riduce lo spazio di layout con margini negativi. Nell’app la pista di `bike` è un tratto CSS dove `ground` è attivo.

Il player ripete le animazioni visibili e usa una posa statica predefinita con «Meno movimento». I banner della prima seduta e della seduta fatta appaiono una volta per evento, con animazione ciclica finché sono aperti. Il target a 96 fotogrammi riguarda le clip sorgente.

Controllare le corse fianco a fianco in formato compatto e alle larghezze CSS reali. Lo zainetto distingue il lungo, la cadenza costante separa soglia e gara dalle variazioni, e lo sprint di gara ha un pettorale bianco che deve rimanere leggibile come contorno e spazio negativo dopo l’estrazione alpha. Le schede affidano al gesto ciò che prima compariva in sole, cronometro, pista, terreno o nastro.

## stretch

- **Azione** · Con i piedi sfalsati e le mani unite sopra la testa, si inclina dolcemente in avanti e risale.
- **Resa attuale** · Piedi sfalsati, mani unite in alto e inclinazione lenta in avanti.
- **Riproduzione attuale** · loop, 12.00 fps, 30 fotogrammi nell’atlante, 30 passi di riproduzione in 2.50 s. `web/src/components/v2/RunnerAnim.tsx:41` · `web/src/components/v2/RunnerAnim.tsx:193` · `web/src/lib/sessionVisuals.ts:21`
- **Riquadro** · 393:521 CSS. Atlante pieno 228 × 302 px e compatto 168 × 223 px.
- **Target Flow** · `loop`, fotogramma finale `same`, 24 fps, 96 fotogrammi.

### Usi

| Schermata | Dimensioni CSS | Riferimenti |
| --- | --- | --- |
| Oggi · figura della seduta principale (recupero), quando la scheda non mostra un gesto | 68 × ~90 px (54 × ~72 px fino a 359 px di viewport) | `web/src/components/v2/oggi/TodayScreen.tsx:210` · `web/src/components/v2/oggi/TodayScreen.tsx:229` · `web/src/components/v2/oggi/TodayScreen.tsx:255` · `web/src/components/v2/oggi/oggi.module.css:49` · `web/src/components/v2/oggi/oggi.module.css:171` |
| Dettaglio seduta del piano (/session/[id]) e workout Garmin (/workout/[id]) | clamp(56 px, 18vw, 80 px) di larghezza | `web/src/app/session/[id]/page.tsx:164` · `web/src/app/workout/[id]/page.tsx:230` · `web/src/components/SessionDetailBody.tsx:79` · `web/src/components/v2/SessionFigure.tsx:10` · `web/src/app/globals.css:594` |
| Piano · anteprima di una bozza con una sola seduta (/week/programs/drafts/[id]) | clamp(56 px, 18vw, 80 px) di larghezza | `web/src/app/(tabs)/week/programs/drafts/[id]/page.tsx:16` · `web/src/components/v2/piano/DraftPreview.tsx:146` · `web/src/components/v2/piano/DraftPreview.tsx:152` · `web/src/app/globals.css:594` |
| Dev · /dev/anim, Tipi di seduta | Larghezza fluida fino a 150 px | `web/src/app/dev/anim/AnimGallery.tsx:254` · `web/src/app/dev/anim/AnimGallery.tsx:257` · `web/src/app/dev/anim/anim.module.css:8` |
| Dev · /dev/screens/oggi/animazioni e scheda Oggi di prova con ?anim=recupero | Galleria min(88 px, 75%). Test cieco (?blind=…) a larghezza piena o con ?size=68: 68 px standard, 86 px forza, 108 px nuoto. Scheda Oggi: 68 × ~90 px (54 × ~72 px fino a 359 px di viewport) | `web/src/app/dev/screens/oggi/[id]/OggiFixture.tsx:229` · `web/src/app/dev/screens/oggi/[id]/OggiFixture.tsx:250` · `web/src/app/dev/screens/oggi/[id]/OggiFixture.tsx:304` · `web/src/app/dev/screens/oggi/[id]/OggiFixture.tsx:320` · `web/src/app/dev/screens/oggi/[id]/OggiFixture.tsx:326` |
| Dev · /dev/anim, galleria Runner | Larghezza fluida fino a 150 px | `web/src/app/dev/anim/AnimGallery.tsx:35` · `web/src/app/dev/anim/AnimGallery.tsx:273` · `web/src/app/dev/anim/anim.module.css:8` |

### Prompt immagine

Use ref-1.png and start-end.png to draw the same woman, with her cap, ponytail, tank top and long trousers, in right-facing side profile. Match the expressive black brush ink. Center the full figure with generous motion clearance on a flat, uniform pure white (#FFFFFF) 9:16 canvas. Plant both shoes in a staggered stance, knees soft, torso tall and hands clasped high above her cap. The woman is the only subject.

### Prompt video

Create a single 4-second 720p 9:16 shot with a locked camera. Match the supplied reference woman, cap, ponytail, tank top, long trousers and expressive black brush ink. Keep her in right-facing side profile, full body centered at constant scale with clear margins on flat, uniform pure white (#FFFFFF). Keep her shoes planted. She reaches her clasped hands up and forward, hinges gently at the hips, holds the stretch briefly and rises. Show only the woman. Use the supplied pose at both ends and match pose, framing and motion phase for a seamless loop.

## celebrate

- **Azione** · Piega appena le ginocchia, alza entrambi i pugni sopra la testa e torna alla posa di partenza.
- **Resa attuale** · Da gomiti piegati, lieve molleggio e doppio pugno verso l’alto.
- **Riproduzione attuale** · loop, 12.00 fps, 24 fotogrammi nell’atlante, 24 passi di riproduzione in 2.00 s. `web/src/components/v2/RunnerAnim.tsx:42` · `web/src/components/v2/RunnerAnim.tsx:193`
- **Riquadro** · 393:521 CSS. Atlante pieno 228 × 302 px.
- **Target Flow** · `loop`, fotogramma finale `same`, 24 fps, 96 fotogrammi.

### Usi

| Schermata | Dimensioni CSS | Riferimenti |
| --- | --- | --- |
| Oggi · scheda della seduta principale, segnata come fatta | 68 × ~90 px (54 × ~72 px fino a 359 px di viewport) | `web/src/components/v2/oggi/TodayScreen.tsx:210` · `web/src/components/v2/oggi/TodayScreen.tsx:232` · `web/src/components/v2/oggi/TodayScreen.tsx:256` · `web/src/components/v2/oggi/oggi.module.css:49` · `web/src/app/dev/screens/oggi/[id]/OggiFixture.tsx:124` |
| Oggi · riepilogo dopo la corsa, dopo un check-in con condizione diversa da stanco o dolore. Figura visibile a caricamento concluso e fuori dallo stato Settimana completa | 64 px senza anello. Con anello clamp(44 px, 16vw, 64 px) di larghezza | `web/src/components/v2/oggi/TodayScreen.tsx:298` · `web/src/components/v2/oggi/TodayScreen.tsx:308` · `web/src/components/v2/oggi/TodayScreen.tsx:325` · `web/src/components/v2/oggi/oggi.module.css:81` |
| Piano · conferma «È nel calendario» dopo attivazione della bozza | 132 × ~175 px | `web/src/components/v2/piano/DraftPreview.tsx:334` · `web/src/components/v2/piano/DraftPreview.tsx:438` |
| Dev · /dev/anim, galleria Runner | Larghezza fluida fino a 150 px | `web/src/app/dev/anim/AnimGallery.tsx:36` · `web/src/app/dev/anim/AnimGallery.tsx:273` · `web/src/app/dev/anim/anim.module.css:8` |

### Prompt immagine

Use ref-1.png and start-end.png to draw the same woman, with her cap, ponytail, tank top and long trousers, in right-facing side profile. Match the expressive black brush ink. Center the full figure with generous motion clearance on a flat, uniform pure white (#FFFFFF) 9:16 canvas. Show her standing with soft knees, bent elbows and both fists at chest height, with space above her cap for both arms. The woman is the only subject.

### Prompt video

Create a single 4-second 720p 9:16 shot with a locked camera. Match the supplied reference woman, cap, ponytail, tank top, long trousers and expressive black brush ink. Keep her in right-facing side profile, full body centered at constant scale with clear margins on flat, uniform pure white (#FFFFFF). She dips at the knees, straightens and pumps both fists above her cap in one clear cheer, then lowers them to chest height. Show only the woman. Use the supplied pose at both ends and match pose, framing and motion phase for a seamless loop.

## laces

- **Azione** · In ginocchio stringe il laccio della scarpa anteriore e riporta le mani vicino al nodo.
- **Resa attuale** · Su un ginocchio, con due estremità del laccio che si tendono.
- **Riproduzione attuale** · loop, 12.00 fps, 30 fotogrammi nell’atlante, 30 passi di riproduzione in 2.50 s. `web/src/components/v2/RunnerAnim.tsx:43` · `web/src/components/v2/RunnerAnim.tsx:193`
- **Riquadro** · 393:521 CSS. Atlante pieno 228 × 302 px.
- **Target Flow** · `loop`, fotogramma finale `same`, 24 fps, 96 fotogrammi.

### Usi

| Schermata | Dimensioni CSS | Riferimenti |
| --- | --- | --- |
| Oggi · scheda della seduta principale, corsa in preparazione con una proposta di adattamento | 68 × ~90 px (54 × ~72 px fino a 359 px di viewport) | `web/src/components/v2/oggi/TodayScreen.tsx:210` · `web/src/components/v2/oggi/TodayScreen.tsx:232` · `web/src/components/v2/oggi/TodayScreen.tsx:256` · `web/src/components/v2/oggi/oggi.module.css:49` · `web/src/app/dev/screens/oggi/[id]/OggiFixture.tsx:126` |
| Dettaglio /session/[id] · banner «La tua prima seduta è in calendario» dopo il salvataggio dell’unica seduta | 60 × ~80 px | `web/src/app/session/[id]/page.tsx:163` · `web/src/components/v2/Moment.tsx:34` · `web/src/components/v2/Moment.tsx:21` |
| Dev · /dev/anim, galleria Runner | Larghezza fluida fino a 150 px | `web/src/app/dev/anim/AnimGallery.tsx:37` · `web/src/app/dev/anim/AnimGallery.tsx:273` · `web/src/app/dev/anim/anim.module.css:8` |

### Prompt immagine

Use ref-1.png and start-end.png to draw the same woman, with her cap, ponytail, tank top and long trousers, in right-facing side profile. Match the expressive black brush ink. Center the full figure with generous motion clearance on a flat, uniform pure white (#FFFFFF) 9:16 canvas. Pose her on one knee, front shoe flat, rear toe braced, torso bent over the front shoe and both hands holding its lace ends. Show only the woman and her outfit.

### Prompt video

Create a single 4-second 720p 9:16 shot with a locked camera. Match the supplied reference woman, cap, ponytail, tank top, long trousers and expressive black brush ink. Keep her in right-facing side profile, full body centered at constant scale with clear margins on flat, uniform pure white (#FFFFFF). Keep the kneeling pose and front shoe planted. She pulls the lace ends outward once until the bow is snug, then brings her hands back near the knot. The laces belong to the same shoe throughout. Use the supplied pose at both ends and match pose, framing and motion phase for a seamless loop.

## drink

- **Azione** · Alza la borraccia, beve un sorso e la riabbassa.
- **Resa attuale** · Borraccia piccola davanti al busto, sollevata fino alle labbra.
- **Riproduzione attuale** · loop, 12.00 fps, 30 fotogrammi nell’atlante, 30 passi di riproduzione in 2.50 s. `web/src/components/v2/RunnerAnim.tsx:44` · `web/src/components/v2/RunnerAnim.tsx:193`
- **Riquadro** · 393:521 CSS. Atlante pieno 228 × 302 px.
- **Target Flow** · `loop`, fotogramma finale `same`, 24 fps, 96 fotogrammi.

### Usi

| Schermata | Dimensioni CSS | Riferimenti |
| --- | --- | --- |
| Oggi · riepilogo dopo la corsa, prima del check-in. Figura visibile a caricamento concluso e fuori dallo stato Settimana completa | 64 px senza anello. Con anello clamp(44 px, 16vw, 64 px) di larghezza | `web/src/components/v2/oggi/TodayScreen.tsx:298` · `web/src/components/v2/oggi/TodayScreen.tsx:308` · `web/src/components/v2/oggi/TodayScreen.tsx:325` · `web/src/components/v2/oggi/oggi.module.css:81` · `web/src/app/dev/screens/oggi/[id]/OggiFixture.tsx:132` |
| Dev · /dev/anim, galleria Runner | Larghezza fluida fino a 150 px | `web/src/app/dev/anim/AnimGallery.tsx:38` · `web/src/app/dev/anim/AnimGallery.tsx:273` · `web/src/app/dev/anim/anim.module.css:8` |

### Prompt immagine

Use ref-1.png and start-end.png to draw the same woman, with her cap, ponytail, tank top and long trousers, in right-facing side profile. Match the expressive black brush ink. Center the full figure with generous motion clearance on a flat, uniform pure white (#FFFFFF) 9:16 canvas. Show her standing with one hand holding a small sports bottle upright just ahead of her waist, the other arm relaxed. The bottle is the sole prop.

### Prompt video

Create a single 4-second 720p 9:16 shot with a locked camera. Match the supplied reference woman, cap, ponytail, tank top, long trousers and expressive black brush ink. Keep her in right-facing side profile, full body centered at constant scale with clear margins on flat, uniform pure white (#FFFFFF). She raises the bottle to her lips, tips it for one sip with a slight head tilt, then lowers it upright to her waist. Keep the bottle in the same hand as the sole prop. Use the supplied pose at both ends and match pose, framing and motion phase for a seamless loop.

## finish

- **Azione** · Sventola due volte una bandierina a scacchi all’altezza della testa.
- **Resa attuale** · In piedi, sventola una piccola bandiera a scacchi.
- **Riproduzione attuale** · loop, 12.00 fps, 30 fotogrammi nell’atlante, 30 passi di riproduzione in 2.50 s. `web/src/components/v2/RunnerAnim.tsx:45` · `web/src/components/v2/RunnerAnim.tsx:193`
- **Riquadro** · 393:521 CSS. Atlante pieno 228 × 302 px.
- **Target Flow** · `loop`, fotogramma finale `same`, 24 fps, 96 fotogrammi.

### Usi

| Schermata | Dimensioni CSS | Riferimenti |
| --- | --- | --- |
| Oggi · card «Settimana completa», link a /today/festa | 52 × ~69 px | `web/src/components/v2/oggi/TodayScreen.tsx:380` · `web/src/components/v2/oggi/oggi.module.css:88` · `web/src/app/dev/screens/oggi/[id]/OggiFixture.tsx:150` |
| Oggi · banner «Seduta fatta» | 60 × ~80 px | `web/src/components/v2/oggi/TodayScreen.tsx:82` · `web/src/components/tabs-views/TodayView.tsx:493` · `web/src/components/v2/Moment.tsx:21` |
| Dev · /dev/anim, galleria Runner | Larghezza fluida fino a 150 px | `web/src/app/dev/anim/AnimGallery.tsx:39` · `web/src/app/dev/anim/AnimGallery.tsx:273` · `web/src/app/dev/anim/anim.module.css:8` |

### Prompt immagine

Use ref-1.png and start-end.png to draw the same woman, with her cap, ponytail, tank top and long trousers, in right-facing side profile. Match the expressive black brush ink. Center the full figure with generous motion clearance on a flat, uniform pure white (#FFFFFF) 9:16 canvas. Pose her standing with one bent arm holding a small black-and-white checkered flag on a short handle near head height. The flag is the sole prop.

### Prompt video

Create a single 4-second 720p 9:16 shot with a locked camera. Match the supplied reference woman, cap, ponytail, tank top, long trousers and expressive black brush ink. Keep her in right-facing side profile, full body centered at constant scale with clear margins on flat, uniform pure white (#FFFFFF). She waves the small checkered flag twice with short wrist arcs while staying planted. Let the fabric ripple with each wave and settle on the return. The flag is the sole prop. Use the supplied pose at both ends and match pose, framing and motion phase for a seamless loop.

## recover

- **Azione** · Seduta a terra con una mano in appoggio, respira lentamente e rilassa le spalle.
- **Resa attuale** · Seduta a terra con ginocchia piegate, mano dietro in appoggio e lieve oscillazione.
- **Riproduzione attuale** · loop, 12.00 fps, 24 fotogrammi nell’atlante, 24 passi di riproduzione in 2.00 s. `web/src/components/v2/RunnerAnim.tsx:46` · `web/src/components/v2/RunnerAnim.tsx:193` · `web/src/lib/sessionVisuals.ts:22`
- **Riquadro** · 393:521 CSS. Atlante pieno 228 × 302 px e compatto 168 × 223 px.
- **Target Flow** · `loop`, fotogramma finale `same`, 24 fps, 96 fotogrammi.

### Usi

| Schermata | Dimensioni CSS | Riferimenti |
| --- | --- | --- |
| Oggi · scheda Riposo | clamp(88 px, 29vw, 122 px) di larghezza | `web/src/components/v2/oggi/TodayScreen.tsx:91` · `web/src/components/v2/oggi/TodayScreen.tsx:408` · `web/src/components/v2/oggi/oggi.module.css:93` · `web/src/app/dev/screens/oggi/[id]/OggiFixture.tsx:153` |
| Oggi · riepilogo dopo la corsa, dopo check-in «stanco» o «dolore». Figura visibile a caricamento concluso e fuori dallo stato Settimana completa | 64 px senza anello. Con anello clamp(44 px, 16vw, 64 px) di larghezza | `web/src/components/v2/oggi/TodayScreen.tsx:298` · `web/src/components/v2/oggi/TodayScreen.tsx:308` · `web/src/components/v2/oggi/TodayScreen.tsx:325` · `web/src/components/v2/oggi/oggi.module.css:81` · `web/src/app/dev/screens/oggi/[id]/OggiFixture.tsx:146` |
| Oggi · figura della seduta principale (riposo), quando la scheda non mostra un gesto | 68 × ~90 px (54 × ~72 px fino a 359 px di viewport) | `web/src/components/v2/oggi/TodayScreen.tsx:210` · `web/src/components/v2/oggi/TodayScreen.tsx:229` · `web/src/components/v2/oggi/TodayScreen.tsx:255` · `web/src/components/v2/oggi/oggi.module.css:49` · `web/src/components/v2/oggi/oggi.module.css:171` |
| Dettaglio seduta del piano (/session/[id]) e workout Garmin (/workout/[id]) | clamp(56 px, 18vw, 80 px) di larghezza | `web/src/app/session/[id]/page.tsx:164` · `web/src/app/workout/[id]/page.tsx:230` · `web/src/components/SessionDetailBody.tsx:79` · `web/src/components/v2/SessionFigure.tsx:10` · `web/src/app/globals.css:594` |
| Piano · anteprima di una bozza con una sola seduta (/week/programs/drafts/[id]) | clamp(56 px, 18vw, 80 px) di larghezza | `web/src/app/(tabs)/week/programs/drafts/[id]/page.tsx:16` · `web/src/components/v2/piano/DraftPreview.tsx:146` · `web/src/components/v2/piano/DraftPreview.tsx:152` · `web/src/app/globals.css:594` |
| Dev · /dev/anim, Tipi di seduta | Larghezza fluida fino a 150 px | `web/src/app/dev/anim/AnimGallery.tsx:254` · `web/src/app/dev/anim/AnimGallery.tsx:257` · `web/src/app/dev/anim/anim.module.css:8` |
| Dev · /dev/screens/oggi/animazioni e scheda Oggi di prova con ?anim=riposo | Galleria min(88 px, 75%). Test cieco (?blind=…) a larghezza piena o con ?size=68: 68 px standard, 86 px forza, 108 px nuoto. Scheda Oggi: 68 × ~90 px (54 × ~72 px fino a 359 px di viewport) | `web/src/app/dev/screens/oggi/[id]/OggiFixture.tsx:229` · `web/src/app/dev/screens/oggi/[id]/OggiFixture.tsx:250` · `web/src/app/dev/screens/oggi/[id]/OggiFixture.tsx:304` · `web/src/app/dev/screens/oggi/[id]/OggiFixture.tsx:320` · `web/src/app/dev/screens/oggi/[id]/OggiFixture.tsx:326` |
| Dev · /dev/anim, galleria Runner | Larghezza fluida fino a 150 px | `web/src/app/dev/anim/AnimGallery.tsx:40` · `web/src/app/dev/anim/AnimGallery.tsx:273` · `web/src/app/dev/anim/anim.module.css:8` |

### Prompt immagine

Use ref-1.png and start-end.png to draw the same woman, with her cap, ponytail, tank top and long trousers, in right-facing side profile. Match the expressive black brush ink. Center the full figure with generous motion clearance on a flat, uniform pure white (#FFFFFF) 9:16 canvas. Pose her seated on the ground, knees bent, both shoes planted, one hand braced behind her and the other resting on the near knee. The woman is the only subject.

### Prompt video

Create a single 4-second 720p 9:16 shot with a locked camera. Match the supplied reference woman, cap, ponytail, tank top, long trousers and expressive black brush ink. Keep her in right-facing side profile, full body centered at constant scale with clear margins on flat, uniform pure white (#FFFFFF). Hold the seated contact points steady. Her chest rises on a slow breath, then her shoulders relax and her head settles into the starting tilt. Show only the woman. Use the supplied pose at both ends and match pose, framing and motion phase for a seamless loop.

## strength

- **Azione** · Fa uno squat con due manubri alle spalle, risale, li spinge sopra la testa e li riabbassa.
- **Resa attuale** · Squat con due manubri alle spalle seguito da una spinta sopra la testa.
- **Riproduzione attuale** · loop, 10.71 fps, 30 fotogrammi nell’atlante, 30 passi di riproduzione in 2.80 s. `web/src/components/v2/RunnerAnim.tsx:47` · `web/src/components/v2/RunnerAnim.tsx:193` · `web/src/lib/sessionVisuals.ts:23`
- **Riquadro** · 393:521 CSS. Atlante pieno 228 × 302 px e compatto 168 × 223 px.
- **Target Flow** · `loop`, fotogramma finale `same`, 24 fps, 96 fotogrammi.

### Usi

| Schermata | Dimensioni CSS | Riferimenti |
| --- | --- | --- |
| Oggi · figura della seduta principale (forza), quando la scheda non mostra un gesto | 86 × ~114 px (70 × ~93 px fino a 359 px di viewport) | `web/src/components/v2/oggi/TodayScreen.tsx:210` · `web/src/components/v2/oggi/TodayScreen.tsx:229` · `web/src/components/v2/oggi/TodayScreen.tsx:255` · `web/src/components/v2/oggi/oggi.module.css:49` · `web/src/components/v2/oggi/oggi.module.css:171` |
| Dettaglio seduta del piano (/session/[id]) e workout Garmin (/workout/[id]) | clamp(64 px, 22vw, 88 px) di larghezza | `web/src/app/session/[id]/page.tsx:164` · `web/src/app/workout/[id]/page.tsx:230` · `web/src/components/SessionDetailBody.tsx:79` · `web/src/components/v2/SessionFigure.tsx:10` · `web/src/app/globals.css:594` |
| Piano · anteprima di una bozza con una sola seduta (/week/programs/drafts/[id]) | clamp(64 px, 22vw, 88 px) di larghezza | `web/src/app/(tabs)/week/programs/drafts/[id]/page.tsx:16` · `web/src/components/v2/piano/DraftPreview.tsx:146` · `web/src/components/v2/piano/DraftPreview.tsx:152` · `web/src/app/globals.css:594` |
| Dev · /dev/anim, Tipi di seduta | Larghezza fluida fino a 150 px | `web/src/app/dev/anim/AnimGallery.tsx:254` · `web/src/app/dev/anim/AnimGallery.tsx:257` · `web/src/app/dev/anim/anim.module.css:8` |
| Dev · /dev/screens/oggi/animazioni e scheda Oggi di prova con ?anim=forza | Galleria min(88 px, 75%). Test cieco (?blind=…) a larghezza piena o con ?size=68: 68 px standard, 86 px forza, 108 px nuoto. Scheda Oggi: 86 × ~114 px (70 × ~93 px fino a 359 px di viewport) | `web/src/app/dev/screens/oggi/[id]/OggiFixture.tsx:229` · `web/src/app/dev/screens/oggi/[id]/OggiFixture.tsx:250` · `web/src/app/dev/screens/oggi/[id]/OggiFixture.tsx:304` · `web/src/app/dev/screens/oggi/[id]/OggiFixture.tsx:320` · `web/src/app/dev/screens/oggi/[id]/OggiFixture.tsx:326` |
| Dev · /dev/anim, galleria Runner | Larghezza fluida fino a 150 px | `web/src/app/dev/anim/AnimGallery.tsx:41` · `web/src/app/dev/anim/AnimGallery.tsx:273` · `web/src/app/dev/anim/anim.module.css:8` |

### Prompt immagine

Use ref-1.png and start-end.png to draw the same woman, with her cap, ponytail, tank top and long trousers, in right-facing side profile. Match the expressive black brush ink. Center the full figure with generous motion clearance on a flat, uniform pure white (#FFFFFF) 9:16 canvas. Stand with flat feet hip-width apart and two short dumbbells at shoulder height, one in each hand. Leave space above for the full overhead press. The dumbbells are the sole props.

### Prompt video

Create a single 4-second 720p 9:16 shot with a locked camera. Match the supplied reference woman, cap, ponytail, tank top, long trousers and expressive black brush ink. Keep her in right-facing side profile, full body centered at constant scale with clear margins on flat, uniform pure white (#FFFFFF). She squats with both dumbbells at her shoulders, stands and presses them overhead, then lowers them to her shoulders. Keep her feet planted and both dumbbells legible throughout. Use the supplied pose at both ends and match pose, framing and motion phase for a seamless loop.

## bike

- **Azione** · Pedala seduta su una bici da corsa, con busto stabile e ruote in rotazione.
- **Resa attuale** · Bici da corsa di profilo, ruote in rotazione e pedalata in sella; casco nel disegno attuale.
- **Riproduzione attuale** · loop, 20.00 fps, 30 fotogrammi nell’atlante, 30 passi di riproduzione in 1.50 s. `web/src/components/v2/RunnerAnim.tsx:49` · `web/src/components/v2/RunnerAnim.tsx:193` · `web/src/lib/sessionVisuals.ts:24`
- **Riquadro** · 393:521 CSS. Atlante pieno 228 × 302 px e compatto 168 × 223 px.
- **Target Flow** · `loop`, fotogramma finale `same`, 24 fps, 96 fotogrammi.

### Usi

| Schermata | Dimensioni CSS | Riferimenti |
| --- | --- | --- |
| Oggi · figura della seduta principale (bici), quando la scheda non mostra un gesto | 68 × ~90 px (54 × ~72 px fino a 359 px di viewport) | `web/src/components/v2/oggi/TodayScreen.tsx:210` · `web/src/components/v2/oggi/TodayScreen.tsx:229` · `web/src/components/v2/oggi/TodayScreen.tsx:255` · `web/src/components/v2/oggi/oggi.module.css:49` · `web/src/components/v2/oggi/oggi.module.css:171` |
| Dettaglio seduta del piano (/session/[id]) e workout Garmin (/workout/[id]) | clamp(56 px, 18vw, 80 px) di larghezza | `web/src/app/session/[id]/page.tsx:164` · `web/src/app/workout/[id]/page.tsx:230` · `web/src/components/SessionDetailBody.tsx:79` · `web/src/components/v2/SessionFigure.tsx:10` · `web/src/app/globals.css:594` |
| Piano · anteprima di una bozza con una sola seduta (/week/programs/drafts/[id]) | clamp(56 px, 18vw, 80 px) di larghezza | `web/src/app/(tabs)/week/programs/drafts/[id]/page.tsx:16` · `web/src/components/v2/piano/DraftPreview.tsx:146` · `web/src/components/v2/piano/DraftPreview.tsx:152` · `web/src/app/globals.css:594` |
| Dev · /dev/anim, Tipi di seduta | Larghezza fluida fino a 150 px | `web/src/app/dev/anim/AnimGallery.tsx:254` · `web/src/app/dev/anim/AnimGallery.tsx:257` · `web/src/app/dev/anim/anim.module.css:8` |
| Dev · /dev/screens/oggi/animazioni e scheda Oggi di prova con ?anim=bici | Galleria min(88 px, 75%). Test cieco (?blind=…) a larghezza piena o con ?size=68: 68 px standard, 86 px forza, 108 px nuoto. Scheda Oggi: 68 × ~90 px (54 × ~72 px fino a 359 px di viewport) | `web/src/app/dev/screens/oggi/[id]/OggiFixture.tsx:229` · `web/src/app/dev/screens/oggi/[id]/OggiFixture.tsx:250` · `web/src/app/dev/screens/oggi/[id]/OggiFixture.tsx:304` · `web/src/app/dev/screens/oggi/[id]/OggiFixture.tsx:320` · `web/src/app/dev/screens/oggi/[id]/OggiFixture.tsx:326` |
| Dev · /dev/anim, galleria Runner | Larghezza fluida fino a 150 px | `web/src/app/dev/anim/AnimGallery.tsx:42` · `web/src/app/dev/anim/AnimGallery.tsx:273` · `web/src/app/dev/anim/anim.module.css:8` |

### Prompt immagine

Use ref-1.png and start-end.png to draw the same woman, with her cap, ponytail, tank top and long trousers, in right-facing side profile. Match the expressive black brush ink. Center the full figure with generous motion clearance on a flat, uniform pure white (#FFFFFF) 9:16 canvas. Seat her on a road bicycle with drop bars, hands on the hoods and feet on opposing pedals. Show both wheels and the whole rider. The bicycle is the sole prop.

### Prompt video

Create a single 4-second 720p 9:16 shot with a locked camera. Match the supplied reference woman, cap, ponytail, tank top, long trousers and expressive black brush ink. Keep her in right-facing side profile, full body centered at constant scale with clear margins on flat, uniform pure white (#FFFFFF). She pedals in place for two smooth crank turns, feet following the pedals and both wheels turning forward. Keep the whole bicycle level and centered in profile with the rider seated. Show only rider and bicycle. Use the supplied pose at both ends and match pose, framing and motion phase for a seamless loop.

## swim

- **Azione** · Nuota a stile libero alternando le braccia, con battuta di gambe e poche linee d’acqua.
- **Resa attuale** · Stile libero orizzontale, bracciata alternata e linee d’acqua sottili.
- **Riproduzione attuale** · loop, 15.00 fps, 36 fotogrammi nell’atlante, 36 passi di riproduzione in 2.40 s. `web/src/components/v2/RunnerAnim.tsx:50` · `web/src/components/v2/RunnerAnim.tsx:193` · `web/src/lib/sessionVisuals.ts:25`
- **Riquadro** · 393:521 CSS. Atlante pieno 228 × 302 px e compatto 168 × 223 px.
- **Target Flow** · `loop`, fotogramma finale `same`, 24 fps, 96 fotogrammi.

### Usi

| Schermata | Dimensioni CSS | Riferimenti |
| --- | --- | --- |
| Oggi · figura della seduta principale (nuoto), quando la scheda non mostra un gesto | 108 × ~143 px (92 × ~122 px fino a 359 px), margini verticali −32 px senza ritaglio del canvas | `web/src/components/v2/oggi/TodayScreen.tsx:210` · `web/src/components/v2/oggi/TodayScreen.tsx:229` · `web/src/components/v2/oggi/TodayScreen.tsx:255` · `web/src/components/v2/oggi/oggi.module.css:49` · `web/src/components/v2/oggi/oggi.module.css:171` |
| Dettaglio seduta del piano (/session/[id]) e workout Garmin (/workout/[id]) | clamp(80 px, 27vw, 108 px) di larghezza, margini verticali −28 px senza ritaglio del canvas | `web/src/app/session/[id]/page.tsx:164` · `web/src/app/workout/[id]/page.tsx:230` · `web/src/components/SessionDetailBody.tsx:79` · `web/src/components/v2/SessionFigure.tsx:10` · `web/src/app/globals.css:594` |
| Piano · anteprima di una bozza con una sola seduta (/week/programs/drafts/[id]) | clamp(80 px, 27vw, 108 px) di larghezza, margini verticali −28 px senza ritaglio del canvas | `web/src/app/(tabs)/week/programs/drafts/[id]/page.tsx:16` · `web/src/components/v2/piano/DraftPreview.tsx:146` · `web/src/components/v2/piano/DraftPreview.tsx:152` · `web/src/app/globals.css:594` |
| Dev · /dev/anim, Tipi di seduta | Larghezza fluida fino a 150 px | `web/src/app/dev/anim/AnimGallery.tsx:254` · `web/src/app/dev/anim/AnimGallery.tsx:257` · `web/src/app/dev/anim/anim.module.css:8` |
| Dev · /dev/screens/oggi/animazioni e scheda Oggi di prova con ?anim=nuoto | Galleria min(88 px, 75%). Test cieco (?blind=…) a larghezza piena o con ?size=68: 68 px standard, 86 px forza, 108 px nuoto. Scheda Oggi: 108 × ~143 px (92 × ~122 px fino a 359 px), margini verticali −32 px senza ritaglio del canvas | `web/src/app/dev/screens/oggi/[id]/OggiFixture.tsx:229` · `web/src/app/dev/screens/oggi/[id]/OggiFixture.tsx:250` · `web/src/app/dev/screens/oggi/[id]/OggiFixture.tsx:304` · `web/src/app/dev/screens/oggi/[id]/OggiFixture.tsx:320` · `web/src/app/dev/screens/oggi/[id]/OggiFixture.tsx:326` |
| Dev · /dev/anim, galleria Runner | Larghezza fluida fino a 150 px | `web/src/app/dev/anim/AnimGallery.tsx:43` · `web/src/app/dev/anim/AnimGallery.tsx:273` · `web/src/app/dev/anim/anim.module.css:8` |

### Prompt immagine

Use ref-1.png and start-end.png to draw the same woman, with her cap, ponytail, tank top and long trousers, in right-facing side profile. Match the expressive black brush ink. Center the full figure with generous motion clearance on a flat, uniform pure white (#FFFFFF) 9:16 canvas. Place her horizontal at the waterline, one arm reaching right and the other finishing near her hip. Center her in a wide middle band with fingertips and toes inside the canvas. Add just a few short brush-ink water lines.

### Prompt video

Create a single 4-second 720p 9:16 shot with a locked camera. Match the supplied reference woman, cap, ponytail, tank top, long trousers and expressive black brush ink. Keep her in right-facing side profile, full body centered at constant scale with clear margins on flat, uniform pure white (#FFFFFF). She swims freestyle in place with alternating arm recovery and a light flutter kick. Keep her whole horizontal figure in a wide central band, including the reaching hands and trailing feet. Use a few short brush-ink water lines as the only surrounding marks. Use the supplied pose at both ends and match pose, framing and motion phase for a seamless loop.

## long

- **Azione** · Corre con una falcata lunga e tranquilla, busto alto e uno zainetto idrico ben visibile.
- **Resa attuale** · Cadenza calma, orizzonte con sole basso e strada nel disegno attuale.
- **Riproduzione attuale** · loop, 30.00 fps, 24 fotogrammi nell’atlante, 24 passi di riproduzione in 0.80 s. `web/src/components/v2/RunnerAnim.tsx:52` · `web/src/components/v2/RunnerAnim.tsx:193` · `web/src/lib/sessionVisuals.ts:16`
- **Riquadro** · 393:521 CSS. Atlante pieno 228 × 302 px e compatto 168 × 223 px.
- **Target Flow** · `loop`, fotogramma finale `same`, 24 fps, 96 fotogrammi.

### Usi

| Schermata | Dimensioni CSS | Riferimenti |
| --- | --- | --- |
| Oggi · figura della seduta principale (lungo), quando la scheda non mostra un gesto | 68 × ~90 px (54 × ~72 px fino a 359 px di viewport) | `web/src/components/v2/oggi/TodayScreen.tsx:210` · `web/src/components/v2/oggi/TodayScreen.tsx:229` · `web/src/components/v2/oggi/TodayScreen.tsx:255` · `web/src/components/v2/oggi/oggi.module.css:49` · `web/src/components/v2/oggi/oggi.module.css:171` |
| Dettaglio seduta del piano (/session/[id]) e workout Garmin (/workout/[id]) | clamp(56 px, 18vw, 80 px) di larghezza | `web/src/app/session/[id]/page.tsx:164` · `web/src/app/workout/[id]/page.tsx:230` · `web/src/components/SessionDetailBody.tsx:79` · `web/src/components/v2/SessionFigure.tsx:10` · `web/src/app/globals.css:594` |
| Piano · anteprima di una bozza con una sola seduta (/week/programs/drafts/[id]) | clamp(56 px, 18vw, 80 px) di larghezza | `web/src/app/(tabs)/week/programs/drafts/[id]/page.tsx:16` · `web/src/components/v2/piano/DraftPreview.tsx:146` · `web/src/components/v2/piano/DraftPreview.tsx:152` · `web/src/app/globals.css:594` |
| Dev · /dev/anim, Tipi di seduta | Larghezza fluida fino a 150 px | `web/src/app/dev/anim/AnimGallery.tsx:254` · `web/src/app/dev/anim/AnimGallery.tsx:257` · `web/src/app/dev/anim/anim.module.css:8` |
| Dev · /dev/screens/oggi/animazioni e scheda Oggi di prova con ?anim=lungo | Galleria min(88 px, 75%). Test cieco (?blind=…) a larghezza piena o con ?size=68: 68 px standard, 86 px forza, 108 px nuoto. Scheda Oggi: 68 × ~90 px (54 × ~72 px fino a 359 px di viewport) | `web/src/app/dev/screens/oggi/[id]/OggiFixture.tsx:229` · `web/src/app/dev/screens/oggi/[id]/OggiFixture.tsx:250` · `web/src/app/dev/screens/oggi/[id]/OggiFixture.tsx:304` · `web/src/app/dev/screens/oggi/[id]/OggiFixture.tsx:320` · `web/src/app/dev/screens/oggi/[id]/OggiFixture.tsx:326` |
| Dev · /dev/anim, galleria Runner | Larghezza fluida fino a 150 px | `web/src/app/dev/anim/AnimGallery.tsx:45` · `web/src/app/dev/anim/AnimGallery.tsx:273` · `web/src/app/dev/anim/anim.module.css:8` |

### Prompt immagine

Use ref-1.png and start-end.png to draw the same woman, with her cap, ponytail, tank top and long trousers, in right-facing side profile. Match the expressive black brush ink. Center the full figure with generous motion clearance on a flat, uniform pure white (#FFFFFF) 9:16 canvas. Draw a relaxed long running stride, torso tall, front foot about to land and rear leg stretched behind. Give her a compact hydration pack with a clear outline behind her shoulders, as the sole accessory.

### Prompt video

Create a single 4-second 720p 9:16 shot with a locked camera. Match the supplied reference woman, cap, ponytail, tank top, long trousers and expressive black brush ink. Keep her in right-facing side profile, full body centered at constant scale with clear margins on flat, uniform pure white (#FFFFFF). She runs in place with long, relaxed strides, a gentle flight phase and steady, unhurried cadence. Keep the small hydration pack snug and visible as the sole accessory. Use the supplied pose at both ends and match pose, framing and motion phase for a seamless loop.

## tempo

- **Azione** · Corre a ritmo deciso e costante, con busto leggermente inclinato e gomiti compatti.
- **Resa attuale** · Inclinazione in avanti e passo sostenuto, con cronometro disegnato a lato.
- **Riproduzione attuale** · loop, 30.00 fps, 20 fotogrammi nell’atlante, 20 passi di riproduzione in 0.67 s. `web/src/components/v2/RunnerAnim.tsx:53` · `web/src/components/v2/RunnerAnim.tsx:193` · `web/src/lib/sessionVisuals.ts:17`
- **Riquadro** · 393:521 CSS. Atlante pieno 228 × 302 px e compatto 168 × 223 px.
- **Target Flow** · `loop`, fotogramma finale `same`, 24 fps, 96 fotogrammi.

### Usi

| Schermata | Dimensioni CSS | Riferimenti |
| --- | --- | --- |
| Oggi · figura della seduta principale (soglia), quando la scheda non mostra un gesto | 68 × ~90 px (54 × ~72 px fino a 359 px di viewport) | `web/src/components/v2/oggi/TodayScreen.tsx:210` · `web/src/components/v2/oggi/TodayScreen.tsx:229` · `web/src/components/v2/oggi/TodayScreen.tsx:255` · `web/src/components/v2/oggi/oggi.module.css:49` · `web/src/components/v2/oggi/oggi.module.css:171` |
| Dettaglio seduta del piano (/session/[id]) e workout Garmin (/workout/[id]) | clamp(56 px, 18vw, 80 px) di larghezza | `web/src/app/session/[id]/page.tsx:164` · `web/src/app/workout/[id]/page.tsx:230` · `web/src/components/SessionDetailBody.tsx:79` · `web/src/components/v2/SessionFigure.tsx:10` · `web/src/app/globals.css:594` |
| Piano · anteprima di una bozza con una sola seduta (/week/programs/drafts/[id]) | clamp(56 px, 18vw, 80 px) di larghezza | `web/src/app/(tabs)/week/programs/drafts/[id]/page.tsx:16` · `web/src/components/v2/piano/DraftPreview.tsx:146` · `web/src/components/v2/piano/DraftPreview.tsx:152` · `web/src/app/globals.css:594` |
| Dev · /dev/anim, Tipi di seduta | Larghezza fluida fino a 150 px | `web/src/app/dev/anim/AnimGallery.tsx:254` · `web/src/app/dev/anim/AnimGallery.tsx:257` · `web/src/app/dev/anim/anim.module.css:8` |
| Dev · /dev/screens/oggi/animazioni e scheda Oggi di prova con ?anim=soglia | Galleria min(88 px, 75%). Test cieco (?blind=…) a larghezza piena o con ?size=68: 68 px standard, 86 px forza, 108 px nuoto. Scheda Oggi: 68 × ~90 px (54 × ~72 px fino a 359 px di viewport) | `web/src/app/dev/screens/oggi/[id]/OggiFixture.tsx:229` · `web/src/app/dev/screens/oggi/[id]/OggiFixture.tsx:250` · `web/src/app/dev/screens/oggi/[id]/OggiFixture.tsx:304` · `web/src/app/dev/screens/oggi/[id]/OggiFixture.tsx:320` · `web/src/app/dev/screens/oggi/[id]/OggiFixture.tsx:326` |
| Dev · /dev/anim, galleria Runner | Larghezza fluida fino a 150 px | `web/src/app/dev/anim/AnimGallery.tsx:46` · `web/src/app/dev/anim/AnimGallery.tsx:273` · `web/src/app/dev/anim/anim.module.css:8` |

### Prompt immagine

Use ref-1.png and start-end.png to draw the same woman, with her cap, ponytail, tank top and long trousers, in right-facing side profile. Match the expressive black brush ink. Center the full figure with generous motion clearance on a flat, uniform pure white (#FFFFFF) 9:16 canvas. Pose her mid-stride with a slight whole-body forward lean, elbows close in, one foot landing under her hips and the other heel lifting. The woman is the only subject.

### Prompt video

Create a single 4-second 720p 9:16 shot with a locked camera. Match the supplied reference woman, cap, ponytail, tank top, long trousers and expressive black brush ink. Keep her in right-facing side profile, full body centered at constant scale with clear margins on flat, uniform pure white (#FFFFFF). She runs in place at a brisk, even tempo with a slight forward lean, compact arm drive and repeated, equally spaced footfalls. Hold the same cadence throughout. Show only the woman. Use the supplied pose at both ends and match pose, framing and motion phase for a seamless loop.

## intervals

- **Azione** · Scatta a ginocchia alte, rallenta in una corsetta compatta e riparte con uno scatto.
- **Resa attuale** · Due serie di pose: 17 scatto × 4 e 23 corsetta × 3, con pista disegnata.
- **Riproduzione attuale** · loop, 30.00 fps, 40 fotogrammi nell’atlante, 137 passi di riproduzione in 4.57 s. `web/src/components/v2/RunnerAnim.tsx:55` · `web/src/components/v2/RunnerAnim.tsx:193` · `web/src/lib/sessionVisuals.ts:18`
- **Riquadro** · 393:521 CSS. Atlante pieno 228 × 302 px e compatto 168 × 223 px.
- **Target Flow** · `loop`, fotogramma finale `same`, 24 fps, 96 fotogrammi.

### Usi

| Schermata | Dimensioni CSS | Riferimenti |
| --- | --- | --- |
| Oggi · figura della seduta principale (ripetute), quando la scheda non mostra un gesto | 68 × ~90 px (54 × ~72 px fino a 359 px di viewport) | `web/src/components/v2/oggi/TodayScreen.tsx:210` · `web/src/components/v2/oggi/TodayScreen.tsx:229` · `web/src/components/v2/oggi/TodayScreen.tsx:255` · `web/src/components/v2/oggi/oggi.module.css:49` · `web/src/components/v2/oggi/oggi.module.css:171` |
| Dettaglio seduta del piano (/session/[id]) e workout Garmin (/workout/[id]) | clamp(56 px, 18vw, 80 px) di larghezza | `web/src/app/session/[id]/page.tsx:164` · `web/src/app/workout/[id]/page.tsx:230` · `web/src/components/SessionDetailBody.tsx:79` · `web/src/components/v2/SessionFigure.tsx:10` · `web/src/app/globals.css:594` |
| Piano · anteprima di una bozza con una sola seduta (/week/programs/drafts/[id]) | clamp(56 px, 18vw, 80 px) di larghezza | `web/src/app/(tabs)/week/programs/drafts/[id]/page.tsx:16` · `web/src/components/v2/piano/DraftPreview.tsx:146` · `web/src/components/v2/piano/DraftPreview.tsx:152` · `web/src/app/globals.css:594` |
| Dev · /dev/anim, Tipi di seduta | Larghezza fluida fino a 150 px | `web/src/app/dev/anim/AnimGallery.tsx:254` · `web/src/app/dev/anim/AnimGallery.tsx:257` · `web/src/app/dev/anim/anim.module.css:8` |
| Dev · /dev/screens/oggi/animazioni e scheda Oggi di prova con ?anim=ripetute | Galleria min(88 px, 75%). Test cieco (?blind=…) a larghezza piena o con ?size=68: 68 px standard, 86 px forza, 108 px nuoto. Scheda Oggi: 68 × ~90 px (54 × ~72 px fino a 359 px di viewport) | `web/src/app/dev/screens/oggi/[id]/OggiFixture.tsx:229` · `web/src/app/dev/screens/oggi/[id]/OggiFixture.tsx:250` · `web/src/app/dev/screens/oggi/[id]/OggiFixture.tsx:304` · `web/src/app/dev/screens/oggi/[id]/OggiFixture.tsx:320` · `web/src/app/dev/screens/oggi/[id]/OggiFixture.tsx:326` |
| Dev · /dev/anim, galleria Runner | Larghezza fluida fino a 150 px | `web/src/app/dev/anim/AnimGallery.tsx:47` · `web/src/app/dev/anim/AnimGallery.tsx:273` · `web/src/app/dev/anim/anim.module.css:8` |

### Prompt immagine

Use ref-1.png and start-end.png to draw the same woman, with her cap, ponytail, tank top and long trousers, in right-facing side profile. Match the expressive black brush ink. Center the full figure with generous motion clearance on a flat, uniform pure white (#FFFFFF) 9:16 canvas. Start in a powerful sprint stride with the front knee high, opposite elbow driving forward and trailing foot pushing off. The woman is the only subject.

### Prompt video

Create a single 4-second 720p 9:16 shot with a locked camera. Match the supplied reference woman, cap, ponytail, tank top, long trousers and expressive black brush ink. Keep her in right-facing side profile, full body centered at constant scale with clear margins on flat, uniform pure white (#FFFFFF). She runs in place: a strong high-knee sprint, a clear deceleration into short, low jogging steps, then a decisive reacceleration. Give each gait a distinct silhouette. Show only the woman. Use the supplied pose at both ends and match pose, framing and motion phase for a seamless loop.

## fartlek

- **Azione** · Alterna corsa sciolta e due accelerazioni elastiche di durata diversa, come seguendo cambi di terreno.
- **Resa attuale** · Due serie di pose (18 rapide e 22 facili), in blocchi irregolari, su terreno ondulato.
- **Riproduzione attuale** · loop, 30.00 fps, 40 fotogrammi nell’atlante, 240 passi di riproduzione in 8.00 s. `web/src/components/v2/RunnerAnim.tsx:57` · `web/src/components/v2/RunnerAnim.tsx:193` · `web/src/lib/sessionVisuals.ts:19`
- **Riquadro** · 393:521 CSS. Atlante pieno 228 × 302 px e compatto 168 × 223 px.
- **Target Flow** · `loop`, fotogramma finale `same`, 24 fps, 96 fotogrammi.

### Usi

| Schermata | Dimensioni CSS | Riferimenti |
| --- | --- | --- |
| Oggi · figura della seduta principale (fartlek), quando la scheda non mostra un gesto | 68 × ~90 px (54 × ~72 px fino a 359 px di viewport) | `web/src/components/v2/oggi/TodayScreen.tsx:210` · `web/src/components/v2/oggi/TodayScreen.tsx:229` · `web/src/components/v2/oggi/TodayScreen.tsx:255` · `web/src/components/v2/oggi/oggi.module.css:49` · `web/src/components/v2/oggi/oggi.module.css:171` |
| Dettaglio seduta del piano (/session/[id]) e workout Garmin (/workout/[id]) | clamp(56 px, 18vw, 80 px) di larghezza | `web/src/app/session/[id]/page.tsx:164` · `web/src/app/workout/[id]/page.tsx:230` · `web/src/components/SessionDetailBody.tsx:79` · `web/src/components/v2/SessionFigure.tsx:10` · `web/src/app/globals.css:594` |
| Piano · anteprima di una bozza con una sola seduta (/week/programs/drafts/[id]) | clamp(56 px, 18vw, 80 px) di larghezza | `web/src/app/(tabs)/week/programs/drafts/[id]/page.tsx:16` · `web/src/components/v2/piano/DraftPreview.tsx:146` · `web/src/components/v2/piano/DraftPreview.tsx:152` · `web/src/app/globals.css:594` |
| Dev · /dev/anim, Tipi di seduta | Larghezza fluida fino a 150 px | `web/src/app/dev/anim/AnimGallery.tsx:254` · `web/src/app/dev/anim/AnimGallery.tsx:257` · `web/src/app/dev/anim/anim.module.css:8` |
| Dev · /dev/screens/oggi/animazioni e scheda Oggi di prova con ?anim=fartlek | Galleria min(88 px, 75%). Test cieco (?blind=…) a larghezza piena o con ?size=68: 68 px standard, 86 px forza, 108 px nuoto. Scheda Oggi: 68 × ~90 px (54 × ~72 px fino a 359 px di viewport) | `web/src/app/dev/screens/oggi/[id]/OggiFixture.tsx:229` · `web/src/app/dev/screens/oggi/[id]/OggiFixture.tsx:250` · `web/src/app/dev/screens/oggi/[id]/OggiFixture.tsx:304` · `web/src/app/dev/screens/oggi/[id]/OggiFixture.tsx:320` · `web/src/app/dev/screens/oggi/[id]/OggiFixture.tsx:326` |
| Dev · /dev/anim, galleria Runner | Larghezza fluida fino a 150 px | `web/src/app/dev/anim/AnimGallery.tsx:48` · `web/src/app/dev/anim/AnimGallery.tsx:273` · `web/src/app/dev/anim/anim.module.css:8` |

### Prompt immagine

Use ref-1.png and start-end.png to draw the same woman, with her cap, ponytail, tank top and long trousers, in right-facing side profile. Match the expressive black brush ink. Center the full figure with generous motion clearance on a flat, uniform pure white (#FFFFFF) 9:16 canvas. Pose her in a light upright running step with loose arms, a small lift through the hips and the trailing shoe off the ground. The woman is the only subject.

### Prompt video

Create a single 4-second 720p 9:16 shot with a locked camera. Match the supplied reference woman, cap, ponytail, tank top, long trousers and expressive black brush ink. Keep her in right-facing side profile, full body centered at constant scale with clear margins on flat, uniform pure white (#FFFFFF). She runs in place with a buoyant torso and relaxed arms: easy steps, a brief springy surge, easy steps, then a longer flowing surge before easing back. Show playful changes in stride length. Show only the woman. Use the supplied pose at both ends and match pose, framing and motion phase for a seamless loop.

## race

- **Azione** · Scatta a ritmo di gara con ampia fase di volo, braccia energiche e pettorale bianco.
- **Resa attuale** · Corsa veloce con pettorale, nastro del traguardo e paletti.
- **Riproduzione attuale** · loop, 30.00 fps, 19 fotogrammi nell’atlante, 19 passi di riproduzione in 0.63 s. `web/src/components/v2/RunnerAnim.tsx:58` · `web/src/components/v2/RunnerAnim.tsx:193` · `web/src/lib/sessionVisuals.ts:20`
- **Riquadro** · 393:521 CSS. Atlante pieno 228 × 302 px e compatto 168 × 223 px.
- **Target Flow** · `loop`, fotogramma finale `same`, 24 fps, 96 fotogrammi.

### Usi

| Schermata | Dimensioni CSS | Riferimenti |
| --- | --- | --- |
| Oggi · figura della seduta principale (gara), quando la scheda non mostra un gesto | 68 × ~90 px (54 × ~72 px fino a 359 px di viewport) | `web/src/components/v2/oggi/TodayScreen.tsx:210` · `web/src/components/v2/oggi/TodayScreen.tsx:229` · `web/src/components/v2/oggi/TodayScreen.tsx:255` · `web/src/components/v2/oggi/oggi.module.css:49` · `web/src/components/v2/oggi/oggi.module.css:171` |
| Dettaglio seduta del piano (/session/[id]) e workout Garmin (/workout/[id]) | clamp(56 px, 18vw, 80 px) di larghezza | `web/src/app/session/[id]/page.tsx:164` · `web/src/app/workout/[id]/page.tsx:230` · `web/src/components/SessionDetailBody.tsx:79` · `web/src/components/v2/SessionFigure.tsx:10` · `web/src/app/globals.css:594` |
| Piano · anteprima di una bozza con una sola seduta (/week/programs/drafts/[id]) | clamp(56 px, 18vw, 80 px) di larghezza | `web/src/app/(tabs)/week/programs/drafts/[id]/page.tsx:16` · `web/src/components/v2/piano/DraftPreview.tsx:146` · `web/src/components/v2/piano/DraftPreview.tsx:152` · `web/src/app/globals.css:594` |
| Dev · /dev/anim, Tipi di seduta | Larghezza fluida fino a 150 px | `web/src/app/dev/anim/AnimGallery.tsx:254` · `web/src/app/dev/anim/AnimGallery.tsx:257` · `web/src/app/dev/anim/anim.module.css:8` |
| Dev · /dev/screens/oggi/animazioni e scheda Oggi di prova con ?anim=gara | Galleria min(88 px, 75%). Test cieco (?blind=…) a larghezza piena o con ?size=68: 68 px standard, 86 px forza, 108 px nuoto. Scheda Oggi: 68 × ~90 px (54 × ~72 px fino a 359 px di viewport) | `web/src/app/dev/screens/oggi/[id]/OggiFixture.tsx:229` · `web/src/app/dev/screens/oggi/[id]/OggiFixture.tsx:250` · `web/src/app/dev/screens/oggi/[id]/OggiFixture.tsx:304` · `web/src/app/dev/screens/oggi/[id]/OggiFixture.tsx:320` · `web/src/app/dev/screens/oggi/[id]/OggiFixture.tsx:326` |
| Dev · /dev/anim, galleria Runner | Larghezza fluida fino a 150 px | `web/src/app/dev/anim/AnimGallery.tsx:49` · `web/src/app/dev/anim/AnimGallery.tsx:273` · `web/src/app/dev/anim/anim.module.css:8` |

### Prompt immagine

Use ref-1.png and start-end.png to draw the same woman, with her cap, ponytail, tank top and long trousers, in right-facing side profile. Match the expressive black brush ink. Center the full figure with generous motion clearance on a flat, uniform pure white (#FFFFFF) 9:16 canvas. Pose her mid-sprint with split legs in flight and strong opposing arm drive. Add a broad white race bib with a bold black outline, its blank face clearly visible on the near side of the tank top. The bib is the sole accessory.

### Prompt video

Create a single 4-second 720p 9:16 shot with a locked camera. Match the supplied reference woman, cap, ponytail, tank top, long trousers and expressive black brush ink. Keep her in right-facing side profile, full body centered at constant scale with clear margins on flat, uniform pure white (#FFFFFF). She sprints in place at a sustained race pace, with forceful arm drive and long airborne strides. Keep the blank white race bib, outlined in black, visibly pinned to her tank top as the sole accessory. Use the supplied pose at both ends and match pose, framing and motion phase for a seamless loop.

## meal

- **Azione** · La forchetta arrotola e solleva gli spaghetti; il vapore sale accanto alla bottiglia. L’ombra a pennello sotto il piatto fa parte della maschera.
- **Sorgente** · `clips/meal.mp4`, 720 × 1280 px, 24 fps, 96 fotogrammi.
- **Riproduzione** · 48 fotogrammi a 12 fps, ciclo di 4 s. Il vapore torna gradualmente alla posa iniziale negli ultimi sei intervalli. La forchetta segue i fotogrammi originali. Con «Meno movimento» si vede il primo fotogramma.
- **Riquadro** · 1:1, con celle da 228 × 228 px e 168 × 168 px. Cinque colonne e 4 px di trasparenza per lato.
- **Uso** · `<RunnerAnim kind="meal" />`, visibile in `/dev/anim`.
