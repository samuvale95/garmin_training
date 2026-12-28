"use client";

/* Forma detail screens, presentational: prontezza, gara, pattern, coach, strava_cmp.
 * Each receives Sections built by its container (containers.tsx) from the endpoints
 * named in the comment above the view. */

import type { CSSProperties } from "react";
import { Button } from "@/components/v2/Button";
import { Card } from "@/components/v2/Card";
import { EmptyState } from "@/components/v2/States";
import { LineArt } from "@/components/v2/LineArt";
import { Row } from "@/components/v2/Row";
import { ScreenHeader } from "@/components/v2/ScreenHeader";
import { Stat } from "@/components/v2/Stat";
import { Tag } from "@/components/v2/Tag";
import type { IconName } from "@/components/v2/Icon";
import { IntensitySplit, KmBars, Ring, Ruler } from "./charts";
import { SectionBody, type Section } from "./section";
import s from "./forma.module.css";

// ---- prontezza: GET /body/today (score, HRV + norm, sleep, Garmin factors), GET /body/load (ACWR) ----

export interface ProntezzaData {
  score: number;
  headline: string;
  message: string | null;
  rows: { icon: IconName; label: string; sub?: string; value: string }[];
  band: 0 | 1 | 2;
  factors: { label: string; value: string }[];
}

export function ProntezzaView({ data, back = "/forma", connectHref }: { data: Section<ProntezzaData>; back?: string | boolean; connectHref?: string }) {
  return (
    <div className={s.screen}>
      <ScreenHeader title="Prontezza" back={back} />
      {data.status === "empty" && connectHref ? (
        <EmptyState title="Prontezza non disponibile" body={data.reason} action={<Button href={connectHref}>Collega Garmin</Button>} />
      ) : (
        <SectionBody section={data} height={360} track="prontezza">
          {(d) => (
            <>
              <div className={s.center}>
                <Ring value={d.score} size={150} stroke={12} sub="su 100" label={`Prontezza ${Math.round(d.score)} su 100`} />
                <p className={s.lead} style={{ marginTop: 12 }}>{d.headline}</p>
                {d.message && <p className={s.small}>{d.message}</p>}
              </div>
              <Card variant="flat">
                {d.rows.map((r) => (
                  <Row key={r.label} icon={r.icon} label={r.label} sub={r.sub} value={r.value} />
                ))}
              </Card>
              <Card>
                <h2 className="t-lbl">Le fasce</h2>
                <ol className={s.bands}>
                  {["Riposa", "Piano", "Spingi"].map((b, i) => (
                    <li key={b} aria-current={d.band === i ? "true" : undefined}>{b}</li>
                  ))}
                </ol>
                <p className={s.small} style={{ marginTop: 8 }}>Sotto 25 riposa, da 25 a 74 corri piano, da 75 puoi spingere.</p>
              </Card>
              {d.factors.length > 0 && (
                <Card variant="list">
                  <h2 className="t-lbl" style={{ margin: "8px 0 0" }}>Da cosa nasce, secondo l&apos;orologio</h2>
                  {d.factors.map((f) => (
                    <Row key={f.label} label={f.label} value={f.value} />
                  ))}
                </Card>
              )}
            </>
          )}
        </SectionBody>
      )}
    </div>
  );
}

// ---- gara: the goal + POST /plan/goal-prediction ----

export interface GaraData {
  name: string;
  dateLabel: string;
  predicted: string;
  sentence: string;
  ruler: { gapSeconds: number; nowLabel: string; targetLabel: string } | null;
  levers: { label: string; sub: string; tone: "ok" | "warn" | "neutral"; tag: string }[];
}

/** "4:58:59", or a range that may break after its dash. */
function BigTime({ value }: { value: string }) {
  const parts = value.split(/(?<=–)/);
  return (
    <p className={s.bigTime} style={{ "--chars": Math.max(...parts.map((p) => p.length)) } as CSSProperties}>
      {parts.map((part) => <span key={part}>{part}</span>)}
    </p>
  );
}

export function GaraView({ data }: { data: Section<GaraData> }) {
  const title = data.status === "ready" ? data.data.name : "Previsione gara";
  return (
    <div className={s.screen}>
      <ScreenHeader title={title} sub={data.status === "ready" ? data.data.dateLabel : undefined} back="/forma" />
      {data.status === "empty" ? (
        <EmptyState art="gara" title="Nessuna gara in vista" body={data.reason} action={<Button href="/settings/goal" data-track="gara.set-goal">Scegli una gara</Button>} />
      ) : (
        <SectionBody section={data} height={300} track="gara">
          {(d) => (
            <>
              <div className={s.garaHero}>
                <div className={s.garaTime}>
                  <div className="t-lbl">Oggi la correresti in</div>
                  <BigTime value={d.predicted} />
                </div>
                <LineArt name="calendario" size={88} />
              </div>
              <p className={s.body} style={{ padding: "0 16px" }}>{d.sentence}</p>
              {d.ruler && (
                <Card>
                  <Ruler gapSeconds={d.ruler.gapSeconds} nowLabel={d.ruler.nowLabel} targetLabel={d.ruler.targetLabel} />
                </Card>
              )}
              <Card>
                <h2 className="t-lbl">Andamento della previsione</h2>
                <p className={s.empty}>Lo storico della previsione non è ancora disponibile: per ora vedo solo quella di oggi.</p>
              </Card>
              {d.levers.length > 0 && (
                <Card variant="list">
                  <h2 className="t-lbl" style={{ margin: "8px 0 0" }}>Le leve</h2>
                  {d.levers.map((l) => (
                    <Row key={l.label} label={l.label} sub={l.sub} value={<Tag tone={l.tone === "neutral" ? "neutral" : l.tone}>{l.tag}</Tag>} />
                  ))}
                </Card>
              )}
            </>
          )}
        </SectionBody>
      )}
    </div>
  );
}

// ---- pattern: GET /body/correlations (one insight + paired runs) ----

export interface PatternData {
  title: string;
  lead: string;
  basis: string;
  action: string;
  bad: { label: string; avg: string };
  good: { label: string; avg: string };
  runs: { label: string; value: string }[];
}

export function PatternView({ data }: { data: Section<PatternData> }) {
  return (
    <div className={s.screen}>
      <ScreenHeader title={data.status === "ready" ? data.data.title : "Pattern"} back="/forma" />
      <SectionBody section={data} height={260} track="pattern">
        {(d) => (
          <>
            <div className={s.headSpace}>
              <p className={s.lead}>{d.lead}</p>
              <p className={s.small}>{d.basis}</p>
            </div>
            <Card>
              <div className={s.cmp2}>
                <div>
                  <div className="t-lbl">{d.bad.label}</div>
                  <div className={s.num} style={{ fontSize: 24 }}>{d.bad.avg}</div>
                </div>
                <div>
                  <div className="t-lbl">{d.good.label}</div>
                  <div className={s.numBrand} style={{ fontSize: 24 }}>{d.good.avg}</div>
                </div>
              </div>
              <p className={s.small} style={{ marginTop: 12 }}>{d.action}</p>
            </Card>
            {d.runs.length > 0 && (
              <Card variant="flat">
                {d.runs.map((r) => (
                  <Row key={r.label} label={r.label} value={r.value} />
                ))}
              </Card>
            )}
          </>
        )}
      </SectionBody>
    </div>
  );
}

// ---- coach: GET /coach/plan?days=365 + plan sessions vs GET /activities (8 weeks) ----

export interface CoachData {
  lead: string;
  measured: string;
  split: { easy: number; mid: number; hard: number } | null;
  sessions: number;
  prescriptions: { icon: IconName; title: string; sub: string }[];
}

export function CoachView({ data, adherence }: { data: Section<CoachData>; adherence: Section<{ values: number[]; labels: string[] }> }) {
  return (
    <div className={s.screen}>
      <ScreenHeader title="Il tuo coach" back="/forma" />
      <SectionBody section={data} height={260} track="coach">
        {(d) => (
          <>
            <div className={s.headSpace}>
              <p className={s.lead}>{d.lead}</p>
              <p className={s.small}>{d.measured}</p>
            </div>
            <Card>
              <h2 className="t-lbl">Distribuzione, 12 mesi</h2>
              {d.split ? <IntensitySplit {...d.split} /> : <p className={s.empty}>Servono le zone di battito per dividerla.</p>}
              {d.sessions > 0 && <p className={s.small} style={{ marginTop: 8 }}>Da {d.sessions} corse.</p>}
            </Card>
          </>
        )}
      </SectionBody>
      <Card>
        <h2 className="t-lbl">Aderenza, 8 settimane</h2>
        <SectionBody section={adherence} height={100} track="coach.adherence">
          {(a) => (
            <KmBars
              values={a.values}
              highlight={a.values.length - 1}
              labels={a.labels}
              unit="%"
              summary={`Sedute del piano fatte, per settimana: ${a.values.map((v, i) => `${a.labels[i]} ${v}%`).join(", ")}.`}
            />
          )}
        </SectionBody>
      </Card>
      {data.status === "ready" && data.data.prescriptions.length > 0 && (
        <Card variant="list">
          <h2 className="t-lbl" style={{ margin: "8px 0 0" }}>Prescrizioni</h2>
          {data.data.prescriptions.map((p) => (
            <Row key={p.title} icon={p.icon} label={p.title} sub={p.sub} />
          ))}
        </Card>
      )}
    </div>
  );
}

// ---- strava_cmp: run (GET /coach/workout-analysis/{id}) vs POST /strava/activity-match ----

export interface StravaCmpData {
  coincide: boolean;
  units?: "km" | "mi";
  watch: { km: string; time: string };
  strava: { km: string; time: string };
}

export function StravaCmpView({ data, back }: { data: Section<StravaCmpData>; back: string }) {
  return (
    <div className={s.screen}>
      <ScreenHeader title="Orologio e Strava" back={back} />
      {data.status === "empty" ? (
        <EmptyState art="vuoto" title="Niente da confrontare" body={data.reason} action={<Button variant="secondary" href={back} data-track="strava-cmp.back">Torna alla corsa</Button>} />
      ) : (
        <SectionBody section={data} height={160} track="strava-cmp">
          {(d) => (
            <>
              <p className={s.body} style={{ padding: "0 16px" }}>
                {d.coincide ? "Le due attività coincidono. Tengo quella dell’orologio." : "Le due attività non coincidono del tutto. Per i calcoli tengo quella dell’orologio."}
              </p>
              <Card>
                <div className={s.cmp2}>
                  <div>
                    <div className="t-lbl">Orologio</div>
                    <Stat value={d.watch.km} label={d.units ?? "km"} />
                    <Stat value={d.watch.time} label="tempo" />
                  </div>
                  <div>
                    <div className="t-lbl">Strava</div>
                    <Stat value={d.strava.km} label={d.units ?? "km"} />
                    <Stat value={d.strava.time} label="tempo" />
                  </div>
                </div>
              </Card>
              <div className={s.more}>
                <Button variant="secondary" href={back} data-track="strava-cmp.ok">Va bene</Button>
              </div>
            </>
          )}
        </SectionBody>
      )}
    </div>
  );
}
