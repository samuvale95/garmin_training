"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";
import { AgentsScreen } from "@/components/v2/agents/AgentsScreen";
import { FitBlock } from "@/components/v2/goal/FitBlock";
import { GoalSummary, RaceForm } from "@/components/v2/goal/LegacyParts";
import { PredictionCard } from "@/components/v2/goal/PredictionCard";
import { SelectedRace } from "@/components/v2/goal/SelectedRace";
import { GoalsScreen } from "@/components/v2/goals/GoalsScreen";
import { ResultBody } from "@/components/v2/sync/ResultScreen";
import { ScreenHeader } from "@/components/v2";
import { setThemePref } from "@/lib/theme";
import type { GoalFit, RacePredictionData } from "@/lib/types";

/** Dev-only fixtures for the W4 pages: each rendered against a seeded query cache. */

const iso = (msAgo: number) => new Date(Math.floor((Date.now() - msAgo) / 60_000) * 60_000).toISOString();
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

const goals = [
  { id: "g1", revision: 2, type: "race", name: "Mezza di Milano", description: "Obiettivo stagione, tempo da migliorare.", sports: ["running"], priority: "primary", status: "active", review_interval_days: 28, race_date: day(84), distance_km: 21.0975, elevation_gain_m: null, target_time_seconds: 5700, linked_program_ids: ["p1"] },
  { id: "g2", revision: 1, type: "consistency", name: "3 corse a settimana", sports: ["running"], priority: "secondary", status: "active", review_interval_days: 28, success_criterion: { metric: "sessions_per_week", target: 3, unit: "sedute/settimana" }, review_date: day(40), linked_program_ids: [] },
  { id: "g3", revision: 1, type: "strength", name: "Rinforzo salite e stabilità", sports: ["strength_training"], priority: "secondary", status: "completed", review_interval_days: 28, linked_program_ids: [] },
];

const prediction: RacePredictionData = {
  status: "valutato",
  predicted_time_formatted: "1:35:40",
  predicted_low_formatted: "1:34:10",
  predicted_high_formatted: "1:37:20",
  predicted_pace_formatted: "4:32/km",
  prediction_basis: "dalla tua 10 km di ottobre",
  target_time_seconds: 5700,
  target_time_formatted: "1:35:00",
  gap_seconds: 40,
  gap_formatted: "+0:40",
  band: "in_linea",
  band_lowered: false,
  softened: false,
  weeks_left: 12,
  phase: "costruzione",
  headline: "Sei in linea con l'obiettivo",
  summary: "Le corse recenti reggono il ritmo gara. Serve ancora qualche lungo oltre i 16 km.",
  adherence: { sessions_planned: 24, sessions_done: 20, session_pct: 83, km_planned: 210, km_done: 188, volume_pct: 89 },
  risk: { level: "moderato", signals: [{ key: "acwr", label: "Carico in salita", detail: "Ultimi 7 giorni +22% sulle 4 settimane", severity: "attenzione" }] },
  factors: [
    { key: "vo2max", label: "VO₂max 52", detail: "Coerente con le corse recenti", severity: "ok" },
    { key: "long", label: "Lungo più lungo: 14 km", detail: "La guida ne chiede 18 prima della gara", severity: "attenzione" },
  ],
};

const fit: GoalFit = {
  race_date: day(84),
  days_to_race: 84,
  phase: "costruzione",
  alignment: "da guardare",
  headline: "Il piano ci porta, con qualche se",
  observations: [
    { key: "long", label: "Lunghi", detail: "Il più lungo in programma è 16 km, la guida ne chiede 18.", severity: "attenzione" },
    { key: "vol", label: "Volume", detail: "Picco a 46 km a settimana, in linea.", severity: "ok" },
  ],
  sessions_ahead: 38,
  weeks_covered: 11,
  last_session_date: day(80),
  longest_run_km: 16,
  longest_run_date: day(30),
  longest_run_guide_km: 18,
  peak_week_km: 46,
  weekly_volume: [],
  quality_sessions: 9,
  sessions_without_detail: 0,
};

function seed(client: QueryClient, empty: boolean) {
  const set = (key: readonly unknown[], data: unknown) => client.setQueryData(key, data);
  set(["training-goals"], { goals: empty ? [] : goals });
  set(["plans-list"], { plans: [{ id: "p1", name: "Mezza in 12 settimane" }] });
  set(["goal-evaluations", "g1"], {
    evaluations: [
      {
        goal_revision: 2,
        status: "on_track",
        progress: {
          evidence: [
            { metric: "race_prediction", assessment: { headline: "Sei in linea con l'obiettivo", predicted_low_seconds: 5650, predicted_high_seconds: 5840, summary: "Le corse recenti reggono il ritmo gara.", prediction_basis: "dalla tua 10 km di ottobre" } },
            { metric: "race_plan_fit", assessment: { headline: "Il programma collegato copre la preparazione", sessions_ahead: 38 } },
          ],
        },
        quality: { missing_data: ["Nessuna corsa con il battito nelle ultime due settimane."] },
      },
    ],
  });
  set(["goal-evaluations", "g2"], { evaluations: [] });
  set(["goal-evaluations", "g3"], { evaluations: [] });
  set(["admin", "me"], { is_admin: true });
  set(["admin-agents", "overview"], {
    settings: { enabled: true, hard_disabled: false, daily_budget_usd: 1, monthly_budget_usd: 20, spent_today_usd: 0.34, spent_month_usd: 20 },
    agents: [
      { name: "analista", description: "Cerca anomalie nei dati", schedule: "daily", max_steps: 12, max_cost_per_run_usd: 0.25, max_proposals_per_week: 5, last_success: iso(3_600_000) },
      { name: "revisore", description: "Rilegge le regole degli allenamenti", schedule: "weekly", max_steps: 20, max_cost_per_run_usd: 0.5, max_proposals_per_week: 3, last_success: null },
    ],
  });
  const proposals = [
    { id: 1, agent: "analista", run_id: 4, category: "training_algorithm", title: "Ritmo lento troppo aggressivo per i principianti", problem: "Il 18% dei lenti viene segnato come duro dopo un lungo.", evidence: { campione: 41 }, severity: "alta", confidence: 0.82, proposal: "Allargare la fascia del lento di 10 s/km nelle settimane di carico.", impact: "alto", effort: "basso", status: "nuova", created_at: iso(7_200_000), decided_at: null, decision_note: null },
    { id: 2, agent: "revisore", run_id: 5, category: "ui_config", title: "Etichetta poco chiara in Forma", problem: "Molti toccano “Prontezza” aspettandosi il sonno.", evidence: {}, severity: "bassa", confidence: 0.6, proposal: "Rinominare in “Recupero”.", impact: null, effort: null, status: "nuova", created_at: iso(9_200_000), decided_at: null, decision_note: null },
  ];
  for (const f of ["nuova", "approvata", "realizzata", "scartata", "tutte"]) set(["admin-agents", "proposals", f], f === "nuova" || f === "tutte" ? proposals : []);
  set(["admin-agents", "runs"], [
    { id: 5, agent: "revisore", trigger: "scheduler", status: "ok", started_at: iso(7_200_000), finished_at: iso(7_150_000), steps: 9, llm_calls: 4, cost_usd: 0.21, output: { anomalies: [{}, {}], proposals: [2] }, error: null },
    { id: 4, agent: "analista", trigger: "manuale", status: "aborted_budget", started_at: iso(90_000_000), finished_at: iso(89_900_000), steps: 12, llm_calls: 6, cost_usd: 0.25, output: {}, error: "Budget del giorno esaurito." },
  ]);
  set(["admin-agents", "admins"], { bootstrap_count: 1, admins: [{ email: "samu@example.com", added_at: iso(86_400_000 * 5), added_by: null }, { email: "coach@example.com", added_at: iso(86_400_000), added_by: "samu@example.com" }] });
}

const noop = () => {};

const SCREENS: Record<string, (empty: boolean) => ReactNode> = {
  goals: () => <GoalsScreen />,
  "sync-result": (empty) => (
    <>
      <ScreenHeader title="Esito" back="/week" />
      <ResultBody
        data={{
          total: 12,
          durationMs: 41_000,
          items: Array.from({ length: 12 }, (_, i) => ({
            date: day(i),
            sport: "running",
            title: i === 3 ? "Ripetute 6×800" : i === 9 ? "Lungo progressivo 18 km" : `Lento ${i + 1}`,
            kind: i % 3 === 0 ? ("replace" as const) : ("create" as const),
            status: !empty && (i === 3 || i === 9) ? ("failed" as const) : ("ok" as const),
            error: i === 3 ? "Garmin ha rifiutato i passi: ritmo fuori scala." : i === 9 ? "Troppe richieste, riprova tra poco." : null,
          })),
        }}
        onRetry={noop}
        retrying={false}
        onDone={noop}
      />
    </>
  ),
  agents: () => <AgentsScreen />,
  "goal-race": () => <SelectedRace goalId="g1" />,
  "goal-legacy": () => (
    <>
      <ScreenHeader title="Obiettivo" back="/week/goals" />
      <GoalSummary goal={{ race_date: day(84), distance_km: 21.0975, name: "Mezza di Milano", target_time_seconds: 5700, phase: "costruzione", days_to_race: 84 }} onEdit={noop} />
      <PredictionCard prediction={prediction} narrative="Il ritmo gara è alla tua portata: mancano un paio di lunghi." />
      <h2 className="t-lbl" style={{ margin: "20px 16px 0" }}>Il piano che hai già</h2>
      <FitBlock fit={fit} />
    </>
  ),
  "goal-form": () => (
    <>
      <ScreenHeader title="Obiettivo" back="/week/goals" />
      <RaceForm name="Mezza di Milano" setName={noop} raceDate={day(84)} setRaceDate={noop} distanceKm="21.0975" setDistanceKm={noop} targetTime="1:35:00x" setTargetTime={noop} error="Il tempo obiettivo va scritto come 3:15:00 o 42:30." onSave={noop} onCancel={noop} onClear={noop} />
    </>
  ),
};

export function FixtureScreen({ id, empty, tema }: { id: string; empty: boolean; tema: string | null }) {
  const [client] = useState(() => {
    const c = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false, refetchOnMount: false } } });
    seed(c, empty);
    return c;
  });
  useEffect(() => {
    if (tema === "carta" || tema === "grafite" || tema === "notte") setThemePref(tema);
  }, [tema]);
  const render = SCREENS[id];
  if (!render) return <p className="ui-pad">Schermata sconosciuta: {id}</p>;
  return <QueryClientProvider client={client}>{render(empty)}</QueryClientProvider>;
}
