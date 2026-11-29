import type { ClockState, Penalty } from "../store";
import { livePenaltyMs } from "./clock";

/** How close to the end a period or penalty is when the control panel starts flashing. */
export const FINAL_SECONDS_MS = 10_000;

export interface FinalSecondsAlerts {
  period: boolean;
  home: boolean;
  away: boolean;
}

function isInFinalSeconds(ms: number): boolean {
  return ms > 0 && ms <= FINAL_SECONDS_MS;
}

/**
 * Which parts of the game are in their last ten seconds while the clock shows `clockMs`. Only a
 * running clock counts, so a stoppage with a few seconds left doesn't keep the screen flashing.
 */
export function getFinalSecondsAlerts(
  clock: ClockState,
  clockMs: number,
  homePenalties: Penalty[],
  awayPenalties: Penalty[],
): FinalSecondsAlerts {
  if (!clock.isRunning) return { period: false, home: false, away: false };
  const penaltyEnding = (penalties: Penalty[]) =>
    penalties.some((penalty) => isInFinalSeconds(livePenaltyMs(penalty.timeRemaining, clock, clockMs)));
  return {
    period: isInFinalSeconds(clockMs),
    home: penaltyEnding(homePenalties),
    away: penaltyEnding(awayPenalties),
  };
}
