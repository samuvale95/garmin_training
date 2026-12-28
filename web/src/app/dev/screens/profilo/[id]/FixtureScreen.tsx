"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { CollegamentiView } from "@/components/v2/profile/CollegamentiView";
import { CreditiView } from "@/components/v2/profile/CreditiView";
import { DatiView } from "@/components/v2/profile/DatiView";
import { ImpostazioniView } from "@/components/v2/profile/ImpostazioniView";
import { LivelloView } from "@/components/v2/profile/LivelloView";
import { NotificheView } from "@/components/v2/profile/NotificheView";
import { OrologioView } from "@/components/v2/profile/OrologioView";
import { PesoView } from "@/components/v2/profile/PesoView";
import { PrivacyView } from "@/components/v2/profile/PrivacyView";
import { ProfileView } from "@/components/v2/profile/ProfileView";
import { RecordView } from "@/components/v2/profile/RecordView";
import { ScarpeView } from "@/components/v2/profile/ScarpeView";
import { ZoneView } from "@/components/v2/profile/ZoneView";
import { currentDayKey } from "@/lib/today";

/** Dev-only fixtures for the W1-U screens: each view rendered against a seeded query
 * cache (no backend, no session) so every state can be screenshotted.
 * `/dev/screens/profilo/<mock-up id>?stato=vuoto` shows the empty variant. */

// Timestamps are rounded to the minute so the server render and hydration agree.
const iso = (msAgo: number) => new Date(Math.floor((Date.now() - msAgo) / 60_000) * 60_000).toISOString();
const year = new Date().getFullYear();

function nextMonday(): string {
  const d = new Date();
  d.setDate(d.getDate() + (((8 - d.getDay()) % 7) || 7));
  d.setHours(0, 0, 0, 0);
  return d.toISOString();
}

function firstOfNextMonth(): string {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth() + 1, 1).toISOString();
}

function seed(client: QueryClient, empty: boolean) {
  const set = (key: readonly unknown[], data: unknown) => client.setQueryData(key, data);
  set(["admin", "me"], { is_admin: false });
  set(["strava", "athlete"], { name: "Samuele", image_url: null });
  set(["garmin", "profile"], { name: "Samuele", image_url: null });
  set(["garmin", "status"], { connected: !empty, cooldown_active: false, retry_after_seconds: 0, reason: null, session_expires_in_days: 120 });
  set(["garmin", "device"], { device_name: "Forerunner 965", last_synced_at: iso(3 * 60_000) });
  set(["garmin-push"], { running: false, run_error: null, counts: { ok: 12, pending: 0, failed: 0 }, sessions: [] });
  set(["strava", "status"], { connected: !empty });
  set(["strava", "shoes"], {
    shoes: empty
      ? []
      : [
          { id: "g1", name: "Pegasus 41", distance_km: 412, wear_percent: 58.9, weeks_remaining: 14, retired: false },
          { id: "g2", name: "Vaporfly 3", distance_km: 96, wear_percent: 13.7, weeks_remaining: null, retired: false },
          { id: "g3", name: "Ghost 15", distance_km: 655, wear_percent: 93.6, weeks_remaining: 2, retired: false },
          { id: "g4", name: "Clifton 9", distance_km: 820, wear_percent: 117, weeks_remaining: null, retired: true },
        ],
  });
  set(["profile", "stats"], empty ? { year, km: 0, runs: 0, streak_weeks: 0 } : { year, km: 1284.3, runs: 142, streak_weeks: 6 });
  set(["profile", "records"], {
    records: empty
      ? { "5k": null, "10k": null, half: null, marathon: null }
      : {
          "5k": { distance: 5, time_s: 1308, date: `${year}-10-03`, activity_id: 1, source: "best_effort" },
          "10k": { distance: 10, time_s: 2712, date: `${year}-09-14`, activity_id: 2, source: "activity" },
          half: { distance: 21.1, time_s: 6080, date: `${year}-03-23`, activity_id: 3, source: "activity" },
          marathon: null,
        },
  });
  set(["profile", "level"], {
    level: 2,
    level_name: "struttura",
    level_meaning: "Corri con regolarità e reggi sedute di qualità.",
    effective_level: 2,
    state: "attivo",
    current: [],
    next: [
      { key: "weeks", label: "Settimane attive su 12", measured: 10, required: 10, unit: "settimane", met: true },
      { key: "long", label: "Lunghi oltre 90′", measured: 3, required: 4, unit: "lunghi", met: false },
      { key: "quality", label: "Sedute di qualità", measured: 14, required: 12, unit: "sedute", met: true },
      { key: "volume", label: "Km a settimana, media", measured: 38, required: 45, unit: "km", met: false },
    ],
    missing: [],
    adaptation_mode: "automatico",
    adaptation_mode_is_default: true,
  });
  set(["profile", "athlete"], {
    athlete: empty
      ? null
      : { birth_year: 1993, height_cm: 178, weight_kg: 72, sex: "uomo", experience: "3_piu", runs_per_week: 4, injuries: [], updated_at: iso(86_400_000) },
  });
  set(["credits"], {
    plan: { used: 0, limit: 1, resets_at: firstOfNextMonth() },
    edits: { used: 1, limit: 3, resets_at: nextMonday() },
    unlimited: false,
  });
  set(["settings"], {
    units: "km",
    theme: "auto",
    language: "it",
    haptics: true,
    notifications: { reminder: true, checkin: true, weekly_summary: true, plan_changes: false, reminder_time: "20:00" },
  });
  set(["body", "today", currentDayKey()], { resting_heart_rate: 46 });
  set(["body", "metrics"], { weight_kg: empty ? null : 72.4, measured_on: null, source: empty ? null : "profile", height_cm: 178, birth_date: "1993-05-02", gender: "male" });
  set(["coach", "zones", "recalibrate", 70], {
    status: empty ? "dati_insufficienti" : "allineato",
    status_label: "",
    status_color: "",
    headline: empty ? "Servono più corse con il battito" : "Zone allineate alle ultime corse",
    summary: "",
    advice: "",
    current_lthr: 168,
    estimated_lthr: 168,
    current_threshold_pace_formatted: "4:40/km",
    estimated_threshold_pace_formatted: "4:40/km",
    zones: empty
      ? []
      : [
          { zone_number: 1, name: "Z1 · Recupero", hr_min: 0, hr_max: 134, pace_min_sec: 0, pace_max_sec: 0, hr_range_formatted: "< 134 bpm", pace_range_formatted: "> 6:10/km", description: "" },
          { zone_number: 2, name: "Z2 · Base Aerobica", hr_min: 135, hr_max: 146, pace_min_sec: 0, pace_max_sec: 0, hr_range_formatted: "135–146 bpm", pace_range_formatted: "5:40/km – 6:10/km", description: "" },
          { zone_number: 3, name: "Z3 · Tempo", hr_min: 147, hr_max: 158, pace_min_sec: 0, pace_max_sec: 0, hr_range_formatted: "147–158 bpm", pace_range_formatted: "5:05/km – 5:25/km", description: "" },
          { zone_number: 4, name: "Z4 · Soglia Lattato", hr_min: 159, hr_max: 168, pace_min_sec: 0, pace_max_sec: 0, hr_range_formatted: "159–168 bpm", pace_range_formatted: "4:35/km – 4:45/km", description: "" },
          { zone_number: 5, name: "Z5 · VO₂max", hr_min: 169, hr_max: 185, pace_min_sec: 0, pace_max_sec: 0, hr_range_formatted: "> 168 bpm", pace_range_formatted: "< 4:20/km", description: "" },
        ],
    supporting_workouts: [],
  });
  set(["plan-state"], empty
    ? null
    : {
        yamlText: "",
        sessions: [],
        filename: "piano.yaml",
        importedAt: iso(0),
        goal: { race_date: `${year + 1}-03-28`, distance_km: 21.0975, name: "Mezza di Milano", target_time_seconds: null },
      });
}

const SCREENS: Record<string, () => ReactNode> = {
  profilo: () => <ProfileView />,
  dati: () => <DatiView />,
  zone: () => <ZoneView />,
  record: () => <RecordView />,
  impostazioni: () => <ImpostazioniView />,
  notifiche: () => <NotificheView />,
  privacy: () => <PrivacyView />,
  elimina: () => <PrivacyView initialDeleteOpen />,
  livello_set: () => <LivelloView />,
  crediti: () => <CreditiView />,
  peso: () => <PesoView />,
  scarpe: () => <ScarpeView />,
  collegamenti: () => <CollegamentiView />,
  orologio: () => <OrologioView />,
};


export function FixtureScreen({ id, empty }: { id: string; empty: boolean }) {
  const [client] = useState(() => {
    const c = new QueryClient({
      defaultOptions: { queries: { staleTime: Infinity, retry: false, refetchOnMount: false, refetchOnWindowFocus: false }, mutations: { retry: false } },
    });
    seed(c, empty);
    return c;
  });
  const render = SCREENS[id];
  if (!render) return <p className="ui-pad">Schermata sconosciuta: {id}</p>;
  return <QueryClientProvider client={client}>{render()}</QueryClientProvider>;
}
