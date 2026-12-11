"use client";

/* Mock-up `forma_det` (sheet over Forma). Data:
 *  - HRV: GET /body/today → hrv_seven_day (7 nights; the server keeps no longer series)
 *  - Sonno: GET /body/today → sleep.total_minutes (last night only; no sleep history endpoint)
 *  - Battito a riposo: GET /body/today → resting_heart_rate
 *  - Carico acuto / cronico: GET /body/load → acute_chronic_ratio
 *  - Efficienza aerobica: GET /body/aerobic-efficiency → trend.change_pct */

import { Card } from "@/components/v2/Card";
import { Row } from "@/components/v2/Row";
import { LineChart } from "./charts";
import { minutesText } from "./derive";
import { SectionBody, type Section } from "./section";
import s from "./forma.module.css";

export interface FormaDetailData {
  hrv: Section<{ values: number[]; last: number | null }>;
  sleepMinutes: Section<number>;
  restingHr: Section<number>;
  acwr: Section<number>;
  efChange: Section<number>;
}

function acwrWords(r: number): string {
  if (r < 0.8) return "carico basso";
  if (r <= 1.3) return "zona produttiva";
  if (r <= 1.5) return "carico in salita";
  return "carico troppo alto";
}

function value<T>(x: Section<T>, f: (v: T) => string): string {
  return x.status === "ready" ? f(x.data) : x.status === "loading" ? "…" : "—";
}

export function FormaDetail({ data }: { data: FormaDetailData }) {
  const { hrv, sleepMinutes, restingHr, acwr, efChange } = data;
  return (
    <div>
      <Card inset>
        <div className={s.spread}>
          <h3 className="t-lbl" style={{ margin: 0 }}>HRV</h3>
          {hrv.status === "ready" && hrv.data.last != null && <span className={s.num} style={{ fontSize: 18 }}>{hrv.data.last} ms</span>}
        </div>
        <SectionBody section={hrv} height={80} track="forma-det.hrv">
          {(h) =>
            h.values.length >= 2 ? (
              <LineChart
                values={h.values}
                height={80}
                xLabels={[`${h.values.length} notti`, "oggi"]}
                format={(v, i) => `${i === h.values.length - 1 ? "stanotte" : `${h.values.length - 1 - i} notti fa`}  ${v} ms`}
                summary={`HRV delle ultime ${h.values.length} notti, da ${h.values[0]} a ${h.values[h.values.length - 1]} millisecondi.`}
                track="forma-det.hrv-chart"
              />
            ) : (
              <p className={s.empty}>Servono almeno due notti misurate.</p>
            )
          }
        </SectionBody>
      </Card>
      <Card inset>
        <div className={s.spread}>
          <h3 className="t-lbl" style={{ margin: 0 }}>Sonno</h3>
          {sleepMinutes.status === "ready" && <span className={s.num} style={{ fontSize: 18 }}>{minutesText(sleepMinutes.data)}</span>}
        </div>
        <SectionBody section={sleepMinutes} height={40} track="forma-det.sleep">
          {() => <p className={s.empty}>L&apos;andamento delle notti arriverà quando l&apos;orologio ne avrà salvate abbastanza: per ora vedo solo l&apos;ultima.</p>}
        </SectionBody>
      </Card>
      <Card variant="flat" inset>
        <Row label="Battito a riposo" value={<span className={s.num} style={{ fontSize: 18 }}>{value(restingHr, (v) => String(Math.round(v)))}</span>} />
        <Row
          label="Carico acuto / cronico"
          sub={acwr.status === "ready" ? acwrWords(acwr.data) : undefined}
          value={<span className={s.num} style={{ fontSize: 18 }}>{value(acwr, (v) => v.toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 }))}</span>}
        />
        <Row
          label="Efficienza aerobica"
          sub={efChange.status === "ready" ? "rispetto a 4 settimane fa" : undefined}
          value={
            <span className={efChange.status === "ready" && efChange.data < 0 ? s.numWarn : s.numOk} style={{ fontSize: 18 }}>
              {value(efChange, (v) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(Math.round(v))}%`)}
            </span>
          }
        />
      </Card>
    </div>
  );
}
