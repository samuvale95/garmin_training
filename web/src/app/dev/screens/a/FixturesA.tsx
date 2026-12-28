"use client";

import { useState } from "react";
import { Button, OfflineBanner, ScreenHeader } from "@/components/v2";
import { AboutStep } from "@/components/v2/onboarding/AboutStep";
import { AvailabilityStep } from "@/components/v2/onboarding/AvailabilityStep";
import { GoalStep } from "@/components/v2/onboarding/GoalStep";
import { HistoryStageView } from "@/components/v2/onboarding/HistoryRead";
import { ChoiceStep } from "@/components/v2/onboarding/ChoiceStep";
import { useOnboarding } from "@/components/v2/onboarding/onboardingStore";
import { stepLabel } from "@/components/v2/onboarding/OnboardingFrame";
import { GenerationStageView } from "@/components/v2/onboarding/PlanGeneration";
import { RunningStep } from "@/components/v2/onboarding/RunningStep";
import { StravaConnect } from "@/components/v2/onboarding/StravaConnect";
import { WatchConnect } from "@/components/v2/onboarding/WatchConnect";
import { Welcome } from "@/components/v2/onboarding/Welcome";
import { AppStartStage, NoPlanState, OfflineState, ScreenSkeleton, ServerWakingStage, WatchErrorState } from "@/components/v2/global-states";
import { shiftDateKey, toDateKey } from "@/lib/sessionVisuals";
import type { AthleteLevel } from "@/lib/types";

const noop = () => {};

const LEVEL: AthleteLevel = {
  level: 2,
  level_name: "Corridore",
  level_meaning: "Corri con costanza da qualche mese: il piano può alternare qualità e volume.",
  effective_level: 2,
  state: "attivo",
  current: [],
  next: [],
  missing: [],
  adaptation_mode: "automatico",
  adaptation_mode_is_default: true,
};

/** Dev-only fixtures for the W1-A screens (`/dev/screens/a?id=<mock-up id>`). */
export function FixturesA({ id }: { id: string }) {
  const [ready] = useState(() => {
    // Mock-up answers, so the forms show filled the way the reference does.
    useOnboarding.getState().set({
      birthYear: "1993",
      height: "178",
      weight: "72",
      sex: "uomo",
      experience: "3_piu",
      runsPerWeek: 4,
      injuries: [],
      goalKind: "mezza",
      raceName: "Mezza di Milano",
      raceDate: shiftDateKey(toDateKey(new Date()), 107),
      targetTime: "1:38:00",
      days: [0, 1, 2, 4, 6],
      longDay: 6,
      weekdayTime: "60",
    });
    return true;
  });
  if (!ready) return null;

  switch (id) {
    case "avvio":
      return <AppStartStage />;
    case "benvenuto":
      return <Welcome />;
    case "su_di_te":
      return <AboutStep seed={false} />;
    case "come_corri":
      return <RunningStep />;
    case "garmin":
      return <WatchConnect track="dev" sub={stepLabel(3)} back="/dev/screens/a" onConnected={noop} />;
    case "garmin_2fa":
      return <WatchConnect track="dev" sub={stepLabel(3)} back="/dev/screens/a" onConnected={noop} initialMfa />;
    case "import":
      return <HistoryStageView step={1} runs={14} done={false} onContinue={noop} />;
    case "import_done":
      return <HistoryStageView step={2} runs={42} done onContinue={noop} />;
    case "strava":
      return <StravaConnect track="dev" sub={stepLabel(3)} back="/dev/screens/a" returnTo="/dev/screens/a" onLater={noop} fixture={{ watch: true, strava: false }} />;
    case "obiettivo":
      return <GoalStep />;
    case "livello":
      return <AvailabilityStep level={LEVEL} />;
    case "generazione":
      return <GenerationStageView step={1} done={false} onOpen={noop} />;
    case "generazione_done":
      return <GenerationStageView step={2} done onOpen={noop} />;
    case "scelta":
      return <ChoiceStep />;
    case "server":
      return <ServerWakingStage step={1} done={false} onDismiss={noop} />;
    default:
      return <AppFixtures id={id} />;
  }
}

/** States shown inside the app frame. */
function AppFixtures({ id }: { id: string }) {
  switch (id) {
    case "vuoto":
      return (
        <div style={{ minHeight: "calc(100dvh - 32px)", display: "flex", flexDirection: "column" }}>
          <ScreenHeader variant="large" title={<><span className="t-ser">Ciao</span> Samuele</>} />
          <NoPlanState />
        </div>
      );
    case "caricamento":
      return <ScreenSkeleton />;
    case "offline":
      return (
        <div style={{ minHeight: "calc(100dvh - 32px)", display: "flex", flexDirection: "column" }}>
          <OfflineBanner forceVisible message="Ti mostro i dati di stamattina." />
          <OfflineState onRetry={noop} />
        </div>
      );
    case "errore":
      return (
        <div style={{ minHeight: "calc(100dvh - 32px)", display: "flex", flexDirection: "column" }}>
          <ScreenHeader title="" back="/dev/screens/a" />
          <WatchErrorState onRetry={noop} />
        </div>
      );
    default:
      return (
        <div style={{ padding: 24 }}>
          <p>Fixture sconosciuta: {id}</p>
          <Button href="/dev/screens/a?id=benvenuto">Benvenuto</Button>
        </div>
      );
  }
}
