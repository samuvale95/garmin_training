"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useToast } from "@/components/v2";
import { SingleView } from "@/components/v2/piano/ProgramScreens";
import { weekdayName } from "@/components/v2/piano/sessionInfo";
import { ApiError } from "@/lib/apiClient";
import { isPlanLimitsConfirmation } from "@/lib/errorText";
import { useSavePlanSession, useZoneRecalibration } from "@/lib/queries";
import { shiftDateKey } from "@/lib/sessionVisuals";
import { useScreenReady } from "@/lib/useScreenReady";
import { useTodayKey } from "@/lib/today";

function whenOptions(t: string) {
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

/** `singolo`: one run outside the program. Saved in the calendar; a connected watch gets
 * it from the automatic push. */
export default function SingleSessionPage() {
  useScreenReady(true);
  const today = useTodayKey();
  const router = useRouter();
  const toast = useToast();
  const zones = useZoneRecalibration();
  const save = useSavePlanSession();
  // Set when the server cannot check everything: the next tap on the same run confirms it.
  const [toConfirm, setToConfirm] = useState<{ run: string; why: string } | null>(null);
  const failed = save.error instanceof ApiError ? [save.error.message, ...save.error.details].join(" ") : "Non sono riuscito a salvarla. Riprova.";
  return (
    <SingleView
      whenOptions={whenOptions(today)}
      zones={zones.data?.zones?.length ? zones.data.zones : null}
      saving={save.isPending}
      error={save.isError && !toConfirm ? failed : null}
      confirmation={toConfirm}
      onSend={async (session) => {
        if (save.isPending) return;
        const run = JSON.stringify(session);
        try {
          await save.mutateAsync({ session, acknowledge: toConfirm?.run === run || undefined });
          toast.show("Seduta salvata nel calendario.");
          router.push(`/week?date=${session.date}`);
        } catch (err) {
          const missing = err instanceof ApiError && isPlanLimitsConfirmation(err.status, err.message);
          setToConfirm(missing ? { run, why: err.details.join(" ") } : null);
        }
      }}
    />
  );
}
