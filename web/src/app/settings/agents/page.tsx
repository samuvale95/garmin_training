"use client";
import { ProgramIcon, ClockIcon, LockIcon } from "@/components/Icons";
import { SparklesIcon as ScreenSymbol } from "@/components/Icons";

import { useState } from "react";
import { dis } from "@/lib/disabled";
import { PageHeader } from "@/components/PageHeader";
import { Skeleton } from "@/components/motion/primitives";
import { ApiError } from "@/lib/apiClient";
import { useSession } from "@/lib/auth";
import {
  useAddAdmin,
  useAdmins,
  useRemoveAdmin,
  useAgentProposals,
  useAgentRuns,
  useAgentsOverview,
  useDecideProposal,
  useIsAdmin,
  useRunAgent,
  useUpdateAgentSettings,
  type AgentProposal,
  type AgentRun,
  type ProposalStatus,
} from "@/lib/agents";
import { useScreenReady } from "@/lib/useScreenReady";

/** Screen "Agenti" (admin only): the switch, the budget, the proposal queue and the run
 * history. Agents only ever propose; every change goes through a decision here. */
export default function AgentsAdminPage() {
  const { data: me, isPending } = useIsAdmin();
  useScreenReady(!isPending);

  return (
    <div className="detail stack">
      <div className="detail-head">
        <div className="detail-head-start">
          <PageHeader backHref="/settings" />
          <span className="detail-caption">impostazioni</span>
        </div>
      </div>
      <h1 className="page-title" style={{ fontSize: 30 }}>
        <ScreenSymbol className="heading-symbol" aria-hidden="true" />Agenti
      </h1>
      {isPending ? (
        <Skeleton height={160} radius={20} />
      ) : !me?.is_admin ? (
        <div className="notice" data-tone="info">
          <p>Questa pagina è solo per chi amministra l&apos;app.</p>
        </div>
      ) : (
        <>
          <ControlCard />
          <Proposals />
          <Runs />
          <Admins />
        </>
      )}
    </div>
  );
}

const label: React.CSSProperties = {
  fontSize: 12,
  fontWeight: 700,
  color: "var(--ink-2)",
};

const usd = (value: number) => `${value.toFixed(2)} $`;

function ControlCard() {
  const { data, isPending } = useAgentsOverview();
  const update = useUpdateAgentSettings();
  const run = useRunAgent();
  if (isPending || !data) return <Skeleton height={140} radius={20} />;
  const { settings, agents } = data;
  const off = settings.hard_disabled || !settings.enabled;

  return (
    <div className="card stack" data-track="agents.control" data-interactive="false">
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
        <div>
          <p className="card-title">{off ? "Agenti spenti" : "Agenti attivi"}</p>
          <p className="card-meta" style={{ fontSize: 12.5, color: "var(--ink-2)", margin: "4px 0 0" }}>
            {settings.hard_disabled ? "Bloccati dal server (AGENTS_DISABLED)" : "Lo scheduler li fa girare solo se attivi"}
          </p>
        </div>
        <button
          type="button"
          data-track="agents.toggle"
          className="btn"
          data-size="sm"
          data-variant={settings.enabled ? "primary" : undefined}
          {...dis(settings.hard_disabled || update.isPending, settings.hard_disabled ? "bloccato_dal_server" : "in_caricamento")}
          onClick={() => update.mutate({ enabled: !settings.enabled })}
        >
          {settings.enabled ? "Spegni" : "Accendi"}
        </button>
      </div>

      <div className="stats" style={{ gridTemplateColumns: "1fr 1fr", gap: 10 }}>
        <BudgetBox title="Oggi" spent={settings.spent_today_usd} cap={settings.daily_budget_usd} />
        <BudgetBox title="Questo mese" spent={settings.spent_month_usd} cap={settings.monthly_budget_usd} />
      </div>

      <div>
        <span style={label}>Agenti</span>
        <ul className="list" style={{ marginTop: 8 }}>
          {agents.map((agent) => (
            <li key={agent.name} className="row" style={{ gap: 12 }}>
              <div className="row-main">
                <span className="row-title">{agent.name}</span>
                <span className="row-meta">
                  {agent.description} · {agent.schedule === "daily" ? "ogni giorno" : "ogni settimana"} · max {agent.max_steps} passi,{" "}
                  {usd(agent.max_cost_per_run_usd)} a giro
                </span>
                <span className="row-meta" style={{ fontSize: 12 }}>
                  Ultimo giro riuscito: {agent.last_success ? formatWhen(agent.last_success) : "mai"}
                </span>
              </div>
              <button
                type="button"
                data-track="agents.run-now"
                className="btn"
                data-size="sm"
                {...dis(off || run.isPending, off ? "agenti_spenti" : "in_caricamento")}
                onClick={() => run.mutate(agent.name)}
              >
                Esegui ora
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function BudgetBox({ title, spent, cap }: { title: string; spent: number; cap: number }) {
  const share = cap > 0 ? Math.min(1, spent / cap) : 1;
  return (
    <div style={{ background: "var(--surface-sunk)", borderRadius: 14, padding: 12 }}>
      <span style={label}>{title}</span>
      <p className="font-mono" style={{ fontSize: 15, fontWeight: 600, margin: "6px 0 8px" }}>
        {usd(spent)} / {usd(cap)}
      </p>
      <div style={{ height: 4, borderRadius: 2, background: "var(--line)" }}>
        <div style={{ width: `${share * 100}%`, height: 4, borderRadius: 2, background: share >= 1 ? "var(--accent)" : "var(--ink)" }} />
      </div>
    </div>
  );
}

const FILTERS: (ProposalStatus | "tutte")[] = ["nuova", "approvata", "realizzata", "scartata", "tutte"];
const CATEGORY_LABEL = { ui_config: "Config UI", code: "Codice", training_algorithm: "Algoritmo allenamento" } as const;

function Proposals() {
  const [filter, setFilter] = useState<ProposalStatus | "tutte">("nuova");
  const { data, isPending } = useAgentProposals(filter);

  return (
    <section className="section">
      <div className="section-head">
        <h2 className="section-title"><ProgramIcon className="action-symbol" aria-hidden="true" />Proposte</h2>
      </div>
      <div style={{ display: "flex", gap: 6, overflowX: "auto", marginBottom: 12 }}>
        {FILTERS.map((f) => (
          <button key={f} type="button" data-track={`agents.filter-${f}`} className="btn" data-size="sm" data-variant={f === filter ? "primary" : undefined} onClick={() => setFilter(f)}>
            {f}
          </button>
        ))}
      </div>
      {isPending ? (
        <Skeleton height={100} radius={20} />
      ) : !data?.length ? (
        <p className="font-serif-italic card-text" style={{ margin: 0 }}>
          Nessuna proposta {filter === "tutte" ? "" : `in stato “${filter}”`}.
        </p>
      ) : (
        <div className="stack">
          {data.map((proposal) => <ProposalCard key={proposal.id} proposal={proposal} />)}
        </div>
      )}
    </section>
  );
}

function ProposalCard({ proposal }: { proposal: AgentProposal }) {
  const decide = useDecideProposal();
  const [showEvidence, setShowEvidence] = useState(false);
  const busy = decide.isPending;
  const act = (status: ProposalStatus) => decide.mutate({ id: proposal.id, status });

  return (
    <div className="card" data-track="agents.proposal" data-interactive="false">
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", fontSize: 12.5, fontWeight: 600 }}>
        <Tag>{proposal.severity}</Tag>
        <Tag>{CATEGORY_LABEL[proposal.category]}</Tag>
        <Tag>confidenza {Math.round(proposal.confidence * 100)}%</Tag>
        <Tag>{proposal.agent}</Tag>
      </div>
      <p className="card-title" style={{ marginTop: 10 }}>{proposal.title}</p>
      <p className="card-text">{proposal.problem}</p>
      <p style={{ fontSize: 14, margin: "8px 0 0", lineHeight: 1.4 }}>
        <b>Proposta:</b> {proposal.proposal}
      </p>
      {(proposal.impact || proposal.effort) && (
        <p className="card-meta" style={{ fontSize: 12.5, color: "var(--ink-2)", margin: "6px 0 0" }}>
          Impatto {proposal.impact ?? "?"} · sforzo {proposal.effort ?? "?"}
        </p>
      )}
      {proposal.category === "training_algorithm" && (
        <p style={{ fontSize: 12.5, color: "var(--accent-ink)", margin: "6px 0 0", fontWeight: 600 }}>Tocca la salute dell&apos;atleta: va rivista a mano.</p>
      )}
      <button
        type="button"
        data-track="agents.proposal-evidence"
        onClick={() => setShowEvidence((v) => !v)}
        className="btn"
        data-size="sm"
        data-variant="quiet"
        style={{ marginTop: 8, paddingLeft: 0 }}
      >
        {showEvidence ? "Nascondi evidenze" : "Mostra evidenze"}
      </button>
      {showEvidence && <Json value={proposal.evidence} />}

      <div className="actions" style={{ marginTop: 12 }}>
        {proposal.status === "nuova" && (
          <>
            <button type="button" data-track="agents.proposal-approve" className="btn" data-size="sm" data-variant="primary" {...dis(busy, "in_caricamento")} onClick={() => act("approvata")}>
              Approva
            </button>
            <button type="button" data-track="agents.proposal-discard" className="btn" data-size="sm" {...dis(busy, "in_caricamento")} onClick={() => act("scartata")}>
              Scarta
            </button>
          </>
        )}
        {proposal.status === "approvata" && (
          <button type="button" data-track="agents.proposal-done" className="btn" data-size="sm" data-variant="primary" {...dis(busy, "in_caricamento")} onClick={() => act("realizzata")}>
            Segna realizzata
          </button>
        )}
        {proposal.status !== "nuova" && (
          <span className="badge">
            {proposal.status}
            {proposal.decided_at ? ` · ${formatWhen(proposal.decided_at)}` : ""}
          </span>
        )}
      </div>
    </div>
  );
}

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

function Runs() {
  const { data, isPending } = useAgentRuns();
  return (
    <section className="section">
      <div className="section-head">
        <h2 className="section-title"><ClockIcon className="action-symbol" aria-hidden="true" />Esecuzioni</h2>
      </div>
      {isPending ? (
        <Skeleton height={100} radius={20} />
      ) : !data?.length ? (
        <p className="font-serif-italic card-text" style={{ margin: 0 }}>
          Nessuna esecuzione ancora.
        </p>
      ) : (
        <div className="stack">
          {data.map((run) => <RunRow key={run.id} run={run} />)}
        </div>
      )}
    </section>
  );
}

function RunRow({ run }: { run: AgentRun }) {
  const [open, setOpen] = useState(false);
  const seconds = run.finished_at ? Math.max(0, Math.round((Date.parse(run.finished_at) - Date.parse(run.started_at)) / 1000)) : null;
  const bad = run.status === "failed" || run.status.startsWith("aborted");
  return (
    <div className="card" style={{ padding: 14 }}>
      <button
        type="button"
        data-track="agents.run-row"
        onClick={() => setOpen((v) => !v)}
        style={{ display: "flex", width: "100%", gap: 10, alignItems: "center", background: "none", border: "none", padding: 0, textAlign: "left", cursor: "pointer", color: "inherit" }}
      >
        <span style={{ flex: 1, minWidth: 0 }}>
          <span style={{ fontWeight: 600, fontSize: 14, display: "block" }}>
            {run.agent} <span style={{ fontWeight: 400, color: "var(--ink-2)" }}>· {run.trigger}</span>
          </span>
          <span style={{ fontSize: 12.5, color: bad ? "var(--danger)" : "var(--ink-2)" }}>
            {STATUS_LABEL[run.status] ?? run.status} · {formatWhen(run.started_at)}
          </span>
        </span>
        <span className="font-mono" style={{ fontSize: 12, color: "var(--ink-2)", textAlign: "right", whiteSpace: "nowrap" }}>
          {usd(run.cost_usd)}
          <br />
          {run.steps} passi{seconds !== null ? ` · ${seconds}s` : ""}
        </span>
      </button>
      {open && (
        <div style={{ marginTop: 10 }}>
          {run.error && <p style={{ fontSize: 13, color: "var(--danger)", margin: "0 0 8px" }}>{run.error}</p>}
          <p style={{ fontSize: 12.5, color: "var(--ink-2)", margin: 0 }}>
            {run.llm_calls} chiamate al modello · {run.output.anomalies?.length ?? 0} anomalie · {run.output.proposals?.length ?? 0} proposte
          </p>
          <Json value={run.output} />
        </div>
      )}
    </div>
  );
}

function Admins() {
  const { data, isPending } = useAdmins();
  const add = useAddAdmin();
  const remove = useRemoveAdmin();
  const { session } = useSession();
  const myEmail = session?.user?.email?.toLowerCase();
  const [email, setEmail] = useState("");
  const [confirming, setConfirming] = useState<string | null>(null);
  const valid = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim());
  const error = add.error ?? remove.error;

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!valid) return;
    add.mutate(email.trim(), { onSuccess: () => setEmail("") });
  }

  return (
    <section className="section">
      <div className="section-head">
        <h2 className="section-title"><LockIcon className="action-symbol" aria-hidden="true" />Amministratori</h2>
      </div>
      <div className="card stack" data-track="agents.admins" data-interactive="false">
        <p className="card-text" style={{ margin: 0 }}>
          Chi è qui vede questa pagina e decide sulle proposte. Basta l&apos;email del suo account: vale dal primo accesso.
        </p>
        <form onSubmit={submit} style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <label className="field" style={{ flex: 1 }}>
            <span className="sr-only">Email amministratore</span>
            <input
              type="email"
              inputMode="email"
              autoComplete="off"
              placeholder="nome@esempio.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              data-track="agents.admin-email"
            />
          </label>
          <button
            type="submit"
            data-track="agents.admin-add"
            className="btn"
            data-variant="primary"
            {...dis(!valid || add.isPending, add.isPending ? "in_caricamento" : "email_non_valida")}
          >
            Aggiungi
          </button>
        </form>
        {error && (
          <div className="notice" data-tone="danger" role="alert">
            <p>{error instanceof ApiError ? error.message : "Non è andata, riprova."}</p>
          </div>
        )}

        {isPending ? (
          <Skeleton height={60} radius={12} />
        ) : (
          <div>
            {data && data.bootstrap_count > 0 && (
              <p className="field-hint" style={{ fontSize: 12.5, color: "var(--ink-2)", margin: "0 0 8px" }}>
                {data.bootstrap_count === 1 ? "1 amministratore fisso" : `${data.bootstrap_count} amministratori fissi`} dal server, non
                rimovibili da qui.
              </p>
            )}
            <ul className="list">
              {data?.admins.map((admin) => {
                const isMe = admin.email === myEmail;
                const asking = confirming === admin.email;
                return (
                  <li key={admin.email} className="row" style={{ gap: 10 }}>
                    <span className="row-main">
                      <span className="row-title">
                        {admin.email}
                        {isMe ? " (tu)" : ""}
                      </span>
                      <span className="row-meta">
                        aggiunto {formatWhen(admin.added_at)}
                        {admin.added_by ? ` da ${admin.added_by}` : ""}
                      </span>
                    </span>
                    {!isMe && (
                      <button
                        type="button"
                        data-track={asking ? "agents.admin-remove-confirm" : "agents.admin-remove"}
                        className="btn"
                        data-size="sm"
                        data-variant={asking ? "danger" : undefined}
                        {...dis(remove.isPending, "in_caricamento")}
                        onClick={() => {
                          if (!asking) return setConfirming(admin.email);
                          remove.mutate(admin.email, { onSettled: () => setConfirming(null) });
                        }}
                      >
                        {asking ? "Conferma" : "Rimuovi"}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
            {data && data.admins.length === 0 && (
              <p className="font-serif-italic card-text" style={{ margin: "8px 0 0" }}>
                Nessun altro amministratore.
              </p>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

function Tag({ children }: { children: React.ReactNode }) {
  return <span className="badge">{children}</span>;
}

function Json({ value }: { value: unknown }) {
  return (
    <pre
      className="font-mono"
      style={{ fontSize: 12.5, background: "var(--surface-sunk)", borderRadius: 12, padding: 10, margin: "8px 0 0", overflowX: "auto", maxHeight: 280, whiteSpace: "pre-wrap", wordBreak: "break-word" }}
    >
      {JSON.stringify(value, null, 2)}
    </pre>
  );
}

function formatWhen(iso: string): string {
  return new Date(iso).toLocaleString("it-IT", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}
