"use client";

import { useState } from "react";
import { Card, Skeleton } from "@/components/v2";
import { useAgentRuns, type AgentRun } from "@/lib/agents";
import { Json, formatWhen, usd } from "./bits";
import s from "./agents.module.css";

const STATUS_LABEL: Record<string, string> = {
  running: "in corso",
  ok: "ok",
  failed: "fallito",
  aborted_steps: "fermato: troppi passi",
  aborted_budget: "fermato: budget",
  skipped_disabled: "saltato: spenti",
  skipped_budget: "saltato: budget",
  skipped_running: "saltato: già in corso",
};

export function Runs() {
  const { data, isPending } = useAgentRuns();
  return (
    <>
      <h2 className="t-lbl ui-rowgroup-label">Esecuzioni</h2>
      {isPending ? (
        <Card>
          <Skeleton height={90} radius={14} />
        </Card>
      ) : !data?.length ? (
        <p className={s.empty}>Nessuna esecuzione ancora.</p>
      ) : (
        data.map((run) => <RunCard key={run.id} run={run} />)
      )}
    </>
  );
}

function RunCard({ run }: { run: AgentRun }) {
  const [open, setOpen] = useState(false);
  const seconds = run.finished_at ? Math.max(0, Math.round((Date.parse(run.finished_at) - Date.parse(run.started_at)) / 1000)) : null;
  const bad = run.status === "failed" || run.status.startsWith("aborted");
  return (
    <Card as="article">
      <button type="button" className={s.runBtn} aria-expanded={open} onClick={() => setOpen((v) => !v)} data-track="agents.run-row">
        <span className={s.runMain}>
          <span className={s.runName}>
            {run.agent} <span>· {run.trigger}</span>
          </span>
          <span className={s.runState} data-bad={bad || undefined}>
            {STATUS_LABEL[run.status] ?? run.status} · {formatWhen(run.started_at)}
          </span>
        </span>
        <span className={s.runCost}>
          {usd(run.cost_usd)}
          <br />
          {run.steps} passi{seconds !== null ? ` · ${seconds}s` : ""}
        </span>
      </button>
      {open && (
        <div className={s.runBody}>
          {run.error && <p className={s.err}>{run.error}</p>}
          <p className={s.sub}>
            {run.llm_calls} chiamate al modello · {run.output.anomalies?.length ?? 0} anomalie · {run.output.proposals?.length ?? 0} proposte
          </p>
          <Json value={run.output} />
        </div>
      )}
    </Card>
  );
}
