"use client";

import { useState } from "react";
import { Button, Card, Field, Row, RowGroup, ScreenHeader, Segmented, Skeleton } from "@/components/v2";
import { ApiError, apiEndpoint } from "@/lib/apiClient";
import { draftOrigin, useProgramDrafts } from "@/lib/programDrafts";
import { useCreateMcpToken, useMcpTokens } from "@/lib/queries";
import { MCP_DEFAULT_SCOPES, MCP_PERMISSIONS, MCP_PLACEHOLDER, MCP_SCOPES, mcpExport, mcpRecipes, type McpClient } from "@/lib/mcp";
import type { McpScope } from "@/lib/types";
import { useAddEntry } from "./AddChoices";
import { Lbl } from "./bits";
import s from "./piano.module.css";

function CopyBlock({ value, label, track }: { value: string; label: string; track: string }) {
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");
  return (
    <>
      <pre className={s.code} tabIndex={0} aria-label={label}>
        {value}
      </pre>
      <div className={s.mtS}>
        <Button
          variant="secondary"
          onClick={() => {
            const failed = () => setState("failed");
            if (!navigator.clipboard) return failed();
            navigator.clipboard.writeText(value).then(() => setState("done"), failed);
          }}
          data-track={track}
        >
          {state === "done" ? "Copiato" : `Copia ${label}`}
        </Button>
      </div>
      {state === "failed" && (
        <p className={s.fieldError} role="alert">
          Non riesco a copiare: seleziona il testo e copialo a mano.
        </p>
      )}
    </>
  );
}

/** Connect Claude, Codex or Gemini: address, personal code, instructions, and the drafts
 * the assistant has sent, waiting to be reviewed. */
export function McpConnect() {
  const { search, back } = useAddEntry();
  const tokens = useMcpTokens();
  const createToken = useCreateMcpToken();
  const drafts = useProgramDrafts({ live: true });
  const [client, setClient] = useState<McpClient>("claude");
  const [label, setLabel] = useState("Il mio assistente");
  const [scopes, setScopes] = useState<McpScope[]>(MCP_DEFAULT_SCOPES);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const created = createToken.data;
  // The server's own public address once known; before that, the API this app talks to.
  const url = created?.mcp_url ?? apiEndpoint("/mcp").toString();
  const recipes = mcpRecipes(url);
  const recipe = recipes.find((r) => r.value === client)!;
  const active = tokens.data?.tokens.filter((t) => !t.revoked_at && (!t.expires_at || new Date(t.expires_at) > new Date())).length ?? 0;
  const received = (drafts.data?.drafts ?? []).filter((d) => d.channel === "mcp" && d.status !== "active");

  function create() {
    if (createToken.isPending) return;
    if (!label.trim()) return setFieldError("Dai un nome al codice.");
    if (scopes.length === 0) return setFieldError("Scegli almeno un permesso.");
    setFieldError(null);
    createToken.mutate({ label: label.trim().slice(0, 80), scopes });
  }

  return (
    <div className={s.screen}>
      <ScreenHeader title="Il tuo assistente" back={back} />
      <div className={s.pad}>
        <h2 className={s.title}>Claude, Codex o Gemini</h2>
        <p className={s.muted}>L&apos;assistente sul tuo computer prepara la bozza in Passo, tu la controlli e la attivi qui. Funziona con Claude Code, Codex e Gemini CLI.</p>
      </div>

      <div className={s.pad}>
        <Lbl>1. Il codice di accesso</Lbl>
        {created ? (
          <>
            <p className={s.tiny} role="status">
              Copialo adesso: quando esci da questa schermata non lo mostro più.
            </p>
            <CopyBlock value={created.token} label="il codice" track="mcp.copy-token" />
          </>
        ) : (
          <>
            <Field label="Nome del codice" maxLength={80} value={label} onChange={(e) => setLabel(e.target.value)} error={fieldError} />
            <fieldset style={{ border: 0, padding: 0, margin: "10px 0 0" }}>
              <legend className="sr-only">Cosa può fare l&apos;assistente</legend>
              {MCP_SCOPES.map((scope) => (
                <label key={scope} className={s.check}>
                  <input
                    type="checkbox"
                    checked={scopes.includes(scope)}
                    onChange={(e) => setScopes((list) => (e.target.checked ? [...list, scope] : list.filter((x) => x !== scope)))}
                    data-track={`mcp.scope.${scope}`}
                  />
                  <span>
                    {MCP_PERMISSIONS[scope].label}
                    <small>{MCP_PERMISSIONS[scope].sub}</small>
                  </span>
                </label>
              ))}
            </fieldset>
            {createToken.isError && (
              <p className={s.fieldError} role="alert">
                {createToken.error instanceof ApiError ? createToken.error.message : "Non sono riuscito a creare il codice. Riprova."}
              </p>
            )}
            <div className={s.mtS}>
              <Button onClick={create} busy={createToken.isPending} busyLabel="Creo il codice…" data-track="mcp.create-token">
                Crea il codice
              </Button>
            </div>
            {active > 0 && (
              <p className={s.tiny}>
                Hai già {active === 1 ? "un codice attivo" : `${active} codici attivi`}. Per revocarli vai in Impostazioni.
              </p>
            )}
          </>
        )}

        <Lbl>2. Collega l&apos;assistente</Lbl>
        <Segmented label="Assistente" options={recipes} value={client} onChange={setClient} track="mcp.client" />
        <p className={s.tiny} style={{ marginTop: 10 }}>
          Nel terminale, prima di avviare l&apos;assistente. Al posto di {MCP_PLACEHOLDER} metti il codice.
        </p>
        <CopyBlock value={mcpExport()} label="il comando" track="mcp.copy-export" />
        <p className={s.tiny} style={{ marginTop: 10 }}>
          {recipe.name}: aggiungi a {recipe.file} e riavvia.
        </p>
        <CopyBlock key={client} value={recipe.config} label="la configurazione" track="mcp.copy-recipe" />

        <Lbl>3. Chiedi una bozza</Lbl>
        <p className={s.tiny}>Per esempio: «Prepara in Passo una bozza con 4 settimane per i 10 km, 3 uscite a settimana».</p>
      </div>

      <div className={s.mt} aria-live="polite">
        {drafts.isPending ? (
          <div className={s.pad}>
            <Skeleton height={60} radius={22} />
          </div>
        ) : drafts.isError ? (
          <p className={s.alert} role="alert">
            Non riesco a leggere le bozze. Controlla la connessione e premi Aggiorna.
          </p>
        ) : received.length > 0 ? (
          <RowGroup label="Bozze arrivate">
            {received.map((d) => (
              <Row key={d.id} label={d.name} sub={`${draftOrigin(d)} · ${d.sessions.length} sedute`} value={d.status === "failed" ? "Da correggere" : "Da controllare"} href={`/week/programs/drafts/${d.id}${search}`} data-track="mcp.draft" />
            ))}
          </RowGroup>
        ) : (
          <Card variant="flat">
            <p className={s.tiny} style={{ padding: "10px 0" }}>
              Non è ancora arrivata nessuna bozza. La trovi qui e in Programmi, anche da un altro dispositivo.
            </p>
          </Card>
        )}
      </div>
      <div className="ui-cta">
        <Button variant="secondary" icon="sync" onClick={() => void drafts.refetch()} busy={drafts.isFetching} busyLabel="Controllo…" data-track="mcp.refresh">
          Aggiorna le bozze
        </Button>
      </div>
    </div>
  );
}
