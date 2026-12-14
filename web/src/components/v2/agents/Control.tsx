"use client";

import { Button, Card, Skeleton, Switch } from "@/components/v2";
import { useAgentsOverview, useRunAgent, useUpdateAgentSettings } from "@/lib/agents";
import { formatWhen, usd } from "./bits";
import s from "./agents.module.css";

/** The master switch, the daily/monthly budget and the agent list with "run now". */
export function Control() {
  const { data, isPending } = useAgentsOverview();
  const update = useUpdateAgentSettings();
  const run = useRunAgent();
  if (isPending || !data)
    return (
      <Card>
        <Skeleton width="40%" height={18} />
        <Skeleton height={70} radius={14} style={{ marginTop: 12 }} />
      </Card>
    );
  const { settings, agents } = data;
  const off = settings.hard_disabled || !settings.enabled;

  return (
    <Card data-track="agents.control">
      <div className={s.split}>
        <div>
          <h2 className={s.title}>{off ? "Agenti spenti" : "Agenti attivi"}</h2>
          <p className={s.sub}>{settings.hard_disabled ? "Bloccati dal server (AGENTS_DISABLED)" : "Lo scheduler li fa girare solo se attivi"}</p>
        </div>
        <Switch
          label="Agenti attivi"
          checked={settings.enabled && !settings.hard_disabled}
          onChange={(v) => update.mutate({ enabled: v })}
          disabled={settings.hard_disabled || update.isPending}
          disabledReason={settings.hard_disabled ? "bloccato_dal_server" : "in_caricamento"}
          data-track="agents.toggle"
        />
      </div>

      <div className={s.budgets}>
        <Budget title="Oggi" spent={settings.spent_today_usd} cap={settings.daily_budget_usd} />
        <Budget title="Questo mese" spent={settings.spent_month_usd} cap={settings.monthly_budget_usd} />
      </div>

      <h3 className={`t-lbl ${s.lbl}`}>Agenti</h3>
      <div>
        {agents.map((agent) => (
          <div key={agent.name} className={s.agent}>
            <div className={s.agentTop}>
              <span className={s.agentName}>{agent.name}</span>
              <Button
                variant="secondary"
                inline
                className={s.agentRun}
                disabled={off || run.isPending}
                disabledReason={off ? "agenti_spenti" : "in_caricamento"}
                onClick={() => run.mutate(agent.name)}
                data-track="agents.run-now"
              >
                Esegui ora
              </Button>
            </div>
            <p className={s.sub}>
              {agent.description} · {agent.schedule === "daily" ? "ogni giorno" : "ogni settimana"} · max {agent.max_steps} passi, {usd(agent.max_cost_per_run_usd)} a giro
            </p>
            <p className={s.sub}>Ultimo giro riuscito: {agent.last_success ? formatWhen(agent.last_success) : "mai"}</p>
          </div>
        ))}
      </div>
    </Card>
  );
}

function Budget({ title, spent, cap }: { title: string; spent: number; cap: number }) {
  const share = cap > 0 ? Math.min(1, spent / cap) : 1;
  return (
    <div className={s.budget}>
      <span className="t-lbl">{title}</span>
      <p>
        {usd(spent)} / {usd(cap)}
      </p>
      <div className={s.bar} data-full={share >= 1 || undefined} role="img" aria-label={`${Math.round(share * 100)}% del budget`}>
        <i style={{ width: `${share * 100}%` }} />
      </div>
    </div>
  );
}
