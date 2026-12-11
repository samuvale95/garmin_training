"use client";

import { useRouter } from "next/navigation";
import { useToast } from "@/components/v2";
import { SingleView } from "@/components/v2/piano/ProgramScreens";
import { weekdayName } from "@/components/v2/piano/sessionInfo";
import { useSavePlanSession, useZoneRecalibration } from "@/lib/queries";
import { shiftDateKey, toDateKey } from "@/lib/sessionVisuals";
import { useScreenReady } from "@/lib/useScreenReady";

function whenOptions(today = new Date()) {
  const t = toDateKey(today);
  const opts = [
    { value: t, label: "Oggi" },
    { value: shiftDateKey(t, 1), label: "Domani" },
  ];
  // The coming weekend day not already listed.
  for (let i = 2; i < 8; i++) {
    const k = shiftDateKey(t, i);
    const day = new Date(`${k}T12:00:00`).getDay();
    if (day === 6 || day === 0) {
      const name = weekdayName(k);
      opts.push({ value: k, label: name.charAt(0).toUpperCase() + name.slice(1) });
      break;
    }
  }
  return opts;
}

/** `singolo`: one run outside the program, straight to the watch (automatic push). */
export default function SingleSessionPage() {
  useScreenReady(true);
  const router = useRouter();
  const toast = useToast();
  const zones = useZoneRecalibration();
  const save = useSavePlanSession();
  return (
    <SingleView
      whenOptions={whenOptions()}
      zones={zones.data?.zones?.length ? zones.data.zones : null}
      saving={save.isPending}
      error={save.isError ? "Non sono riuscito a salvarla. Riprova." : null}
      onSend={async (session) => {
        try {
          await save.mutateAsync({ session });
          toast.show("Seduta mandata all'orologio.");
          router.push(`/week?date=${session.date}`);
        } catch {
          /* shown above */
        }
      }}
    />
  );
}
