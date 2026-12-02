"use client";

import { useEffect } from "react";
import { trackUiError } from "@/lib/tracker";

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
    trackUiError(error);
  }, [error]);

  return (
    <div className="page" data-width="reading" style={{ minHeight: "100dvh", display: "flex", alignItems: "center", justifyContent: "center" }}>
      <div className="card stack" style={{ width: "100%", textAlign: "center", alignItems: "center", padding: 24 }}>
        <h1 className="page-title" style={{ fontSize: "var(--text-xl)" }}>Qualcosa è andato storto.</h1>
        <p className="card-text font-serif-italic" style={{ margin: 0, maxWidth: "36ch" }}>
          {error.message || "Errore imprevisto."}
        </p>
        <button
          data-track="error.tsx.reset"
          type="button"
          onClick={() => reset()}
          className="btn"
          data-variant="accent"
        >
          Riprova
        </button>
      </div>
    </div>
  );
}
