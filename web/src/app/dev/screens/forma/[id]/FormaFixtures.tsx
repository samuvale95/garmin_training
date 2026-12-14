"use client";

/* DEV ONLY: W1-F screens rendered with fixture payloads shaped like the real endpoint
 * answers, passed through the same derive/map functions the containers use. Used for
 * screenshots; never reachable in production (page.tsx calls notFound()). */

import { CorsaView } from "@/components/v2/forma/CorsaView";
import { CorseView } from "@/components/v2/forma/CorseView";
import { CoachView, GaraView, PatternView, ProntezzaView, StravaCmpView } from "@/components/v2/forma/DetailViews";
import { FormaView } from "@/components/v2/forma/FormaView";
import type { FormaDetailData } from "@/components/v2/forma/FormaDetail";
import { coachData, corsaData, garaData, patternData, prontezzaData, stravaCmpData } from "@/components/v2/forma/containers";
import { adherenceDays, formaCurve, runItems, weeklyAdherence, weeklyKm } from "@/components/v2/forma/derive";
import { empty, loading, ready, type Section } from "@/components/v2/forma/section";
import { isoWeekNumber, shiftDateKey } from "@/lib/sessionVisuals";
import { useScreenReady } from "@/lib/useScreenReady";
import type {
  BodySnapshot,
  CoachPlan,
  FitnessFatigueData,
  FitnessFatiguePoint,
  PersonalCorrelationsData,
  RacePredictionData,
  RaceGoal,
  StoredActivity,
  StravaActivityMatch,
  TrainingSession,
  WorkoutAnalysis,
} from "@/lib/types";

const TODAY = "2026-05-13";

function rnd(seed: number) {
  return () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
}

function fitness(): FitnessFatigueData {
  const r = rnd(11);
  let ctl = 38;
  let atl = 42;
  const status = { key: "ottimale", label: "Costruzione Ottimale", caption: "", color: "" };
  const pts: FitnessFatiguePoint[] = [];
  for (let i = 0; i < 52; i++) {
    const load = i < 42 ? r() * 60 + (i % 7 === 6 ? 95 : 22) : 48;
    ctl += (load - ctl) / 42;
    atl += (load * (i > 34 && i < 42 ? 0.7 : 1) - atl) / 7;
    pts.push({ date: shiftDateKey(TODAY, i - 41), ctl: +ctl.toFixed(1), atl: +atl.toFixed(1), tsb: +(ctl - atl).toFixed(1), load, status, is_projection: i > 41 });
  }
  return { current: pts[41], history: pts.slice(0, 42), projection: pts.slice(42), race_assessment: null };
}

const S = (date: string, title: string): TrainingSession => ({ date, sport: "running", title, steps: [] });

const sessions: TrainingSession[] = (() => {
  const out: TrainingSession[] = [];
  const titles = ["Lento 45′", "Soglia 3×2 km", "Salite 8×1′", "Progressivo 50′", "Lungo 14 km"];
  const pattern = [0, 1, -1, 2, -1, 3, 4];
  for (let d = -27; d <= 4; d++) {
    const day = shiftDateKey(TODAY, d);
    const dow = (new Date(`${day}T12:00:00`).getDay() + 6) % 7;
    const t = pattern[dow];
    if (t >= 0) out.push(S(day, titles[t]));
  }
  return out;
})();

const activities: StoredActivity[] = (() => {
  const out: StoredActivity[] = [];
  const r = rnd(4);
  let id = 9000;
  for (let d = -55; d <= 0; d++) {
    const day = shiftDateKey(TODAY, d);
    const dow = (new Date(`${day}T12:00:00`).getDay() + 6) % 7;
    if (dow === 2 || dow === 4) continue;
    if (d > -28 && (d === -9 || d === -16)) continue; // two skipped sessions
    const long = dow === 6;
    const distance = long ? 14 + r() * 3 : 6 + r() * 5;
    out.push({ activity_id: id++, day, title: long ? "Lungo" : "Corsa", sport: "running", family: "run", label: "Corsa", start_time: `${day}T07:40:00`, minutes: Math.round(distance * 5.6), distance_km: +distance.toFixed(1), kcal: 600, source: "garmin" });
  }
  out.push({ activity_id: 8999, day: shiftDateKey(TODAY, -4), title: "Corsa libera", sport: "running", family: "run", label: "Corsa", start_time: null, minutes: 29, distance_km: 5.1, kcal: 300, source: "garmin" });
  return out;
})();

const body: BodySnapshot = {
  date: TODAY,
  has_overnight_data: true,
  readiness_score: 82,
  readiness_message: null,
  readiness_level: "HIGH",
  readiness_factors: [
    { key: "sleep", label: "Sonno", percent: 88, verdict: "Buono" },
    { key: "hrv", label: "HRV", percent: 92, verdict: "Equilibrato" },
    { key: "recovery", label: "Tempo di recupero", percent: 70, verdict: "Adeguato" },
  ],
  sleep: { deep_minutes: 92, light_minutes: 260, rem_minutes: 108, awake_minutes: 12, total_minutes: 460, score: 84, score_label: "Buono" },
  hrv_last_night_ms: 62,
  hrv_seven_day: [55, 58, 54, 57, 60, 59, 62].map((v, i) => ({ date: shiftDateKey(TODAY, i - 6), value_ms: v })),
  resting_heart_rate: 46,
  resting_heart_rate_delta: -1,
  battery_percent: 78,
  stress_level: 22,
  hrv_norm: { mean: 57.4, sd: 4, normal_min: 52, normal_max: 63, sample_count: 40, has_personal_norm: true },
};

const goal: RaceGoal = { race_date: "2026-06-28", distance_km: 21.0975, name: "Mezza di Milano", target_time_seconds: 5880 };

const prediction: RacePredictionData = {
  status: "valutato",
  predicted_time_seconds: 6080,
  predicted_time_formatted: "1:41:20",
  target_time_seconds: 5880,
  target_time_formatted: "1:38:00",
  gap_seconds: 200,
  gap_formatted: "3:20",
  band: "ambizioso",
  band_label: "Ambizioso",
  band_lowered: false,
  softened: false,
  weeks_left: 6,
  phase: "costruzione",
  headline: "",
  summary: "",
  adherence: { sessions_planned: 17, sessions_done: 15, km_done: 180 },
  risk: { level: "basso", signals: [] },
  factors: [
    { key: "long", label: "Lungo più lungo", detail: "Il più lungo fatto è 16 km: per la mezza ne servono 18.", severity: "attenzione" },
    { key: "quality", label: "Sedute di qualità", detail: "Una soglia a settimana nelle ultime 4.", severity: "ok" },
    { key: "vo2", label: "VO₂max", detail: "L’orologio non l’ha ancora stimato.", severity: "sconosciuto" },
  ],
};

const coachPlan: CoachPlan = {
  zones: { threshold_hr: 172, aerobic_hr: 148, source: "garmin", describe: "Soglia 172 bpm, aerobica 148 bpm." },
  block: {
    sessions: 142,
    from_date: "2025-05-13",
    to_date: TODAY,
    zones: { easy_seconds: 0, grey_seconds: 0, hard_seconds: 0 },
    easy_share: 0.7,
    grey_share: 0.22,
    hard_share: 0.08,
    easy_planned: 90,
    easy_honoured: 70,
    findings: [{ key: "grey", headline: "Corri troppo forte i lenti.", measured: "Il 22% dei facili è in zona 3.", evidence: "misurato", standard: null, action: "Rallentarli ti dà più gambe per le ripetute.", severity: "attenzione" }],
  },
  profile: null,
  prescriptions: [
    { key: "easy", title: "Lenti sotto 145 bpm", rationale: "", expected: "Più gambe per le ripetute.", evidence: "misurato", heart_rate_cap: 145, priority: 1, session: S(TODAY, "Lento") },
    { key: "strides", title: "Allunghi dopo il lento", rationale: "", expected: "6 × 20″ in scioltezza.", evidence: "ricerca", heart_rate_cap: null, priority: 2, session: S(TODAY, "Allunghi") },
  ],
  sensitivity: [],
};

const correlations: PersonalCorrelationsData = {
  status: "solido",
  status_label: "",
  status_color: "",
  headline: "",
  summary: "",
  total_paired_runs: 18,
  insights: [
    { metric_x: "sonno", metric_y: "efficienza_ef", title: "", headline: "", finding: "Dopo una notte da almeno 7 ore corri a 5:45/km con più economia che dopo notti corte (5:58/km).", action: "Proteggi almeno 7 ore di sonno prima delle sedute chiave.", sample_size: 18, significance: "moderata", good_band_label: "≥ 7 h di sonno", good_band_avg: "5:45/km", bad_band_label: "< 6,8 h di sonno", bad_band_avg: "5:58/km", delta_pct: 4 },
    { metric_x: "rhr", metric_y: "battiti_corsa", title: "", headline: "", finding: "Quando il battito a riposo supera 48, corri allo stesso passo con 6 battiti in più.", action: "Un aumento che dura indica fatica da smaltire.", sample_size: 14, significance: "moderata", good_band_label: "Riposo ≤ 48 bpm", good_band_avg: "148 bpm", bad_band_label: "Riposo > 48 bpm", bad_band_avg: "154 bpm", delta_pct: 6 },
  ],
  paired_runs: [
    { date: "2026-05-04", title: "Lento", sleep_hours: 5.67, pace_formatted: "5:59", ef: 1.1 },
    { date: "2026-04-22", title: "Lento", sleep_hours: 5.33, pace_formatted: "6:01", ef: 1.1 },
  ],
};

const analysis: WorkoutAnalysis = {
  activity_id: 9001,
  date: TODAY,
  title: "Soglia 3×2 km",
  sport: "running",
  duration_min: 58.07,
  distance_km: 10.82,
  avg_pace_formatted: "5:22/km",
  avg_hr: 158,
  verdict_status: "ottimo",
  headline: "Ripetute regolari, recuperi giusti.",
  summary_deterministic: "Le tre ripetute stanno entro 2″/km l’una dall’altra e il battito risale senza strappi.",
  coach_narrative: null,
  breakpoints: [],
  findings: [],
  segments: [
    [5.9, 128], [5.6, 141], [5.5, 150], [4.7, 168], [4.6, 173], [5.7, 152], [4.6, 172], [4.62, 175], [5.8, 150], [5.9, 146], [6.0, 144],
  ].map(([pace, hr], i) => ({ label: `Km ${i}–${i + 1}`, start_km: i, end_km: i + 1, duration_min: pace, avg_pace_formatted: "", avg_pace_sec: pace * 60, avg_hr: hr, avg_cadence: null, avg_stride_m: null, elevation_gain_m: 0 })),
  mechanics_summary: {},
  vigilia_context: {},
  laps: null,
  repeats: [
    { n: 1, distance_m: 2000, duration_s: 548, avg_pace_sec: 274, avg_pace_formatted: "4:34/km", avg_hr: 165, recovery_s: 120, recovery_distance_m: 250 },
    { n: 2, distance_m: 2000, duration_s: 544, avg_pace_sec: 272, avg_pace_formatted: "4:32/km", avg_hr: 171, recovery_s: 120, recovery_distance_m: 240 },
    { n: 3, distance_m: 2000, duration_s: 541, avg_pace_sec: 270, avg_pace_formatted: "4:30/km", avg_hr: 175, recovery_s: null, recovery_distance_m: null },
  ],
  hr_time_in_zones: [
    { zone: 1, seconds: 300, low_bpm: 95, high_bpm: 113 },
    { zone: 2, seconds: 960, low_bpm: 114, high_bpm: 132 },
    { zone: 3, seconds: 520, low_bpm: 133, high_bpm: 151 },
    { zone: 4, seconds: 1250, low_bpm: 152, high_bpm: 170 },
    { zone: 5, seconds: 454, low_bpm: 171, high_bpm: null },
  ],
};

const match: StravaActivityMatch = { matched: true, activity_id: 1, distance_km: 10.79, duration_min: 58.07, gear_name: "Pegasus 41" };

function detail(): FormaDetailData {
  return {
    hrv: ready({ values: body.hrv_seven_day.map((p) => p.value_ms!), last: 62 }),
    sleepMinutes: ready(460),
    restingHr: ready(46),
    acwr: ready(1.08),
    efChange: ready(3),
  };
}

function weekLabels(mondays: string[]) {
  return mondays.map((m) => `S${isoWeekNumber(new Date(`${m}T12:00:00`))}`);
}

export function FormaFixtures({ id, state }: { id: string; state: string | null }) {
  useScreenReady(true);
  const st = <T,>(data: T): Section<T> => (state === "loading" ? loading : state === "empty" ? empty("Nessun dato in questo stato di prova.") : state === "error" ? { status: "error", retry: () => {} } : ready(data));
  const items = runItems(activities, sessions);
  switch (id) {
    case "forma":
    case "forma_det": {
      const a = adherenceDays(sessions, activities, 4, TODAY);
      return (
        <FormaView
          initialSheet={id === "forma_det"}
          avatar={<span className="ui-av" aria-hidden="true"><span>S</span></span>}
          curve={st(formaCurve(fitness())!)}
          adherence={st(a)}
          intensity={st({ easy: 0.78, mid: 0.14, hard: 0.08 })}
          race={st({ name: "Mezza di Milano", whenLabel: "tra 6 settimane", gapSeconds: 200, nowLabel: "Ora 1:41:20", targetLabel: "Obiettivo 1:38:00", note: "Obiettivo 1:38:00. Mancano 9″/km in 6 settimane: è ambizioso." })}
          coach={st({ headline: "Corri troppo forte i lenti", sub: "Da 142 corse" })}
          patterns={st([
            { metric: "sonno", label: "≥ 7 h di sonno", value: "+4% efficienza", tone: "ok" as const, icon: "moon" as const },
            { metric: "rhr", label: "Riposo > 48 bpm", value: "+6 bpm", tone: "warn" as const, icon: "heart" as const },
          ])}
          runs={st({ items, total: items.length })}
          detail={detail()}
        />
      );
    }
    case "prontezza":
      return <ProntezzaView data={st(prontezzaData(body, 1.08)!)} />;
    case "gara":
      return <GaraView data={st(garaData(goal, prediction)!)} />;
    case "pattern":
      return <PatternView data={st(patternData(correlations, "sonno")!)} />;
    case "corse": {
      const w = weeklyKm(items, 8, TODAY);
      return <CorseView today={TODAY} data={st({ items, weeks: { values: w.values, labels: weekLabels(w.mondays) }, weeksShown: 8 })} onMore={() => {}} onAdd={async () => true} />;
    }
    case "coach": {
      const w = weeklyAdherence(sessions, activities, 8, TODAY);
      return <CoachView data={st(coachData(coachPlan)!)} adherence={st({ values: w.values.map((v) => v ?? 0), labels: weekLabels(w.mondays) })} />;
    }
    case "corsa":
      return <CorsaView data={st(corsaData(analysis, undefined, coachPlan.zones)!)} links={{ strava: { value: "Uguale, 10,8 km", href: "/dev/screens/forma/strava_cmp" }, shoe: { value: "Pegasus 41" } }} back="/dev/screens/forma/corse" />;
    case "strava_cmp":
      return <StravaCmpView data={st(stravaCmpData(10.82, 58.07, match)!)} back="/dev/screens/forma/corsa" />;
    default:
      return <p className="ui-pad">Schermata sconosciuta: {id}</p>;
  }
}
