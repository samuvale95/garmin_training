"use client";

import { useState } from "react";
import { Button, Card, Field, Row, Skeleton } from "@/components/v2";
import { ApiError } from "@/lib/apiClient";
import { useSession } from "@/lib/auth";
import { useAddAdmin, useAdmins, useRemoveAdmin } from "@/lib/agents";
import { formatWhen } from "./bits";
import s from "./agents.module.css";

export function Admins() {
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
    <>
      <h2 className="t-lbl ui-rowgroup-label">Amministratori</h2>
      <Card data-track="agents.admins">
        <p className={s.sub} style={{ marginTop: 0 }}>
          Chi è qui vede questa pagina e decide sulle proposte. Basta l&apos;email del suo account: vale dal primo accesso.
        </p>
        <form onSubmit={submit} className={s.form}>
          <Field
            label="Email amministratore"
            type="email"
            inputMode="email"
            autoComplete="off"
            placeholder="nome@esempio.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            data-track="agents.admin-email"
          />
          <Button type="submit" inline busy={add.isPending} disabled={!valid} disabledReason="email_non_valida" data-track="agents.admin-add">
            Aggiungi
          </Button>
        </form>
        {error && (
          <p className={s.alert} role="alert">
            {error instanceof ApiError ? error.message : "Non è andata, riprova."}
          </p>
        )}

        {isPending ? (
          <Skeleton height={56} radius={12} style={{ marginTop: 14 }} />
        ) : (
          <div style={{ marginTop: 12 }}>
            {data && data.bootstrap_count > 0 && (
              <p className={s.sub}>
                {data.bootstrap_count === 1 ? "1 amministratore fisso" : `${data.bootstrap_count} amministratori fissi`} dal server, non rimovibili da qui.
              </p>
            )}
            {data?.admins.map((admin) => {
              const isMe = admin.email === myEmail;
              const asking = confirming === admin.email;
              return (
                <Row
                  key={admin.email}
                  label={`${admin.email}${isMe ? " (tu)" : ""}`}
                  sub={`aggiunto ${formatWhen(admin.added_at)}${admin.added_by ? ` da ${admin.added_by}` : ""}`}
                  trailing={
                    !isMe ? (
                      <Button
                        variant="secondary"
                        inline
                        className={asking ? s.dangerFill : s.danger}
                        disabled={remove.isPending}
                        disabledReason="in_caricamento"
                        onClick={() => {
                          if (!asking) return setConfirming(admin.email);
                          remove.mutate(admin.email, { onSettled: () => setConfirming(null) });
                        }}
                        data-track={asking ? "agents.admin-remove-confirm" : "agents.admin-remove"}
                      >
                        {asking ? "Conferma" : "Rimuovi"}
                      </Button>
                    ) : undefined
                  }
                />
              );
            })}
            {data && data.admins.length === 0 && <p className={s.sub}>Nessun altro amministratore.</p>}
          </div>
        )}
      </Card>
    </>
  );
}
