"use client";

import { motion } from "framer-motion";
import { useMotionEnabled } from "@/lib/motion";
import { Icon } from "@/components/v2/Icon";
import { ModalDialog } from "@/components/ModalDialog";
import { EVIDENCE_LABELS, clearPendingMove, recordMoveDecision, usePendingMove } from "@/lib/moveWarnings";
import { useUpdateSession } from "@/lib/queries";
import { formatFullDate } from "@/lib/format";
import { useModalTracking } from "@/lib/useTracking";

/** The warning after a risky move (§0.5 of the brainstorming): what the rule is, with the
 * user's own sessions, and three answers. Never a block: "Confermo" keeps the move as
 * made, and the same sequence will not warn again. */
export function MoveWarningSheet() {
  const move = usePendingMove();
  const updateSession = useUpdateSession();
  const { reduced } = useMotionEnabled();
  useModalTracking("move_warning", !!move);
  if (!move) return null;

  const { adapted } = move.check;

  function answer(choice: "confermo" | "adatta" | "annulla") {
    if (!move) return;
    if (choice === "adatta" && adapted) {
      updateSession(move.sessionId, (s) => ({ ...s, title: adapted.title, description: adapted.description, steps: adapted.steps, date: move.to, is_short_active: false }));
    } else if (choice === "annulla") {
      updateSession(move.sessionId, (s) => ({ ...s, date: move.from }));
    }
    recordMoveDecision(move, choice);
    clearPendingMove();
  }

  return (
    <ModalDialog
      open={!!move}
      onClose={() => answer("confermo")}
      ariaLabelledBy="move-warning-title"
      variant="sheet"
      zIndex={40}
    >
      <motion.div
        initial={reduced ? undefined : { y: "100%" }}
        animate={{ y: 0 }}
        transition={{ type: "spring", stiffness: 380, damping: 30 }}
        style={{ width: "100%", background: "var(--bg)", borderRadius: "24px 24px 0 0", padding: "12px 20px 32px", display: "flex", flexDirection: "column", gap: 14, boxShadow: "0 -8px 32px rgba(28,26,22,0.18)" }}
      >
        <div style={{ width: 40, height: 4.5, borderRadius: 100, background: "var(--line)", margin: "0 auto" }} />
        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
          <div>
            <p id="move-warning-title" style={{ font: "600 20px/1.2 var(--font-sans)", margin: 0 }}>
              Attenzione a questo spostamento
            </p>
            <p style={{ fontSize: 13, color: "var(--ink-3)", margin: "4px 0 0" }}>
              Spostata a {formatFullDate(move.to)}. Puoi tenerla così: decidi tu.
            </p>
          </div>
          <div style={{ flexShrink: 0, width: 48, height: 48, display: "grid", placeItems: "center", color: "var(--warn)" }}>
            <Icon name="alert" size={32} />
          </div>
        </div>

        <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "flex", flexDirection: "column", gap: 10 }}>
          {move.check.warnings.map((warning) => (
            <li
              key={warning.fingerprint}
              style={{
                background: "var(--surface)",
                border: warning.key === "acwr_excessive" ? "1.5px solid var(--accent-mark)" : "var(--border-subtle)",
                borderRadius: "var(--radius-card)",
                padding: 13,
              }}
            >
              {warning.key === "acwr_excessive" && (
                <span
                  style={{
                    display: "inline-block",
                    background: "var(--accent-mark)",
                    color: "var(--text)",
                    fontSize: 12,
                    fontWeight: 700,
                    padding: "2px 8px",
                    borderRadius: "var(--radius-pill)",
                    marginBottom: 6,
                  }}
                >
                  Rischio infortunio · Carico critico
                </span>
              )}
              {warning.key === "acwr_high" && (
                <span
                  style={{
                    display: "inline-block",
                    background: "var(--warn-soft)",
                    color: "var(--warn-ink)",
                    fontSize: 12,
                    fontWeight: 700,
                    padding: "2px 8px",
                    borderRadius: "var(--radius-pill)",
                    marginBottom: 6,
                  }}
                >
                  Attenzione · Sovraccarico acuto
                </span>
              )}
              <p style={{ fontSize: 14, lineHeight: 1.45, margin: 0 }}>{warning.message}</p>
              <p className="font-mono" style={{ fontSize: 12, color: "var(--ink-3)", margin: "6px 0 0" }}>
                {EVIDENCE_LABELS[warning.evidence]}
              </p>
            </li>
          ))}
        </ul>

        <div style={{ display: "flex", flexDirection: "column", gap: 9 }}>
          {adapted && (
            <motion.button data-track="move-warning-sheet.answer"
              type="button"
              whileTap={{ scale: 0.96 }}
              whileHover={{ scale: 1.015, y: -1 }}
              transition={{ type: "spring", stiffness: 450, damping: 25 }}
              style={button(true)}
              onClick={() => answer("adatta")}
            >
              Adatta: {adapted.title}
            </motion.button>
          )}
          <motion.button data-track="move-warning-sheet.answer-2"
            type="button"
            whileTap={{ scale: 0.96 }}
            whileHover={{ scale: 1.015, y: -1 }}
            transition={{ type: "spring", stiffness: 450, damping: 25 }}
            style={button(!adapted)}
            onClick={() => answer("confermo")}
          >
            Confermo, mi prendo il rischio
          </motion.button>
          <motion.button data-track="move-warning-sheet.answer-3"
            type="button"
            whileTap={{ scale: 0.96 }}
            whileHover={{ scale: 1.015, y: -1 }}
            transition={{ type: "spring", stiffness: 450, damping: 25 }}
            style={button(false)}
            onClick={() => answer("annulla")}
          >
            Annulla, rimettila a {formatFullDate(move.from)}
          </motion.button>
        </div>
      </motion.div>
    </ModalDialog>
  );
}

function button(primary: boolean): React.CSSProperties {
  return {
    width: "100%",
    background: primary ? "var(--ink)" : "var(--surface-sunk)",
    color: primary ? "var(--bg)" : "var(--ink)",
    border: "none",
    borderRadius: "var(--radius-pill)",
    padding: "12px 16px",
    fontSize: 14,
    fontWeight: 600,
    cursor: "pointer",
    textAlign: "center",
  };
}
