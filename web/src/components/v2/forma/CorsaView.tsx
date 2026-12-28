"use client";

/* Mock-up `corsa` (single run analysis). Data:
 *  - header, metrics, HR line, segments, verdict: GET /coach/workout-analysis/{id}
 *    (fallback for the metrics: GET /coach/technique/{id})
 *  - zones: segments' average HR against GET /coach/plan zones (aerobic / threshold HR)
 *  - Su Strava + Scarpe: POST /strava/activity-match for the planned session of that day */

import { Card } from "@/components/v2/Card";
import { Row } from "@/components/v2/Row";
import { ScreenHeader } from "@/components/v2/ScreenHeader";
import { Stat, StatGroup } from "@/components/v2/Stat";
import { ErrorState } from "@/components/v2/States";
import { Button } from "@/components/v2/Button";
import { LineChart, ZoneBars } from "./charts";
import type { DisplayUnits } from "@/lib/settings";
import type { RepeatRow } from "./derive";
import { SectionBody, type Section } from "./section";
import s from "./forma.module.css";

export interface CorsaData {
  title: string;
  sub: string;
  metrics: { value: string; label: string }[];
  verdict: { headline: string; summary: string } | null;
  hr: { values: number[]; minutes: number[]; avg: number | null; totalLabel: string } | null;
  zones: { label: string; sub?: string; seconds: number }[] | null;
  /** True when `zones` are the watch's real Z1–Z5 seconds, false for the 3-band estimate. */
  zonesReal?: boolean;
  /** Active intervals from the watch; empty/absent -> the km splits are shown instead. */
  repeats?: RepeatRow[];
  units?: DisplayUnits;
  segments: { label: string; pace: string; hr: string }[];
}

export interface CorsaLinks {
  strava: { value: string; href: string } | null;
  shoe: { value: string } | null;
}

export function CorsaView({ data, links, back }: { data: Section<CorsaData>; links: CorsaLinks; back: string }) {
  if (data.status === "error" || data.status === "empty") {
    return (
      <div className={s.screen}>
        <ScreenHeader title="Corsa" back={back} />
        <ErrorState
          title={data.status === "empty" ? "Corsa non trovata" : "Non riesco ad aprire la corsa"}
          body={data.status === "empty" ? data.reason : "Il server non ha risposto. Le tue corse sono al sicuro."}
          actions={
            <>
              {data.status === "error" && data.retry && <Button onClick={data.retry} icon="sync" data-track="corsa.retry">Riprova</Button>}
              <Button variant="secondary" href={back} data-track="corsa.back">Torna alle corse</Button>
            </>
          }
        />
      </div>
    );
  }
  return (
    <div className={s.screen}>
      <ScreenHeader title={data.status === "ready" ? data.data.title : "Corsa"} sub={data.status === "ready" ? data.data.sub : undefined} back={back} />
      <SectionBody section={data} height={420} track="corsa">
        {(d) => (
          <>
            <div className={s.pad}>
              <StatGroup columns={d.metrics.length}>
                {d.metrics.map((m) => (
                  <Stat key={m.label} value={m.value} label={m.label} size="lg" />
                ))}
              </StatGroup>
            </div>
            {d.verdict && (
              <Card>
                <p className="t-ser" style={{ fontSize: 22, lineHeight: 1.1, margin: 0 }}>{d.verdict.headline}</p>
                <p className={s.small}>{d.verdict.summary}</p>
              </Card>
            )}
            <Card>
              <div className={s.spread}>
                <h2 className="t-lbl">Frequenza cardiaca</h2>
                {d.hr?.avg != null && <span className={s.num} style={{ fontSize: 15 }}>media {Math.round(d.hr.avg)}</span>}
              </div>
              {d.hr && d.hr.values.length >= 2 ? (
                <div className={s.chartGap}>
                  <LineChart
                    values={d.hr.values}
                    height={120}
                    xLabels={["0′", d.hr.totalLabel]}
                    format={(v, i) => `${Math.round(d.hr!.minutes[i])}′  ${Math.round(v)} bpm`}
                    summary={`Battito per tratto, da ${Math.round(Math.min(...d.hr.values))} a ${Math.round(Math.max(...d.hr.values))} bpm${d.hr.avg != null ? `, media ${Math.round(d.hr.avg)}` : ""}.`}
                    track="corsa.hr"
                  />
                </div>
              ) : (
                <p className={s.empty}>L&apos;orologio non ha registrato il battito per tratti in questa corsa.</p>
              )}
            </Card>
            <Card>
              <h2 className="t-lbl">Tempo nelle zone</h2>
              {d.zones ? (
                <>
                  <ZoneBars zones={d.zones} />
                  <p className={s.small} style={{ marginTop: 8 }}>{d.zonesReal ? "Tempo reale registrato dall’orologio." : "Stimato sul battito medio di ogni tratto."}</p>
                </>
              ) : (
                <p className={s.empty}>Servono le tue zone di battito e il battito per tratti.</p>
              )}
            </Card>
            {d.repeats && d.repeats.length > 0 && (
              <Card>
                <h2 className="t-lbl">Ripetute</h2>
                <div className={s.repHead} aria-hidden="true">
                  <span>N°</span><span>Distanza</span><span>Min/{d.units ?? "km"}</span><span>FC</span><span>Recupero</span>
                </div>
                <ul className={s.rep} style={{ marginTop: 0 }} aria-label="Ripetute, una per riga">
                  {d.repeats.map((r) => (
                    <li key={r.n} aria-label={`Ripetuta ${r.n}: ${r.size}, ${r.pace} min/${d.units ?? "km"}, battito ${r.hr}${r.recovery ? `, recupero ${r.recovery}` : ""}`}>
                      <span className={s.repN}>{r.n}</span>
                      <span>{r.size}</span>
                      <span className={s.num}>{r.pace}</span>
                      <span className={s.num}>{r.hr}</span>
                      <span className={s.num}>{r.recovery || "—"}</span>
                    </li>
                  ))}
                </ul>
              </Card>
            )}
            {!(d.repeats && d.repeats.length > 0) && d.segments.length > 0 && (
              <Card variant="list">
                <h2 className="t-lbl" style={{ margin: "8px 0 0" }}>Tratti</h2>
                {d.segments.map((seg, i) => (
                  <Row
                    key={`${seg.label}-${i}`}
                    label={seg.label}
                    value={
                      <span>
                        <span className={s.num} style={{ fontSize: 18 }}>{seg.pace}</span>
                        <span className="t-small t-muted"> /{d.units ?? "km"}{seg.hr ? `, ${seg.hr}` : ""}</span>
                      </span>
                    }
                  />
                ))}
              </Card>
            )}
          </>
        )}
      </SectionBody>
      {(links.strava || links.shoe) && data.status === "ready" && (
        <Card variant="flat">
          {links.strava && <Row icon="link" label="Su Strava" value={links.strava.value} href={links.strava.href} data-track="corsa.strava" />}
          {links.shoe && <Row icon="shoe" label="Scarpe" value={links.shoe.value} href="/shoes" data-track="corsa.shoes" />}
        </Card>
      )}
    </div>
  );
}
