"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button, Card, Field, Row, ScreenHeader, Sheet, useToast } from "@/components/v2";
import { AppErrorState, ScreenSkeleton } from "@/components/v2/global-states";
import { apiEndpoint, apiPost, ApiError } from "@/lib/apiClient";
import { useMcpTokens, useRevokeMcpToken } from "@/lib/queries";
import { MCP_DEFAULT_SCOPES, MCP_ENV, MCP_PERMISSIONS, MCP_SCOPES, mcpExport, mcpRecipes } from "@/lib/mcp";
import type { McpTokenCreated, McpTokenMeta } from "@/lib/types";
import { useScreenReady } from "@/lib/useScreenReady";
import { CardLabel } from "@/components/v2/profile/parts";
import s from "@/components/v2/profile/profile.module.css";

function dateLabel(value: string) {
  return new Date(value).toLocaleString("it-IT", { dateStyle: "medium", timeStyle: "short" });
}

function CliInstructions({ url }: { url: string }) {
  const toast = useToast();
  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast.show("Configurazione copiata.");
    } catch {
      toast.show("Seleziona e copia la configurazione.");
    }
  }

  return (
    <Card>
      <CardLabel>Configura il client</CardLabel>
      <p className={s.note}>Nel terminale da cui avvii il client, metti il token in <code>{MCP_ENV}</code>. Poi aggiungi la configurazione al file indicato e riavvia il client.</p>
      <pre className={s.recipe}>{mcpExport()}</pre>
      <Button variant="secondary" onClick={() => void copy(mcpExport())} data-track="mcp.copy-export">Copia il comando</Button>
      <p className={s.note}>Il client deve poter raggiungere questo URL.</p>
      <code className={s.secret}>{url}</code>
      {mcpRecipes(url).map(({ name, file, config, docs }) => (
        <details key={name} className={s.details}>
          <summary>{name}</summary>
          <p className={s.note}><code>{file}</code></p>
          <pre className={s.recipe}>{config}</pre>
          <Button variant="secondary" onClick={() => void copy(config)} data-track="mcp.copy-config">Copia configurazione</Button>
          <a className={s.lnk} href={docs} target="_blank" rel="noreferrer">Guida {name}</a>
        </details>
      ))}
    </Card>
  );
}

export default function McpSettingsPage() {
  const list = useMcpTokens();
  const revoke = useRevokeMcpToken();
  const client = useQueryClient();
  const toast = useToast();
  const [label, setLabel] = useState("");
  const [scopes, setScopes] = useState(MCP_DEFAULT_SCOPES);
  const [expiry, setExpiry] = useState("");
  const [created, setCreated] = useState<McpTokenCreated | null>(null);
  const [url, setUrl] = useState(() => apiEndpoint("/mcp").href);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const [copyError, setCopyError] = useState(false);
  const [confirm, setConfirm] = useState<McpTokenMeta | null>(null);
  useScreenReady(!list.isPending);

  async function create() {
    if (creating || created || !label.trim() || !scopes.length) return;
    setError("");
    const expires = expiry ? new Date(expiry) : null;
    if (expires && !(expires.getTime() > Date.now())) {
      setError("Scegli una scadenza futura.");
      return;
    }
    setCreating(true);
    try {
      // The response contains plaintext. Only the open disclosure holds it.
      const result = await apiPost<McpTokenCreated>("/settings/mcp-tokens", {
        label: label.trim(),
        scopes,
        expires_at: expires?.toISOString(),
      });
      setCreated(result);
      setUrl(result.mcp_url);
      setLabel("");
      setScopes(MCP_DEFAULT_SCOPES);
      setExpiry("");
      void client.invalidateQueries({ queryKey: ["mcp-tokens"] });
    } catch (failure) {
      setError(failure instanceof ApiError && failure.status === 409
        ? "Hai già 10 token attivi. Revocane uno e riprova."
        : "Non riesco a creare il token.");
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className={s.screen}>
      <ScreenHeader title="Client AI (MCP)" back="/settings" />
      <p className={s.lead}>Dai a un client AI accesso ai programmi con i permessi che scegli: leggerli, preparare bozze da YAML o da sedute, attivarle.</p>
      <Card>
        <CardLabel>Nuovo token</CardLabel>
        <form className={s.settingsForm} onSubmit={(event) => { event.preventDefault(); void create(); }}>
          <Field label="Nome" placeholder="Per esempio, Codex sul Mac" required maxLength={80}
            value={label} onChange={(event) => setLabel(event.target.value)} disabled={creating} />
          <fieldset className={s.checks} disabled={creating}>
            <legend>Permessi</legend>
            {MCP_SCOPES.map((scope) => (
              <label key={scope}>
                <input type="checkbox" checked={scopes.includes(scope)} onChange={(event) => {
                  setScopes(event.target.checked ? [...scopes, scope] : scopes.filter((value) => value !== scope));
                }} />
                {MCP_PERMISSIONS[scope].label}
              </label>
            ))}
          </fieldset>
          <Field label="Scadenza (90 giorni se vuota)" type="datetime-local" value={expiry}
            onChange={(event) => setExpiry(event.target.value)} disabled={creating} />
          {error && <p className={s.alert} role="alert">{error}</p>}
          <Button type="submit" disabled={!label.trim() || !scopes.length} busy={creating} busyLabel="Creo il token…">{error ? "Riprova" : "Crea token"}</Button>
        </form>
      </Card>
      {list.isPending && <ScreenSkeleton variant="forma" label="Carico i token" />}
      {list.isError && <AppErrorState title="Token non disponibili" error={list.error} onRetry={() => list.refetch()} />}
      {list.data && (
        <Card>
          <CardLabel>I tuoi token</CardLabel>
          {list.data.tokens.length === 0 && <p className={s.note}>Nessun token creato.</p>}
          {list.data.tokens.map((token) => {
            const status = token.revoked_at ? "Revocato" : token.expires_at && Date.parse(token.expires_at) <= list.dataUpdatedAt ? "Scaduto" : "Attivo";
            const used = token.last_used_at ? `Ultimo uso ${dateLabel(token.last_used_at)}` : "Mai usato";
            const expires = token.expires_at ? `Scadenza ${dateLabel(token.expires_at)}` : null;
            return (
              <div key={token.id}>
                <Row label={token.label} sub={[status, used, expires, token.scopes.map((scope) => MCP_PERMISSIONS[scope].label).join(", ")].filter(Boolean).join(" · ")} />
                {!token.revoked_at && status === "Attivo" && <Button variant="ghost" data-track="mcp.revoke.open" aria-label="Revoca token" onClick={() => setConfirm(token)}>Revoca</Button>}
              </div>
            );
          })}
        </Card>
      )}
      <CliInstructions url={url} />
      <Sheet open={created !== null} title="Copia il token" onClose={() => { setCreated(null); setCopyError(false); }} track="mcp.reveal">
        {created && (
          <div className={s.settingsForm}>
            <p className={s.sheetText}>Il token è visibile una sola volta. Copialo prima di chiudere.</p>
            <code className={s.secret} data-track="mcp.secret">{created.token}</code>
            <Button data-track="mcp.copy" onClick={async () => {
              try {
                await navigator.clipboard.writeText(created.token);
                setCopyError(false);
                toast.show("Token copiato.");
              } catch {
                setCopyError(true);
              }
            }}>{copyError ? "Riprova a copiare" : "Copia"}</Button>
            {copyError && <p className={s.alert} role="alert">Puoi anche selezionare e copiare il token.</p>}
          </div>
        )}
      </Sheet>
      <Sheet open={confirm !== null} title="Revocare il token?" track="mcp.revoke"
        onClose={() => { if (!revoke.isPending) { revoke.reset(); setConfirm(null); } }}
        footer={<Button busy={revoke.isPending} busyLabel="Revoco…" onClick={() => {
          if (confirm) revoke.mutate(confirm.id, { onSuccess: () => { setConfirm(null); toast.show("Token revocato."); } });
        }}>{revoke.isError ? "Riprova" : "Revoca il token"}</Button>}>
        <p className={s.sheetText}>Il client perderà l’accesso tramite questo token.</p>
        {revoke.isError && <p className={s.alert} role="alert">Non riesco a revocare il token.</p>}
      </Sheet>
    </div>
  );
}
