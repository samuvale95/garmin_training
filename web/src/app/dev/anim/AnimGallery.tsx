"use client";

import { useEffect, useRef, useState } from "react";
import {
  ANIM,
  Button,
  Chip,
  Fiato,
  FiatoCheckin,
  LineArt,
  RunnerAnim,
  Segmented,
  Sheet,
  Stage,
  Switch,
  type Effort,
  type FiatoMood,
  type RunnerKind,
} from "@/components/v2";
import { SessionAnim } from "@/components/v2/RunnerAnim";
import { AdherenceGrid, IntensitySplit, KmBars, LineChart, ZoneBars, type DayState } from "@/components/v2/forma/charts";
import { Ring } from "@/components/v2/piano/bits";
import { usePrefersReducedMotion } from "@/lib/motion";
import { SESSION_ANIMATIONS, type SessionAnimationKind } from "@/lib/sessionVisuals";
import { usePassoStore } from "@/lib/store";
import { THEMES, useTheme, type Theme } from "@/lib/theme";
import s from "./anim.module.css";

const THEME_LABEL: Record<Theme, string> = { carta: "Carta", grafite: "Grafite", notte: "Notte" };

const RUNNERS: { kind: RunnerKind; name: string; used: string }[] = [
  { kind: "run", name: "Corsa", used: "Oggi (seduta di corsa); loader di avvio, Strava, orologio e arrivo aggiornamento" },
  { kind: "walk", name: "Camminata", used: "Loader di generazione piano e di invio all’orologio" },
  { kind: "idle", name: "Attesa", used: "Loader «Un attimo» (server che si sveglia)" },
  { kind: "stretch", name: "Stretching", used: "Oggi, seduta di recupero" },
  { kind: "celebrate", name: "Esultanza", used: "Oggi: seduta fatta e dopo il check-in" },
  { kind: "laces", name: "Lacci", used: "Oggi: seduta in preparazione" },
  { kind: "drink", name: "Borraccia", used: "Oggi: dopo la corsa, prima del check-in" },
  { kind: "finish", name: "Traguardo", used: "Oggi: card «Settimana completa»" },
  { kind: "recover", name: "Recupero", used: "Oggi: giorno di riposo; check-in «stanco» o «dolore»" },
  { kind: "strength", name: "Forza", used: "Oggi: seduta di forza o calisthenics" },
  { kind: "bike", name: "Bici", used: "Oggi: uscita in bici" },
  { kind: "swim", name: "Nuoto", used: "Oggi: seduta di nuoto" },
  { kind: "easy", name: "Corsa facile", used: "Oggi: fondo facile, con la figura originale della corsa" },
  { kind: "long", name: "Lungo", used: "Oggi: lungo" },
  { kind: "tempo", name: "Soglia", used: "Oggi: soglia e tempo" },
  { kind: "intervals", name: "Ripetute", used: "Oggi: ripetute" },
  { kind: "fartlek", name: "Fartlek", used: "Oggi: fartlek" },
  { kind: "race", name: "Gara", used: "Oggi: gara" },
  { kind: "meal", name: "Pasto", used: "Spaghetti, forchetta, vapore e bottiglia" },
];

const MOODS: FiatoMood[] = ["facile", "giusta", "dura", "troppo", "festa", "neutro", "perplesso", "dolore"];

const STEPS = ["Leggo le tue corse", "Scelgo le sedute", "Preparo la bozza"];

const DAYS: { date: string; state: DayState }[] = (["fatta", "riposo", "fatta", "saltata", "extra", "fatta", "riposo", "fatta", "riposo", "oggi", "futuro", "futuro", "futuro", "riposo"] as const).map(
  (state, i) => ({ date: `2026-12-${String(i + 14).padStart(2, "0")}`, state }),
);

/** Drives the real check-in slider through its own input, so the cross-fade is the one
 * the user sees while dragging (a controlled `value` alone would swap without fading). */
function CheckinDemo({ paused }: { paused: boolean }) {
  const [effort, setEffort] = useState<Effort>(0);
  // Off on open: the synthetic drag calls vibrate(), which the browser blocks before a tap.
  const [auto, setAuto] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const posRef = useRef(0);
  const pausedRef = useRef(paused);
  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);

  useEffect(() => {
    const input = boxRef.current?.querySelector<HTMLInputElement>("input[type=range]");
    const set = input && Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    if (!auto || !input || !set) return;
    input.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    let raf = 0;
    let prev: number | null = null;
    const frame = (ts: number) => {
      raf = requestAnimationFrame(frame);
      const elapsed = Math.min(100, ts - (prev ?? ts));
      prev = ts;
      // While paused the slider stays "dragged", so the half-faded frame holds.
      if (pausedRef.current) return;
      // 1.2 s per step, forward then back (0..6 folded onto 0..3)
      posRef.current = (posRef.current + elapsed / 1200) % 6;
      set.call(input, String(posRef.current <= 3 ? posRef.current : 6 - posRef.current));
      input.dispatchEvent(new Event("input", { bubbles: true }));
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      input.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
    };
  }, [auto]);

  return (
    <div>
      <div className={s.line}>
        <span>Scorri da solo</span>
        <Switch checked={auto} onChange={setAuto} label="Scorri da solo" />
      </div>
      <div ref={boxRef} className={s.checkin} onPointerDownCapture={(e) => e.nativeEvent.isTrusted && setAuto(false)} onKeyDownCapture={() => setAuto(false)}>
        <FiatoCheckin value={effort} onChange={setEffort} size={170} />
      </div>
    </div>
  );
}

function MoodDemo({ paused }: { paused: boolean }) {
  const [index, setIndex] = useState(0);
  const [auto, setAuto] = useState(true);
  useEffect(() => {
    if (!auto || paused) return;
    const id = window.setInterval(() => setIndex((i) => (i + 1) % MOODS.length), 1400);
    return () => window.clearInterval(id);
  }, [auto, paused]);
  return (
    <div>
      <div className={s.line}>
        <span>Ciclo automatico</span>
        <Switch checked={auto} onChange={setAuto} label="Ciclo automatico delle espressioni" />
      </div>
      <div className={s.center}>
        <Fiato mood={MOODS[index]} size={180} />
      </div>
      <div className={s.wrap}>
        {MOODS.map((m, i) => (
          <Chip
            key={m}
            selected={i === index}
            onClick={() => {
              setAuto(false);
              setIndex(i);
            }}
          >
            {m}
          </Chip>
        ))}
      </div>
    </div>
  );
}

function StageDemo() {
  const [rig, setRig] = useState<RunnerKind>("run");
  const [step, setStep] = useState(0);
  const [done, setDone] = useState(false);
  return (
    <>
      <Segmented
        label="Figura del loader"
        value={rig}
        onChange={setRig}
        options={[
          { value: "run", label: "Corsa" },
          { value: "walk", label: "Cammino" },
          { value: "idle", label: "Attesa" },
        ]}
      />
      <div className={s.wrap} style={{ marginTop: 12 }}>
        <Button variant="secondary" inline onClick={() => { setDone(false); setStep((v) => (v + 1) % STEPS.length); }}>
          Passo successivo
        </Button>
        <Button variant="secondary" inline onClick={() => setDone((v) => !v)}>
          {done ? "Torna al caricamento" : "Mostra il finale"}
        </Button>
      </div>
      <div className={s.stageBox}>
        <Stage inline kicker="Piano su misura" steps={STEPS} step={step} progress={(step + 1) / (STEPS.length + 1)} rig={rig} done={done} title={["Il tuo", "piano", "è pronto"]} tag="Si parte." />
      </div>
    </>
  );
}

function SheetDemo() {
  const [open, setOpen] = useState<"basso" | "pieno" | null>(null);
  const [last, setLast] = useState<"basso" | "pieno">("basso");
  const show = (kind: "basso" | "pieno") => {
    setLast(kind);
    setOpen(kind);
  };
  return (
    <>
      <div className={s.wrap}>
        <Button variant="secondary" inline onClick={() => show("basso")}>
          Apri sheet
        </Button>
        <Button variant="secondary" inline onClick={() => show("pieno")}>
          Apri sheet a tutta altezza
        </Button>
      </div>
      <Sheet open={open !== null} onClose={() => setOpen(null)} title="Sheet di prova" full={last === "pieno"}>
        <p>Chiudi con la X, con Esc, toccando fuori o trascinando giù dalla maniglia.</p>
      </Sheet>
    </>
  );
}

export function AnimGallery() {
  const { theme, setPref } = useTheme();
  const lessMotion = usePassoStore((st) => st.prefs.menoMovimento);
  const setStorePref = usePassoStore((st) => st.setPref);
  const systemReduced = usePrefersReducedMotion();
  const [paused, setPaused] = useState(false);
  const [replay, setReplay] = useState(0);
  const [pct, setPct] = useState(35);
  const rootRef = useRef<HTMLDivElement>(null);

  // "Meno movimento" is a saved app setting: put it back when leaving the page.
  useEffect(() => {
    const before = usePassoStore.getState().prefs.menoMovimento;
    return () => usePassoStore.getState().setPref("menoMovimento", before);
  }, []);

  useEffect(() => {
    if (!paused) return;
    const nodes = rootRef.current?.querySelectorAll<HTMLElement>(".ui-anim-m, .ui-anim-gd i") ?? [];
    nodes.forEach((el) => {
      const ground = el.parentElement?.classList.contains("ui-anim-gd");
      el.style.setProperty("--fz", (ground ? el.style.transform : el.style.maskPosition) || (ground ? "none" : "0% 0"));
      el.dataset.frozen = "";
    });
    return () => nodes.forEach((el) => delete el.dataset.frozen);
  }, [paused]);

  return (
    <div ref={rootRef} className={`page ${s.root}`} data-paused={paused || undefined}>
      <h1 className="t-disp">Animazioni</h1>
      <p className={s.note}>Componenti reali dell’app con dati finti: per guardarli non serve il server.</p>

      <div className={s.controls}>
        <Segmented label="Tema" value={theme} onChange={setPref} options={THEMES.map((t) => ({ value: t, label: THEME_LABEL[t] }))} />
        <div className={s.line}>
          <Button variant="secondary" inline aria-pressed={paused} onClick={() => setPaused((v) => !v)}>
            {paused ? "Riprendi" : "Pausa"}
          </Button>
          <span className={s.line}>
            Meno movimento
            <Switch checked={lessMotion} onChange={(v) => setStorePref("menoMovimento", v)} label="Meno movimento" />
          </span>
        </div>
        <p className={s.note}>
          Pausa ferma runner, Fiato e disegni (non sheet e transizioni in corso). «Meno movimento» è l’impostazione dell’app: ferma i runner e semplifica i grafici. Per sheet, loader e disegni serve quella di macOS
          (Impostazioni di Sistema › Accessibilità › Movimento › Riduci movimento), ora {systemReduced ? "attiva" : "non attiva"}. La velocità non è regolabile: il player non la prevede.
        </p>
      </div>

      <section className={s.sec}>
        <h2 className="t-disp">Tipi di seduta</h2>
        <p className={s.note}>Le 12 figure usate per distinguere le sedute in Oggi.</p>
        <div className={s.grid}>
          {(Object.keys(SESSION_ANIMATIONS) as SessionAnimationKind[]).map((kind) => (
            <div key={kind} className={s.item}>
              <div className={s.figure}>
                <SessionAnim kind={kind} shadow={kind !== "fartlek"} label={SESSION_ANIMATIONS[kind].label} />
              </div>
              <b>{SESSION_ANIMATIONS[kind].label}</b>
              <span>{kind}</span>
            </div>
          ))}
        </div>
      </section>

      <section className={s.sec}>
        <h2 className="t-disp">Figure</h2>
        <p className={s.note}>I {RUNNERS.length} cicli, alla velocità reale.</p>
        <div className={s.grid}>
          {RUNNERS.map((r) => (
            <div key={r.kind} className={s.item}>
              <div className={s.figure}>
                <RunnerAnim kind={r.kind} shadow={r.kind !== "fartlek" && r.kind !== "meal"} label={r.name} />
              </div>
              <b>{r.name}</b>
              <span>
                {r.kind} · {ANIM[r.kind].n} fotogrammi · {ANIM[r.kind].d.toLocaleString("it-IT", { maximumFractionDigits: 2 })} s{ANIM[r.kind].pp ? " · avanti e indietro" : ""}
              </span>
              <span>{r.used}</span>
            </div>
          ))}
        </div>
      </section>

      <section className={s.sec}>
        <h2 className="t-disp">Fiato</h2>
        <p className={s.note}>La dissolvenza esiste solo nel check-in, fra Facile, Giusta, Dura e Troppo. Le 8 espressioni altrove cambiano di netto, come qui.</p>
        <div className={s.pair}>
          <CheckinDemo paused={paused} />
          <MoodDemo paused={paused} />
        </div>
      </section>

      <section className={s.sec}>
        <h2 className="t-disp">Loader</h2>
        <p className={s.note}>Lo Stage a tutto schermo, qui dentro un riquadro.</p>
        <StageDemo />
      </section>

      <section className={s.sec}>
        <h2 className="t-disp">Sheet</h2>
        <p className={s.note}>Entrata 400 ms, uscita 260 ms.</p>
        <SheetDemo />
      </section>

      <section className={s.sec}>
        <h2 className="t-disp">Anello della settimana</h2>
        <p className={s.note}>Si anima solo quando cambia il valore (600 ms).</p>
        <div className={s.rings}>
          <Ring pct={pct} sub="% km" label={`${pct}% dei km della settimana`} />
          <Ring pct={pct} size={48} stroke={5} label={`${pct}% del programma`} />
        </div>
        <div className={s.wrap}>
          {[0, 35, 70, 100].map((v) => (
            <Chip key={v} selected={pct === v} onClick={() => setPct(v)}>
              {v}%
            </Chip>
          ))}
        </div>
      </section>

      <section className={s.sec}>
        <h2 className="t-disp">Comparsa di grafici e disegni</h2>
        <p className={s.note}>Succede una volta all’apertura: «Rivedi» li rimonta.</p>
        <Button variant="secondary" inline onClick={() => { setPaused(false); setReplay((v) => v + 1); }}>
          Rivedi
        </Button>
        <div key={replay} className={s.pair} style={{ marginTop: 12 }}>
          <LineChart values={[42, 44, 43, 47, 49, 52, 51, 55]} format={(v) => `${v}`} xLabels={["8 sett. fa", "oggi"]} summary="Andamento di prova in crescita" />
          <KmBars values={[18, 24, 21, 30, 27, 34]} highlight={5} labels={["1", "2", "3", "4", "5", "6"]} summary="Chilometri di prova per settimana" />
          <IntensitySplit easy={0.76} mid={0.14} hard={0.1} />
          <ZoneBars zones={[{ label: "Z1", seconds: 900 }, { label: "Z2", seconds: 2100 }, { label: "Z3", seconds: 600 }, { label: "Z4", seconds: 300 }]} />
          <div><AdherenceGrid days={DAYS} /></div>
          <div className={s.center}><LineArt name="vuoto" size={180} reveal dot={[68, 18, 9]} /></div>
        </div>
      </section>

      <section className={s.sec}>
        <h2 className="t-disp">Non inclusi</h2>
        <p className={s.note}>
          Passaggio fra schermate e fra settimane, comparsa dei pallini nella festa di settimana e tira-per-aggiornare: vivono dentro schermate che vogliono navigazione o dati, servirebbe un refactor. Restano fuori anche
          le micro-risposte (pressione dei pulsanti, toast, scheletri).
        </p>
      </section>
    </div>
  );
}
