"use client";

import { Suspense, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { NewProgramView } from "@/components/v2/piano/ProgramScreens";
import { planCredit } from "@/components/v2/piano/credit";
import { useCredits } from "@/lib/queries";
import { useScreenReady } from "@/lib/useScreenReady";

function NewProgramContent() {
  const router = useRouter();
  const params = useSearchParams();
  const credits = useCredits();
  const source = params.get("source");
  // Old links (`?source=ai|import`) land on the matching road.
  useEffect(() => {
    if (source === "ai") router.replace("/week/programs/new/su-misura");
    else if (source === "import") router.replace("/week/programs/new/importa");
  }, [source, router]);
  useScreenReady(!credits.isPending);
  return <NewProgramView credit={planCredit(credits.data)} />;
}

/** `nuovo` / `nuovo_finito`. */
export default function NewProgramPage() {
  return (
    <Suspense fallback={null}>
      <NewProgramContent />
    </Suspense>
  );
}
