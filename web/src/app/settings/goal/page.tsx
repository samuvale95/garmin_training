"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { LegacyRace } from "@/components/v2/goal/LegacyRace";
import { SelectedRace } from "@/components/v2/goal/SelectedRace";

function RaceGoalSettingsContent() {
  const goalId = useSearchParams().get("goalId");
  return goalId ? <SelectedRace goalId={goalId} /> : <LegacyRace />;
}

export default function RaceGoalSettingsPage() {
  return (
    <Suspense fallback={null}>
      <RaceGoalSettingsContent />
    </Suspense>
  );
}
