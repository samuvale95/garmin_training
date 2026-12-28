"use client";

import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Segmented, Switch } from "@/components/v2";
import { SessionAnim } from "@/components/v2/RunnerAnim";
import { SESSION_ANIMATIONS, type SessionAnimationKind } from "@/lib/sessionVisuals";
import { usePassoStore } from "@/lib/store";
import { THEMES, useTheme } from "@/lib/theme";
import { DiarioScreen, FestaScreen, PastoScreen } from "@/components/v2/oggi/Cibo";
import { ArrivalStage } from "@/components/v2/oggi/Pull";
import { TodayScreen } from "@/components/v2/oggi/TodayScreen";
import { TodaySheets } from "@/components/v2/oggi/TodaySheets";
import { sessionFigures, sessionPhases } from "@/components/v2/oggi/model";
import type { FoodRowVM, SessionVM, SheetId, TodayVM } from "@/components/v2/oggi/viewModel";
import { useScreenReady } from "@/lib/useScreenReady";
import type { CheckIn, FoodEntry, SessionVariantResponse, TrainingSession } from "@/lib/types";


const DATE = "2026-05-13";
const pace = (slow: number, fast: number) => ({ slower_sec_per_km: slow, faster_sec_per_km: fast });

const SOGLIA: TrainingSession = {
  id: "fx-soglia",
  date: DATE,
  sport: "running",
  title: "Soglia 3×2 km",
  description: "Le ripetute vanno corse in controllo, non a tutta.",
  steps: [
    { type: "warmup", duration_type: "time", duration_value: 15, target_pace: pace(345, 335) },
    { type: "interval", duration_type: "distance", duration_value: 2, target_pace: pace(285, 275) },
    { type: "recovery", duration_type: "time", duration_value: 2 },
    { type: "interval", duration_type: "distance", duration_value: 2, target_pace: pace(285, 275) },
    { type: "recovery", duration_type: "time", duration_value: 2 },
    { type: "interval", duration_type: "distance", duration_value: 2, target_pace: pace(285, 275) },
    { type: "cooldown", duration_type: "time", duration_value: 10, target_pace: pace(355, 345) },
  ],
};

const VARIANT: SessionVariantResponse = {
  source: "ai",
  reason: "Gambe pesanti: stessa struttura, ripetute a 4:50 e recuperi di 3′ per non affaticare la settimana.",
  warnings: [],
  session: {
    ...SOGLIA,
    title: "Soglia 3×2 km, morbida",
    steps: SOGLIA.steps.map((s) =>
      "reps" in s ? s : s.type === "interval" ? { ...s, target_pace: pace(295, 285) } : s.type === "recovery" ? { ...s, duration_value: 3 } : s,
    ),
  },
};

const f = sessionFigures(SOGLIA);
const SESSION: SessionVM = {
  title: f.title,
  kicker: "Oggi, corsa",
  minutes: f.minutes,
  km: f.km,
  pace: f.pace,
  repeats: f.repeats,
  phases: sessionPhases(SOGLIA),
  description: SOGLIA.description ?? null,
  running: true,
  href: "/session/fx-soglia",
  watch: { state: "ok", line: "Già sul tuo orologio", device: "Forerunner 965", lastCheck: "2 minuti fa" },
  editable: true,
  done: false,
};

const PACE = (() => {
  const out: number[] = [];
  const reps = [
    [15, 24.3],
    [26.3, 35.6],
    [37.6, 46.9],
  ];
  for (let m = 0; m <= 58; m++) {
    const inRep = reps.some(([a, b]) => m >= a && m <= b);
    out.push((inRep ? 277 : m < 15 || m > 46.9 ? 333 : 354) + ((m * 37) % 7) - 3);
  }
  return out;
})();

const FOOD: FoodRowVM[] = [
  { key: "pre", label: "7:00, colazione", sub: "Pane e miele, una banana", value: "40 g di carboidrati" },
  { key: "during", label: "Durante", sub: "Sotto i 75 minuti non serve altro", value: "Acqua" },
  { key: "post", label: "8:45, spuntino", sub: "Yogurt greco e frutta", value: "25 g di proteine" },
];

const BASE: TodayVM = {
  mode: "pre",
  dateKey: DATE,
  firstName: "Samuele",
  readiness: { score: 82, title: "Pronto per spingere", detail: "HRV 62 ms sopra la media, sonno 7 h 40′", low: false },
  proposal: null,
  session: SESSION,
  next: null,
  others: [],
  post: null,
  weekDone: null,
  rows: [
    { key: "missed", icon: "sync", label: "Ieri", value: "Salite saltate", sub: "Puoi spostarla in un altro giorno", href: "/week", track: "today.missed" },
    { key: "food", icon: "food", label: "Prima di correre", value: "40 g di carbo", sheet: "cibo", track: "today.food" },
    { key: "tomorrow", icon: "moon", label: "Domani", value: "Riposo", href: "/week", track: "today.tomorrow" },
  ],
  restText: "",
  stale: false,
  live: false,
  adaptation: null,
  checkinYesterday: false,
};

const POST_ROWS = [
  { key: "food", icon: "food" as const, label: "Entro un’ora", value: "25 g di proteine", sheet: "cibo" as const, track: "today.food" },
  { key: "tomorrow", icon: "moon" as const, label: "Domani", value: "Riposo", href: "/week", track: "today.tomorrow" },
];

const CHECKIN: CheckIn = { date: DATE, effort: "giusta", body: "bene", pain_area: null };

// Preview variants use the registered oggi_pre and oggi_post routes.
function vmFor(id: string, state: string | null): TodayVM {
  const postVariant = id === "oggi_post" ? state : null;
  switch (id) {
    case "oggi_pre":
      return state === "completed" ? { ...BASE, session: { ...SESSION, done: true } } : BASE;
    case "oggi_low":
      return {
        ...BASE,
        readiness: { score: 41, title: "Meglio andarci piano", detail: "Sonno 5 h 10′, HRV 12% sotto la tua media", low: true },
        proposal: { detail: "Stessa struttura, una ripetuta in meno.", label: "Adatta: una ripetuta in meno" },
      };
    case "oggi_post":
    case "checkin":
    case "checkin_dolore":
    case "oggi_fatto":
      return {
        ...BASE,
        mode: "post",
        post: {
          context: "Soglia 3×2 km, alle 7:40",
          verdict: "Centrata",
          verdictText: "Tre ripetute dentro la fascia, recuperi giusti.",
          ring: postVariant === "unplanned" || postVariant === "loading" ? null : 94,
          ringSub: "del piano",
          pace: { values: PACE, avg: "4:37", band: [285, 275], minutes: 58 },
          checkin: id === "oggi_fatto" ? CHECKIN : postVariant === "tired" ? { ...CHECKIN, body: "stanco", effort: "dura" } : null,
          href: "/session/fx-soglia",
          loading: postVariant === "loading",
        },
        weekDone: id === "oggi_fatto" ? { done: 5, planned: 5, minutes: 262 } : null,
        rows: POST_ROWS,
      };
    case "riposo":
      return {
        ...BASE,
        mode: "rest",
        dateKey: "2026-05-14",
        session: null,
        readiness: null,
        restText: "Ieri hai spinto: oggi le gambe si ricostruiscono.",
        rows: [
          { key: "tomorrow", icon: "bolt", label: "Domani", value: "Progressivo 50′", href: "/week", track: "today.tomorrow" },
          { key: "food", icon: "food", label: "Cibo", value: "Giorno leggero", sheet: "cibo", track: "today.food" },
        ],
      };
    default:
      return BASE;
  }
}

const SHEET_FOR: Partial<Record<string, SheetId>> = {
  fasi: "fasi",
  garmin_stato: "garmin_stato",
  sposta: "sposta",
  adatta: "adatta",
  quota_finita: "quota_finita",
  cibo: "cibo",
  checkin: "checkin",
  checkin_dolore: "checkin",
};

const DAYS = Array.from({ length: 7 }, (_, i) => {
  const d = 11 + i;
  return { key: `2026-05-${d}`, letter: ["L", "M", "M", "G", "V", "S", "D"][i], day: d, busy: d === 15 || d === 17, current: d === 13 };
});

const ENTRY: FoodEntry = {
  id: 1,
  date: DATE,
  logged_at: `${DATE}T12:40:00`,
  source: "text",
  description: "Pasta al pomodoro e un’insalata",
  kcal: 620,
  carb_g: 85,
  protein_g: 18,
  fat_g: 14,
  confidence: "medium",
  corrected: false,
  portion: 1,
  image_url: null,
};

const wait = <T,>(v: T) => new Promise<T>((r) => setTimeout(() => r(v), 300));

export function OggiFixture({ id }: { id: string }) {
  return (
    <Suspense>
      <Fixture id={id} />
    </Suspense>
  );
}

function Animazioni() {
  const { theme, setPref } = useTheme();
  const reduced = usePassoStore((s) => s.prefs.menoMovimento);
  const setPrefMotion = usePassoStore((s) => s.setPref);
  // Recognition test: ?blind=<seed> shuffles and drops the labels, ?size=68 is the Oggi card.
  const params = useSearchParams();
  const seed = Number(params.get("blind") ?? 0);
  const card = params.get("size") === "68";
  const kinds = Object.keys(SESSION_ANIMATIONS) as SessionAnimationKind[];
  if (seed) {
    const mix = (i: number) => Math.abs(Math.sin(seed * 97 + i * 131)) % 1;
    const order = kinds.map((kind, i) => [mix(i), kind] as const).sort((a, b) => a[0] - b[0]);
    return (
      <div className="page" style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 8, color: "var(--ink)" }}>
        {order.map(([, kind], i) => (
          <figure key={kind} data-answer={kind} style={{ margin: 0, padding: 4, textAlign: "center", border: "1px solid var(--border)" }}>
            <SessionAnim kind={kind} compact={card} width={card ? (kind === "nuoto" ? 108 : kind === "forza" ? 86 : 68) : "100%"} ground={false} style={{ marginInline: "auto" }} />
            <figcaption>{i + 1}</figcaption>
          </figure>
        ))}
      </div>
    );
  }
  return (
    <div className="page">
      <h1 className="t-disp">Animazioni delle sedute</h1>
      <Segmented label="Tema" value={theme} onChange={setPref} options={THEMES.map((value) => ({
        value,
        label: value[0].toUpperCase() + value.slice(1),
      }))} />
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBlock: 16 }}>
        <span>Meno movimento</span>
        <Switch label="Meno movimento" checked={reduced} onChange={(value) => setPrefMotion("menoMovimento", value)} />
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 12 }}>
        {kinds.map((kind) => (
          <figure key={kind} style={{ margin: 0, padding: 12, textAlign: "center", border: "1px solid var(--border)", borderRadius: "var(--r-card)" }}>
            <SessionAnim kind={kind} width="min(88px, 75%)" ground={false} style={{ marginInline: "auto" }} />
            <figcaption>{SESSION_ANIMATIONS[kind].label}</figcaption>
          </figure>
        ))}
      </div>
    </div>
  );
}

function Fixture({ id }: { id: string }) {
  const params = useSearchParams();
  const state = params.get("state");
  useScreenReady(true);
  const [sheet, setSheet] = useState<SheetId | null>(SHEET_FOR[id] ?? null);

  if (id === "animazioni") return <Animazioni />;
  if (id === "sync") return <ArrivalStage step={2} done={false} kicker="Corsa di stamattina" onClose={() => undefined} />;
  if (id === "festa") return <FestaScreen vm={{ streak: 6, done: 5, planned: 5, minutes: 262, days: [true, false, true, true, false, true, true] }} />;
  if (id === "pasto")
    return (
      <PastoScreen
        meals={[
          { value: "colazione", label: "Colazione" },
          { value: "pranzo", label: "Pranzo" },
          { value: "spuntino", label: "Spuntino" },
          { value: "cena", label: "Cena" },
        ]}
        initialMeal="pranzo"
        initialEntry={ENTRY}
        actions={{ describe: () => wait(ENTRY), photo: () => wait(ENTRY), save: () => wait(undefined), discard: () => wait(undefined) }}
        onSaved={() => undefined}
      />
    );
  if (id === "diario")
    return (
      <DiarioScreen
        vm={{
          dateLabel: "Mercoledì 13",
          carb: { logged: 147, target: [300, 360] },
          protein: { logged: 82, target: [110, 130] },
          rows: [
            { key: "c", label: "Colazione", sub: "07:00 · Pane, miele e una banana", value: "62 g carbo" },
            { key: "p", label: "Pranzo", sub: "12:40 · Pasta al pomodoro e un’insalata", value: "85 g carbo" },
            { key: "s", label: "Spuntino", sub: "Da segnare", value: "—", href: "/today/cibo?meal=spuntino" },
          ],
          history: { values: [310, 352, 280, 371, 340, 362, 318, 349, 366, 296, 336, 354, 371, 147], labels: ["14 gg", "oggi"] },
          loading: false,
          error: false,
        }}
      />
    );

  // Preview switches: ?state=loading, ?units=mi, ?anim=nuoto.
  const units = params.get("units") === "mi" ? "mi" : "km";
  const anim = params.get("anim") as SessionAnimationKind | null;
  const base = vmFor(id, state);
  const sport = anim === "nuoto" ? "swimming" : "running";
  const figures = sessionFigures(SOGLIA, units);
  const vm: TodayVM =
    state === "loading"
      ? { ...base, mode: "loading", loadingShape: id === "riposo" ? "rest" : "pre" }
      : {
          ...base,
          units,
          session: base.session && {
            ...base.session,
            units,
            sport,
            pace: figures.pace,
            phases: sessionPhases(SOGLIA, units),
            ...(anim ? { animation: anim } : {}),
          },
        };
  const trained = vm.mode === "post";
  return (
    <>
      <TodayScreen vm={vm} avatarInitials="S" actions={{ openSheet: setSheet, applyProposal: () => undefined, keepSession: () => undefined, answerAdaptation: () => undefined, addManual: () => undefined }} />
      <TodaySheets
        sheet={sheet}
        setSheet={setSheet}
        session={vm.session}
        move={{
          data: {
            title: SESSION.title,
            phases: SESSION.phases,
            days: DAYS,
            editable: true,
            credits: { left: id === "quota_finita" ? 0 : 2, limit: 3, reset: "fino a lunedì", unlimited: false },
          },
          actions: {
            checkMove: () => wait({ warnings: [], adapted: null }),
            move: () => wait(true),
            skip: () => undefined,
            generate: () => wait(VARIANT),
            applyVariant: () => wait(true),
          },
        }}
        checkin={{
          date: DATE,
          dayLabel: "oggi",
          trained,
          existing: id === "checkin_dolore" ? { date: DATE, effort: "dura", body: "dolore", pain_area: "polpaccio" } : null,
          onSave: () => wait(undefined),
        }}
        food={{ advice: "Giorno di qualità: carboidrati alti, circa 6 g per kg.", rows: FOOD, loading: false, error: false }}
        initial={id === "sposta" ? { pick: "2026-05-14" } : id === "adatta" ? { preset: "heavy_legs", proposal: VARIANT } : undefined}
      />
    </>
  );
}
