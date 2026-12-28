"use client";
import { ChevronRight, ProgramIcon } from "@/components/Icons";

import Link from "next/link";
import { SessionFigure } from "@/components/v2/SessionFigure";
import { Badge, Section, Stat } from "@/components/ui";
import { SESSION_ANIMATIONS, classifySession, effectiveDescription, effectiveTitle, sessionAnimationKind, sessionDurationMinutes } from "@/lib/sessionVisuals";
import { useToggleSessionShort, useWorkoutAnalysis } from "@/lib/queries";
import { capitalize, formatDistance, formatFullDate, formatMinutes, formatPaceValue } from "@/lib/format";
import { useDisplayUnits } from "@/lib/settings";
import { DetailDisclosure, DetailMetrics, SessionPhaseList } from "@/components/v2/piano/DayScreens";
import { sessionDetailMetrics, sessionPhases } from "@/components/v2/piano/sessionInfo";
import d from "@/components/v2/piano/dayDetail.module.css";
import type { StravaActivityMatch, TrainingSession } from "@/lib/types";

const SPORT_LABEL: Record<string, string> = {
  running: "Corsa",
  cycling: "Bici",
  swimming: "Nuoto",
  strength_training: "Forza",
  calisthenics: "Calisthenics",
};

/** What a planned session asks for: sport, day, how long, the main part, then the
 * phases in order. Figures depend on the sport and only appear when the plan carries
 * them -- nothing is made up to fill the layout. */
export function SessionDetailBody({
  session,
  hasStravaMatch,
  matchData,
  stravaHref,
}: {
  session: TrainingSession;
  animate?: boolean;
  hasStravaMatch: boolean;
  matchData: StravaActivityMatch | undefined;
  stravaHref: string;
}) {
  const toggleShort = useToggleSessionShort();
  const visual = classifySession(session);
  const isShortActive = !!session.is_short_active;
  const units = useDisplayUnits();
  const metrics = sessionDetailMetrics(session, units);
  const phases = sessionPhases(session, metrics, units);
  const description = effectiveDescription(session);

  const fullMin = sessionDurationMinutes({ ...session, is_short_active: false });
  const shortSession = session.short_variant?.steps?.length ? { ...session, is_short_active: true } : null;
  const shortMin = shortSession ? sessionDurationMinutes(shortSession) : null;
  const shortPhases = shortSession ? sessionPhases(shortSession, sessionDetailMetrics(shortSession, units), units) : [];

  const activityId = matchData?.activity_id ?? null;
  const analysisQuery = useWorkoutAnalysis(activityId, hasStravaMatch && !!activityId);
  const activityMetrics = [
    matchData?.distance_km != null ? formatDistance(matchData.distance_km, units) : null,
    session.sport === "running" && matchData?.avg_pace_sec_per_km != null ? formatPaceValue(matchData.avg_pace_sec_per_km, units) : null,
  ].filter(Boolean).join(" · ");

  const sportLabel = SPORT_LABEL[session.sport] ?? capitalize(session.sport);
  // The words must say what the figure next to them shows (a "soglia" is not a "fondo lento").
  const figure = sessionAnimationKind(session);
  const kindLabel = ["fondo_lento", "forza", "bici", "nuoto"].includes(figure) ? visual.label : SESSION_ANIMATIONS[figure].label;
  const tagLabel =
    sportLabel.toLowerCase() === kindLabel.toLowerCase()
      ? kindLabel
      : `${sportLabel} · ${kindLabel}`;

  return (
    <div className={d.body}>
      <article className={d.summary} aria-labelledby="session-title">
        <div className={d.heading}>
          <div>
            <div className={d.context}>
              <span className={d.sportTag}>{tagLabel}</span>
              <time dateTime={session.date}>{capitalize(formatFullDate(session.date))}</time>
            </div>
            <h1 className={d.title} id="session-title">{effectiveTitle(session)}</h1>
          </div>
          <SessionFigure session={session} />
        </div>
        {(session.priority === "key" || isShortActive) && (
          <div className={d.context}>
            {session.priority === "key" && <Badge tone="warn">Seduta chiave</Badge>}
            {isShortActive && <Badge tone="accent">Versione breve</Badge>}
          </div>
        )}
        <DetailMetrics {...metrics} pace={metrics.mainPace} paceLabel="Passo principale" />
      </article>

      <Section
        icon={<ProgramIcon aria-hidden="true" />}
        title="Struttura"
        id="session-structure"
      >
        {phases.length > 0 ? (
          <SessionPhaseList phases={phases} showDistance />
        ) : (
          <div className="card"><p className="card-text" style={{ margin: 0 }}>{session.warning ?? "Nessuna fase programmata."}</p></div>
        )}
        {metrics.estimatedDistance && (
          <p className={d.footnote}>Le distanze delle fasi a tempo sono stimate dal passo della seduta.</p>
        )}
      </Section>

      {description && (
        <DetailDisclosure label="Note sulla seduta" track="session.notes">
          <p className={d.description}>{description}</p>
        </DetailDisclosure>
      )}

      {session.id && (
        <DetailDisclosure label="Versione salva-tempo" track="session.short-details" id="session-short">
          <div className="card">
            {session.short_variant ? (
              <>
                <div className={`stats ${d.stats2}`}>
                  <Stat value={formatMinutes(fullMin)} label="Completa" note={isShortActive ? undefined : "In uso"} />
                  <Stat value={shortMin != null ? formatMinutes(shortMin) : "—"} label="Breve" note={isShortActive ? "In uso" : shortMin != null && fullMin > shortMin ? `${Math.round(fullMin - shortMin)} min in meno` : undefined} />
                </div>
                {shortPhases.length > 0 && (
                  <>
                    <p className="card-text">Fasi della versione breve</p>
                    <SessionPhaseList phases={shortPhases} />
                  </>
                )}
                {session.short_variant.description && <p className="card-text">{session.short_variant.description}</p>}
              </>
            ) : (
              <p className="card-text">
                Hai poco tempo oggi? Puoi attivare una variante ridotta (25–30 min): lo stimolo principale viene preservato condensando il volume per non farti saltare l&apos;allenamento.
              </p>
            )}
            <div className="actions">
              <button type="button" className={`btn ${d.wrapButton}`} data-track="session.toggle-short" onClick={() => toggleShort(session.id!)}>
                {isShortActive ? "Ripristina la versione completa" : "Usa la versione breve"}
              </button>
            </div>
            <p className={`card-text ${d.fine}`}>Il cambio si applica al piano nell’app e si può annullare in ogni momento.</p>
          </div>
        </DetailDisclosure>
      )}

      {hasStravaMatch && matchData && (
        <DetailDisclosure label="Com’è andata" track="session.activity-details" id="session-done">
          <ul className="list">
            <li>
              <Link className="row" href={stravaHref} data-track="session-detail-body.stravahref">
                <span className="row-main">
                  <span className="row-title">Attività registrata su Strava</span>
                  {activityMetrics && <span className="row-meta figure">{activityMetrics}</span>}
                </span>
                <span className="row-end"><Badge tone="ok">Svolto</Badge><ChevronRight size={16} aria-hidden="true" /></span>
              </Link>
            </li>
          </ul>
          {analysisQuery.data && (
            <div className={`card ${d.analysis}`}>
              <p className="card-title">{analysisQuery.data.headline}</p>
              <p className="card-text">{analysisQuery.data.summary_deterministic}</p>
            </div>
          )}
        </DetailDisclosure>
      )}
    </div>
  );
}
