## ADDED Requirements

### Requirement: Three primary destinations
The application SHALL expose exactly `Oggi`, `Piano` and `Forma` as primary navigation (mobile bottom bar, desktop sidebar). Legacy routes `/activities`, `/body`, `/nutrition`, `/progress`, `/summary` SHALL redirect to their new home without a 404.

#### Scenario: Old bookmark
- **WHEN** a user opens `/activities`
- **THEN** they land on `/forma` scrolled to `Ultime corse`.

### Requirement: Visual system from one Wada combination
All colours SHALL come from tokens derived from Wada combination #179 in `globals.css`. Text SHALL meet WCAG AA (4.5:1), UI marks 3:1. Colour SHALL never be the only carrier of meaning.

#### Scenario: Caution state
- **WHEN** readiness is `cauto`
- **THEN** Oggi shows an icon, the text `Prontezza bassa` with its reason, and the bollino; not a colour change alone.

### Requirement: One bollino per screen
The Red Orange dot SHALL mean "now / here" and SHALL appear at most once per visible screen.

#### Scenario: Piano week
- **WHEN** the current week is shown
- **THEN** only today's row carries the bollino; selected or moved items use other marks.

### Requirement: Today understood in under 2 seconds
Oggi SHALL show the session kind, structure, duration and distance as labelled figures and a proportional block profile in the first viewport at 390×844, without metadata strings joined by middots.

#### Scenario: Threshold session
- **WHEN** today is `Soglia 3×2 km`
- **THEN** the profile shows warm-up, three work blocks with recoveries and cool-down, widths proportional to time and heights to effort, each with a direct label.

### Requirement: Post-run check-in with the character
After a run is matched, Oggi SHALL offer the check-in. Effort SHALL be set with a 4-detent slider (`Facile`, `Giusta`, `Dura`, `Troppo`) whose labels stay visible; the character and background SHALL follow the slider; the answer SHALL save with the existing `CheckIn` contract once effort and body are both set.

#### Scenario: Reduced motion
- **WHEN** `prefers-reduced-motion` is set
- **THEN** the character shows one static frame per detent and no tint transition.

#### Scenario: Character assets missing
- **WHEN** the sprite atlas fails to load
- **THEN** the 2D line-art faces are shown and the check-in still works.

### Requirement: Single adapt entry point
`Sposta o adatta` SHALL be reachable in one tap from Oggi and from any session row in Piano, SHALL validate moves with the deterministic move check, SHALL preview `Prima → Ora` before applying and SHALL offer undo for 8 seconds after applying.

#### Scenario: Recover yesterday's missed session
- **WHEN** yesterday's key session was missed and the user opens Adatta
- **THEN** the chip `↺ Recupera <seduta> di ieri` is shown, pre-filled from the last 48 h context.

### Requirement: Honest infographics
Forma SHALL show the Corsia di Forma, Aderenza 4×7 with 80/20 bar, Righello gara with at most 3 levers, and Pattern causa → effetto, each computed by backend code. Missing data SHALL be labelled, never drawn as zero.

#### Scenario: User with less than 14 days
- **WHEN** history is shorter than 14 days
- **THEN** the corridor shows the available days and the text `Servono ancora N giorni per la tendenza`.

### Requirement: Purposeful motion and haptics
Only the five named motions (`draw`, `dot-travel`, `sheet-rise`, `before-after`, `fiato-scrub`) SHALL animate, using transform/opacity or canvas frames. Haptics SHALL be optional and never replaced by sound.

#### Scenario: Haptics unavailable
- **WHEN** the device has no vibration support
- **THEN** every confirmation remains visible on screen.

### Requirement: Celebrations only for real milestones
A celebration SHALL appear only for a completed planned week or a completed goal race, at most once per event, showing the real figures.

#### Scenario: Week completed
- **WHEN** the last planned session of the week is done
- **THEN** one celebration shows `5 di 5 sedute, 46 km` and never repeats for that week.
