/** Made-up data for every state of Oggi. The view models go through the same pure
 * functions as the app (figures, phases, week), so a fixture cannot drift from it. */

import { sessionFigures, sessionPhases } from "@/components/v2/oggi/model";
import { SPORT_WORD } from "@/components/v2/oggi/screen";
import type { FoodRowVM, RowVM, SessionVM, TodayVM } from "@/components/v2/oggi/viewModel";
import { buildWeek } from "@/components/v2/oggi/week";
import type { DisplayUnits } from "@/lib/settings";
import { shiftDateKey } from "@/lib/sessionVisuals";
import type { CheckIn, SessionVariantResponse, StoredActivity, TrainingSession } from "@/lib/types";

export const DATE = "2026-05-13";
const MONDAY = "2026-05-11";
const pace = (slow: number, fast: number) => ({ slower_sec_per_km: slow, faster_sec_per_km: fast });

export const SOGLIA: TrainingSession = {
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

export const VARIANT: SessionVariantResponse = {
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

const plain = (date: string, title: string, minutes: number, sport: TrainingSession["sport"] = "running"): TrainingSession => ({
  id: `fx-${date}`,
  date,
  sport,
  title,
  steps: [{ type: "interval", duration_type: "time", duration_value: minutes }],
});

const WEEK_PLAN = [
  plain("2026-05-11", "Fondo facile", 40),
  plain("2026-05-12", "Salite 10×1′", 45),
  SOGLIA,
  plain("2026-05-15", "Progressivo", 50),
  plain("2026-05-17", "Lungo 18 km", 105),
];

const activity = (day: string, id: number, title: string, minutes: number, more: Partial<StoredActivity> = {}): StoredActivity => ({
  activity_id: id,
  day,
  title,
  sport: "running",
  family: "run",
  label: "Corsa",
  start_time: `${day}T07:40:00`,
  minutes,
  distance_km: 7,
  kcal: 420,
  source: "garmin",
  ...more,
});

const MONDAY_RUN = activity("2026-05-11", 1, "Fondo facile", 41, { plan_session_id: "fx-2026-05-11" });
const TODAY_RUN = activity(DATE, 2, "Soglia 3×2 km", 58, { plan_session_id: "fx-soglia" });

export const PACE = (() => {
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

export const FOOD: FoodRowVM[] = [
  { key: "pre", label: "7:00, colazione", sub: "Pane e miele, una banana", value: "40 g di carboidrati" },
  { key: "during", label: "Durante", sub: "Sotto i 75 minuti non serve altro", value: "Acqua" },
  { key: "post", label: "8:45, spuntino", sub: "Yogurt greco e frutta", value: "25 g di proteine" },
];

export function sessionVM(session: TrainingSession, units: DisplayUnits = "km", more: Partial<SessionVM> = {}): SessionVM {
  const f = sessionFigures(session, units);
  return {
    title: f.title,
    kicker: `Oggi, ${SPORT_WORD[session.sport] ?? "seduta"}`,
    minutes: f.minutes,
    km: f.km,
    pace: f.pace,
    repeats: f.repeats,
    sport: session.sport,
    units,
    phases: sessionPhases(session, units),
    description: session.warning ? null : (session.description ?? null),
    warning: session.warning ?? null,
    running: session.sport === "running",
    href: `/session/${session.id}`,
    watch: { state: "ok", line: "Già sul tuo orologio", device: "Forerunner 965", lastCheck: "2 minuti fa" },
    editable: true,
    done: false,
    ...more,
  };
}

const missed: RowVM = { key: "missed", icon: "sync", label: "Ieri", value: "Salite 10×1′ saltata", sub: "Puoi spostarla in un altro giorno", href: "/week?date=2026-05-12", track: "today.missed" };
const preFood: RowVM = { key: "food", icon: "food", label: "Prima di correre", value: "40 g di carboidrati", sheet: "cibo", track: "today.food" };
const postFood: RowVM = { key: "food", icon: "food", label: "Entro un’ora", value: "25 g di proteine", sheet: "cibo", track: "today.food" };
const tomorrowRest: RowVM = { key: "tomorrow", icon: "moon", label: "Domani", value: "Riposo", href: "/week?date=2026-05-14", track: "today.tomorrow" };

interface Scene {
  date?: string;
  sessions?: TrainingSession[];
  activities?: StoredActivity[];
  hasPlan?: boolean;
}

/** The strip of a scene, built as the app builds it. */
function week({ date = DATE, sessions = WEEK_PLAN, activities = [MONDAY_RUN], hasPlan = true }: Scene = {}) {
  const today = sessions.filter((s) => s.date === date);
  return buildWeek({
    mondayKey: MONDAY,
    todayKey: date,
    sessions,
    hasPlan,
    activities,
    todayDone: today.map((s) => activities.some((a) => a.plan_session_id === s.id)),
    canMiss: () => true,
    todayHref: today[0] ? `/session/${today[0].id}` : null,
  });
}

const withToday = (session: TrainingSession) => WEEK_PLAN.map((s) => (s.date === DATE ? session : s));

const base = (units: DisplayUnits): TodayVM => ({
  mode: "pre",
  units,
  dateKey: DATE,
  firstName: "Samuele",
  readiness: { score: 82, title: "Pronto per spingere", detail: "HRV 62 ms sopra la media, sonno 7 h 40′", low: false },
  proposal: null,
  session: sessionVM(SOGLIA, units),
  week: week(),
  next: null,
  others: [],
  post: null,
  weekDone: null,
  rows: [missed, preFood, tomorrowRest],
  restText: "",
  stale: false,
  live: false,
  adaptation: null,
  checkinYesterday: false,
});

const CHECKIN: CheckIn = { date: DATE, effort: "giusta", body: "bene", pain_area: null };

const STRENGTH: TrainingSession = {
  id: "fx-forza",
  date: DATE,
  sport: "strength_training",
  title: "Forza gambe e core",
  description: "Carichi moderati, movimento pulito.",
  steps: [
    { type: "warmup", duration_type: "time", duration_value: 8 },
    { reps: 3, steps: [{ type: "interval", duration_type: "reps", duration_value: 12, note: "Squat" }, { type: "rest", duration_type: "time", duration_value: 1.5 }] },
    { type: "cooldown", duration_type: "time", duration_value: 5 },
  ],
};

const SWIM: TrainingSession = {
  id: "fx-nuoto",
  date: DATE,
  sport: "swimming",
  title: "Tecnica 6×100 m",
  description: "Bracciata lunga.",
  steps: [
    { type: "warmup", duration_type: "distance", duration_value: 0.3 },
    { reps: 6, steps: [{ type: "interval", duration_type: "distance", duration_value: 0.1, target_pace: pace(1150, 1100) }, { type: "rest", duration_type: "time", duration_value: 0.5 }] },
    { type: "cooldown", duration_type: "distance", duration_value: 0.2 },
  ],
};

const BIKE: TrainingSession = {
  id: "fx-bici",
  date: DATE,
  sport: "cycling",
  title: "Pedalata collinare",
  steps: [
    { type: "warmup", duration_type: "time", duration_value: 15 },
    { type: "interval", duration_type: "time", duration_value: 60 },
    { type: "cooldown", duration_type: "time", duration_value: 10 },
  ],
};

const ONE: TrainingSession = { ...plain(DATE, "Fondo facile", 45), id: "fx-uno", description: "Passo da conversazione, senza guardare l’orologio." };

const UNREADABLE: TrainingSession = {
  id: "fx-rotta",
  date: DATE,
  sport: "running",
  title: "Ripetute in salita con recupero in discesa",
  warning: "Le fasi di questa seduta non si leggono: aprila per riscriverle o eliminarla. Non la invio all’orologio.",
  steps: [],
};

const postOf = (state: string | null, id: string): TodayVM["post"] => ({
  context: "Soglia 3×2 km, alle 7:40",
  verdict: "Centrata",
  verdictText: "Tre ripetute dentro la fascia, recuperi giusti.",
  ring: state === "unplanned" || state === "loading" ? null : 94,
  ringSub: "del piano",
  pace: state === "loading" ? null : { values: PACE, avg: "4:37", band: [285, 275], minutes: 58 },
  checkin: id === "oggi_fatto" ? CHECKIN : state === "tired" ? { ...CHECKIN, body: "stanco", effort: "dura" } : null,
  href: "/session/fx-soglia",
  loading: state === "loading",
  sport: "running",
});

// Preview variants use the registered routes plus ?state=.
export function vmFor(id: string, state: string | null, units: DisplayUnits = "km"): TodayVM {
  const vm = base(units);
  const only = (session: TrainingSession, more: Partial<SessionVM> = {}): TodayVM => ({
    ...vm,
    session: sessionVM(session, units, more),
    week: week({ sessions: withToday(session) }),
    rows: [{ ...preFood, label: session.sport === "running" ? "Prima di correre" : "Prima della seduta" }, tomorrowRest],
  });
  switch (id) {
    case "oggi_pre":
      return state === "completed" ? { ...vm, session: sessionVM(SOGLIA, units, { done: true }), week: week({ activities: [MONDAY_RUN, TODAY_RUN] }) } : vm;
    case "oggi_low":
      return {
        ...vm,
        readiness: { score: 41, title: "Meglio andarci piano", detail: "Sonno 5 h 10′, HRV 12% sotto la tua media", low: true },
        proposal: { detail: "Stessa struttura, una ripetuta in meno.", label: "Adatta: una ripetuta in meno" },
      };
    case "oggi_post":
    case "checkin":
    case "checkin_dolore":
    case "oggi_fatto":
      return {
        ...vm,
        mode: "post",
        session: sessionVM(SOGLIA, units, { done: true }),
        week: week({ activities: [MONDAY_RUN, TODAY_RUN] }),
        post: postOf(state, id),
        weekDone: id === "oggi_fatto" ? { done: 5, planned: 5, minutes: 262 } : null,
        rows: [postFood, tomorrowRest],
      };
    case "riposo":
      return {
        ...vm,
        mode: "rest",
        dateKey: "2026-05-14",
        session: null,
        readiness: null,
        week: week({ date: "2026-05-14", activities: [MONDAY_RUN, TODAY_RUN] }),
        restText: "Ieri hai spinto: oggi le gambe si ricostruiscono.",
        rows: [
          { key: "tomorrow", icon: "bolt", label: "Domani", value: "Progressivo", href: "/week?date=2026-05-15", track: "today.tomorrow" },
          { key: "food", icon: "food", label: "Cibo", value: "Giorno leggero", sheet: "cibo", track: "today.food" },
        ],
      };
    case "vuoto":
      return { ...vm, mode: "empty", session: null, readiness: null, week: null, rows: [] };
    case "pausa":
      return {
        ...vm,
        mode: "rest",
        programsPaused: true,
        session: null,
        readiness: null,
        week: week({ sessions: [], hasPlan: false }),
        restText: "",
        rows: [{ key: "food", icon: "food", label: "Cibo", value: "Giorno leggero", sheet: "cibo", track: "today.food" }],
      };
    case "orologio_vecchio":
      return { ...vm, stale: true };
    case "calendario_garmin": {
      const live = sessionVM({ ...SOGLIA, steps: [], description: null }, units, {
        href: "/week",
        editable: false,
        watch: { state: "ok", line: "Già sul tuo orologio, dal calendario Garmin", device: "Forerunner 965", lastCheck: "adesso" },
      });
      return { ...vm, live: true, session: live, week: week({ hasPlan: false }), rows: [preFood, tomorrowRest] };
    }
    case "proposta_piano":
      return {
        ...vm,
        adaptation: {
          id: "fx-a",
          busy: false,
          lines: ["Venerdì: Fondo facile invece di Progressivo. Due notti corte di fila.", "Domenica: Lungo 14 km invece di Lungo 18 km. La settimana è partita storta."],
        },
      };
    case "nuove_settimane":
      return {
        ...vm,
        adaptation: {
          id: "fx-r",
          busy: false,
          lines: ["Ho preparato le prossime settimane del programma.", "Lun 18 mag: Fondo facile", "Mer 20 mag: Soglia 4×2 km", "Dom 24 mag: Lungo 20 km"],
        },
        planNotice: "Il calendario finisce tra 4 giorni: le nuove settimane aspettano la tua conferma.",
      };
    case "anche_oggi": {
      const second = { ...STRENGTH, id: "fx-seconda", title: "Forza gambe e core" };
      return {
        ...vm,
        week: week({ sessions: [...WEEK_PLAN, second], activities: [MONDAY_RUN, activity(DATE, 5, "Camminata", 30, { family: "walk", label: "Camminata", sport: "walking" })] }),
        others: [
          { key: "other-0", glyph: "forza", label: "Forza gambe e core", sub: "Forza · 35 min", href: "/session/fx-seconda", track: "today.day-session" },
          { key: "act-5", icon: "check", label: "Camminata", sub: "Camminata · 30 min", value: "Fatta", track: "today.offplan" },
          { key: "act-6", icon: "check", label: "Calcetto con gli amici del giovedì sera", sub: "Calcio · 1 h", value: "Fatta", href: "/attivita/manuale/2026-05-13/6", track: "today.offplan" },
        ],
      };
    }
    case "illeggibile":
      return only(UNREADABLE, { watch: null });
    case "seduta_fatta":
      return {
        ...vm,
        session: sessionVM(SOGLIA, units, { done: true }),
        week: week({ activities: [MONDAY_RUN, TODAY_RUN] }),
        moment: { id: "done:fx-soglia", text: "Soglia 3×2 km · registrati 9,8 km in 58 min" },
        rows: [preFood, tomorrowRest],
      };
    case "forza":
      return only(STRENGTH);
    case "nuoto":
      return only(SWIM, { watch: { state: "pending", line: "In invio all’orologio", device: "Forerunner 965", lastCheck: "adesso" } });
    case "bici":
      return only(BIKE, { watch: { state: "unknown", line: "Non ancora inviata all’orologio", device: null, lastCheck: null } });
    case "una_fase":
      return only(ONE);
    case "non_inviata":
      return { ...vm, session: sessionVM(SOGLIA, units, { watch: { state: "failed", line: "Non è arrivata all’orologio", device: "Forerunner 965", lastCheck: "1 ora fa" } }) };
    case "post_forza":
      return {
        ...vm,
        mode: "post",
        session: sessionVM(STRENGTH, units, { done: true }),
        week: week({ sessions: withToday(STRENGTH), activities: [MONDAY_RUN, activity(DATE, 7, "Forza", 34, { family: "strength", label: "Forza", plan_session_id: "fx-forza" })] }),
        post: { context: "Forza gambe e core, alle 18:10", verdict: "Fatta", verdictText: "34 min.", ring: 97, ringSub: "del piano", pace: null, checkin: null, href: "/session/fx-forza", loading: false, sport: "strength_training" },
        rows: [postFood, tomorrowRest],
      };
    case "post_senza_piano":
      return {
        ...vm,
        mode: "post",
        session: sessionVM(SOGLIA, units, { done: true }),
        week: week({ activities: [MONDAY_RUN, TODAY_RUN] }),
        post: { context: "Soglia 3×2 km", verdict: "Da controllare", verdictText: "9,8 km, 58 min.", ring: null, ringSub: "del piano", pace: null, checkin: null, href: "/session/fx-soglia", loading: false, sport: "running" },
        rows: [postFood, tomorrowRest],
      };
    case "ieri":
      return { ...vm, checkinYesterday: true, rows: [{ key: "arrive", icon: "sync", label: "Hai già corso?", value: "Scarica la corsa", onClick: () => undefined, track: "today.arrival" }, ...vm.rows] };
    default:
      return vm;
  }
}

export const DAYS = Array.from({ length: 7 }, (_, i) => {
  const key = shiftDateKey(MONDAY, i);
  return { key, letter: ["L", "M", "M", "G", "V", "S", "D"][i], day: 11 + i, busy: i === 4 || i === 6, current: key === DATE };
});
