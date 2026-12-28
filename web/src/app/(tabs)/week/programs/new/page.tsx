"use client";

import { Suspense, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { LegacyPlanRecovery, useAddEntry } from "@/components/v2/piano/AddChoices";
import { NewProgramView } from "@/components/v2/piano/ProgramScreens";
import { useScreenReady } from "@/lib/useScreenReady";

function NewProgramContent() {
  const router = useRouter();
  const source = useSearchParams().get("source");
  const { search } = useAddEntry();
  // Old links (`?source=ai|import`) land on the matching road.
  useEffect(() => {
    if (source === "ai") router.replace("/week/programs/new/ai");
    else if (source === "import") router.replace("/week/programs/new/importa");
  }, [source, router]);
  useScreenReady(true);
  return <NewProgramView search={search} recovery={<LegacyPlanRecovery />} />;
}

/** «Aggiungi allenamento»: the single entry from Piano. */
export default function NewProgramPage() {
  return (
    <Suspense fallback={null}>
      <NewProgramContent />
    </Suspense>
  );
}
