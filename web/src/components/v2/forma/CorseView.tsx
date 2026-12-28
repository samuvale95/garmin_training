"use client";

/* Mock-up `corse`. Data: GET /activities (runs, last N weeks) matched against the plan's
 * sessions (or the Garmin calendar) for status and filters; weekly km summed from the
 * same activities. "+" logs a run without a watch via POST /activities/manual. */

import { useState } from "react";
import { Button, IconButton } from "@/components/v2/Button";
import { Card } from "@/components/v2/Card";
import { ChipGroup } from "@/components/v2/Chip";
import { EmptyState } from "@/components/v2/States";
import { Field } from "@/components/v2/Field";
import { ScreenHeader } from "@/components/v2/ScreenHeader";
import { Sheet } from "@/components/v2/Sheet";
import { KmBars } from "./charts";
import { formatDistance, toDisplayDistance, toKilometers } from "@/lib/format";
import { useDisplayUnits, type DisplayUnits } from "@/lib/settings";
import { filterRuns, type RunFilter, type RunItem } from "./derive";
import { RunRows } from "./RunRows";
import { SectionBody, type Section } from "./section";
import s from "./forma.module.css";

const FILTERS: { value: RunFilter; label: string }[] = [
  { value: "tutte", label: "Tutte" },
  { value: "qualita", label: "Qualità" },
  { value: "lunghi", label: "Lunghi" },
  { value: "fuori", label: "Fuori piano" },
];

const EMPTY_FOR: Record<RunFilter, string> = {
  tutte: "Nessuna corsa in queste settimane.",
  qualita: "Nessuna seduta di qualità in queste settimane.",
  lunghi: "Nessun lungo in queste settimane.",
  fuori: "Tutte le corse di queste settimane erano nel piano.",
};

export interface CorseData {
  items: RunItem[];
  weeks: { values: number[]; labels: string[] };
  weeksShown: number;
}

export interface ManualRunInput {
  day: string;
  minutes: number;
  km: number | null;
  title: string;
}

export function CorseView({
  data,
  onMore,
  moreBusy = false,
  onAdd,
  addBusy = false,
  addError = null,
  today,
}: {
  data: Section<CorseData>;
  onMore?: () => void;
  moreBusy?: boolean;
  onAdd?: (input: ManualRunInput) => Promise<boolean>;
  addBusy?: boolean;
  addError?: string | null;
  today: string;
}) {
  const units = useDisplayUnits();
  const [filter, setFilter] = useState<RunFilter>("tutte");
  const [adding, setAdding] = useState(false);
  return (
    <div className={s.screen}>
      <ScreenHeader
        title="Corse"
        back="/forma"
        action={onAdd ? <IconButton icon="plus" label="Aggiungi una corsa senza orologio" onClick={() => setAdding(true)} data-track="corse.add" /> : undefined}
      />
      <div className={s.filters}>
        <ChipGroup label="Filtra le corse" options={FILTERS} value={filter} onChange={setFilter} track="corse.filter" />
      </div>
      <SectionBody section={data} height={300} track="corse">
        {(d) => {
          const visible = filterRuns(d.items, filter);
          return (
            <>
              <Card>
                <h2 className="t-lbl">{units === "mi" ? "Miglia" : "Chilometri"} per settimana</h2>
                <KmBars
                  values={d.weeks.values.map((value) => toDisplayDistance(value, units))}
                  unit={units}
                  highlight={d.weeks.values.length - 1}
                  labels={d.weeks.labels}
                  summary={`Distanza per settimana: ${d.weeks.values.map((v, i) => `${d.weeks.labels[i]} ${formatDistance(v, units)}`).join(", ")}.`}
                />
              </Card>
              {d.items.length === 0 ? (
                <EmptyState title="Ancora nessuna corsa" body="Le corse dell’orologio e di Strava compaiono qui appena le leggo." />
              ) : (
                <Card variant="list">
                  {visible.length ? <RunRows items={visible} from="corse" /> : <p className={s.empty}>{EMPTY_FOR[filter]}</p>}
                </Card>
              )}
              {onMore && (
                <div className={s.more}>
                  <Button variant="ghost" busy={moreBusy} busyLabel="Carico…" onClick={onMore} data-track="corse.more">
                    Mostra le {d.weeksShown} settimane prima
                  </Button>
                </div>
              )}
            </>
          );
        }}
      </SectionBody>
      {onAdd && <AddRunSheet key={units} units={units} open={adding} onClose={() => setAdding(false)} onAdd={onAdd} busy={addBusy} error={addError} today={today} />}
    </div>
  );
}

function AddRunSheet({ open, onClose, onAdd, busy, error, today, units }: { units: DisplayUnits; open: boolean; onClose: () => void; onAdd: (input: ManualRunInput) => Promise<boolean>; busy: boolean; error: string | null; today: string }) {
  const [day, setDay] = useState(today);
  const [minutes, setMinutes] = useState("");
  const [dist, setDist] = useState("");
  const [title, setTitle] = useState("");
  const [invalid, setInvalid] = useState<string | null>(null);

  async function submit() {
    const m = Number(minutes.replace(",", "."));
    const k = dist.trim() ? Number(dist.replace(",", ".")) : null;
    if (!Number.isFinite(m) || m <= 0) {
      setInvalid("Scrivi quanti minuti hai corso.");
      return;
    }
    if (k != null && (!Number.isFinite(k) || k <= 0)) {
      setInvalid("Inserisci una distanza positiva.");
      return;
    }
    setInvalid(null);
    const ok = await onAdd({ day, minutes: m, km: k == null ? null : toKilometers(k, units), title: title.trim() || "Corsa libera" });
    if (ok) {
      setMinutes("");
      setDist("");
      setTitle("");
      onClose();
    }
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Aggiungi una corsa"
      track="corse.add-sheet"
      footer={
        <Button busy={busy} busyLabel="Salvo…" onClick={submit} data-track="corse.add-save">
          Salva la corsa
        </Button>
      }
    >
      <p className={s.small} style={{ margin: "0 0 8px" }}>Per una corsa fatta senza orologio. Conta nella distanza totale e nell&apos;aderenza.</p>
      <Field label="Giorno" type="date" value={day} max={today} onChange={(e) => setDay(e.target.value)} />
      <Field label="Durata" unit="min" inputMode="numeric" value={minutes} onChange={(e) => setMinutes(e.target.value)} error={invalid} />
      <Field label="Distanza (facoltativa)" unit={units} inputMode="decimal" value={dist} onChange={(e) => setDist(e.target.value)} />
      <Field label="Nome (facoltativo)" placeholder="Corsa libera" value={title} onChange={(e) => setTitle(e.target.value)} />
      {error && (
        <p className={s.empty} role="alert">{error}</p>
      )}
    </Sheet>
  );
}
