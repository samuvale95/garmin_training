"use client";
import { CalendarIcon } from "@/components/Icons";
import { TrendUpIcon as ScreenSymbol } from "@/components/Icons";

import { dis } from "@/lib/disabled";
import { PageHeader } from "@/components/PageHeader";
import { CheckIcon } from "@/components/Icons";
import { Skeleton, SlideUp, WordIn } from "@/components/motion/primitives";
import { useMountOnce } from "@/lib/motion";
import { useAthleteLevel, useSetAdaptationMode } from "@/lib/queries";
import type { AthleteLevel, LevelCriterion } from "@/lib/types";
import { useScreenReady } from "@/lib/useScreenReady";

/** Screen "Livello": where you are from a first run to athlete level, and what the next
 * step asks for.
 *
 * A list of criteria rather than a badge on purpose: "4 settimane attive su 6" tells you
 * what to do next, a level number on its own does not. There is nothing to edit here --
 * the level is computed from the history and only goes up.
 */
export default function LevelSettingsPage() {
  const animate = useMountOnce("settings-level");
  const { data, isPending, isError } = useAthleteLevel();
  useScreenReady(!isPending);

  return (
    <div className="detail stack">
      <div className="detail-head">
        <div className="detail-head-start">
          <PageHeader backHref="/settings" />
          <span className="detail-caption">impostazioni</span>
        </div>
      </div>

      <WordIn active={animate} as="h1" className="page-title" style={{ fontSize: 30 }}>
        <ScreenSymbol className="heading-symbol" aria-hidden="true" />
        Il tuo livello
      </WordIn>

      {isPending ? (
        <Skeleton height={160} radius={20} />
      ) : isError || !data ? (
        <div className="notice" data-tone="danger" role="alert">
          <p>Non sono riuscito a calcolare il tuo livello. Riprova fra un momento.</p>
        </div>
      ) : (
        <>
          <SlideUp
            active={animate}
            delayMs={80}
            className="card"
            style={{ background: "var(--inchiostro)", color: "var(--crema)", padding: 22 }}
          >
            <p className="font-mono" style={{ fontSize: 12, color: "var(--inchiostro-su-scuro)", margin: 0 }}>
              livello {data.level} di 3
            </p>
            <p style={{ font: "600 34px/1 var(--font-sans)", letterSpacing: "-.03em", margin: "12px 0 0" }}>{data.level_name}</p>
            <p className="font-serif-italic" style={{ fontSize: 15, lineHeight: 1.35, margin: "12px 0 0", color: "var(--crema)" }}>
              {data.level_meaning}
            </p>
          </SlideUp>

          {data.state !== "attivo" && <StateNote level={data} />}

          <CriteriaList
            animate={animate}
            title={data.next.length ? `Per il livello ${data.level + 1}` : "Cosa ti tiene qui"}
            criteria={data.next.length ? data.next : data.current}
          />

          <AdaptationModeSwitch level={data} />

          <p className="field-hint" style={{ fontSize: 12.5, color: "var(--ink-2)", margin: 0, lineHeight: 1.4 }}>
            Il livello si calcola dai tuoi allenamenti e non scende: dopo una pausa resti dove sei arrivato.
          </p>
        </>
      )}
    </div>
  );
}

function StateNote({ level }: { level: AthleteLevel }) {
  const text =
    level.state === "pausa"
      ? "Nelle ultime quattro settimane gli allenamenti sono stati pochi."
      : "Stai riprendendo dopo una pausa.";
  const lower = level.effective_level < level.level;
  return (
    <div className="card" style={{ background: "var(--surface-sunk)" }}>
      <p className="card-title">{level.state === "pausa" ? "In pausa" : "In ripresa"}</p>
      <p className="card-text font-serif-italic">
        {text}
        {lower && ` Per qualche settimana carichi e avvisi sono quelli del livello ${level.effective_level}; il tuo livello resta ${level.level}.`}
      </p>
    </div>
  );
}

function CriteriaList({ animate, title, criteria }: { animate: boolean; title: string; criteria: LevelCriterion[] }) {
  return (
    <section className="section">
      <div className="section-head">
        <h2 className="section-title">{title}</h2>
      </div>
      <ul className="list">
        {criteria.map((criterion, i) => (
          <SlideUp
            key={criterion.key}
            active={animate}
            delayMs={140 + i * 50}
            as="li"
            className="row"
          >
            <span aria-hidden="true" style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 20, height: 20, borderRadius: "50%", background: criterion.met ? "rgba(5, 150, 105, 0.14)" : "var(--surface-sunk)", color: criterion.met ? "var(--verde-testo)" : "var(--ink-3)", flex: "none" }}>
              {criterion.met ? <CheckIcon size={12} strokeWidth={2.6} /> : <span style={{ width: 6, height: 6, borderRadius: "50%", background: "currentColor" }} />}
            </span>
            <span className="row-main">
              <span className="row-title" style={{ fontSize: 14, fontWeight: 500 }}>{criterion.label}</span>
            </span>
            <span className="row-end font-mono" style={{ color: criterion.met ? "var(--ink)" : "var(--ink-2)" }}>
              {formatCriterion(criterion)}
            </span>
          </SlideUp>
        ))}
      </ul>
    </section>
  );
}

function formatCriterion(criterion: LevelCriterion): string {
  if (!criterion.unit) return criterion.met ? "sì" : "no";
  return `${Math.round(criterion.measured)} / ${Math.round(criterion.required)}`;
}

/** How the plan adapts to the real week: applied with an undo, or proposed. The default
 * follows the level (automatic while learning, a proposal at athlete level). */
function AdaptationModeSwitch({ level }: { level: AthleteLevel }) {
  const setMode = useSetAdaptationMode();
  const current = level.adaptation_mode_is_default ? null : level.adaptation_mode;
  const options: [("automatico" | "proposta" | null), string, string][] = [
    [null, "Come il livello", level.adaptation_mode === "automatico" ? "ora: automatico" : "ora: proposta"],
    ["automatico", "Automatico", "cambio io, con un annulla"],
    ["proposta", "Proposta", "decidi tu ogni volta"],
  ];
  return (
    <div className="card stack">
      <div>
        <p className="card-title"><CalendarIcon className="action-symbol" aria-hidden="true" />Quando il piano si adatta</p>
        <p className="card-text" style={{ marginTop: 4 }}>
          Dopo un dolore, una seduta saltata o una notte storta. Le sedute che hai modificato tu non le tocco mai.
        </p>
      </div>
      <div role="radiogroup" aria-label="Modalità di adattamento" className="stack" style={{ gap: 8 }}>
        {options.map(([value, label, hint]) => {
          const selected = current === value;
          return (
            <button data-track="settings.level.setmode-mutate"
              key={label}
              type="button"
              role="radio"
              aria-checked={selected}
              className="btn"
              data-variant={selected ? "primary" : undefined}
              {...dis(setMode.isPending, "in_caricamento")}
              onClick={() => setMode.mutate(value)}
              style={{
                justifyContent: "space-between",
                width: "100%",
                padding: "10px 14px",
              }}
            >
              <span>{label}</span>
              <span style={{ fontSize: 12, fontWeight: 400, opacity: 0.8 }}>{hint}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

