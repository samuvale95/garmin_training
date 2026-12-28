import type { ReactNode } from "react";
import { Card, Tag, type TagTone } from "@/components/v2";
import type { GoalBand, PredictionFactor, RacePredictionData } from "@/lib/types";
import s from "./goal.module.css";
import { formatDistance, formatDistanceNumber, formatPaceValue, parsePaceMinSec } from "@/lib/format";
import { useDisplayUnits } from "@/lib/settings";

type Sig = "ok" | "attenzione" | "allerta";

const BAND_STATUS: Record<GoalBand, Sig> = { avanti: "ok", in_linea: "ok", ambizioso: "attenzione", fuori_portata: "allerta" };
const TONE: Record<Sig, TagTone> = { ok: "ok", attenzione: "warn", allerta: "warn" };

function severitySig(severity: PredictionFactor["severity"]): Sig | null {
  return severity === "ok" ? "ok" : severity === "attenzione" ? "attenzione" : null;
}

/** "3:22:05" or, when runs and VO₂max disagree, "3:18:00–3:31:00". */
function predictedText(p: RacePredictionData): string | null {
  if (p.predicted_low_formatted && p.predicted_high_formatted) return `${p.predicted_low_formatted}–${p.predicted_high_formatted}`;
  return p.predicted_time_formatted ?? null;
}

/** Goal confidence as the plan wrote it: a band (never a percentage) and the three
 * inputs it comes from. `narrative` is the only sentence a model may have written. */
export function PredictionCard({ prediction: p, narrative }: { prediction: RacePredictionData; narrative?: string | null }) {
  const status = p.band ? BAND_STATUS[p.band] : null;
  const predicted = predictedText(p);
  const slower = p.gap_seconds != null && p.gap_seconds > 0;

  const adh = p.adherence;
  const units = useDisplayUnits();
  // The server writes the pace per kilometre.
  const paceSeconds = p.predicted_pace_formatted ? parsePaceMinSec(p.predicted_pace_formatted.replace("/km", "")) : null;
  const pace = paceSeconds != null ? formatPaceValue(paceSeconds, units) : p.predicted_pace_formatted;
  const adhSig: Sig | null = adh.session_pct == null ? null : adh.session_pct >= 85 ? "ok" : adh.session_pct >= 70 ? "attenzione" : "allerta";
  const riskSig: Sig | null = p.risk.level === "basso" ? "ok" : p.risk.level === "moderato" ? "attenzione" : p.risk.level === "alto" ? "allerta" : null;
  const vo2 = p.factors.find((f) => f.key === "vo2max");
  const formSig: Sig = p.status === "dati_insufficienti" ? "attenzione" : vo2 ? severitySig(vo2.severity) ?? "ok" : "ok";
  const riskFlags = p.risk.signals.filter((x) => x.severity === "attenzione").length;
  const details = [...p.risk.signals, ...p.factors];

  return (
    <>
      <Card variant={status === "ok" ? "ok" : status ? "warn" : "default"}>
        <div className="t-lbl">Confidenza sull&apos;obiettivo{p.weeks_left > 0 ? ` · ${p.weeks_left} settimane` : ""}</div>
        <h2 className={s.title} style={{ marginTop: 6 }}>{p.headline}</h2>
        {p.band_lowered && (
          <div className={s.chips}>
            <Tag tone="warn">un gradino in meno per la costanza</Tag>
          </div>
        )}
        {predicted && (
          <div className={s.times}>
            <div>
              <div className="t-lbl">previsto oggi</div>
              <p>{predicted}</p>
            </div>
            {p.target_time_formatted && (
              <div>
                <div className="t-lbl">obiettivo</div>
                <p className={s.sm}>{p.target_time_formatted}</p>
              </div>
            )}
            {p.gap_formatted && status && <Tag tone={TONE[status]}>{p.gap_seconds === 0 ? "in linea" : `${p.gap_formatted.replace(/^[+−]/, "")} ${slower ? "sopra" : "sotto"}`}</Tag>}
          </div>
        )}
        <p className={s.sub}>{narrative || p.summary}</p>
        {p.prediction_basis && (
          <p className={s.small}>
            Stima {p.prediction_basis}
            {pace ? ` · passo medio ${pace}` : ""}
          </p>
        )}
        <div className={s.tiles}>
          <Tile sig={formSig} label="Forma" value={!predicted ? "—" : p.predicted_low_formatted ? "intervallo" : (p.predicted_time_formatted ?? "—")}>
            {p.status === "dati_insufficienti" ? "manca un riferimento" : p.predicted_low_formatted ? "corse e VO₂max non concordano" : "dalle corse recenti"}
          </Tile>
          <Tile sig={adhSig} label="Costanza" value={adh.sessions_planned ? `${adh.sessions_done}/${adh.sessions_planned}` : "—"}>
            {adh.sessions_planned
              ? `sedute in 6 sett.${adh.volume_pct != null ? ` · ${formatDistance(adh.km_done, units, 0)} su ${formatDistanceNumber(adh.km_planned ?? 0, units, 0)}` : ""}`
              : "nessuna seduta in programma"}
          </Tile>
          <Tile sig={riskSig} label="Rischio" value={p.risk.level === "sconosciuto" ? "—" : p.risk.level}>
            {riskFlags === 0 ? "nessun segnale" : riskFlags === 1 ? "1 segnale" : `${riskFlags} segnali`}
          </Tile>
        </div>
      </Card>

      <Card>
        {details.map((f) => (
          <div key={f.key} className={s.factor}>
            <i className={s.dot} data-s={severitySig(f.severity) ?? undefined} aria-hidden="true" />
            <div style={{ minWidth: 0 }}>
              <b>{f.label}</b>
              <span>{f.detail}</span>
            </div>
          </div>
        ))}
        <details className={s.expl} data-track="goal-prediction.explainer">
          <summary>Come lo calcolo</summary>
          <p>
            Il tempo viene dalla tua corsa recente più veloce (formula di Riegel), confrontata con il VO₂max. Rispetto all&apos;obiettivo: fino all&apos;1% più veloce sei avanti, entro il 2% più lento in linea, entro il 6% ambizioso, oltre fuori portata. Se nelle ultime 6 settimane hai fatto meno del 70% delle sedute il giudizio scende di un gradino. Il rischio guarda il carico degli ultimi 7 giorni rispetto alle 4 settimane, la prontezza degli ultimi 14 giorni e quanto deve crescere il volume per arrivare alla settimana più carica del piano.
          </p>
        </details>
      </Card>
    </>
  );
}

function Tile({ sig, label, value, children }: { sig: Sig | null; label: string; value: string; children: ReactNode }) {
  const flagged = sig === "attenzione" || sig === "allerta";
  return (
    <div className={s.tile} data-flag={flagged ? sig : undefined}>
      <span className={s.tileLbl}>
        <i className={s.dot} data-s={sig ?? undefined} aria-hidden="true" />
        {label}
      </span>
      <b>{value}</b>
      <span className={s.d}>{children}</span>
    </div>
  );
}
