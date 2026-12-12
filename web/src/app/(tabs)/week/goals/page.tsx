"use client";

import { Suspense } from "react";
import { GoalsScreen } from "@/components/v2/goals/GoalsScreen";

export default function GoalsPage() {
  return (
    <Suspense fallback={null}>
      <GoalsScreen />
    </Suspense>
  );
}
