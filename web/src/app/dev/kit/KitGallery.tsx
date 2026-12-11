"use client";

import { useState, type ReactNode } from "react";
import {
  Button,
  Card,
  ChipGroup,
  Chip,
  EmptyState,
  ErrorState,
  Fiato,
  FiatoCheckin,
  Field,
  Icon,
  IconButton,
  ICON_NAMES,
  LineArt,
  LINE_ART_NAMES,
  OfflineBanner,
  PhaseBar,
  ProfileAvatar,
  Row,
  RowGroup,
  RunnerAnim,
  ScreenHeader,
  Segmented,
  Sheet,
  Skeleton,
  Stage,
  Stat,
  StatGroup,
  Switch,
  TabBar,
  Tag,
  useToast,
  WorkoutGlyph,
  type Effort,
  type FiatoMood,
} from "@/components/v2";
import { useTheme, type ThemePref } from "@/lib/theme";
import { useScreenReady } from "@/lib/useScreenReady";
import { confirm as hapticConfirm, warn as hapticWarn } from "@/lib/haptics";
import s from "./kit.module.css";

const THEME_OPTIONS = [
  { value: "carta", label: "Carta" },
  { value: "grafite", label: "Grafite" },
  { value: "notte", label: "Notte" },
  { value: "auto", label: "Auto" },
] as const;

const SWATCHES = ["--bg", "--surface-solid", "--text", "--text-muted", "--brand", "--brand-text", "--primary", "--ok", "--warn", "--danger", "--track", "--sheet", "--stage-bg", "--stage-ink"];
const GLYPH_KINDS = ["Lento", "Salite", "Soglia", "Progressivo", "Lungo", "Riposo", "Ripetute", "Fartlek", "Gara", "Forza"];
const MOODS: FiatoMood[] = ["facile", "giusta", "dura", "troppo", "festa", "neutro", "perplesso", "dolore"];

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className={s.sec} aria-labelledby={`kit-${title}`}>
      <h2 id={`kit-${title}`} className={`t-disp ${s.secTitle}`}>
        {title}
      </h2>
      {note && <p>{note}</p>}
      {children}
    </section>
  );
}

export function KitGallery() {
  useScreenReady(true);
  const { pref, setPref } = useTheme();
  const toast = useToast();

  const [busy, setBusy] = useState(false);
  const [body, setBody] = useState<string | null>("bene");
  const [pain, setPain] = useState<string[]>(["polpaccio"]);
  const [units, setUnits] = useState("km");
  const [mode, setMode] = useState("sposta");
  const [vibra, setVibra] = useState(true);
  const [effort, setEffort] = useState<Effort>(1);
  const [sheet, setSheet] = useState<null | "fasi" | "checkin">(null);
  const [progress, setProgress] = useState(0.42);
  const [done, setDone] = useState(false);

  const steps = ["Fasi fino alla gara", "Quanto cresce ogni settimana", "Sedute dentro i tuoi giorni", "Controllo le regole di sicurezza"];
  const step = Math.min(steps.length - 1, Math.floor(progress * steps.length));

  return (
    <div className={s.kit}>
      <div className={s.head}>
        <h1 className="t-disp">UI kit</h1>
        <Segmented label="Tema" options={THEME_OPTIONS} value={pref} onChange={(v) => setPref(v as ThemePref)} track="kit.theme" />
      </div>

      <Section title="Colori" note="Token per tema, nessun hex fuori da globals.css.">
        <Card>
          <div className={s.swatches}>
            {SWATCHES.map((t) => (
              <span key={t} className={s.swatch}>
                <i style={{ background: `var(${t})` }} />
                {t}
              </span>
            ))}
          </div>
        </Card>
      </Section>

      <Section title="Tipografia" note="Inter testo, Barlow Condensed titoli e numeri, Instrument Serif solo saluto e sottotitoli, Caveat solo percentuali.">
        <ScreenHeader
          variant="large"
          sub="Mercoledì 13 maggio"
          title={
            <>
              <span className="t-ser">Buongiorno,</span> Samuele
            </>
          }
          action={<ProfileAvatar initials="S" />}
        />
        <Card>
          <div className="t-lbl">Oggi, corsa</div>
          <div className="t-disp" style={{ fontSize: 52, marginTop: 6 }}>
            Soglia
          </div>
          <div className="t-disp t-brand" style={{ fontSize: 52 }}>
            3×2 km
          </div>
          <div style={{ marginTop: 12 }}>
            <StatGroup>
              <Stat value="57′" label="Durata" />
              <Stat value="10,9" label="Km" />
              <Stat value="4:40" label="Ritmo rip." />
            </StatGroup>
          </div>
          <p className="t-muted t-small" style={{ margin: "12px 0 0" }}>
            Le ripetute vanno corse in controllo, non a tutta. <span className="t-hand" style={{ fontSize: 22, color: "var(--text)" }}>95%</span>
          </p>
        </Card>
      </Section>

      <Section title="Bottoni" note="Primario, secondario, terziario; occupato e bloccato con dis(), mai disabled nativo.">
        <Card>
          <div className={s.stack}>
            <Button onClick={() => { setBusy(true); window.setTimeout(() => setBusy(false), 2500); }} busy={busy} busyLabel="Salvo…" data-track="kit.primary">
              Azione principale
            </Button>
            <Button variant="secondary" icon="move" data-track="kit.secondary">
              Secondaria
            </Button>
            <Button variant="ghost" data-track="kit.ghost">
              Terziaria
            </Button>
            <Button disabled disabledReason="kit_demo">
              Bloccato
            </Button>
            <Button busy busyLabel="Collego…">
              Collega
            </Button>
            <div className={s.wrap}>
              <Button inline variant="secondary" icon="plus">
                Aggiungi
              </Button>
              <IconButton icon="back" label="Settimana prima" tone="track" size={18} />
              <IconButton icon="chev" label="Settimana dopo" tone="track" size={18} />
              <IconButton icon="close" label="Chiudi" />
            </div>
          </div>
        </Card>
      </Section>

      <Section title="Campi">
        <Card>
          <Field label="Che gara è" defaultValue="Mezza di Milano" />
          <Field label="Peso" unit="kg" inputMode="decimal" defaultValue="68,5" hint="Lo uso per le zone e il cibo." />
          <Field label="Email dell'account Garmin" type="email" placeholder="nome@esempio.it" error="Questa email non sembra completa: manca il dominio." defaultValue="samuele@" />
        </Card>
      </Section>

      <Section title="Scelte" note="Chip, segmenti, interruttori.">
        <Card>
          <div className="t-lbl" style={{ textAlign: "center", marginBottom: 8 }}>
            E il corpo?
          </div>
          <ChipGroup
            label="E il corpo?"
            equal
            options={[
              { value: "bene", label: "Bene" },
              { value: "stanco", label: "Stanco" },
              { value: "dolore", label: "Dolore" },
            ]}
            value={body}
            onChange={setBody}
            track="kit.body"
          />
          <div style={{ marginTop: 12 }}>
            <ChipGroup
              label="Dove fa male"
              multiple
              options={[
                { value: "polpaccio", label: "Polpaccio sx" },
                { value: "ginocchio", label: "Ginocchio" },
                { value: "tendine", label: "Tendine" },
                { value: "schiena", label: "Schiena", disabled: true },
              ]}
              value={pain}
              onChange={setPain}
            />
          </div>
          <div className={s.wrap} style={{ marginTop: 12 }}>
            <Chip badge="AI">Adatta</Chip>
            <Chip selected badge="AI">
              Variante
            </Chip>
          </div>
          <div style={{ marginTop: 12 }}>
            <Segmented label="Unità" options={[{ value: "km", label: "km e min/km" }, { value: "mi", label: "miglia" }]} value={units} onChange={setUnits} />
          </div>
          <div style={{ marginTop: 12 }}>
            <Segmented label="Cosa fare" options={[{ value: "sposta", label: "Sposta giorno" }, { value: "adatta", label: "Adatta seduta" }, { value: "salta", label: "Salta" }]} value={mode} onChange={setMode} />
          </div>
          <div className={s.wrap} style={{ marginTop: 16, gap: 16 }}>
            <Switch checked={vibra} onChange={setVibra} label="Vibrazione" />
            <Switch checked={false} onChange={() => undefined} label="Spento" />
            <Switch checked disabled onChange={() => undefined} label="Bloccato" />
            <Tag tone="ok">Centrata</Tag>
            <Tag>Fatta</Tag>
            <Tag tone="warn">Saltata</Tag>
            <Tag tone="brand">Oggi</Tag>
          </div>
        </Card>
      </Section>

      <Section title="Schede e righe">
        <Card variant="warn" href="/dev/kit" aria-label="Prontezza, scheda toccabile" data-track="kit.card">
          <div className="t-lbl">Prontezza</div>
          <div style={{ fontWeight: 700, fontSize: 15 }}>Meglio andarci piano</div>
          <div className="t-muted t-small">Sonno 5 h 10′, HRV 12% sotto la tua media</div>
        </Card>
        <Card variant="ok">
          <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 600, color: "var(--ok)" }}>
            <Icon name="check" size={18} /> Settimana completata
          </div>
        </Card>
        <RowGroup label="Impostazioni">
          <Row icon="bell" label="Notifiche" sub="Promemoria, check-in, cibo" href="/dev/kit" data-track="kit.row.notifiche" />
          <Row icon="globe" label="Lingua" value="Italiano" />
          <Row icon="sliders" label="Vibrazione" sub="Sui grafici e sui cursori" trailing={<Switch checked={vibra} onChange={setVibra} label="Vibrazione" />} />
          <Row icon="food" label="Prima di correre" value="40 g di carboidrati" onClick={() => toast.show("Riga toccata.")} />
        </RowGroup>
        <RowGroup label="Settimana">
          {[["Lun", "11", "Riposo", "Recupero"], ["Mar", "12", "Lento", "Fatta"], ["Mer", "13", "Soglia", "Oggi"], ["Gio", "14", "Salite", "8×45″"]].map(([d, n, k, sub]) => (
            <Row
              key={d}
              leading={
                <>
                  <span style={{ width: 34, textAlign: "center", display: "flex", flexDirection: "column" }}>
                    <span className="t-lbl">{d}</span>
                    <b className="t-num" style={{ fontSize: 21 }}>{n}</b>
                  </span>
                  <WorkoutGlyph kind={k} today={sub === "Oggi"} />
                </>
              }
              label={<b style={{ fontSize: 15 }}>{k}</b>}
              sub={sub}
              href="/dev/kit"
              chevron={false}
            />
          ))}
        </RowGroup>
        <Card>
          <div className="t-lbl">Fasi</div>
          <PhaseBar
            phases={[
              { kind: "base", weeks: 8 },
              { kind: "build", weeks: 10, current: true },
              { kind: "peak", weeks: 5 },
              { kind: "taper", weeks: 3 },
            ]}
          />
          <div style={{ marginTop: 16 }}>
            <StatGroup columns={2}>
              <Stat value="28" unit="/ 46 km" label="Questa settimana" size="lg" />
              <Stat value="2" unit="di 5" label="Sedute fatte" size="lg" />
            </StatGroup>
          </div>
        </Card>
      </Section>

      <Section title="Icone" note="Solo nomi: il set si può sostituire senza toccare le schermate.">
        <Card>
          <div className={s.icons}>
            {ICON_NAMES.map((n) => (
              <span key={n}>
                <Icon name={n} size={24} />
                {n}
              </span>
            ))}
          </div>
        </Card>
        <Card>
          <div className={s.icons}>
            {GLYPH_KINDS.map((k) => (
              <span key={k}>
                <WorkoutGlyph kind={k} />
                {k}
              </span>
            ))}
          </div>
        </Card>
      </Section>

      <Section title="Line art">
        <Card>
          <div className={s.arts}>
            {LINE_ART_NAMES.map((n) => (
              <span key={n}>
                <LineArt name={n} size={104} reveal />
                {n}
              </span>
            ))}
          </div>
        </Card>
      </Section>

      <Section title="Caricamenti" note="Personaggio provvisorio. Ombra solo su carta. Percentuale e passi vengono dal lavoro vero: qui li muove il cursore.">
        <Card>
          <div className={s.runners}>
            {(["run", "walk", "idle"] as const).map((k) => (
              <span key={k}>
                <RunnerAnim kind={k} width={96} />
                {k}
              </span>
            ))}
          </div>
        </Card>
        <div className={s.controls}>
          <label className="t-small t-muted" htmlFor="kit-progress">
            Avanzamento simulato: {Math.round(progress * 100)}%
          </label>
          <input id="kit-progress" className="ui-range" type="range" min={0} max={1} step={0.01} value={progress} onChange={(e) => setProgress(Number(e.target.value))} />
          <Button variant="secondary" onClick={() => setDone((d) => !d)}>
            {done ? "Torna al caricamento" : "Mostra la fine"}
          </Button>
        </div>
        <div className={s.stages}>
          <div className={s.stageBox}>
            <Stage inline kicker="Piano su misura" steps={steps} step={step} progress={progress} rig="walk" done={done} title={["Disegno", "il tuo", "piano"]} tag="Ci vuole una ventina di secondi." action={<button type="button">Vedi la bozza</button>} />
          </div>
          <div className={s.stageBox}>
            <Stage inline kicker="Passo" steps={["Leggo le corse"]} step={0} progress={0.95} rig="run" />
          </div>
          <div className={s.stageBox}>
            <Stage inline kicker="Un attimo" steps={["Lo chiamo", "Si stiracchia", "Pronto"]} step={1} progress={null} rig="idle" />
          </div>
        </div>
      </Section>

      <Section title="Fiato" note="Segnaposto: immagini fisse finché non arriva il Fiato 3D.">
        <Card>
          <div className={s.fiatos}>
            {MOODS.map((m) => (
              <span key={m}>
                <Fiato mood={m} size={96} />
                {m}
              </span>
            ))}
          </div>
        </Card>
        <Card>
          <FiatoCheckin value={effort} onChange={setEffort} size={170} />
        </Card>
      </Section>

      <Section title="Fogli e avvisi">
        <div className={s.controls}>
          <Button variant="secondary" onClick={() => setSheet("fasi")} data-track="kit.sheet">
            Apri il foglio
          </Button>
          <Button variant="secondary" onClick={() => setSheet("checkin")} data-track="kit.sheet-full">
            Apri il check-in
          </Button>
          <Button variant="secondary" onClick={(e) => { hapticConfirm(e.currentTarget); toast.show("Check-in salvato."); }}>
            Mostra un avviso
          </Button>
          <Button variant="secondary" onClick={(e) => { hapticWarn(e.currentTarget); toast.show("Seduta spostata a giovedì.", { action: { label: "Annulla", onClick: () => undefined } }); }}>
            Avviso con azione
          </Button>
        </div>
      </Section>

      <Section title="Intestazioni e navigazione">
        <div className={s.phone} style={{ margin: "12px 16px 0" }}>
          <ScreenHeader title="Impostazioni" />
          <ScreenHeader title="10 km sotto 45′" sub="Bozza" action={<IconButton icon="share" label="Condividi" />} />
          <ScreenHeader variant="large" sub="Settimana 6 di 12" title="Piano" action={<Button inline variant="secondary">Programmi</Button>} />
          <div style={{ marginTop: 24 }}>
            <TabBar placement="bottom" />
          </div>
        </div>
      </Section>

      <Section title="Stati">
        <OfflineBanner forceVisible message="Ti mostro i dati di stamattina." />
        <Card>
          <div className={s.stack}>
            <Skeleton width={120} height={10} />
            <Skeleton width={190} height={24} />
            <Skeleton height={110} radius={16} />
          </div>
        </Card>
        <Card>
          <EmptyState title="Ancora nessun piano" body="Dimmi per cosa corri e te lo preparo in un minuto." action={<Button href="/dev/kit">Crea il piano</Button>} />
        </Card>
        <Card>
          <ErrorState
            title="Non riesco a leggere l'orologio"
            body="Il piano è salvato. Riprovo da solo tra poco, oppure ricollega l'account."
            actions={
              <>
                <Button>Riprova</Button>
                <Button variant="ghost" href="/dev/kit">
                  Ricollega l&apos;orologio
                </Button>
              </>
            }
          />
        </Card>
      </Section>

      <Sheet open={sheet === "fasi"} onClose={() => setSheet(null)} title="Soglia 3×2 km" footer={<Button variant="secondary" onClick={() => setSheet(null)}>Chiudi</Button>}>
        <p className="t-muted t-small" style={{ margin: "0 2px 4px" }}>
          57′, 10,9 km. Le ripetute vanno corse in controllo, non a tutta.
        </p>
        {[["Riscaldamento", "15′, zona 1", "5:40"], ["Ripetuta 1", "9′, zona 4", "4:40"], ["Recupero", "2′, zona 1", "jog"], ["Ripetuta 2", "9′, zona 4", "4:40"], ["Recupero", "2′, zona 1", "jog"], ["Ripetuta 3", "9′, zona 4", "4:40"], ["Defaticamento", "10′, zona 1", "5:50"]].map(([l, sub, v], i) => (
          <Row key={i} label={l} sub={sub} value={<span className="t-num" style={{ fontSize: 18 }}>{v}</span>} />
        ))}
      </Sheet>
      <Sheet
        open={sheet === "checkin"}
        onClose={() => setSheet(null)}
        full
        title="Com'è andata?"
        heading={
          <div style={{ textAlign: "center", fontSize: 30, lineHeight: 1, paddingLeft: 46 }}>
            <span className="t-ser">Com&apos;è</span> <span className="t-disp">andata?</span>
          </div>
        }
        footer={<Button onClick={() => { setSheet(null); toast.show("Check-in salvato."); }}>Fatto</Button>}
      >
        <FiatoCheckin value={effort} onChange={setEffort} />
        <div className="t-lbl" style={{ textAlign: "center", margin: "12px 0 8px" }}>
          E il corpo?
        </div>
        <ChipGroup label="E il corpo?" equal options={[{ value: "bene", label: "Bene" }, { value: "stanco", label: "Stanco" }, { value: "dolore", label: "Dolore" }]} value={body} onChange={setBody} />
      </Sheet>
    </div>
  );
}
