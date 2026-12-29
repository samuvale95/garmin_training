import { RunnerAnim } from "@/components/v2";
import s from "./cibo.module.css";

/** La scena del piatto: uno spazio tutto suo, senza testi, con l'ora del giorno del pasto
 * (il disco è sole o luna). Il piatto è l'atlante animato `meal`, a fotogramma quadrato:
 * con il movimento ridotto resta sul fotogramma fermo. */
export function PlateStage({ small = false }: { small?: boolean }) {
  return (
    <div className={s.stage} data-small={small || undefined} data-plate="" aria-hidden="true">
      <i className={s.disc} />
      <div className={s.plate}>
        <RunnerAnim kind="meal" compact={small} ground={false} />
      </div>
    </div>
  );
}
