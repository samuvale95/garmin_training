"use client";

import type { SessionVariantResponse, VariantPresetId } from "@/lib/types";
import { MoveAdaptSheet, type MoveAdaptMode } from "./MoveAdaptSheet";
import { CheckinSheet, FoodSheet, PhasesSheet, WatchSheet, type CheckinSheetProps } from "./Sheets";
import type { FoodRowVM, MoveAdaptActions, MoveAdaptData, SessionVM, SheetId } from "./viewModel";

export interface TodaySheetsProps {
  sheet: SheetId | null;
  setSheet: (id: SheetId | null) => void;
  session: SessionVM | null;
  move: { data: MoveAdaptData; actions: MoveAdaptActions } | null;
  checkin: Omit<CheckinSheetProps, "open" | "onClose">;
  food: { advice: string | null; rows: FoodRowVM[]; loading: boolean; error: boolean };
  watchRetry?: { run: () => void; busy: boolean };
  /** Dev fixtures only. */
  initial?: { pick?: string; preset?: VariantPresetId; proposal?: SessionVariantResponse };
}

/** Every sheet that opens over Oggi, one at a time. */
export function TodaySheets({ sheet, setSheet, session, move, checkin, food, watchRetry, initial }: TodaySheetsProps) {
  const close = () => setSheet(null);
  const moveMode: MoveAdaptMode | null = sheet === "sposta" || sheet === "adatta" || sheet === "quota_finita" ? sheet : null;
  return (
    <>
      {session && (
        <PhasesSheet open={sheet === "fasi"} onClose={close} title={session.title} minutes={session.minutes} km={session.km} sport={session.sport} units={session.units} description={session.description} phases={session.phases} />
      )}
      {session?.watch && (
        <WatchSheet open={sheet === "garmin_stato"} onClose={close} watch={session.watch} workoutTitle={session.title} onRetry={watchRetry?.run} retrying={watchRetry?.busy} />
      )}
      {move && (
        <MoveAdaptSheet
          open={moveMode !== null}
          onClose={close}
          mode={moveMode ?? "sposta"}
          onMode={(m) => setSheet(m)}
          data={move.data}
          actions={move.actions}
          initialPick={initial?.pick}
          initialPreset={initial?.preset}
          initialProposal={initial?.proposal}
        />
      )}
      <FoodSheet open={sheet === "cibo"} onClose={close} {...food} />
      <CheckinSheet open={sheet === "checkin"} onClose={close} {...checkin} />
    </>
  );
}
