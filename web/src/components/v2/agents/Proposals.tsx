"use client";

import { useState } from "react";
import { Button, Card, Chip, Skeleton, Tag } from "@/components/v2";
import { useAgentProposals, useDecideProposal, type AgentProposal, type ProposalStatus } from "@/lib/agents";
import { Json, formatWhen } from "./bits";
import s from "./agents.module.css";

const FILTERS: (ProposalStatus | "tutte")[] = ["nuova", "approvata", "realizzata", "scartata", "tutte"];
const CATEGORY_LABEL = { ui_config: "Config UI", code: "Codice", training_algorithm: "Algoritmo allenamento" } as const;

export function Proposals() {
  const [filter, setFilter] = useState<ProposalStatus | "tutte">("nuova");
  const { data, isPending } = useAgentProposals(filter);

  return (
    <>
      <h2 className="t-lbl ui-rowgroup-label">Proposte</h2>
      <div className={s.filters} role="group" aria-label="Filtra proposte">
        {FILTERS.map((f) => (
          <Chip key={f} selected={f === filter} onClick={() => setFilter(f)} data-track={`agents.filter-${f}`}>
            {f}
          </Chip>
        ))}
      </div>
      {isPending ? (
        <Card>
          <Skeleton height={90} radius={14} />
        </Card>
      ) : !data?.length ? (
        <p className={s.empty}>Nessuna proposta {filter === "tutte" ? "" : `in stato “${filter}”`}.</p>
      ) : (
        data.map((proposal) => <ProposalCard key={proposal.id} proposal={proposal} />)
      )}
    </>
  );
}

function ProposalCard({ proposal }: { proposal: AgentProposal }) {
  const decide = useDecideProposal();
  const [showEvidence, setShowEvidence] = useState(false);
  const busy = decide.isPending;
  const act = (status: ProposalStatus) => decide.mutate({ id: proposal.id, status });

  return (
    <Card as="article" data-track="agents.proposal">
      <div className={s.chips}>
        <Tag>{proposal.severity}</Tag>
        <Tag>{CATEGORY_LABEL[proposal.category]}</Tag>
        <Tag>confidenza {Math.round(proposal.confidence * 100)}%</Tag>
        <Tag>{proposal.agent}</Tag>
      </div>
      <h3 className={s.propTitle}>{proposal.title}</h3>
      <p className={s.sub}>{proposal.problem}</p>
      <p className={s.text}>
        <b>Proposta:</b> {proposal.proposal}
      </p>
      {(proposal.impact || proposal.effort) && (
        <p className={s.meta}>
          Impatto {proposal.impact ?? "?"} · sforzo {proposal.effort ?? "?"}
        </p>
      )}
      {proposal.category === "training_algorithm" && <p className={s.health}>Tocca la salute dell&apos;atleta: va rivista a mano.</p>}
      <Button variant="ghost" inline className={s.noteBtn} onClick={() => setShowEvidence((v) => !v)} data-track="agents.proposal-evidence">
        {showEvidence ? "Nascondi evidenze" : "Mostra evidenze"}
      </Button>
      {showEvidence && <Json value={proposal.evidence} />}

      <div className={s.actions}>
        {proposal.status === "nuova" && (
          <>
            <Button disabled={busy} disabledReason="in_caricamento" onClick={() => act("approvata")} data-track="agents.proposal-approve">
              Approva
            </Button>
            <Button variant="secondary" disabled={busy} disabledReason="in_caricamento" onClick={() => act("scartata")} data-track="agents.proposal-discard">
              Scarta
            </Button>
          </>
        )}
        {proposal.status === "approvata" && (
          <Button disabled={busy} disabledReason="in_caricamento" onClick={() => act("realizzata")} data-track="agents.proposal-done">
            Segna realizzata
          </Button>
        )}
        {proposal.status !== "nuova" && (
          <span className={s.tagEnd}>
            <Tag>
              {proposal.status}
              {proposal.decided_at ? ` · ${formatWhen(proposal.decided_at)}` : ""}
            </Tag>
          </span>
        )}
      </div>
      {decide.isError && (
        <p className={s.alert} role="alert">
          Non è andata, riprova.
        </p>
      )}
    </Card>
  );
}
