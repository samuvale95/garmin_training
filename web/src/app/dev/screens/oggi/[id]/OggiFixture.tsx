"use client";

import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Segmented, Switch } from "@/components/v2";
import { SessionAnim } from "@/components/v2/RunnerAnim";
import { SESSION_ANIMATIONS, type SessionAnimationKind } from "@/lib/sessionVisuals";
import { usePassoStore } from "@/lib/store";
import { THEMES, useTheme } from "@/lib/theme";
import { DiarioScreen, FestaScreen, PastoScreen } from "@/components/v2/oggi/Cibo";
import { ArrivalStage } from "@/components/v2/oggi/Pull";
import { TodayScreen } from "@/components/v2/oggi/TodayScreen";
import { TodaySheets } from "@/components/v2/oggi/TodaySheets";
import type { SheetId, TodayVM } from "@/components/v2/oggi/viewModel";
import { useMounted } from "@/lib/hydration";
import { useScreenReady } from "@/lib/useScreenReady";
import type { FoodEntry } from "@/lib/types";
import { DATE, DAYS, FOOD, VARIANT, vmFor } from "./states";
const SHEET_FOR: Partial<Record<string, SheetId>> = {
  fasi: "fasi",
  garmin_stato: "garmin_stato",
  sposta: "sposta",
  adatta: "adatta",
  quota_finita: "quota_finita",
  cibo: "cibo",
  checkin: "checkin",
  checkin_dolore: "checkin",
};

const ENTRY: FoodEntry = {
  id: 1,
  date: DATE,
  logged_at: `${DATE}T12:40:00`,
  source: "text",
  description: "Pasta al pomodoro e un’insalata",
  kcal: 620,
  carb_g: 85,
  protein_g: 18,
  fat_g: 14,
  confidence: "medium",
  corrected: false,
  portion: 1,
  image_url: null,
};

const wait = <T,>(v: T) => new Promise<T>((r) => setTimeout(() => r(v), 300));

export function OggiFixture({ id }: { id: string }) {
  return (
    <Suspense>
      <Fixture id={id} />
    </Suspense>
  );
}

function Animazioni() {
  const { theme, setPref } = useTheme();
  const reduced = usePassoStore((s) => s.prefs.menoMovimento);
  const setPrefMotion = usePassoStore((s) => s.setPref);
  // Recognition test: ?blind=<seed> shuffles and drops the labels, ?size=68 is the Oggi card.
  const params = useSearchParams();
  const seed = Number(params.get("blind") ?? 0);
  const card = params.get("size") === "68";
  const kinds = Object.keys(SESSION_ANIMATIONS) as SessionAnimationKind[];
  if (seed) {
    const mix = (i: number) => Math.abs(Math.sin(seed * 97 + i * 131)) % 1;
    const order = kinds.map((kind, i) => [mix(i), kind] as const).sort((a, b) => a[0] - b[0]);
    return (
      <div className="page" style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 8, color: "var(--ink)" }}>
        {order.map(([, kind], i) => (
          <figure key={kind} data-answer={kind} style={{ margin: 0, padding: 4, textAlign: "center", border: "1px solid var(--border)" }}>
            <SessionAnim kind={kind} compact={card} width={card ? (kind === "nuoto" ? 108 : kind === "forza" ? 86 : 68) : "100%"} ground={false} style={{ marginInline: "auto" }} />
            <figcaption>{i + 1}</figcaption>
          </figure>
        ))}
      </div>
    );
  }
  return (
    <div className="page">
      <h1 className="t-disp">Animazioni delle sedute</h1>
      <Segmented label="Tema" value={theme} onChange={setPref} options={THEMES.map((value) => ({
        value,
        label: value[0].toUpperCase() + value.slice(1),
      }))} />
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBlock: 16 }}>
        <span>Meno movimento</span>
        <Switch label="Meno movimento" checked={reduced} onChange={(value) => setPrefMotion("menoMovimento", value)} />
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 12 }}>
        {kinds.map((kind) => (
          <figure key={kind} style={{ margin: 0, padding: 12, textAlign: "center", border: "1px solid var(--border)", borderRadius: "var(--r-card)" }}>
            <SessionAnim kind={kind} width="min(88px, 75%)" ground={false} style={{ marginInline: "auto" }} />
            <figcaption>{SESSION_ANIMATIONS[kind].label}</figcaption>
          </figure>
        ))}
      </div>
    </div>
  );
}

function Fixture({ id }: { id: string }) {
  const params = useSearchParams();
  const state = params.get("state");
  useScreenReady(true);
  const [sheet, setSheet] = useState<SheetId | null>(SHEET_FOR[id] ?? null);
  // A moment is remembered in the browser: the server cannot draw it.
  const mounted = useMounted();

  if (id === "animazioni") return <Animazioni />;
  if (id === "sync") return <ArrivalStage step={2} done={false} kicker="Corsa di stamattina" onClose={() => undefined} />;
  if (id === "festa") return <FestaScreen vm={{ streak: 6, done: 5, planned: 5, minutes: 262, days: [true, false, true, true, false, true, true] }} />;
  if (id === "pasto")
    return (
      <PastoScreen
        meals={[
          { value: "colazione", label: "Colazione" },
          { value: "pranzo", label: "Pranzo" },
          { value: "spuntino", label: "Spuntino" },
          { value: "cena", label: "Cena" },
        ]}
        initialMeal="pranzo"
        initialEntry={ENTRY}
        actions={{ describe: () => wait(ENTRY), photo: () => wait(ENTRY), save: () => wait(undefined), discard: () => wait(undefined) }}
        onSaved={() => undefined}
      />
    );
  if (id === "diario")
    return (
      <DiarioScreen
        vm={{
          dateLabel: "Mercoledì 13",
          carb: { logged: 147, target: [300, 360] },
          protein: { logged: 82, target: [110, 130] },
          rows: [
            { key: "c", label: "Colazione", sub: "07:00 · Pane, miele e una banana", value: "62 g carbo" },
            { key: "p", label: "Pranzo", sub: "12:40 · Pasta al pomodoro e un’insalata", value: "85 g carbo" },
            { key: "s", label: "Spuntino", sub: "Da segnare", value: "—", href: "/today/cibo?meal=spuntino" },
          ],
          history: { values: [310, 352, 280, 371, 340, 362, 318, 349, 366, 296, 336, 354, 371, 147], labels: ["14 gg", "oggi"] },
          loading: false,
          error: false,
        }}
      />
    );

  // Preview switches: ?state=loading, ?units=mi, ?anim=nuoto.
  const units = params.get("units") === "mi" ? "mi" : "km";
  const anim = params.get("anim") as SessionAnimationKind | null;
  const base = vmFor(id, state, units);
  const vm: TodayVM =
    state === "loading" && !base.post
      ? { ...base, mode: "loading", week: null, loadingShape: id === "riposo" ? "rest" : "pre" }
      : { ...base, moment: mounted ? base.moment : null, session: base.session && anim ? { ...base.session, animation: anim } : base.session };
  const trained = vm.mode === "post";
  return (
    <>
      <TodayScreen vm={vm} avatarInitials="S" actions={{ openSheet: setSheet, applyProposal: () => undefined, keepSession: () => undefined, answerAdaptation: () => undefined, addManual: () => undefined }} />
      <TodaySheets
        sheet={sheet}
        setSheet={setSheet}
        session={vm.session}
        move={{
          data: {
            title: vm.session?.title ?? "",
            phases: vm.session?.phases ?? [],
            days: DAYS,
            editable: true,
            credits: { left: id === "quota_finita" ? 0 : 2, limit: 3, reset: "fino a lunedì", unlimited: false },
          },
          actions: {
            checkMove: () => wait({ warnings: [], adapted: null }),
            move: () => wait(true),
            skip: () => undefined,
            generate: () => wait(VARIANT),
            applyVariant: () => wait(true),
          },
        }}
        checkin={{
          date: DATE,
          dayLabel: "oggi",
          trained,
          existing: id === "checkin_dolore" ? { date: DATE, effort: "dura", body: "dolore", pain_area: "polpaccio" } : null,
          onSave: () => wait(undefined),
        }}
        food={{ advice: "Giorno di qualità: carboidrati alti, circa 6 g per kg.", rows: FOOD, loading: false, error: false }}
        initial={id === "sposta" ? { pick: "2026-05-14" } : id === "adatta" ? { preset: "heavy_legs", proposal: VARIANT } : undefined}
      />
    </>
  );
}
