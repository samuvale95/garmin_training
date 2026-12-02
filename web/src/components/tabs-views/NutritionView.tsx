"use client";

import { dis } from "@/lib/disabled";
import { markFlowComplete, useFlowTracking } from "@/lib/useTracking";
import { useRef, useState, type ChangeEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { safeReturnHref } from "@/lib/navigation";
import { Skeleton } from "@/components/motion/primitives";
import { EmptyState, RowLink } from "@/components/ui";
import { ChevronLeft, ChevronRight, PencilIcon, CameraIcon, UtensilsIcon } from "@/components/Icons";
import { FuelCorrectionSheet, PortionPicker, macroAtPortion } from "@/components/FuelCorrectionSheet";
import { DayEnergyCard } from "@/components/DayEnergyCard";
import { MealList } from "@/components/FuelBlocks";
import { FuelDayPlan } from "@/components/FuelDayPlan";
import { useTrainingSlot } from "@/lib/trainingHabits";
import { FuelReminderCard } from "@/components/FuelReminderCard";
import { useMountOnce } from "@/lib/motion";
import { formatFullDate } from "@/lib/format";
import { useCalendarAccess } from "@/lib/guards";
import { ComposeScreen, EstimatingScreen, ReviewScreen, FailedScreen, emptyComposeData, type ComposeData } from "@/components/MealFlowScreens";
import {
  useAddManualEntry,
  useDeleteEntry,
  useDescribeMeal,
  useFoodDay,
  useFoodHistory,
  useAthleteLevel,
  useDayEnergy,
  useFuelNarrative,
  useFuelStatus,
  useFuelTargets,
  useFuelTargetsForDates,
  useLogPhoto,
  useRefreshServerData,
  useUpdateEntry,
  useWorkouts,
} from "@/lib/queries";
import { usePassoStore } from "@/lib/store";
import { isoWeekNumber, shiftDateKey, toDateKey, weekBounds, workoutsToSessions } from "@/lib/sessionVisuals";
import { PullToRefresh } from "@/components/PullToRefresh";
import type { FoodEntry, TrainingSession } from "@/lib/types";
import { useScreenReady } from "@/lib/useScreenReady";

type Preview = { kind: "photo"; url: string } | { kind: "text"; text: string };

type Flow =
  | { kind: "idle" }
  | { kind: "compose" }
  | { kind: "estimating"; preview: Preview }
  | { kind: "photo-error"; preview: Extract<Preview, { kind: "photo" }> }
  | { kind: "review"; entry: FoodEntry; preview: Preview }
  | { kind: "failed"; entry: FoodEntry; preview: Preview };

const THUMBNAIL_MAX_SIDE = 160;
const THUMBNAIL_QUALITY = 0.5;

function createThumbnail(file: File): Promise<Blob | null> {
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, THUMBNAIL_MAX_SIDE / Math.max(img.width, img.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        URL.revokeObjectURL(objectUrl);
        resolve(null);
        return;
      }
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      canvas.toBlob(
        (blob) => {
          URL.revokeObjectURL(objectUrl);
          resolve(blob);
        },
        "image/jpeg",
        THUMBNAIL_QUALITY
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(null);
    };
    img.src = objectUrl;
  });
}

export function NutritionView() {
  const animate = useMountOnce("nutrition-view");
  const access = useCalendarAccess();
  const refreshMutation = useRefreshServerData();
  const manualWeight = usePassoStore((s) => s.manualWeight);
  const calendarToday = toDateKey(new Date());
  const params = useSearchParams();
  const router = useRouter();
  const requestedDate = params.get("date");
  const today = requestedDate && /^\d{4}-\d{2}-\d{2}$/.test(requestedDate) && !Number.isNaN(new Date(`${requestedDate}T12:00:00`).getTime()) ? requestedDate : calendarToday;
  const view = params.get("view") === "diary" ? "diary" : params.get("view") === "week" ? "week" : "plan";
  const from = safeReturnHref(params.get("from"), "");
  const openRequested = params.get("log") === "1";
  const [logOpen, setLogOpen] = useState(openRequested);
  function setDay(date: string) { if (date) router.replace(`/nutrition?date=${date}&view=${view}`, { scroll: false }); }
  function setView(next: string) { router.replace(`/nutrition?date=${today}&view=${next}`, { scroll: false }); }
  function finishMeal() { markFlowComplete("meal"); closeFlow(); setLogOpen(false); if (from) router.push(from); else setView("diary"); }

  const liveMode = !access.plan && access.garminConnected;
  const workoutsQuery = useWorkouts(today, shiftDateKey(today, 2), liveMode);
  const sessions = access.plan ? access.plan.sessions : workoutsToSessions(workoutsQuery.data?.workouts ?? []);

  const sessionsReady = access.ready && (!liveMode || !workoutsQuery.isPending);
  // When today's session happens -- the user's habit for this weekday unless they said
  // otherwise for today. Targets wait for it, or they would be asked for twice.
  const training = useTrainingSlot(today, access.ready);
  const fuelQuery = useFuelTargets(today, sessions, manualWeight?.weightKg, sessionsReady && training.ready, training.slot);
  useScreenReady(sessionsReady && (view !== "plan" || fuelQuery.isError || !!fuelQuery.data), "/nutrition");
  const statusQuery = useFuelStatus(today, manualWeight?.weightKg, sessionsReady);
  const level = useAthleteLevel();
  const showEnergy = (level.data?.level ?? 2) > 1;
  const dayEnergy = useDayEnergy(today, access.ready);
  const narrativeQuery = useFuelNarrative(today, sessions, manualWeight?.weightKg, sessionsReady && !!fuelQuery.data);
  const dayQuery = useFoodDay(today);
  const logPhoto = useLogPhoto();
  const describeMeal = useDescribeMeal();
  const addManualEntry = useAddManualEntry();
  const deleteEntry = useDeleteEntry();

  const fileInputRef = useRef<HTMLInputElement>(null);
  const photoRef = useRef<{ file: File; thumbnail: Blob | null; date: string } | null>(null);
  const requestIdRef = useRef(0);
  const cancelledRef = useRef(false);
  const [flow, setFlow] = useState<Flow>({ kind: "idle" });
  const [composeData, setComposeData] = useState<ComposeData>(emptyComposeData);
  const [flowError, setFlowError] = useState<string | null>(null);
  useFlowTracking("meal", flow.kind);
  const [correcting, setCorrecting] = useState<FoodEntry | null>(null);

  const logDate = today;
  const mealError = logPhoto.error ?? describeMeal.error ?? addManualEntry.error ?? deleteEntry.error;

  function openCamera() {
    fileInputRef.current?.click();
  }

  function onFileSelected(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    const preview: Preview = { kind: "photo", url: URL.createObjectURL(file) };
    photoRef.current = { file, thumbnail: null, date: logDate };
    setFlowError(null);
    cancelledRef.current = false;
    const requestId = ++requestIdRef.current;
    setFlow({ kind: "estimating", preview });

    createThumbnail(file).then((thumbnail) => {
      if (requestId !== requestIdRef.current || cancelledRef.current) return;
      photoRef.current = { file, thumbnail, date: logDate };
      logPhoto.mutate({ file, date: logDate, thumbnail }, estimateHandlers(preview, requestId));
    });
  }

  function estimateHandlers(preview: Preview, requestId: number) {
    return {
      onSuccess: (entry: FoodEntry) => {
        if (requestId !== requestIdRef.current || cancelledRef.current) {
          // The request already created a row; remove it only after the user cancelled it.
          deleteEntry.mutate(entry.id);
          return;
        }
        setFlowError(null);
        setFlow(entry.confidence != null ? { kind: "review", entry, preview } : { kind: "failed", entry, preview });
      },
      onError: (error: Error) => {
        if (requestId !== requestIdRef.current || cancelledRef.current) return;
        setFlowError(error.message || "La stima non è riuscita. Riprova.");
        setFlow(preview.kind === "text" ? { kind: "compose" } : { kind: "photo-error", preview });
      },
    };
  }

  function saveManualEntry(fields: { description: string; carb: string; protein: string; fat: string; kcal: string }) {
    setFlowError(null);
    const asNumber = (raw: string) => (raw === "" ? null : Number(raw));
    addManualEntry.mutate(
      {
        date: logDate,
        description: fields.description.trim() || null,
        carb_g: asNumber(fields.carb),
        protein_g: asNumber(fields.protein),
        fat_g: asNumber(fields.fat),
        kcal: asNumber(fields.kcal),
      },
      { onSuccess: finishMeal, onError: (error) => setFlowError(error.message || "Salvataggio non riuscito. Riprova.") }
    );
  }

  function submitDescription(text: string) {
    const preview: Preview = { kind: "text", text };
    setFlowError(null);
    cancelledRef.current = false;
    const requestId = ++requestIdRef.current;
    setFlow({ kind: "estimating", preview });
    describeMeal.mutate({ text, date: logDate }, estimateHandlers(preview, requestId));
  }

  function closeFlow() {
    if (flow.kind !== "idle" && flow.kind !== "compose" && flow.preview.kind === "photo") {
      URL.revokeObjectURL(flow.preview.url);
    }
    photoRef.current = null;
    setFlowError(null);
    setComposeData(emptyComposeData);
    setFlow({ kind: "idle" });
  }

  function cancelEstimating() {
    cancelledRef.current = true;
    if (flow.kind === "estimating" && flow.preview.kind === "text") {
      setFlow({ kind: "compose" });
    } else closeFlow();
  }

  function discardReview(entry: FoodEntry) {
    deleteEntry.mutate(entry.id);
    closeFlow();
  }

  function retry(entry: FoodEntry, preview: Preview) {
    setFlowError(null);
    deleteEntry.mutate(entry.id, {
      onSuccess: () => {
        closeFlow();
        if (preview.kind === "photo") requestAnimationFrame(openCamera);
        else { setComposeData({ ...emptyComposeData, text: preview.text }); setFlow({ kind: "compose" }); }
      },
      onError: (error) => setFlowError(error.message || "Non sono riuscito a rimuovere il tentativo. Riprova."),
    });
  }

  function retryPhoto(preview: Extract<Preview, { kind: "photo" }>) {
    const photo = photoRef.current;
    if (!photo) return;
    setFlowError(null);
    cancelledRef.current = false;
    const requestId = ++requestIdRef.current;
    setFlow({ kind: "estimating", preview });
    logPhoto.mutate(photo, estimateHandlers(preview, requestId));
  }

  if (flow.kind === "compose") {
    return (
      <ComposeScreen
        onCancel={() => setFlow({ kind: "idle" })}
        onSubmit={submitDescription}
        onSaveManual={saveManualEntry}
        saving={addManualEntry.isPending}
        data={composeData}
        onChange={setComposeData}
        error={flowError}
      />
    );
  }
  if (flow.kind === "estimating") {
    return <EstimatingScreen preview={flow.preview} onCancel={cancelEstimating} />;
  }
  if (flow.kind === "photo-error") {
    return <div className="page"><p className="ux-error" role="alert">{flowError || "La stima non è riuscita. Riprova."}</p><div className="actions"><button className="btn" data-track="nutrition.retry-photo" onClick={() => retryPhoto(flow.preview)}>Riprova la foto</button><button className="btn" data-track="nutrition.cancel-photo" onClick={closeFlow}>Annulla</button></div></div>;
  }
  if (flow.kind === "review") {
    return <ReviewScreen entry={flow.entry} preview={flow.preview} onDiscard={() => discardReview(flow.entry)} onSaved={finishMeal} />;
  }
  if (flow.kind === "failed") {
    return (
      <FailedScreen
        preview={flow.preview}
        onRetake={() => retry(flow.entry, flow.preview)}
        onSaved={finishMeal}
        entryId={flow.entry.id}
        error={flowError}
        retaking={deleteEntry.isPending}
      />
    );
  }

  const fuel = fuelQuery.data;
  const day = dayQuery.data;
  const entries = day?.entries ?? [];
  const narrative = narrativeQuery.data?.text;

  const isToday = today === calendarToday;
  return (
    <PullToRefresh onRefresh={() => refreshMutation.mutateAsync()}>
      <div className="page">
        <header className="page-head">
          <div>
            <h1 className="page-title">Nutrizione</h1>
            <p className="page-sub">Cosa è indicato e cosa hai registrato, giorno per giorno.</p>
          </div>
          <div className="page-actions">
            <button className="btn" data-variant="primary" data-track="nutrition.register-meal" onClick={() => setLogOpen(true)}>
              <UtensilsIcon size={16} aria-hidden="true" />
              Registra pasto
            </button>
          </div>
        </header>

        <div className="week-nav" role="group" aria-label="Giornata">
          <button className="icon-btn" aria-label="Giorno precedente" data-track="nutrition.previous-day" onClick={() => setDay(shiftDateKey(today, -1))}>
            <ChevronLeft size={18} aria-hidden="true" />
          </button>
          <button className="icon-btn" aria-label="Giorno successivo" data-track="nutrition.next-day" onClick={() => setDay(shiftDateKey(today, 1))}>
            <ChevronRight size={18} aria-hidden="true" />
          </button>
          <p className="week-nav-range" style={{ margin: 0 }} aria-live="polite">
            {formatFullDate(today)}
            <small>{isToday ? "Oggi" : "Giornata selezionata"}</small>
          </p>
          <label className="field" style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <span className="sr-only">Scegli la giornata</span>
            <input type="date" value={today} onChange={(e) => setDay(e.target.value)} data-track="nutrition.date" style={{ minHeight: 40, width: "auto" }} />
          </label>
          {!isToday && <button className="btn" data-size="sm" onClick={() => setDay(calendarToday)} data-track="nutrition.today">Oggi</button>}
        </div>

        <nav className="subnav" aria-label="Sezioni nutrizione">
          <a href={`/nutrition?date=${today}&view=plan`} aria-current={view === "plan" ? "page" : undefined} onClick={(e) => { e.preventDefault(); setView("plan"); }} data-track="nutrition.plan">Piano del giorno</a>
          <a href={`/nutrition?date=${today}&view=diary`} aria-current={view === "diary" ? "page" : undefined} onClick={(e) => { e.preventDefault(); setView("diary"); }} data-track="nutrition.diary">Diario</a>
          <a href={`/nutrition?date=${today}&view=week`} aria-current={view === "week" ? "page" : undefined} onClick={(e) => { e.preventDefault(); setView("week"); }} data-track="nutrition.week">Settimana</a>
        </nav>

        {mealError && <p className="ux-error" role="alert">{mealError.message || "La registrazione non è riuscita. I dati inseriti restano disponibili: riprova."}</p>}

        {logOpen && (
          <section className="card" aria-labelledby="meal-entry-title" style={{ marginBottom: 20 }}>
            <div className="section-head">
              <h2 className="section-title" id="meal-entry-title"><span className="section-icon" aria-hidden="true"><UtensilsIcon size={18} /></span>Registra un pasto di {isToday ? "oggi" : formatFullDate(logDate)}</h2>
              <button className="btn" data-variant="quiet" data-size="sm" data-track="nutrition.close-registration" onClick={() => { setLogOpen(false); if (from) router.push(from); }}>Annulla</button>
            </div>
            <p className="card-text" style={{ marginTop: 0 }}>Scegli come inserirlo. Prima di salvare potrai correggere porzioni e valori.</p>
            <div className="actions">
              <button className="btn" data-track="nutrition.photo" {...dis(logPhoto.isPending, "in_caricamento")} onClick={openCamera}><CameraIcon size={18} aria-hidden="true" />Foto</button>
              <button className="btn" data-track="nutrition.text-manual" onClick={() => setFlow({ kind: "compose" })}><PencilIcon size={18} aria-hidden="true" />Descrizione o valori</button>
            </div>
          </section>
        )}

        {view === "plan" ? (
          fuelQuery.isError ? (
            <div role="alert" className="ux-error">
              <p>Le indicazioni non sono disponibili. Puoi continuare a registrare i pasti nel Diario.</p>
              <button className="btn" data-size="sm" data-track="nutrition.retry-plan" {...dis(fuelQuery.isFetching, "in_caricamento")} onClick={() => fuelQuery.refetch()}>Riprova</button>
            </div>
          ) : !fuel ? (
            <Skeleton height={220} radius={16} />
          ) : (
            <section aria-label="Indicazioni della giornata" className="stack">
              <p className="muted" style={{ margin: 0, fontSize: "var(--text-sm)", maxWidth: "62ch" }}>
                Indicazioni per la giornata, non pasti consumati. Gli orari degli allenamenti sono quelli previsti.
              </p>
              <FuelDayPlan fuel={fuel} status={statusQuery.data} narrative={narrative} training={training} animate={animate} />
            </section>
          )
        ) : view === "week" ? (
          <NutritionWeekSection
            today={today}
            calendarToday={calendarToday}
            sessions={sessions}
            weightKg={manualWeight?.weightKg}
            enabled={sessionsReady}
            onOpenDiary={(date) => { router.replace(`/nutrition?date=${date}&view=diary`, { scroll: false }); }}
          />
        ) : (
          <section aria-labelledby="diary-title" className="split">
            <div className="stack">
              <h2 className="section-title" id="diary-title"><span className="section-icon" aria-hidden="true"><UtensilsIcon size={18} /></span>Pasti registrati</h2>
              {dayQuery.isPending ? (
                <Skeleton height={120} radius={16} />
              ) : dayQuery.isError ? (
                <div className="ux-error" role="alert">
                  <p>Il diario non è disponibile.</p>
                  <button className="btn" data-size="sm" data-track="nutrition.retry-diary" {...dis(dayQuery.isFetching, "in_caricamento")} onClick={() => dayQuery.refetch()}>Riprova</button>
                </div>
              ) : entries.length ? (
                <MealList entries={entries} animate={animate} onSelect={setCorrecting} />
              ) : (
                <EmptyState
                  title="Nessun pasto registrato"
                  actions={<button className="btn" data-track="nutrition.empty-register" onClick={() => setLogOpen(true)}>Registra pasto</button>}
                >
                  Il diario mostra solo ciò che hai inserito: l’assenza di registrazioni non significa che tu non abbia mangiato.
                </EmptyState>
              )}
            </div>
            <aside className="stack">
              {showEnergy && dayEnergy.data && <DayEnergyCard energy={dayEnergy.data} numbers={true} animate={animate} delayMs={0} />}
              <ul className="list">
                <li>
                  <RowLink href={`/nutrition?date=${today}&view=week`} track="nutrition.diary-week" title="Andamento settimanale" meta="Sette giorni di carboidrati rispetto al target" />
                </li>
              </ul>
            </aside>
          </section>
        )}
        <input ref={fileInputRef} type="file" accept="image/*" capture="environment" onChange={onFileSelected} style={{ display: "none" }} />
        {correcting && <FuelCorrectionSheet entry={correcting} onClose={() => setCorrecting(null)} />}
      </div>
    </PullToRefresh>
  );
}

const WEEK_DOW_LABELS = ["lun", "mar", "mer", "gio", "ven", "sab", "dom"];

function weekDateKeysFrom(anchorDate: string): string[] {
  const anchor = new Date(`${anchorDate}T12:00:00`);
  const { start } = weekBounds(Number.isNaN(anchor.getTime()) ? new Date() : anchor);
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    return toDateKey(d);
  });
}

function NutritionWeekSection({
  today,
  calendarToday,
  sessions,
  weightKg,
  enabled,
  onOpenDiary,
}: {
  today: string;
  calendarToday: string;
  sessions: TrainingSession[];
  weightKg?: number;
  enabled: boolean;
  onOpenDiary: (date: string) => void;
}) {
  const dates = weekDateKeysFrom(today);
  const historyQuery = useFoodHistory(7, dates[6]);
  const targetQueries = useFuelTargetsForDates(dates, sessions, weightKg, enabled);
  const isLoading = !enabled || historyQuery.isLoading || targetQueries.some((q) => q.isLoading);

  const historyByDate = new Map((historyQuery.data?.days ?? []).map((d) => [d.date, d]));
  const days = dates.map((date, i) => {
    const totals = historyByDate.get(date);
    const consumed = totals?.carb_g ?? 0;
    const target = targetQueries[i]?.data?.today.carb_g ?? null;
    const inTarget = target != null && consumed >= target[0];
    const pct = target && target[0] > 0 ? Math.min(1.15, consumed / target[0]) : 0;
    return {
      date,
      label: WEEK_DOW_LABELS[i],
      entries: totals?.entries ?? 0,
      consumed,
      target,
      inTarget,
      pct,
      isToday: date === calendarToday,
    };
  });

  const withTarget = days.filter((d) => d.target);
  const fullDays = withTarget.filter((d) => d.inTarget).length;
  const avgPct = withTarget.length ? Math.round((withTarget.reduce((sum, d) => sum + d.pct, 0) / withTarget.length) * 100) : 0;
  const belowCount = withTarget.length - fullDays;
  const insightText =
    belowCount === 0
      ? "Tutta la settimana in target: bel ritmo."
      : `${belowCount} ${belowCount === 1 ? "giorno sotto target" : "giorni sotto target"} questa settimana. Capita nei giorni più leggeri, ed è normale.`;
  const totalEntries = (historyQuery.data?.days ?? []).reduce((sum, d) => sum + d.entries, 0);
  const weekNum = isoWeekNumber(new Date(`${dates[0]}T12:00:00`));

  if (isLoading) return <Skeleton height={220} radius={16} />;

  return (
    <section aria-labelledby="nutrition-week-title" className="split">
      <div className="stack">
        <div className="card">
          <div className="section-head">
            <h2 className="section-title" id="nutrition-week-title">
              <span className="section-icon" aria-hidden="true"><UtensilsIcon size={18} /></span>
              Settimana {weekNum}
            </h2>
            <div style={{ display: "flex", gap: 12, fontSize: 12, color: "var(--ink-2)" }}>
              <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                <span style={{ width: 8, height: 8, borderRadius: 2, background: "var(--ok)" }} aria-hidden="true" />
                In target
              </span>
              <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                <span style={{ width: 8, height: 8, borderRadius: 2, background: "var(--surface-sunk)", border: "1px solid var(--line)" }} aria-hidden="true" />
                Sotto target
              </span>
            </div>
          </div>

          <p className="card-meta" style={{ marginTop: 4 }}>Carboidrati registrati rispetto al target del giorno</p>

          <div style={{ display: "flex", alignItems: "flex-end", gap: 8, height: 140, marginTop: 18 }}>
            {days.map((day) => {
              const barPct = Math.round(day.pct * 100);
              return (
                <button
                  key={day.date}
                  type="button"
                  onClick={() => onOpenDiary(day.date)}
                  title={`${day.label}: ${Math.round(day.consumed)} g carboidrati (${barPct}%)`}
                  aria-label={`${day.label}: ${Math.round(day.consumed)} grammi, ${barPct}% del target`}
                  style={{
                    flex: 1,
                    height: "100%",
                    display: "flex",
                    flexDirection: "column",
                    justifyContent: "flex-end",
                    alignItems: "center",
                    gap: 4,
                    background: "none",
                    border: "none",
                    padding: 0,
                    cursor: "pointer",
                  }}
                >
                  <span style={{ fontSize: 12, color: "var(--ink-2)", fontVariantNumeric: "tabular-nums" }}>
                    {day.target ? `${barPct}%` : "—"}
                  </span>
                  <span
                    style={{
                      width: "100%",
                      height: `${Math.max(6, Math.round(day.pct * 100))}%`,
                      background: day.inTarget ? "var(--ok)" : "var(--surface-sunk)",
                      border: day.inTarget ? "none" : "1px solid var(--line)",
                      borderRadius: "8px 8px 0 0",
                      display: "block",
                    }}
                  />
                </button>
              );
            })}
          </div>
          <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
            {days.map((day) => (
              <span
                key={day.date}
                className="font-mono"
                style={{
                  flex: 1,
                  textAlign: "center",
                  fontSize: 12,
                  color: day.isToday ? "var(--ink)" : "var(--ink-2)",
                  fontWeight: day.isToday ? 700 : 400,
                }}
              >
                {day.label}
              </span>
            ))}
          </div>

          <p className="card-meta" style={{ marginTop: 14 }}>
            {fullDays} {fullDays === 1 ? "giorno" : "giorni"} su sette {fullDays === 1 ? "pieno" : "pieni"} · media {avgPct}% del target · {totalEntries} {totalEntries === 1 ? "voce registrata" : "voci registrate"}
          </p>
        </div>
      </div>

      <aside className="stack">
        <div className="card" data-tone="inset">
          <p className="card-text" style={{ margin: 0 }}>{insightText}</p>
        </div>
        <div className="card">
          <p className="card-meta" style={{ margin: 0 }}>
            Tocca una giornata nel grafico per aprire il diario corrispondente. Orientamento sportivo generale, non un consiglio clinico.
          </p>
        </div>
      </aside>
    </section>
  );
}
