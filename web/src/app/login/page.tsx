"use client";

import { useState } from "react";
import { Button, Sheet } from "@/components/v2";
import { discardLegacyPlan, downloadUnownedLegacyPlan, hasUnownedLegacyPlan } from "@/lib/legacyPlan";
import { Welcome } from "@/components/v2/onboarding/Welcome";
import { useMounted } from "@/lib/hydration";
import { useScreenReady } from "@/lib/useScreenReady";

/** Mock-up `benvenuto`: the signed-out entry. After Google the app returns to `/`, which
 * routes a new account into the first run and an existing one to Oggi. */
export default function LoginPage() {
  useScreenReady(true);
  const mounted = useMounted();
  const [choice, setChoice] = useState<"download" | "delete" | null>(null);
  const [discarded, setDiscarded] = useState(false);
  const unowned = mounted && !discarded && hasUnownedLegacyPlan(localStorage);
  const deleted = mounted && new URLSearchParams(window.location.search).get("account") === "eliminato";
  return (
    <>
      {deleted && <p className="notice" data-tone="info" role="status">L’account è stato eliminato.</p>}
      <Welcome
        notice={unowned && <Button variant="ghost" onClick={() => setChoice("download")}>Recupera una copia locale</Button>}
      />
      <Sheet open={choice !== null && unowned} title="Copia locale di un vecchio piano" onClose={() => setChoice(null)}>
        {choice === "delete" ? (
          <>
            <p>L’eliminazione della copia è definitiva.</p>
            <Button onClick={() => {
              if (hasUnownedLegacyPlan(localStorage)) discardLegacyPlan(localStorage);
              setDiscarded(true);
              setChoice(null);
            }}>Elimina la copia</Button>
            <Button variant="ghost" onClick={() => setChoice("download")}>Annulla</Button>
          </>
        ) : (
          <>
            <p>La vecchia versione ha salvato una copia su questo dispositivo senza indicare l’account. Scaricala se ti appartiene.</p>
            <Button icon="download" onClick={() => downloadUnownedLegacyPlan(localStorage)}>Scarica la copia</Button>
            <Button variant="ghost" onClick={() => setChoice("delete")}>Elimina la copia</Button>
          </>
        )}
      </Sheet>
    </>
  );
}
