/** View models of the Oggi tab: what the presentational components render. The container
 * (`tabs-views/TodayView.tsx`) builds them from the real queries; the dev fixtures
 * (`/dev/screens/oggi/[id]`) build them by hand. */

import type { IconName } from "../Icon";
import type { CheckIn, MoveCheck, SessionVariantResponse, TrainingSession, VariantPresetId } from "@/lib/types";
import type { SessionAnimationKind } from "@/lib/sessionVisuals";
import type { DisplayUnits } from "@/lib/settings";
import type { ReadinessCopy, SessionPhase } from "./model";
import type { WeekVM } from "./week";

export type SheetId = "fasi" | "garmin_stato" | "sposta" | "adatta" | "quota_finita" | "cibo" | "checkin";

export interface WatchState {
  state: "ok" | "pending" | "failed" | "unknown";
  /** One line under the card: "Già sul tuo orologio", "In invio all’orologio". */
  line: string;
  /** Sheet detail. */
  device: string | null;
  lastCheck: string | null;
}

export interface SessionVM {
  title: string;
  /** "Oggi, corsa". */
  kicker: string;
  minutes: number;
  km: number;
  pace: string | null;
  /** Garmin sport key; swimming is shown in metres. */
  sport?: string;
  units?: DisplayUnits;
  repeats: boolean;
  phases: SessionPhase[];
  description: string | null;
  /** The stored steps could not be read: said as a warning, never as the description. */
  warning?: string | null;
  running: boolean;
  animation?: SessionAnimationKind;
  href: string;
  watch: WatchState | null;
  /** A plan session (can be adapted / skipped); false for a live Garmin entry. */
  editable: boolean;
  done: boolean;
}

export interface RowVM {
  key: string;
  icon?: IconName;
  glyph?: string;
  label: string;
  sub?: string;
  value?: string;
  href?: string;
  sheet?: SheetId;
  onClick?: () => void;
  track: string;
}

export interface PostVM {
  /** "Soglia 3×2 km, alle 7:40". */
  context: string;
  verdict: string;
  verdictText: string | null;
  /** Share of the planned time done, 0..100, or null without a plan. */
  ring: number | null;
  ringSub: string;
  pace: { values: number[]; avg: string | null; band: [number, number] | null; minutes: number } | null;
  checkin: CheckIn | null;
  href: string;
  loading: boolean;
  sport?: string;
}

export interface WeekDoneVM {
  done: number;
  planned: number;
  minutes: number;
}

export interface ProposalVM {
  detail: string;
  label: string;
}

export interface AdaptationVM {
  id: string;
  lines: string[];
  busy: boolean;
}

export interface TodayVM {
  programsPaused?: boolean;
  mode: "loading" | "empty" | "pre" | "post" | "rest";
  units?: DisplayUnits;
  /** While loading, when the plan already says what today is. */
  loadingShape?: "pre" | "rest";
  dateKey: string | null;
  firstName: string | null;
  readiness: ReadinessCopy | null;
  proposal: ProposalVM | null;
  session: SessionVM | null;
  /** The seven days under the screen; absent while loading and without a calendar. */
  week: WeekVM | null;
  /** Today's planned session was just recorded: said once. */
  moment?: { id: string; text: string } | null;
  /** The next session when today is a rest day. */
  next: { title: string; when: string; href: string } | null;
  others: RowVM[];
  post: PostVM | null;
  weekDone: WeekDoneVM | null;
  rows: RowVM[];
  restText: string;
  stale: boolean;
  live: boolean;
  adaptation: AdaptationVM | null;
  /** The program's calendar is running out: what the server says about it. */
  planNotice?: string | null;
  /** The check-in asked about yesterday (no run today yet). */
  checkinYesterday: boolean;
}

export interface TodayActions {
  openSheet: (id: SheetId) => void;
  applyProposal: () => void;
  keepSession: () => void;
  answerAdaptation: (action: "accept" | "reject") => void;
  addManual: () => void;
  proposalBusy?: boolean;
}

/* ---------------------------------------------------------------- sheets */

export interface DayOption {
  key: string;
  letter: string;
  day: number;
  /** Another session on that day. */
  busy: boolean;
  /** The session's own day. */
  current: boolean;
}

export interface CreditsVM {
  left: number;
  limit: number;
  reset: string;
  unlimited: boolean;
}

export interface MoveAdaptData {
  title: string;
  phases: SessionPhase[];
  days: DayOption[];
  /** Plan session: checks, adapt, skip. Live Garmin entry: move only. */
  editable: boolean;
  credits: CreditsVM | null;
  units?: DisplayUnits;
}

export interface MoveAdaptActions {
  /** Conflicts the move would add; null when the check is not available. */
  checkMove: (dateKey: string) => Promise<MoveCheck | null>;
  move: (dateKey: string, check: MoveCheck | null, adapted: boolean) => Promise<boolean>;
  skip: () => void;
  generate: (preset: VariantPresetId) => Promise<SessionVariantResponse>;
  applyVariant: (session: TrainingSession) => Promise<boolean>;
}

export interface FoodRowVM {
  key: string;
  label: string;
  sub: string;
  value: string;
}
