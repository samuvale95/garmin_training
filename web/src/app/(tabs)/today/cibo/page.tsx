"use client";

import { Suspense, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useToast } from "@/components/v2";
import { PastoScreen, type MealOption } from "@/components/v2/oggi/Cibo";
import { useDeleteEntry, useDescribeMeal, useLogPhoto, useUpdateEntry } from "@/lib/queries";
import { useScreenReady } from "@/lib/useScreenReady";
import { useTodayKey } from "@/lib/today";

const MEALS: readonly MealOption[] = [
  { value: "colazione", label: "Colazione" },
  { value: "pranzo", label: "Pranzo" },
  { value: "spuntino", label: "Spuntino" },
  { value: "cena", label: "Cena" },
];

/** The meal the clock suggests. */
function mealNow(): string {
  const d = new Date();
  const m = d.getHours() * 60 + d.getMinutes();
  if (m < 10 * 60 + 30) return "colazione";
  if (m < 15 * 60) return "pranzo";
  if (m < 18 * 60 + 30) return "spuntino";
  return "cena";
}

function Pasto() {
  const params = useSearchParams();
  const router = useRouter();
  const toast = useToast();
  const describe = useDescribeMeal();
  const photo = useLogPhoto();
  const update = useUpdateEntry();
  const remove = useDeleteEntry();
  const today = useTodayKey();
  const date = params.get("date") ?? today;
  const legacyDiary = params.get("view") === "diary";
  useScreenReady(!legacyDiary);

  // Old links (/nutrition?view=diary, /body/fuel/diario) land here through the redirects.
  useEffect(() => {
    if (legacyDiary) router.replace(`/today/cibo/diario?date=${encodeURIComponent(date)}`);
  }, [legacyDiary, date, router]);
  if (legacyDiary) return null;

  const requested = params.get("meal");
  const initial = requested && MEALS.some((m) => m.value === requested) ? requested : mealNow();
  return (
    <PastoScreen
      meals={MEALS}
      initialMeal={initial}
      actions={{
        describe: (text) => describe.mutateAsync({ text, date }),
        photo: (file) => photo.mutateAsync({ file, date }),
        save: async (entry, fields) => {
          if (fields) await update.mutateAsync({ id: entry.id, ...fields });
        },
        discard: async (entry) => {
          await remove.mutateAsync(entry.id);
        },
      }}
      onSaved={(label) => {
        toast.show(`${label} salvato`);
        router.push(`/today/cibo/diario?date=${encodeURIComponent(date)}`);
      }}
    />
  );
}

/** Segna un pasto (mock-up pasto). */
export default function Page() {
  return (
    <Suspense>
      <Pasto />
    </Suspense>
  );
}
