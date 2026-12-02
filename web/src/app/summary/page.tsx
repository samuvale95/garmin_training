"use client";
import { HeartIcon, UtensilsIcon, CalendarIcon } from "@/components/Icons";
import { CalendarIcon as ScreenSymbol } from "@/components/Icons";

import { dis } from "@/lib/disabled";
import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { PageHeader } from "@/components/PageHeader";
import { Skeleton, SlideUp, WordIn } from "@/components/motion/primitives";
import { ChevronLeft, ChevronRight } from "@/components/Icons";
import { useMountOnce } from "@/lib/motion";
import { useWeekSummary, useWeekSummaryNarrative } from "@/lib/queries";
import { shiftDateKey, toDateKey } from "@/lib/sessionVisuals";
import { formatWeekday } from "@/lib/format";
import type { CheckInEffort, WeekSummary } from "@/lib/types";
import { useScreenReady } from "@/lib/useScreenReady";

const EFFORT_LABELS: [CheckInEffort, string][] = [
  ["facile", "facili"],
  ["giusta", "giuste"],
  ["dura", "dure"],
  ["troppo", "troppo dure"],
];

function rangeLabel(monday: string, sunday: string): string {
  const start = new Date(`${monday}T00:00:00`);
  const end = new Date(`${sunday}T00:00:00`);
  const month = (d: Date) => d.toLocaleDateString("it-IT", { month: "short" });
  return month(start) === month(end)
    ? `${start.getDate()} – ${end.getDate()} ${month(end)}`
    : `${start.getDate()} ${month(start)} – ${end.getDate()} ${month(end)}`;
}

function thisMonday(): string {
  const today = new Date();
  return shiftDateKey(toDateKey(today), -((today.getDay() + 6) % 7));
}

/** "La tua settimana": what was planned, what was done, how it felt, whether the habit
 * holds (see `training_plan/weekly_summary.py`). Every figure is a count the user can
 * redo from their own calendar; only the sentence under the headline is a model's. */
function SummaryContent() {
  const animate = useMountOnce("summary");
  const [monday, setMonday] = useState<string | null>(useSearchParams().get("monday"));
  const summary = useWeekSummary(monday);
  useScreenReady(!summary.isPending);
  const shown = summary.data?.monday ?? monday;
  const narrative = useWeekSummaryNarrative(shown, !!shown);
  const canGoForward = !!shown && shown < thisMonday();

  return (
    <div className="detail stack">
      <div className="detail-head">
        <div className="detail-head-start">
          <PageHeader backHref="/today" />
          <span className="detail-caption">resoconto</span>
        </div>
      </div>

      <WordIn active={animate} as="h1" className="page-title" style={{ fontSize: 30 }}>
        <ScreenSymbol className="heading-symbol" aria-hidden="true" />
        La tua settimana
      </WordIn>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <NavButton label="Settimana precedente" disabled={!shown} onClick={() => shown && setMonday(shiftDateKey(shown, -7))}>
          <ChevronLeft size={16} />
        </NavButton>
        <span className="font-mono" style={{ fontSize: 13, color: "var(--ink-2)", minWidth: 120, textAlign: "center" }}>
          {summary.data ? rangeLabel(summary.data.monday, summary.data.sunday) : "…"}
        </span>
        <NavButton label="Settimana successiva" disabled={!canGoForward} onClick={() => shown && setMonday(shiftDateKey(shown, 7))}>
          <ChevronRight size={16} />
        </NavButton>
      </div>

      {summary.isPending ? (
        <Skeleton height={180} radius={20} />
      ) : summary.isError || !summary.data ? (
        <div className="notice" data-tone="danger" role="alert">
          <p>Non sono riuscito a leggere la settimana. Riprova fra un momento.</p>
        </div>
      ) : (
        <SummaryBody data={summary.data} narrative={narrative.data?.source === "model" ? narrative.data.text : null} animate={animate} />
      )}
    </div>
  );
}

function SummaryBody({ data, narrative, animate }: { data: WeekSummary; narrative: string | null; animate: boolean }) {
  const planFigure =
    data.planned_days_trained != null && data.planned_days > 0
      ? { label: "Giorni del piano", value: `${data.planned_days_trained}/${data.planned_days}` }
      : { label: "Allenamenti", value: String(data.done_sessions) };
  const efforts = EFFORT_LABELS.filter(([key]) => data.efforts[key]);

  return (
    <div className="stack">
      <SlideUp active={animate} delayMs={80} className="card" style={{ background: "var(--inchiostro)", color: "var(--crema)" }}>
        <p style={{ font: "600 20px/1.25 var(--font-sans)", margin: 0 }}>{data.headline}</p>
        {narrative && (
          <p style={{ fontSize: 15, lineHeight: 1.4, margin: "12px 0 0", color: "var(--crema)" }}>
            {narrative}
          </p>
        )}
        {!data.complete && (
          <p className="font-mono" style={{ fontSize: 12, color: "var(--inchiostro-su-scuro)", margin: "12px 0 0" }}>
            settimana in corso
          </p>
        )}
      </SlideUp>

      <div className="stats" style={{ gridTemplateColumns: "repeat(3, minmax(0, 1fr))" }}>
        <Figure label={planFigure.label} value={planFigure.value} />
        <Figure label="Minuti di corsa" value={String(data.done_minutes)} />
        <Figure label="Settimane di fila" value={String(data.streak_weeks)} accent />
      </div>

      {data.highlights.length > 0 && (
        <SlideUp active={animate} delayMs={160} className="card">
          <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "flex", flexDirection: "column", gap: 8 }}>
            {data.highlights.map((line) => (
              <li key={line} style={{ fontSize: 14, lineHeight: 1.4, paddingLeft: 14, position: "relative" }}>
                <span aria-hidden="true" style={{ position: "absolute", left: 0, top: 8, width: 6, height: 6, borderRadius: "50%", background: "var(--accent)" }} />
                {line}
              </li>
            ))}
          </ul>
        </SlideUp>
      )}

      <SlideUp active={animate} delayMs={220} className="card">
        <p style={{ font: "600 12px var(--font-sans)", color: "var(--ink-2)", margin: 0 }}><HeartIcon className="action-symbol" aria-hidden="true" />Sensazioni</p>
        {data.checkin_days === 0 ? (
          <p className="card-text" style={{ marginTop: 6 }}>
            Nessun check-in questa settimana: bastano due tocchi dopo l&apos;allenamento, su Oggi.
          </p>
        ) : (
          <>
            <p style={{ fontSize: 14, margin: "6px 0 0" }}>
              {efforts.length > 0
                ? efforts.map(([key, label]) => `${data.efforts[key]} ${label}`).join(" · ")
                : "Nessuna seduta valutata"}
            </p>
            {data.pain_days.map((pain) => (
              <p key={pain.date} style={{ fontSize: 13, margin: "6px 0 0", color: "var(--rosso-avviso)" }}>
                Dolore {pain.area ? `(${pain.area})` : ""} {formatWeekday(pain.date)}
              </p>
            ))}
            <p className="font-mono" style={{ fontSize: 12, color: "var(--ink-2)", margin: "8px 0 0" }}>
              {data.checkin_days} {data.checkin_days === 1 ? "giorno" : "giorni"} con check-in
            </p>
          </>
        )}
      </SlideUp>

      {(data.week_points !== 0 || data.badges.length > 0) && (
        <SlideUp active={animate} delayMs={250} className="card">
          <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between" }}>
            <p style={{ font: "600 12px var(--font-sans)", color: "var(--ink-2)", margin: 0 }}>Punti Disciplina</p>
            <p style={{ font: "600 20px/1 var(--font-sans)", margin: 0 }}>{data.week_points}</p>
          </div>
          <ul style={{ listStyle: "none", padding: 0, margin: "8px 0 0", display: "flex", flexDirection: "column", gap: 4 }}>
            {data.point_lines.map((line) => (
              <li key={line} style={{ fontSize: 12.5, color: "var(--ink-2)" }}>
                {line}
              </li>
            ))}
          </ul>
          {data.badges.length > 0 && (
            <p style={{ fontSize: 13, fontWeight: 600, margin: "10px 0 0", color: "var(--corallo-testo)" }}>
              Traguardi: {data.badges.join(", ")}
            </p>
          )}
        </SlideUp>
      )}

      {data.food_days > 0 && (
        <SlideUp active={animate} delayMs={265} className="card">
          <p style={{ font: "600 12px var(--font-sans)", color: "var(--ink-2)", margin: 0 }}><UtensilsIcon className="action-symbol" aria-hidden="true" />Carburante</p>
          <p style={{ fontSize: 14, margin: "6px 0 0" }}>
            Cibo registrato {data.food_days} {data.food_days === 1 ? "giorno" : "giorni"} su 7.
          </p>
          {data.carb_short_days.length > 0 && (
            <p style={{ fontSize: 13, margin: "6px 0 0", color: "var(--ink-2)" }}>
              Carboidrati sotto il range prima di una seduta dura: {data.carb_short_days.map((d) => formatWeekday(d)).join(", ")}.
            </p>
          )}
        </SlideUp>
      )}

      {data.next_week && (
        <SlideUp active={animate} delayMs={280} className="card" style={{ background: "var(--surface-sunk)" }}>
          <p style={{ font: "600 12px var(--font-sans)", color: "var(--ink-2)", margin: 0 }}><CalendarIcon className="action-symbol" aria-hidden="true" />La prossima settimana</p>
          <p style={{ fontSize: 14, lineHeight: 1.45, margin: "6px 0 0" }}>
            {data.next_week.reason ??
              `${data.next_week.planned_sessions} sedute in piano, ${data.next_week.planned_minutes} minuti di corsa.`}
          </p>
        </SlideUp>
      )}
    </div>
  );
}

function Figure({ label, value, accent = false }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className="card stat" style={{ padding: 13, background: accent ? "var(--corallo)" : undefined, color: accent ? "var(--corallo-testo)" : undefined }}>
      <span className="stat-label" style={{ color: accent ? "var(--corallo-testo)" : undefined }}>{label}</span>
      <span className="stat-value" style={{ fontSize: 24, marginTop: 4 }}>{value}</span>
    </div>
  );
}

function NavButton({ label, disabled, onClick, children }: { label: string; disabled: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button data-track="summary.onclick"
      type="button"
      aria-label={label}
      {...dis(disabled, "limite_raggiunto")}
      onClick={onClick}
      className="icon-btn"
      style={{ width: 38, height: 38, opacity: disabled ? 0.4 : 1, cursor: disabled ? "not-allowed" : "pointer" }}
    >
      {children}
    </button>
  );
}

export default function SummaryPage() {
  return (
    <Suspense fallback={null}>
      <SummaryContent />
    </Suspense>
  );
}
