"use client";

import { useEffect, useRef, useState } from "react";
import { Button, ChipGroup, Icon, Row, Segmented, Sheet } from "..";
import { isQuotaError } from "@/lib/apiClient";
import { confirm as hapticConfirm, warn as hapticWarn } from "@/lib/haptics";
import type { MoveCheck, SessionVariantResponse, VariantPresetId } from "@/lib/types";
import { ReliefChart } from "./Charts";
import { sessionPhases, weekdayName } from "./model";
import type { CreditsVM, MoveAdaptActions, MoveAdaptData } from "./viewModel";
import s from "./oggi.module.css";

export type MoveAdaptMode = "sposta" | "adatta" | "quota_finita";

const PRESETS: readonly { value: VariantPresetId; label: string }[] = [
  { value: "short_30m", label: "Ho solo 30′" },
  { value: "heavy_legs", label: "Gambe pesanti" },
  { value: "no_hills", label: "Senza salite" },
  { value: "treadmill", label: "Tapis roulant" },
  { value: "indoor_alt", label: "Pioggia, indoor" },
  { value: "low_impact", label: "Basso impatto" },
];

export interface MoveAdaptSheetProps {
  open: boolean;
  onClose: () => void;
  mode: MoveAdaptMode;
  onMode: (mode: MoveAdaptMode) => void;
  data: MoveAdaptData;
  actions: MoveAdaptActions;
  /** Dev fixtures: start with a day picked / a preset chosen and its preview shown. */
  initialPick?: string | null;
  initialPreset?: VariantPresetId | null;
  initialProposal?: SessionVariantResponse | null;
}

/** "Sposta o adatta" (mock-up sposta, adatta, quota_finita): one sheet, two modes and the
 * quota screen. Sposta = 7 days with the conflict check before the move; Adatta = quick
 * choices only (no free text), AI edits counted by the weekly credits, rules when they
 * are over. */
export function MoveAdaptSheet(props: MoveAdaptSheetProps) {
  const { open, onClose, mode, onMode, data } = props;
  const title = mode === "quota_finita" ? "Ritocchi finiti per questa settimana" : "Sposta o adatta";
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={title}
      heading={
        mode === "quota_finita" ? (
          <h2 className="t-disp">
            Ritocchi finiti
            <br />
            per questa settimana
          </h2>
        ) : (
          <>
            <h2 className="t-disp">Sposta o adatta</h2>
            {data.editable && (
              <div className={s.mtSm}>
                <Segmented
                  label="Cosa vuoi fare"
                  options={[
                    { value: "sposta", label: "Sposta giorno" },
                    { value: "adatta", label: "Adatta seduta" },
                  ]}
                  value={mode === "adatta" ? "adatta" : "sposta"}
                  onChange={(v) => onMode(v)}
                  track="sposta.mode"
                />
              </div>
            )}
          </>
        )
      }
      track="sposta"
    >
      {open && mode === "sposta" && <MovePane {...props} />}
      {open && mode === "adatta" && <AdaptPane {...props} />}
      {open && mode === "quota_finita" && <QuotaPane {...props} />}
    </Sheet>
  );
}

/* ------------------------------------------------------------------ sposta */

function MovePane({ data, actions, onClose, initialPick }: MoveAdaptSheetProps) {
  const [pick, setPick] = useState<string | null>(initialPick ?? null);
  const [check, setCheck] = useState<{ key: string; result: MoveCheck | null; failed: boolean } | null>(null);
  const [busy, setBusy] = useState<"move" | "adapt" | null>(null);
  const [error, setError] = useState(false);
  const checkRef = useRef(actions.checkMove);
  useEffect(() => {
    checkRef.current = actions.checkMove;
  }, [actions.checkMove]);

  useEffect(() => {
    if (!pick) return;
    let alive = true;
    checkRef.current(pick)
      .then((result) => {
        if (!alive) return;
        setCheck({ key: pick, result, failed: false });
        if (result && result.warnings.length > 0) hapticWarn(null);
      })
      .catch(() => alive && setCheck({ key: pick, result: null, failed: true }));
    return () => {
      alive = false;
    };
  }, [pick]);

  const current = check && check.key === pick ? check : null;
  const checking = !!pick && !current;
  const warnings = current?.result?.warnings ?? [];
  const day = pick ? weekdayName(pick) : "";

  const doMove = async (adapted: boolean) => {
    if (!pick || busy) return;
    setBusy(adapted ? "adapt" : "move");
    setError(false);
    const ok = await actions.move(pick, current?.result ?? null, adapted);
    setBusy(null);
    if (ok) {
      hapticConfirm(null);
      onClose();
    } else setError(true);
  };

  return (
    <>
      <div className={s.week7} role="group" aria-label="Scegli il giorno">
        {data.days.map((d) => (
          <button
            key={d.key}
            type="button"
            className={s.d7}
            aria-pressed={pick === d.key}
            data-current={d.current || undefined}
            aria-label={`${weekdayName(d.key)} ${d.day}${d.current ? ", giorno attuale" : ""}${d.busy ? ", c’è già un allenamento" : ""}`}
            aria-disabled={d.current || undefined}
            data-disabled-reason={d.current ? "giorno_attuale" : undefined}
            onClick={() => !d.current && setPick(d.key)}
            data-track="sposta.day"
          >
            <span className="t-lbl">{d.letter}</span>
            <b className="t-num">{d.day}</b>
            <i data-busy={d.busy || undefined} />
          </button>
        ))}
      </div>

      {!pick && <p className={s.sheetLead}>Scegli il giorno: controllo io che non si scontri con il resto della settimana.</p>}
      {checking && (
        <div className={s.checkCard} data-tone="neutral" aria-busy="true">
          <div className={s.b15}>Controllo {day}…</div>
        </div>
      )}
      {current && !data.editable && (
        <div className={s.checkCard} data-tone="neutral">
          <div className={s.b15}>Sposto l’allenamento a {day}</div>
          <p className={s.tiny}>Lo aggiorno sul calendario Garmin. Senza un programma importato non posso controllare i conflitti.</p>
        </div>
      )}
      {current && data.editable && current.failed && (
        <div className={s.checkCard} data-tone="neutral" role="alert">
          <div className={s.b15}>Non riesco a controllare {day}</div>
          <p className={s.tiny}>Puoi spostarla lo stesso: il controllo dei conflitti non è disponibile ora.</p>
        </div>
      )}
      {current && data.editable && !current.failed && warnings.length === 0 && (
        <div className={s.checkCard} data-tone="ok">
          <div className={`${s.b15} t-ok`}>
            <Icon name="check" size={16} /> {day[0].toUpperCase() + day.slice(1)} va bene
          </div>
          <p className={s.tiny}>Nessun conflitto con il resto della settimana.</p>
        </div>
      )}
      {current && warnings.length > 0 && (
        <div className={s.checkCard} data-tone="warn">
          <div className={`${s.b15} t-warn`}>
            <Icon name="alert" size={16} /> Attenzione a {day}
          </div>
          {warnings.map((w) => (
            <p key={w.fingerprint} className={s.tiny}>
              {w.message}
            </p>
          ))}
          <p className={s.tiny}>Puoi spostarla lo stesso: decidi tu.</p>
        </div>
      )}
      {error && (
        <p className={s.error} role="alert">
          Lo spostamento non è riuscito. La seduta è rimasta dov’era: riprova.
        </p>
      )}

      <div className={s.sheetActions}>
        {current?.result?.adapted && (
          <Button busy={busy === "adapt"} disabled={!!busy && busy !== "adapt"} onClick={() => doMove(true)} data-track="sposta.move-adapted">
            Sposta a {day} e alleggerisci
          </Button>
        )}
        <Button
          variant={current?.result?.adapted ? "secondary" : "primary"}
          busy={busy === "move"}
          disabled={!pick || checking || (!!busy && busy !== "move")}
          disabledReason={!pick ? "scegli_giorno" : checking ? "in_caricamento" : "in_caricamento"}
          onClick={() => doMove(false)}
          data-track="sposta.move"
        >
          {pick ? `Sposta a ${day}` : "Scegli un giorno"}
        </Button>
        {data.editable && (
          <button type="button" className={s.linkCenter} onClick={actions.skip} data-track="sposta.skip">
            Salta questa seduta
          </button>
        )}
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ adatta */

function Quota({ credits }: { credits: CreditsVM }) {
  if (credits.unlimited) {
    return (
      <div className={s.quota}>
        <span className={s.quotaText}>
          <b>Ritocchi AI illimitati</b>
        </span>
      </div>
    );
  }
  return (
    <div className={s.quota} role="status" aria-label={`${credits.left} di ${credits.limit} ritocchi AI, ${credits.reset}`}>
      <span className={s.qdots} aria-hidden="true">
        {Array.from({ length: credits.limit }, (_, i) => (
          <i key={i} data-used={i >= credits.left || undefined} />
        ))}
      </span>
      <span className={s.quotaText}>
        <b>
          {credits.left} di {credits.limit}
        </b>{" "}
        ritocchi AI
      </span>
      <span className={s.quotaWhen}>{credits.reset}</span>
    </div>
  );
}

function AdaptPane({ data, actions, onMode, onClose, initialPreset, initialProposal }: MoveAdaptSheetProps) {
  const [preset, setPreset] = useState<VariantPresetId | null>(initialPreset ?? null);
  const [proposal, setProposal] = useState<SessionVariantResponse | null>(initialProposal ?? null);
  const [busy, setBusy] = useState<"gen" | "apply" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const credits = data.credits;
  const aiLeft = !credits || credits.unlimited || credits.left > 0;

  const generate = async () => {
    if (!preset || busy) return;
    setBusy("gen");
    setError(null);
    try {
      setProposal(await actions.generate(preset));
    } catch (e) {
      if (isQuotaError(e)) {
        onMode("quota_finita");
        return;
      }
      setError(e instanceof DOMException && e.name === "TimeoutError" ? "Ci sta mettendo troppo. Riprova tra un attimo." : "Non sono riuscito a preparare la variante. Riprova tra poco.");
    } finally {
      setBusy(null);
    }
  };

  const apply = async () => {
    if (!proposal || busy) return;
    setBusy("apply");
    setError(null);
    const ok = await actions.applyVariant(proposal.session);
    setBusy(null);
    if (ok) {
      hapticConfirm(null);
      onClose();
    } else setError("Non sono riuscito a salvare la variante. La seduta è rimasta com’era.");
  };

  const after = proposal ? sessionPhases(proposal.session, data.units) : [];
  return (
    <>
      <ChipGroup
        label="Com’è la giornata"
        options={PRESETS}
        value={preset}
        onChange={(v) => {
          setPreset(v);
          setProposal(null);
          setError(null);
        }}
        track="adatta.preset"
      />
      {credits && (
        <div className={s.mt}>
          <Quota credits={credits} />
        </div>
      )}
      <p className={s.tiny}>
        {aiLeft
          ? "Ogni variante preparata con l’AI usa un ritocco. Finiti i ritocchi, la versione a regole resta gratis."
          : "Ritocchi AI finiti: ti preparo la versione a regole, gratis."}
      </p>
      <button type="button" className={s.link} onClick={() => onMode("quota_finita")} data-track="adatta.quota-info">
        Cosa succede quando finiscono
      </button>

      {proposal && (
        <>
          <div className={`t-lbl ${s.mt}`}>Prima</div>
          <ReliefChart phases={data.phases} height={70} tags={false} interactive={false} muted label="Seduta originale" />
          <div className={`t-lbl ${s.mt}`}>
            Ora: {proposal.session.title}
            {proposal.source === "ai" ? " · AI" : " · a regole"}
          </div>
          {after.length > 1 ? (
            <ReliefChart phases={after} height={80} label="Seduta adattata: trascina per leggere le fasi" />
          ) : (
            <p className={s.tiny}>{proposal.session.description}</p>
          )}
          <p className={s.tiny}>{proposal.reason}</p>
          {proposal.warnings.map((w) => (
            <p key={w.fingerprint} className={`${s.tiny} t-warn`}>
              {w.message}
            </p>
          ))}
        </>
      )}
      {error && (
        <p className={s.error} role="alert">
          {error}
        </p>
      )}
      <div className={s.sheetActions}>
        {proposal ? (
          <>
            <Button busy={busy === "apply"} busyLabel="Applico…" onClick={apply} data-track="adatta.apply">
              Applica
            </Button>
            <Button variant="ghost" disabled={!!busy} onClick={() => setProposal(null)} data-track="adatta.discard">
              Lascia la seduta com’era
            </Button>
          </>
        ) : (
          <Button
            busy={busy === "gen"}
            busyLabel="Preparo la variante…"
            disabled={!preset}
            disabledReason="scegli_opzione"
            onClick={generate}
            data-track="adatta.generate"
          >
            {aiLeft && credits && !credits.unlimited ? "Prepara · usa 1 ritocco" : aiLeft ? "Prepara la variante" : "Prepara la versione a regole"}
          </Button>
        )}
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ quota_finita */

function QuotaPane({ data, actions, onMode, onClose }: MoveAdaptSheetProps) {
  return (
    <>
      {data.credits && <Quota credits={data.credits} />}
      <p className={s.sheetLead}>Puoi comunque:</p>
      <div className={s.flatList}>
        <Row icon="bolt" label="Versione semplice" sub="Fatta con le regole, sempre disponibile" onClick={() => onMode("adatta")} data-track="quota.simple" />
        <Row icon="move" label="Spostare la seduta" sub="Controllo io i conflitti" onClick={() => onMode("sposta")} data-track="quota.move" />
        {data.editable && <Row icon="close" label="Saltarla" sub="Il piano si sistema da solo" onClick={actions.skip} data-track="quota.skip" />}
      </div>
      <div className={s.sheetActions}>
        <Button variant="secondary" onClick={onClose} data-track="quota.close">
          Chiudi
        </Button>
      </div>
    </>
  );
}
