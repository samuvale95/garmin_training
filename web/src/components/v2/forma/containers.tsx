"use client";

/* Containers for Forma e corse: read the endpoints through the existing hooks in
 * lib/queries.ts and turn them into the Sections the views draw. The views never
 * fetch; the dev fixture route (/dev/screens/forma/…) renders them with fixtures. */

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { apiGet } from "@/lib/apiClient";
import { formatDistance, formatDistanceNumber, formatPaceValue, parsePaceMinSec, toDisplayPace } from "@/lib/format";
import { useDisplayUnits, withConnectionReturn, type DisplayUnits } from "@/lib/settings";
import { useCalendarAccess } from "@/lib/guards";
import {
  useActivityForm,
  useAerobicEfficiency,
  useBodyLoad,
  useBodyToday,
  useCoachPlan,
  useCreateManualActivity,
  useFitnessFatigue,
  useGoalPrediction,
  usePersonalCorrelations,
  useRaceGoal,
  useStoredActivities,
  useStravaActivityMatch,
  useStravaStatus,
  useWorkoutAnalysis,
  useWorkouts,
} from "@/lib/queries";
import { isoWeekNumber, shiftDateKey, workoutsToSessions } from "@/lib/sessionVisuals";
import { useScreenReady } from "@/lib/useScreenReady";
import type {
  ActivityForm,
  BodySnapshot,
  CoachPlan,
  CorrelationInsight,
  PersonalCorrelationsData,
  RacePredictionData,
  RaceGoal,
  StoredActivity,
  StravaActivityMatch,
  TrainingSession,
  WorkoutAnalysis,
} from "@/lib/types";
import { readinessBand } from "@/lib/readinessBand";
import { goalGapSentence } from "@/lib/raceSentence";
import type { IconName } from "@/components/v2/Icon";
import { CorsaView, type CorsaData, type CorsaLinks } from "./CorsaView";
import { CorseView, type CorseData, type ManualRunInput } from "./CorseView";
import { CoachView, GaraView, PatternView, ProntezzaView, StravaCmpView, type CoachData, type GaraData, type PatternData, type ProntezzaData, type StravaCmpData } from "./DetailViews";
import { FormaView, type PatternRow, type RaceSummary } from "./FormaView";
import type { FormaDetailData } from "./FormaDetail";
import {
  adherenceDays,
  clockText,
  dayMonth,
  formaCurve,
  hrSeries,
  distanceText,
  longDay,
  minutesText,
  mondayOf,
  paceText,
  runItems,
  weeklyAdherence,
  weeklyKm,
  zoneSeconds,
  garminZones,
  repeatRows,
} from "./derive";
import { empty, fromQuery, isSettled, loading, ready, type Section } from "./section";
import { useTodayKey } from "@/lib/today";
import { doesSport, planFamily } from "@/lib/plannedActivities";

// ---- shared ----------------------------------------------------------------------------

/** Planned sessions in a range: the imported plan when there is one, else the Garmin
 * calendar (GET /garmin/workouts) — the same two sources Oggi and Piano read. */
function usePlannedSessions(start: string, end: string): { sessions: TrainingSession[]; ready: boolean } {
  const access = useCalendarAccess({ redirectWhenEmpty: false });
  const live = access.ready && !access.plan && access.garminConnected;
  const workouts = useWorkouts(start, end, live);
  if (access.plan) return { sessions: access.plan.sessions, ready: true };
  if (live) return { sessions: workoutsToSessions(workouts.data?.workouts ?? []), ready: !workouts.isPending };
  return { sessions: [], ready: access.ready };
}

function weekLabels(mondays: string[]): string[] {
  return mondays.map((m) => `S${isoWeekNumber(new Date(`${m}T12:00:00`))}`);
}

/** Convert measurements in legacy API copy that has no separate numeric field. */
function withDisplayUnits(text: string, units: DisplayUnits): string {
  return text.replace(/(\d{1,2}:\d{2})\s*\/\s*km\b/gi, (original, time: string) => {
    const pace = parsePaceMinSec(time);
    return units === "km" || pace == null ? original : formatPaceValue(pace, units);
  }).replace(/(-?\d+)([″s])\s*\/\s*km\b/gi, (_, seconds: string, suffix: string) =>
    `${Math.round(toDisplayPace(Number(seconds), units))}${suffix}/${units}`
  ).replace(/(\d+(?:[.,]\d+)?)\s*km\b(?!\s*\/)/gi, (_, distance: string) =>
    formatDistance(Number(distance.replace(",", ".")), units, 2)
  );
}

const BAND_WORDS: Record<string, string> = { avanti: "sei già oltre", in_linea: "è possibile", ambizioso: "è ambizioso", fuori_portata: "oggi è fuori portata" };

function predictedText(p: RacePredictionData): string | null {
  if (p.predicted_low_formatted && p.predicted_high_formatted) return `${p.predicted_low_formatted}–${p.predicted_high_formatted}`;
  return p.predicted_time_formatted ?? null;
}

function raceSentence(p: RacePredictionData, goal: RaceGoal, units: DisplayUnits): string {
  if (p.target_time_formatted && p.gap_seconds != null && goal.distance_km > 0) {
    return goalGapSentence({ targetTime: p.target_time_formatted, gapSeconds: p.gap_seconds, distanceKm: goal.distance_km, weeksLeft: p.weeks_left, verdict: p.band ? BAND_WORDS[p.band] : null }, units);
  }
  return withDisplayUnits(p.summary || p.headline, units);
}

function raceWhen(goal: RaceGoal, p: RacePredictionData | undefined): string {
  const days = goal.days_to_race ?? Math.round((new Date(`${goal.race_date}T12:00:00`).getTime() - Date.now()) / 86_400_000);
  const weeks = p?.weeks_left ?? Math.floor(days / 7);
  if (days <= 0) return "oggi";
  if (days < 14) return `tra ${days} giorni`;
  return `tra ${weeks} settimane`;
}

const PATTERN_ICON: Record<string, IconName> = { sonno: "moon", hrv: "heart", rhr: "heart" };
const PATTERN_TITLE: Record<string, string> = { sonno: "Sonno e corsa", hrv: "HRV e corsa", rhr: "Battito a riposo e corsa" };

function patternRow(i: CorrelationInsight): PatternRow | null {
  if (i.delta_pct == null) return null;
  const d = Math.round(Math.abs(i.delta_pct));
  if (i.metric_x === "rhr") return { metric: i.metric_x, label: i.bad_band_label, value: `+${d} bpm`, tone: "warn", icon: "heart" };
  return { metric: i.metric_x, label: i.good_band_label, value: `+${d}% efficienza`, tone: "ok", icon: PATTERN_ICON[i.metric_x] ?? "spark" };
}

// ---- Forma -------------------------------------------------------------------------------

export function FormaScreen() {
  const units = useDisplayUnits();
  const today = useTodayKey();
  const from8 = shiftDateKey(mondayOf(today), -49);
  const { sessions, ready: sessionsReady } = usePlannedSessions(from8, shiftDateKey(mondayOf(today), 6));
  const fitness = useFitnessFatigue(42);
  const activities = useStoredActivities(from8, today);
  const block6 = useCoachPlan(42);
  const coach = useCoachPlan(365);
  const corr = usePersonalCorrelations(90);
  const access = useCalendarAccess({ redirectWhenEmpty: false });
  const { goal, isLoading: goalLoading } = useRaceGoal(access.plan, access.ready);
  const prediction = useGoalPrediction(sessions, goal, !!goal);
  const detail = useFormaDetail();

  const curve = fromQuery(fitness, formaCurve, "La curva compare dopo qualche settimana di corse registrate.");
  const adherence: FormaViewPropsAdh = !sessionsReady
    ? loading
    : fromQuery(
        activities,
        (d) => {
          const a = adherenceDays(sessions, d.activities, 4, today);
          return a.planned > 0 || d.activities.length > 0 ? a : null;
        },
        "Senza un piano non posso misurare l’aderenza."
      );
  const intensity = fromQuery(block6, (d) => (d.block ? { easy: d.block.easy_share, mid: d.block.grey_share, hard: d.block.hard_share } : null), "Servono corse con il battito per dividerle per intensità.");
  const race: Section<RaceSummary> = !access.ready || goalLoading
    ? loading
    : !goal
      ? empty("Scegline una: ti dico a che punto sei.")
      : fromQuery(
          prediction,
          (p) => ({
            name: goal.name || `Gara di ${formatDistance(goal.distance_km, units, 2)}`,
            whenLabel: raceWhen(goal, p),
            gapSeconds: p.gap_seconds ?? null,
            nowLabel: `Ora ${predictedText(p) ?? "—"}`,
            targetLabel: `Obiettivo ${p.target_time_formatted ?? "—"}`,
            note: raceSentence(p, goal, units),
          }),
          "Non riesco ancora a stimare il tempo di gara."
        );
  const coachRow = fromQuery(coach, (d) => coachHeadline(d, units), "Servono più corse con il battito.");
  const patterns = fromQuery(corr, (d: PersonalCorrelationsData) => {
    const rows = d.insights.map(patternRow).filter((r): r is PatternRow => r != null);
    return rows.length ? rows : null;
  }, "Li trovo dopo qualche settimana di notti e corse insieme.");
  const runs = fromQuery(activities, (d) => {
    const items = runItems(d.activities, sessions);
    return { items, total: items.length };
  }, "Nessuna corsa nelle ultime settimane.");

  useScreenReady(isSettled(curve, adherence, runs), "/forma");
  return <FormaView curve={curve} adherence={adherence} intensity={intensity} race={race} coach={coachRow} patterns={patterns} runs={runs} detail={detail} />;
}
type FormaViewPropsAdh = Parameters<typeof FormaView>[0]["adherence"];

function coachHeadline(d: CoachPlan, units: DisplayUnits): { headline: string; sub: string } | null {
  const f = d.block?.findings?.[0];
  if (!d.block) return null;
  return { headline: f ? withDisplayUnits(f.headline, units) : "Nessun segnale da correggere", sub: `Da ${d.block.sessions} corse` };
}

function useFormaDetail(): FormaDetailData {
  const body = useBodyToday();
  const load = useBodyLoad();
  const ae = useAerobicEfficiency(90);
  const noNight = body.data?.garmin_connected === false
    ? "Collega Garmin per vedere i dati della notte."
    : "L’orologio non ha ancora mandato i dati della notte.";
  return {
    hrv: fromQuery(body, (b: BodySnapshot) => {
      const values = b.hrv_seven_day.map((p) => p.value_ms).filter((v): v is number => v != null);
      return values.length ? { values, last: b.hrv_last_night_ms } : null;
    }, noNight),
    sleepMinutes: fromQuery(body, (b) => b.sleep?.total_minutes ?? null, noNight),
    restingHr: fromQuery(body, (b) => b.resting_heart_rate, noNight),
    acwr: fromQuery(load, (l) => l.acute_chronic_ratio, "Servono quattro settimane di corse."),
    efChange: fromQuery(ae, (a) => a.trend?.change_pct ?? null, "Servono più corse facili con il battito."),
  };
}

// ---- Prontezza ------------------------------------------------------------------------------

export function ProntezzaScreen({ back }: { back?: string | boolean }) {
  const body = useBodyToday();
  const load = useBodyLoad();
  const noNight = body.data?.garmin_connected === false
    ? "Collega Garmin per vedere la prontezza basata sui dati della notte."
    : "La prontezza compare quando arrivano i dati della notte dall’orologio.";
  const data = fromQuery(body, (b) => prontezzaData(b, load.data?.acute_chronic_ratio ?? null, load.isPending), noNight);
  useScreenReady(isSettled(data));
  const connectHref = data.status === "empty" && body.data?.garmin_connected === false
    ? withConnectionReturn("/connect-garmin", "/forma/prontezza")
    : undefined;
  return <ProntezzaView data={data} back={back} connectHref={connectHref} />;
}

export function prontezzaData(b: BodySnapshot, acwr: number | null, loadPending = false): ProntezzaData | null {
  if (!b.has_overnight_data || b.readiness_score == null) return null;
  const score = b.readiness_score;
  const headline = score >= 75 ? "Pronto per spingere" : score >= 50 ? "Allenati senza forzare" : score >= 25 ? "Meglio andarci piano" : "Oggi riposa";
  const rows: ProntezzaData["rows"] = [];
  if (b.hrv_last_night_ms != null) {
    const mean = b.hrv_norm?.has_personal_norm ? b.hrv_norm.mean : null;
    const pct = mean ? Math.round(((b.hrv_last_night_ms - mean) / mean) * 100) : null;
    rows.push({ icon: "heart", label: "HRV", sub: pct != null ? `${pct > 0 ? "+" : pct < 0 ? "−" : ""}${Math.abs(pct)}% sulla media` : undefined, value: `${Math.round(b.hrv_last_night_ms)} ms` });
  }
  if (b.sleep?.total_minutes != null) {
    rows.push({ icon: "moon", label: "Sonno", sub: b.sleep.deep_minutes != null ? `profondo ${minutesText(b.sleep.deep_minutes)}` : undefined, value: minutesText(b.sleep.total_minutes) });
  }
  rows.push({ icon: "bolt", label: "Carico", value: acwr == null ? (loadPending ? "…" : "non so") : acwr < 0.8 ? "basso" : acwr <= 1.3 ? "nella norma" : "alto" });
  return {
    score,
    headline,
    message: b.readiness_message ?? capitalizeFirst(readinessBand(score).meaning),
    rows,
    band: score < 25 ? 0 : score < 75 ? 1 : 2,
    factors: b.readiness_factors.filter((f) => f.percent != null || f.verdict).map((f) => ({ label: f.label, value: f.verdict ?? `${Math.round(f.percent!)}%` })),
  };
}

function capitalizeFirst(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// ---- Gara -------------------------------------------------------------------------------------

export function GaraScreen() {
  const units = useDisplayUnits();
  const access = useCalendarAccess({ redirectWhenEmpty: false });
  const { goal, isLoading } = useRaceGoal(access.plan, access.ready);
  const today = useTodayKey();
  const { sessions } = usePlannedSessions(shiftDateKey(today, -56), shiftDateKey(today, 120));
  const prediction = useGoalPrediction(sessions, goal, !!goal);
  const data: Section<GaraData> = !access.ready || isLoading
    ? loading
    : !goal
      ? empty("Scegli la gara che prepari: ti dico in che tempo la correresti oggi.")
      : fromQuery(prediction, (p) => garaData(goal, p, units), "Mi serve una corsa recente un po’ tirata per stimare il tempo.");
  useScreenReady(isSettled(data));
  return <GaraView data={data} />;
}

export function garaData(goal: RaceGoal, p: RacePredictionData, units: DisplayUnits = "km"): GaraData | null {
  const predicted = predictedText(p);
  if (!predicted || p.status === "dati_insufficienti") return null;
  const order = { attenzione: 0, sconosciuto: 1, ok: 2 } as const;
  return {
    name: goal.name || `Gara di ${formatDistance(goal.distance_km, units, 2)}`,
    dateLabel: dayMonth(goal.race_date),
    predicted,
    sentence: raceSentence(p, goal, units),
    ruler: p.gap_seconds != null && p.target_time_formatted ? { gapSeconds: p.gap_seconds, nowLabel: `Ora ${predicted}`, targetLabel: `Obiettivo ${p.target_time_formatted}` } : null,
    levers: [...p.factors]
      .sort((a, b) => order[a.severity] - order[b.severity])
      .slice(0, 3)
      .map((f) => ({ label: f.label, sub: withDisplayUnits(f.detail, units), tone: f.severity === "ok" ? "ok" : f.severity === "attenzione" ? "warn" : "neutral", tag: f.severity === "ok" ? "a posto" : f.severity === "attenzione" ? "da curare" : "non so" })),
  };
}

// ---- Pattern ------------------------------------------------------------------------------------

export function PatternScreen({ metric }: { metric: string | null }) {
  const units = useDisplayUnits();
  const corr = usePersonalCorrelations(90);
  const data = fromQuery(corr, (d) => patternData(d, metric, units), "Questo pattern non è più nei dati degli ultimi 90 giorni.");
  useScreenReady(isSettled(data));
  return <PatternView data={data} />;
}

export function patternData(d: PersonalCorrelationsData, metric: string | null, units: DisplayUnits = "km"): PatternData | null {
  const i = d.insights.find((x) => x.metric_x === metric) ?? (metric ? null : d.insights[0]);
  if (!i) return null;
  const runs = d.paired_runs
    .filter((r) => (i.metric_x === "sonno" ? r.sleep_hours != null : i.metric_x === "hrv" ? r.hrv_ms != null : true))
    .slice(0, 6)
    .map((r) => ({
      label: `${longDay(r.date.slice(0, 10)).replace(/ (\S{3})\S*$/, " $1")}`,
      value: `${withDisplayUnits(r.pace_formatted, units)}${i.metric_x === "sonno" && r.sleep_hours != null ? `, ${minutesText(r.sleep_hours * 60)} di sonno` : i.metric_x === "hrv" && r.hrv_ms != null ? `, HRV ${Math.round(r.hrv_ms)} ms` : ""}`,
    }));
  return {
    title: PATTERN_TITLE[i.metric_x] ?? i.title,
    lead: withDisplayUnits(i.finding, units),
    basis: `Su ${i.sample_size} corse, correlazione ${i.significance}. Indica che due cose cambiano insieme, non che una causi l’altra.`,
    action: withDisplayUnits(i.action, units),
    bad: { label: i.bad_band_label, avg: withDisplayUnits(i.bad_band_avg, units) },
    good: { label: i.good_band_label, avg: withDisplayUnits(i.good_band_avg, units) },
    runs,
  };
}

// ---- Coach --------------------------------------------------------------------------------------

export function CoachScreen() {
  const units = useDisplayUnits();
  const today = useTodayKey();
  const from = shiftDateKey(mondayOf(today), -49);
  const plan = useCoachPlan(365);
  const { sessions, ready: sessionsReady } = usePlannedSessions(from, shiftDateKey(mondayOf(today), 6));
  const activities = useStoredActivities(from, today);
  const data = fromQuery(plan, (d) => coachData(d, units), "Mi servono le tue zone di battito: puoi scriverle in Profilo, alla voce Zone.");
  const adherence = !sessionsReady
    ? loading
    : fromQuery(activities, (d) => {
        const w = weeklyAdherence(sessions, d.activities, 8, today);
        if (w.values.every((v) => v == null)) return null;
        return { values: w.values.map((v) => v ?? 0), labels: weekLabels(w.mondays) };
      }, "Senza un piano non posso misurare l’aderenza.");
  useScreenReady(isSettled(data, adherence));
  return <CoachView data={data} adherence={adherence} />;
}

export function coachData(d: CoachPlan, units: DisplayUnits = "km"): CoachData | null {
  if (!d.zones) return null;
  const f = d.block?.findings?.[0];
  return {
    lead: f ? withDisplayUnits(f.headline, units) : "Nessun segnale da correggere.",
    measured: withDisplayUnits(f ? [f.measured, f.action].filter(Boolean).join(" ") : d.zones.describe, units),
    split: d.block ? { easy: d.block.easy_share, mid: d.block.grey_share, hard: d.block.hard_share } : null,
    sessions: d.block?.sessions ?? 0,
    prescriptions: [...d.prescriptions]
      .sort((a, b) => a.priority - b.priority)
      .slice(0, 3)
      .map((p) => ({ icon: p.heart_rate_cap ? "heart" : "bolt", title: withDisplayUnits(p.title, units), sub: withDisplayUnits(p.expected, units) })),
  };
}

// ---- Corse --------------------------------------------------------------------------------------

export function CorseScreen() {
  const today = useTodayKey();
  const [weeks, setWeeks] = useState(8);
  const start = shiftDateKey(mondayOf(today), -7 * (weeks - 1));
  const { sessions, ready: sessionsReady } = usePlannedSessions(start, shiftDateKey(mondayOf(today), 6));
  // Same key and request as useStoredActivities, plus keepPreviousData so "Mostra le
  // settimane prima" keeps the list on screen while the longer range loads.
  const activities = useQuery({
    queryKey: ["activities", start, today],
    queryFn: ({ signal }) => apiGet<{ activities: StoredActivity[] }>("/activities", { start, end: today }, signal),
    placeholderData: keepPreviousData,
  });
  const create = useCreateManualActivity();
  const [addError, setAddError] = useState<string | null>(null);
  const data: Section<CorseData> = !sessionsReady
    ? loading
    : fromQuery(activities, (d) => {
        const items = runItems(d.activities, sessions);
        const w = weeklyKm(items, 8, today);
        return { items, weeks: { values: w.values, labels: weekLabels(w.mondays) }, weeksShown: 8 };
      }, "Nessuna corsa.");
  useScreenReady(isSettled(data));

  async function add(input: ManualRunInput): Promise<boolean> {
    setAddError(null);
    try {
      await create.mutateAsync({ day: input.day, sport: "running", title: input.title, duration_min: input.minutes, distance_km: input.km });
      return true;
    } catch {
      setAddError("Non sono riuscito a salvarla. Riprova tra poco.");
      return false;
    }
  }

  return (
    <CorseView
      data={data}
      today={today}
      onMore={weeks < 104 ? () => setWeeks((w) => w + 8) : undefined}
      moreBusy={activities.isPlaceholderData && activities.isFetching}
      onAdd={add}
      addBusy={create.isPending}
      addError={addError}
    />
  );
}

// ---- Corsa (one run) ----------------------------------------------------------------------------

export function corsaData(a: WorkoutAnalysis | null | undefined, f: ActivityForm | undefined, zones: CoachPlan["zones"] | undefined, title?: string | null, units: DisplayUnits = "km"): CorsaData | null {
  const date = (a?.date ?? f?.date ?? "").slice(0, 10);
  if (!a && !f) return null;
  const durationMin = a?.duration_min ?? f?.duration_min ?? null;
  const distance = a?.distance_km ?? f?.distance_km ?? null;
  const secPerKm = a ? parsePaceMinSec(a.avg_pace_formatted.replace(/\s*\/\s*km$/, "")) : f?.average_pace_sec_per_km;
  const segments = a?.segments ?? [];
  const hr = hrSeries(segments);
  const avg = a?.avg_hr ?? f?.average_heart_rate ?? null;
  return {
    title: title || a?.title || f?.title || "Corsa",
    sub: date ? longDay(date) : "",
    metrics: [
      { value: minutesText(durationMin), label: "durata" },
      { value: distanceText(distance, 1, units), label: units },
      { value: paceText(secPerKm, units), label: `min/${units}` },
    ],
    verdict: a ? { headline: withDisplayUnits(a.headline, units), summary: withDisplayUnits(a.summary_deterministic, units) } : f?.headline ? { headline: withDisplayUnits(f.headline, units), summary: withDisplayUnits(f.focus ?? "", units) } : null,
    hr: hr.values.length >= 2 ? { values: hr.values, minutes: hr.minutes, avg, totalLabel: minutesText(durationMin) } : avg != null ? { values: [], minutes: [], avg, totalLabel: "" } : null,
    zones: garminZones(a?.hr_time_in_zones) ?? (zones && segments.length ? zoneSeconds(segments, zones.aerobic_hr, zones.threshold_hr) : null),
    zonesReal: garminZones(a?.hr_time_in_zones) != null,
    units,
    repeats: repeatRows(a?.repeats, units),
    segments: segments.map((s) => ({ label: units === "km" ? s.label : `${formatDistanceNumber(s.start_km, units, 2)}–${formatDistance(s.end_km, units, 2)}`, pace: paceText(s.avg_pace_sec, units), hr: s.avg_hr != null ? `${Math.round(s.avg_hr)} bpm` : "" })),
  };
}

function stravaSummary(match: StravaActivityMatch | undefined, watchKm: number | null, units: DisplayUnits): { value: string } | null {
  if (!match?.matched) return null;
  const k = match.distance_km;
  if (k == null) return { value: "Trovata" };
  const same = watchKm != null && Math.abs(k - watchKm) <= Math.max(0.1, watchKm * 0.02);
  return { value: `${same ? "Uguale" : "Diversa"}, ${formatDistance(k, units)}` };
}

/** Planned session for the run's day, or a bare running session as the match request
 * (POST /strava/activity-match needs a date and a sport to look for). */
function useRunMatch(date: string, title: string | null, enabled: boolean) {
  const { sessions } = usePlannedSessions(date || "1970-01-01", date || "1970-01-01");
  const planned = sessions.find((x) => x.date === date && x.sport === "running") ?? null;
  const session: TrainingSession | null = date ? planned ?? { date, sport: "running", title: title ?? "Corsa", steps: [] } : null;
  const strava = useStravaStatus();
  const connected = !!strava.data?.connected;
  const match = useStravaActivityMatch(session, enabled && connected);
  return { connected, strava, match, session };
}

export function CorsaScreen({ activityId, back, title, stravaHref }: { activityId: number; back: string; title?: string | null; stravaHref?: string }) {
  const units = useDisplayUnits();
  const analysis = useWorkoutAnalysis(activityId);
  const form = useActivityForm(activityId);
  const plan = useCoachPlan(365);
  const date = (analysis.data?.date ?? form.data?.date ?? "").slice(0, 10);
  const { connected, strava, match } = useRunMatch(date, analysis.data?.title ?? null, !!date);
  const settled = !analysis.isPending && !form.isPending;
  const data: Section<CorsaData> = !settled
    ? loading
    : analysis.isError && form.isError
      ? { status: "error", retry: () => void analysis.refetch() }
      : (() => {
          const d = corsaData(analysis.data, form.data, plan.data?.zones, title, units);
          return d ? ready(d) : empty("Questa attività non ha dati da leggere.");
        })();
  const watchKm = analysis.data?.distance_km ?? form.data?.distance_km ?? null;
  const summary = stravaSummary(match.data, watchKm, units);
  const links: CorsaLinks = {
    strava: strava.isPending ? null : !connected ? { value: "Non collegato", href: withConnectionReturn("/connect-strava", `/forma/corsa/${activityId}`) } : summary ? { value: summary.value, href: stravaHref ?? `/forma/corsa/${activityId}/strava` } : null,
    shoe: match.data?.matched && match.data.gear_name ? { value: match.data.gear_name } : null,
  };
  useScreenReady(isSettled(data));
  return <CorsaView data={data} links={links} back={back} />;
}

// ---- Strava compare -------------------------------------------------------------------------------

export function stravaCmpData(watchKm: number | null, watchMin: number | null, m: StravaActivityMatch, units: DisplayUnits = "km"): StravaCmpData | null {
  if (!m.matched) return null;
  const sameKm = watchKm != null && m.distance_km != null && Math.abs(m.distance_km - watchKm) <= Math.max(0.1, watchKm * 0.02);
  const sameMin = watchMin != null && m.duration_min != null && Math.abs(m.duration_min - watchMin) <= 2;
  return {
    coincide: sameKm && sameMin,
    units,
    watch: { km: distanceText(watchKm, 2, units), time: clockText(watchMin) },
    strava: { km: distanceText(m.distance_km, 2, units), time: clockText(m.duration_min) },
  };
}

export function StravaCmpScreen({ activityId, back }: { activityId: number; back: string }) {
  const units = useDisplayUnits();
  const analysis = useWorkoutAnalysis(activityId);
  const form = useActivityForm(activityId);
  const date = (analysis.data?.date ?? form.data?.date ?? "").slice(0, 10);
  const { connected, strava, match } = useRunMatch(date, analysis.data?.title ?? null, !!date);
  const watchKm = analysis.data?.distance_km ?? form.data?.distance_km ?? null;
  const watchMin = analysis.data?.duration_min ?? form.data?.duration_min ?? null;
  const data: Section<StravaCmpData> =
    analysis.isPending && form.isPending
      ? loading
      : !strava.isPending && !connected
        ? empty("Strava non è collegato: collegalo dal profilo per confrontare le corse.")
        : fromQuery(match, (m) => stravaCmpData(watchKm, watchMin, m, units), "Su Strava non trovo una corsa di quel giorno.", !!date);
  useScreenReady(isSettled(data));
  return <StravaCmpView data={data} back={back} />;
}

/** /session/[id]/strava and /workout/[id]/strava: the planned session is known, the
 * watch side comes from the matched activity's analysis when there is one. */
export function SessionStravaCmpScreen({ session, back, sessionPending }: { session: TrainingSession | null; back: string; sessionPending: boolean }) {
  const units = useDisplayUnits();
  const strava = useStravaStatus();
  const connected = !!strava.data?.connected;
  const match = useStravaActivityMatch(session, connected);
  const today = useTodayKey();
  const day = session?.date ?? today;
  const stored = useStoredActivities(day, day, !!session);
  // The watch side of the same sport as the session, not just of the same day.
  const watched = stored.data?.activities.filter((a) => a.source !== "strava") ?? [];
  const run = watched.find((a) => a.family === planFamily(session?.sport)) ?? watched.find((a) => doesSport(a.family, session?.sport)) ?? null;
  const data: Section<StravaCmpData> =
    sessionPending || strava.isPending
      ? loading
      : !session
        ? empty("Seduta non trovata.")
        : !connected
          ? empty("Strava non è collegato: collegalo dal profilo per confrontare le corse.")
          : stored.isPending
            ? loading
            : fromQuery(match, (m) => stravaCmpData(run?.distance_km ?? null, run?.minutes ?? null, m, units), "Su Strava non trovo una corsa di quel giorno.");
  useScreenReady(isSettled(data));
  return <StravaCmpView data={data} back={back} />;
}
