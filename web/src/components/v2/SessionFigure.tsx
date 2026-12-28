import { sessionAnimationKind } from "@/lib/sessionVisuals";
import { SessionAnim } from "./RunnerAnim";

/** The moving figure of one session, sized per sport (the swimmer is wide). Decorative:
 * the sport is always written next to it. */
export function SessionFigure({ session }: { session: Parameters<typeof sessionAnimationKind>[0] & object }) {
  const kind = sessionAnimationKind(session);
  return (
    <div className="session-figure" data-fig={kind} aria-hidden="true">
      <SessionAnim kind={kind} ground={false} compact />
    </div>
  );
}
