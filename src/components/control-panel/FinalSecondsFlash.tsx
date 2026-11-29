import type { ClockState, Penalty } from "../../store";
import { useLiveClockMs } from "../../hooks/useClockDisplay";
import { getFinalSecondsAlerts } from "../../utils/finalSeconds";

interface FinalSecondsFlashProps {
  clock: ClockState;
  homePenalties: Penalty[];
  awayPenalties: Penalty[];
  serverTimeOffsetMs?: number;
}

/**
 * Flashes the control panel's background in the last ten seconds of a period (the whole screen) or
 * of a penalty (the home or away half). It sits behind the panels, so it shows in the gaps between
 * them and never covers a control.
 */
export default function FinalSecondsFlash({ clock, homePenalties, awayPenalties, serverTimeOffsetMs }: FinalSecondsFlashProps) {
  const clockMs = useLiveClockMs(clock, serverTimeOffsetMs) ?? clock.timeRemaining;
  const alerts = getFinalSecondsAlerts(clock, clockMs, homePenalties, awayPenalties);

  // The whole screen already covers both halves, and one layer keeps the flash in step.
  if (alerts.period) {
    return <div data-testid="final-seconds-period" aria-hidden="true" className="final-seconds-flash fixed inset-0" />;
  }

  return (
    <>
      {alerts.home && (
        <div data-testid="final-seconds-home" aria-hidden="true" className="final-seconds-flash fixed inset-y-0 left-0 w-1/2" />
      )}
      {alerts.away && (
        <div data-testid="final-seconds-away" aria-hidden="true" className="final-seconds-flash fixed inset-y-0 right-0 w-1/2" />
      )}
    </>
  );
}
