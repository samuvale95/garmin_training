"use client";

import { Card, Row, ScreenHeader, Tag } from "@/components/v2";
import { useCredits } from "@/lib/queries";
import { useScreenReady } from "@/lib/useScreenReady";
import { CardLabel, LoadError, LoadingCards } from "./parts";
import { formatDay, formatWeekday } from "./format";
import s from "./profile.module.css";

/** Crediti AI (mock-up `crediti`): custom plan 1 a month, AI session edits 3 a week;
 * everything rule-based is always free. Admins: limits shown, never enforced. */
export function CreditiView() {
  const credits = useCredits();
  useScreenReady(!credits.isPending);

  return (
    <div className={s.screen}>
      <ScreenHeader title="Crediti AI" back="/profile" />
      <p className={s.lead}>L&apos;AI la usi quando serve davvero. Tutto il resto lo calcolo con le regole, senza limiti.</p>

      {credits.isPending ? (
        <LoadingCards count={2} height={110} />
      ) : credits.isError ? (
        <LoadError title="Non riesco a leggere i crediti" onRetry={() => credits.refetch()} track="credits" />
      ) : (
        (() => {
          const { plan, edits, unlimited } = credits.data;
          const planLeft = Math.max(0, plan.limit - plan.used);
          const editsLeft = Math.max(0, edits.limit - edits.used);
          return (
            <>
              <Card>
                <CardLabel>Piano su misura</CardLabel>
                <div className={s.bigRow}>
                  <div className={s.big}>
                    {plan.limit}
                    <small>al mese</small>
                  </div>
                  {unlimited ? <Tag tone="brand">Senza limiti</Tag> : planLeft > 0 ? <Tag>Disponibile</Tag> : <Tag tone="warn">Usato</Tag>}
                </div>
                <p className={s.note}>Si rinnova il {formatDay(plan.resets_at)}.</p>
              </Card>

              <Card>
                <CardLabel>Ritocchi seduta</CardLabel>
                <div className={s.quota}>
                  <ul className={s.qdots} aria-hidden="true">
                    {Array.from({ length: edits.limit }, (_, i) => (
                      <li key={i} data-used={i < edits.used || undefined} />
                    ))}
                  </ul>
                  <span className={s.quotaLabel}>
                    <b className="t-nw">
                      {editsLeft} di {edits.limit}
                    </b>{" "}
                    {edits.limit === 1 ? "ritocco" : "ritocchi"}
                  </span>
                  <span className={s.quotaWhen}>fino a {formatWeekday(edits.resets_at)}</span>
                </div>
                {unlimited && <p className={s.note}>Sei admin: i limiti non si applicano a te.</p>}
              </Card>

              <Card variant="flat">
                <Row icon="heart" label="Analisi corsa" value="Sempre" />
                <Row icon="moon" label="Adattamento a sonno e HRV" value="Sempre" />
                <Row icon="move" label="Sposta, salta, versione semplice" value="Sempre" />
              </Card>
            </>
          );
        })()
      )}
    </div>
  );
}
