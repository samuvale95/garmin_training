import { Card, Row, RowGroup, Tag, type TagTone } from "@/components/v2";
import type { GoalFit } from "@/lib/types";
import s from "./goal.module.css";
import { formatDistance } from "@/lib/format";
import { useDisplayUnits } from "@/lib/settings";

/** "Il piano che hai già": the sessions written before the race was named, read
 * against it. Nothing is re-imported or rewritten. */

const ALIGNMENT: Record<string, { tone: TagTone; overline: string; variant: "ok" | "warn" | "default" }> = {
  "in linea": { tone: "ok", overline: "il piano ci porta", variant: "ok" },
  "da guardare": { tone: "warn", overline: "ci sta, con qualche se", variant: "warn" },
  "non arriva": { tone: "warn", overline: "il piano si ferma prima", variant: "warn" },
  "non valutabile": { tone: "neutral", overline: "quello che riesco a vedere", variant: "default" },
};

const SEVERITY: Record<string, { tone: TagTone; label: string }> = {
  ok: { tone: "ok", label: "ok" },
  attenzione: { tone: "warn", label: "da guardare" },
  sconosciuto: { tone: "neutral", label: "non lo so" },
};

export function FitBlock({ fit, narrative }: { fit: GoalFit; narrative?: string }) {
  const a = ALIGNMENT[fit.alignment] ?? ALIGNMENT["non valutabile"];
  const units = useDisplayUnits();
  const km = (v: number) => formatDistance(v, units, 0);
  return (
    <>
      <Card variant={a.variant}>
        <div className="t-lbl">{a.overline}</div>
        <h3 className={s.title} style={{ marginTop: 6 }}>{fit.headline}</h3>
        <p className={s.sub}>{narrative ?? "Ho riletto le sedute che hai già, da oggi alla gara."}</p>
        <div className={s.chips}>
          <Tag>{fit.sessions_ahead} sedute</Tag>
          <Tag>{fit.weeks_covered} settimane</Tag>
          {fit.longest_run_km != null && <Tag>lungo max {km(fit.longest_run_km)}</Tag>}
          {fit.peak_week_km != null && <Tag>picco {km(fit.peak_week_km)}</Tag>}
        </div>
      </Card>
      {fit.observations.length > 0 && (
        <RowGroup>
          {fit.observations.map((o) => (
            <Row key={o.key} label={o.label} sub={o.detail} trailing={<Tag tone={(SEVERITY[o.severity] ?? SEVERITY.sconosciuto).tone}>{(SEVERITY[o.severity] ?? SEVERITY.sconosciuto).label}</Tag>} />
          ))}
        </RowGroup>
      )}
    </>
  );
}
