"use client";

/* Mock-up `forma` (+ sheet `forma_det`). Data sources, per card:
 *  - verdict + curve: GET /body/fitness-fatigue (CTL history + projection, status key)
 *  - Aderenza: the plan's sessions (or the Garmin calendar) + GET /activities
 *  - Intensità: GET /coach/plan?days=42 (block easy/grey/hard share)
 *  - race card: the goal (plan / GET /goal) + POST /plan/goal-prediction
 *  - coach row: GET /coach/plan?days=365 (first finding)
 *  - pattern rows: GET /body/correlations
 *  - Ultime corse: GET /activities (+ plan matching)
 *  - sheet: GET /body/today, GET /body/load, GET /body/aerobic-efficiency */

import Link from "next/link";
import { useState } from "react";
import { Card } from "@/components/v2/Card";
import { Icon, type IconName } from "@/components/v2/Icon";
import { ProfileAvatar } from "@/components/v2/ProfileAvatar";
import { Row } from "@/components/v2/Row";
import { ScreenHeader } from "@/components/v2/ScreenHeader";
import { Sheet } from "@/components/v2/Sheet";
import { AdherenceGrid, IntensitySplit, LineChart, Ruler, type DayState } from "./charts";
import { signed, type FormaCurve, type RunItem } from "./derive";
import { FormaDetail, type FormaDetailData } from "./FormaDetail";
import { RunRows } from "./RunRows";
import { SectionBody, type Section } from "./section";
import s from "./forma.module.css";

export interface RaceSummary {
  name: string;
  whenLabel: string;
  gapSeconds: number | null;
  nowLabel: string;
  targetLabel: string;
  note: string;
}

export interface PatternRow {
  metric: string;
  label: string;
  value: string;
  tone: "ok" | "warn";
  icon: IconName;
}

export interface FormaViewProps {
  curve: Section<FormaCurve>;
  adherence: Section<{ days: { date: string; state: DayState }[]; done: number; planned: number }>;
  intensity: Section<{ easy: number; mid: number; hard: number }>;
  race: Section<RaceSummary>;
  coach: Section<{ headline: string; sub: string }>;
  patterns: Section<PatternRow[]>;
  runs: Section<{ items: RunItem[]; total: number }>;
  detail: FormaDetailData;
  avatar?: React.ReactNode;
  /** Dev fixtures: open on the details sheet (mock-up `forma_det`). */
  initialSheet?: boolean;
}

export function FormaView({ curve, adherence, intensity, race, coach, patterns, runs, detail, avatar, initialSheet = false }: FormaViewProps) {
  const [sheet, setSheet] = useState(initialSheet);
  return (
    <div className={s.screen}>
      <ScreenHeader variant="large" sub="Ultime 6 settimane" title="Forma" action={avatar ?? <ProfileAvatar />} />

      <Card>
        <SectionBody section={curve} height={190} track="forma.curve">
          {(c) => (
            <>
              <div className={s.spreadEnd}>
                <div style={{ minWidth: 0 }}>
                  <h2 className={s.verdict}>{c.headline}</h2>
                  <p className={s.small}>{c.sub}</p>
                </div>
                {c.delta4w != null && (
                  <div className={s.right}>
                    <div className={s.numBrand} style={{ fontSize: 34 }}>{signed(c.delta4w)}</div>
                    <div className="t-lbl">in 4 sett.</div>
                  </div>
                )}
              </div>
              <div className={s.chartGap}>
                <LineChart
                  values={c.values}
                  today={c.today}
                  future={c.future}
                  height={150}
                  xLabels={["6 sett. fa", c.rightLabel]}
                  format={(v, i) => `${i === c.today ? "Oggi" : i < c.today ? `${c.today - i} gg fa` : `tra ${i - c.today} gg`}  forma ${Math.round(v)}`}
                  summary={`Curva di forma: oggi ${Math.round(c.values[c.today])}${c.delta4w != null ? `, ${signed(c.delta4w)} in 4 settimane` : ""}.`}
                  onTap={() => setSheet(true)}
                  tapLabel="Tocca per i dettagli."
                  track="forma.curve"
                />
              </div>
              <p className={s.hint}>
                <Icon name="spark" size={12} />
                Trascina sulla curva, tocca per i dettagli
              </p>
            </>
          )}
        </SectionBody>
      </Card>

      <Card>
        <div className={s.cardHead}>
          <h2 className="t-lbl">Aderenza</h2>
          {adherence.status === "ready" && adherence.data.planned > 0 && (
            <span className={s.num} style={{ fontSize: 16 }}>
              {adherence.data.done} / {adherence.data.planned}
            </span>
          )}
        </div>
        <SectionBody section={adherence} height={130} track="forma.adherence">
          {(a) => <AdherenceGrid days={a.days} />}
        </SectionBody>
        <h2 className="t-lbl" style={{ margin: "16px 0 0" }}>Intensità</h2>
        <SectionBody section={intensity} height={40} track="forma.intensity">
          {(i) => <IntensitySplit easy={i.easy} mid={i.mid} hard={i.hard} />}
        </SectionBody>
      </Card>

      {race.status === "ready" ? (
        <Card href="/forma/gara" data-track="forma.race" aria-label={`${race.data.name}, ${race.data.whenLabel}. ${race.data.note}`}>
          <div className={s.spread}>
            <h2 className="t-lbl">{race.data.name}</h2>
            <span className="t-small t-muted">{race.data.whenLabel}</span>
          </div>
          {race.data.gapSeconds != null && (
            <div className={s.chartGap}>
              <Ruler gapSeconds={race.data.gapSeconds} nowLabel={race.data.nowLabel} targetLabel={race.data.targetLabel} />
            </div>
          )}
          <p className={s.small} style={{ marginTop: 6 }}>{race.data.note}</p>
        </Card>
      ) : race.status === "empty" ? (
        <Card variant="flat">
          <Row icon="flag" label="Nessuna gara in vista" sub={race.reason} href="/settings/goal" data-track="forma.race-set" />
        </Card>
      ) : (
        <Card>
          <h2 className="t-lbl">Gara</h2>
          <SectionBody section={race} height={70} track="forma.race">{() => null}</SectionBody>
        </Card>
      )}

      <Card variant="flat">
        {coach.status === "ready" ? (
          <Row icon="spark" label="Analisi del coach" value={coach.data.headline} sub={coach.data.sub} href="/forma/coach" data-track="forma.coach" />
        ) : (
          <Row icon="spark" label="Analisi del coach" sub={coach.status === "loading" ? "Leggo le tue corse…" : coach.status === "empty" ? coach.reason : "Non disponibile adesso"} href="/forma/coach" data-track="forma.coach" />
        )}
      </Card>

      <Card variant="list">
        <h2 className="t-lbl" style={{ margin: "8px 0 0" }}>I tuoi pattern</h2>
        <SectionBody section={patterns} height={100} track="forma.patterns">
          {(rows) => (
            <>
              {rows.map((p) => (
                <Row
                  key={p.metric}
                  icon={p.icon}
                  label={p.label}
                  value={<span className={p.tone === "ok" ? s.numOk : s.numWarn} style={{ fontSize: 18 }}>{p.value}</span>}
                  href={`/forma/pattern?m=${encodeURIComponent(p.metric)}`}
                  data-track={`forma.pattern-${p.metric}`}
                />
              ))}
            </>
          )}
        </SectionBody>
      </Card>

      <Card variant="list">
        <div className={s.cardHead} style={{ marginTop: 2 }}>
          <h2 className="t-lbl">Ultime corse</h2>
          <Link className={s.link} href="/forma/corse" data-track="forma.all-runs">
            Tutte{runs.status === "ready" ? ` (${runs.data.total})` : ""}
          </Link>
        </div>
        <SectionBody section={runs} height={120} track="forma.runs">
          {(r) => (r.items.length ? <RunRows items={r.items.slice(0, 2)} from="forma" /> : <p className={s.empty}>Nessuna corsa nelle ultime 6 settimane.</p>)}
        </SectionBody>
      </Card>

      <Sheet open={sheet} onClose={() => setSheet(false)} title="Oggi, dentro i numeri" full track="forma.detail">
        <FormaDetail data={detail} />
      </Sheet>
    </div>
  );
}
