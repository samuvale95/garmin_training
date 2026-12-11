"use client";

import { useState } from "react";
import { PianoView, type WeekDay } from "@/components/v2/piano/WeekScreen";
import { DayDetailView, MissedView, MoveSheet } from "@/components/v2/piano/DayScreens";
import { ImportView, NewProgramView, ProgramsView, SingleView } from "@/components/v2/piano/ProgramScreens";
import { DraftView, GenerationStage, GoalStep, PrefStep, SummaryStep, TimeStep } from "@/components/v2/piano/CreateScreens";
import { DeletionsView, DiffView, PushOkView, PushStage, RateLimitView } from "@/components/v2/piano/WatchScreens";
import { defaultCreateState, racePhases, type CreateState } from "@/components/v2/piano/createPlan";
import { finalPace, sessionSegments } from "@/components/v2/piano/sessionInfo";
import { useScreenReady } from "@/lib/useScreenReady";
import type { TrainingSession, ZoneBoundary } from "@/lib/types";

const noop = () => {};

const PROG: TrainingSession = {
  date: "2026-05-15",
  sport: "running",
  title: "Progressivo 50′",
  steps: [
    { type: "interval", duration_type: "time", duration_value: 20, target_pace: { slower_sec_per_km: 350, faster_sec_per_km: 345 }, note: "Facile" },
    { type: "interval", duration_type: "time", duration_value: 15, target_pace: { slower_sec_per_km: 315, faster_sec_per_km: 310 }, note: "Medio" },
    { type: "interval", duration_type: "time", duration_value: 15, target_pace: { slower_sec_per_km: 295, faster_sec_per_km: 290 }, note: "Veloce" },
  ],
};

const ZONES: ZoneBoundary[] = [1, 2, 3, 4, 5].map((n) => ({
  zone_number: n,
  name: `Z${n}`,
  hr_min: 100 + n * 15,
  hr_max: 114 + n * 15,
  pace_min_sec: 400 - n * 25,
  pace_max_sec: 415 - n * 25,
  hr_range_formatted: "",
  pace_range_formatted: "",
  description: "",
}));

const DAYS: WeekDay[] = [
  { key: "2026-05-11", weekday: "LUN", day: 11, isToday: false, items: [{ id: "a", title: "Lento", glyph: "lento", status: "fatta", value: "45′", href: "#", draggable: false }] },
  { key: "2026-05-12", weekday: "MAR", day: 12, isToday: false, items: [{ id: "b", title: "Salite", glyph: "salite", status: "saltata", value: "8×45″", href: "#", draggable: true }] },
  { key: "2026-05-13", weekday: "MER", day: 13, isToday: true, items: [{ id: "c", title: "Soglia", glyph: "soglia", status: "oggi", value: "3×2 km", href: "#", draggable: true }] },
  { key: "2026-05-14", weekday: "GIO", day: 14, isToday: false, items: [] },
  { key: "2026-05-15", weekday: "VEN", day: 15, isToday: false, items: [{ id: "d", title: "Progressivo", glyph: "progressivo", status: "futura", value: "50′", href: "#", draggable: true }] },
  { key: "2026-05-16", weekday: "SAB", day: 16, isToday: false, items: [] },
  { key: "2026-05-17", weekday: "DOM", day: 17, isToday: false, items: [{ id: "e", title: "Lungo", glyph: "lungo", status: "futura", value: "16 km", href: "#", draggable: true }] },
];

const STATE: CreateState = { ...defaultCreateState(new Date("2026-12-11T12:00:00")), date: "2027-06-14", target: "preciso", time: "44:59", likes: ["Ripetute", "Progressivi", "Lunghi lenti"], extra: ["Forza 1 volta"], avoid: ["Doppie sedute"] };
const CREDIT = { left: 1, limit: 1, when: "a dicembre", exhaustedLabel: null };

function Fixture({ id }: { id: string }) {
  const [state, setState] = useState(STATE);
  const set = (p: Partial<CreateState>) => setState((s) => ({ ...s, ...p }));
  const segs = sessionSegments(PROG);
  switch (id) {
    case "piano":
      return <PianoView sub="Settimana 6 di 12" range="11 – 17 maggio" kmDone={28} kmPlanned={46} sessionsDone={2} sessionsTotal={5} days={DAYS} direction={0} pageKey="w" onPrev={noop} onNext={noop} onMove={noop} hint="Tieni premuta una seduta per cambiarle giorno." />;
    case "giorno":
      return <DayDetailView title="Venerdì 15" sub="Settimana 6" kicker="Venerdì, corsa" heroLines={["Progressivo", "50′"]} minutes={50} km={9.4} finalPace={finalPace(segs)} segments={segs} detailHref="#" onMove={noop} />;
    case "giorno_sposta":
      return (
        <>
          <DayDetailView title="Venerdì 15" sub="Settimana 6" kicker="Venerdì, corsa" heroLines={["Progressivo", "50′"]} minutes={50} km={9.4} finalPace={finalPace(segs)} segments={segs} detailHref="#" onMove={noop} />
          <MoveSheet
            open
            onClose={noop}
            mode="sposta"
            onMode={noop}
            fromKey="2026-05-15"
            picked="2026-05-16"
            onPick={noop}
            check={{ state: "ok" }}
            moving={false}
            onConfirm={noop}
            edits={{ left: 2, limit: 3, when: "fino al 18 maggio" }}
            adaptHref="#"
            strip={DAYS.map((d) => ({ key: d.key, initial: d.weekday[0], day: d.day, busy: d.items.length > 0, disabled: d.key < "2026-05-13" || d.key === "2026-05-15" }))}
          />
        </>
      );
    case "giorno_saltato":
      return <MissedView title="Martedì 12" sub="Saltata" sessionTitle="Salite 8×45″" recover={{ key: "2026-05-14", free: true, warning: null }} busy={false} onRecover={noop} onLeave={noop} onPick={noop} />;
    case "programmi":
      return (
        <ProgramsView
          loading={false}
          active={[{ id: "1", name: "Mezza di Milano", sub: "Settimana 6 di 12, fino al 28 marzo", pct: 50 }]}
          inactive={[]}
          drafts={[
            { id: "a", name: "Base invernale", sub: "8 settimane, su misura", status: "Da correggere" },
            { id: "b", name: "Ripresa dopo pausa", sub: "4 settimane, da file", status: "Pronta" },
          ]}
          onOpen={noop}
        />
      );
    case "nuovo":
      return <NewProgramView credit={CREDIT} />;
    case "nuovo_finito":
      return <NewProgramView credit={{ left: 0, limit: 1, when: "torna il 1° gennaio", exhaustedLabel: "Torna disponibile il 1° gennaio" }} />;
    case "importa":
      return <ImportView file={{ name: "piano_primavera.yaml", summary: "12 settimane trovate, 46 sedute" }} parsing={false} saving={false} error={null} onFile={noop} onCreate={noop} />;
    case "singolo":
      return <SingleView whenOptions={[{ value: "2026-12-11", label: "Oggi" }, { value: "2026-12-12", label: "Domani" }, { value: "2026-12-13", label: "Domenica" }]} zones={ZONES} saving={false} error={null} onSend={noop} />;
    case "crea_obiettivo":
      return <GoalStep state={state} set={set} onBack={noop} onNext={noop} prediction={{ now: "47:10", weeks: 26, verdict: "In linea", tone: "ok" }} timeError={null} />;
    case "crea_tempo":
      return <TimeStep state={state} set={set} onBack={noop} onNext={noop} />;
    case "crea_pref":
      return <PrefStep state={state} set={set} onBack={noop} onNext={noop} />;
    case "crea_riepilogo": {
      const { phases, weeks } = racePhases(state.date, new Date("2026-12-11T12:00:00"));
      return <SummaryStep state={state} phases={phases} weeks={weeks} growthPct={7} credit={CREDIT} busy={false} error={null} quotaError={null} onBack={noop} onCreate={noop} />;
    }
    case "crea_quota": {
      const { phases, weeks } = racePhases(state.date, new Date("2026-12-11T12:00:00"));
      return <SummaryStep state={state} phases={phases} weeks={weeks} growthPct={7} credit={{ left: 0, limit: 1, when: "torna il 1° gennaio", exhaustedLabel: "Torna disponibile il 1° gennaio" }} busy={false} error={null} quotaError="Il piano su misura di questo mese è già stato usato. Torna il 1° gennaio: intanto puoi importare un file o comporlo tu." onBack={noop} onCreate={noop} />;
    }
    case "generazione_piano":
      return <GenerationStage step={1} done={false} onLeave={noop} />;
    case "bozza":
      return (
        <DraftView
          name="10 km in 44:59"
          volume={{ values: [120, 135, 150, 115, 160, 175, 150, 185, 160, 110], axis: ["S1", "S5", "S10"], label: "Minuti a settimana fino all'obiettivo" }}
          conflicts={["Settimana 3: due sedute dure in giorni di fila (martedì e mercoledì)."]}
          warnings={[]}
          weeks={[
            { label: "Settimana 1", value: "4 sedute, 24 km" },
            { label: "Settimana 2", value: "4 sedute, 28 km" },
            { label: "Settimana 3", value: "4 sedute, 31 km" },
          ]}
          error={null}
          busy={false}
          canActivate
          editHref="#"
          onActivate={noop}
          onDelete={noop}
        />
      );
    case "invio_diff":
      return (
        <DiffView
          intro="Ecco cosa cambio sul calendario del tuo orologio."
          rows={[
            { kind: "add", count: 12 },
            { kind: "change", count: 2, sub: "Mer 13, Soglia; Dom 17, Lungo" },
            { kind: "delete", count: 1, sub: "Sab 16, Lento 40′", href: "#" },
          ]}
          error={null}
          busy={false}
          canWrite
          back="#"
          onWrite={noop}
        />
      );
    case "cancellazioni":
      return <DeletionsView intro="Sull'orologio non si torna indietro. Scegli cosa togliere: quello che tieni resta com'è." items={[{ id: "1", label: "Sab 16, Lento 40′", sub: "Mai eseguita", on: true }]} onToggle={noop} onConfirm={noop} back="#" />;
    case "invio_progress":
      return <PushStage steps={["Aggiungo 12 sedute", "Cambio 2 sedute"]} step={0} progress={7 / 14} onStop={noop} onClose={noop} />;
    case "invio_ok":
      return <PushOkView written={12} failed={0} firstDay="lunedì" />;
    case "rate_limit":
      return <RateLimitView retryIn="tra 45 minuti" written={7} authFailed={false} />;
    default:
      return <p style={{ padding: 24 }}>Id sconosciuto: {id}</p>;
  }
}

export function PianoFixture({ id }: { id: string }) {
  useScreenReady(true);
  return <Fixture id={id} />;
}
