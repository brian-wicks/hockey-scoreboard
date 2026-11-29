import { describe, expect, it } from "vitest";
import type { Penalty } from "../../store";
import { getFinalSecondsAlerts } from "../../utils/finalSeconds";

const penalty = (timeRemaining: number): Penalty => ({
  id: `p-${timeRemaining}`,
  playerNumber: "12",
  timeRemaining,
  duration: 120000,
  infraction: "Tripping",
});

const running = (timeRemaining: number) => ({ timeRemaining, isRunning: true, lastUpdate: 0 });

describe("getFinalSecondsAlerts", () => {
  it("flags the period in its last ten seconds", () => {
    expect(getFinalSecondsAlerts(running(10000), 10000, [], []).period).toBe(true);
    expect(getFinalSecondsAlerts(running(10100), 10100, [], []).period).toBe(false);
  });

  it("stops flagging the period at zero", () => {
    expect(getFinalSecondsAlerts(running(0), 0, [], []).period).toBe(false);
  });

  it("flags only the team whose penalty is ending", () => {
    const alerts = getFinalSecondsAlerts(running(600000), 600000, [penalty(9000)], [penalty(60000)]);
    expect(alerts).toEqual({ period: false, home: true, away: false });
  });

  it("flags a team when any one of its penalties is ending", () => {
    const alerts = getFinalSecondsAlerts(running(600000), 600000, [], [penalty(90000), penalty(5000)]);
    expect(alerts.away).toBe(true);
  });

  it("counts a penalty down with the clock between server updates", () => {
    // The penalty arrived at 0:15 with the clock at 10:00. Six seconds later it has 0:09 left.
    const clock = running(600000);
    expect(getFinalSecondsAlerts(clock, 600000, [penalty(15000)], []).home).toBe(false);
    expect(getFinalSecondsAlerts(clock, 594000, [penalty(15000)], []).home).toBe(true);
  });

  it("flags nothing while the clock is stopped", () => {
    const stopped = { timeRemaining: 5000, isRunning: false, lastUpdate: 0 };
    expect(getFinalSecondsAlerts(stopped, 5000, [penalty(5000)], [penalty(5000)])).toEqual({
      period: false,
      home: false,
      away: false,
    });
  });
});
