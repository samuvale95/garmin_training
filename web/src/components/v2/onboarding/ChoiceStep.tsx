"use client";

import { useRouter } from "next/navigation";
import { Button, Row, RowGroup } from "@/components/v2";
import { AddChoices, LegacyPlanRecovery } from "@/components/v2/piano/AddChoices";
import { draftOrigin, useProgramDrafts } from "@/lib/programDrafts";
import { OnboardingFrame } from "./OnboardingFrame";
import { useOnboarding } from "./onboardingStore";

/** The first screen of the first run: how to add the training. None of the choices needs
 * a watch or Strava. The guided questions (which also connect them) stay one tap away. */
export function ChoiceStep() {
  const router = useRouter();
  const reached = useOnboarding((st) => st.reached);
  const remember = useOnboarding((st) => st.remember);
  const drafts = useProgramDrafts({ live: true });
  const open = drafts.data?.drafts.filter((d) => d.status !== "active") ?? [];
  const started = reached !== "su-di-te";
  // The loaders are not resumed into: the history read goes on by itself.
  const resume = reached === "storico" ? "strava" : reached === "pronto" ? "livello" : reached;

  return (
    <OnboardingFrame
      track="onboarding.scelta"
      title="Come vuoi iniziare?"
      lead="Non serve un orologio. Puoi collegarlo quando vuoi."
      foot={
        <Button
          variant="ghost"
          data-track="onboarding.scelta.later"
          onClick={() => {
            remember({ finished: true });
            router.push("/today");
          }}
        >
          Più tardi
        </Button>
      }
    >
      {/* The cards and lists carry their own page margin: undo the body's. */}
      <div style={{ margin: "0 -16px" }}>
        <LegacyPlanRecovery />
        {drafts.isError && (
          <p role="alert" style={{ margin: "12px 16px 0" }}>Non riesco a leggere le bozze salvate. Ricarica tra poco.</p>
        )}
        {open.length > 0 && (
          <RowGroup label="Da riprendere">
            {open.slice(0, 3).map((d) => (
              <Row key={d.id} label={d.name} sub={`Bozza · ${draftOrigin(d)}`} href={`/week/programs/drafts/${d.id}?from=onboarding`} data-track="onboarding.scelta.draft" />
            ))}
          </RowGroup>
        )}
        <AddChoices search="?from=onboarding" />
        <RowGroup label="Oppure">
          <Row
            label={started ? "Riprendi le domande" : "Piano guidato"}
            sub="Qualche domanda, orologio e Strava facoltativi"
            href={`/onboarding/${resume}`}
            data-track="onboarding.scelta.guided"
          />
        </RowGroup>
      </div>
    </OnboardingFrame>
  );
}
