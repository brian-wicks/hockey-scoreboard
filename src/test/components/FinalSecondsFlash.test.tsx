import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import FinalSecondsFlash from "../../components/control-panel/FinalSecondsFlash";
import type { Penalty } from "../../store";

const NOW = 1_000_000;

const penalty = (timeRemaining: number): Penalty => ({
  id: `p-${timeRemaining}`,
  playerNumber: "12",
  timeRemaining,
  duration: 120000,
  infraction: "Tripping",
});

const running = (timeRemaining: number) => ({ timeRemaining, isRunning: true, lastUpdate: NOW });

describe("FinalSecondsFlash", () => {
  beforeEach(() => {
    vi.spyOn(Date, "now").mockReturnValue(NOW);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("shows nothing outside the last ten seconds", () => {
    const { container } = render(<FinalSecondsFlash clock={running(600000)} homePenalties={[penalty(60000)]} awayPenalties={[]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("flashes the left half for a home penalty", () => {
    render(<FinalSecondsFlash clock={running(600000)} homePenalties={[penalty(8000)]} awayPenalties={[]} />);
    expect(screen.getByTestId("final-seconds-home")).toHaveClass("left-0");
    expect(screen.queryByTestId("final-seconds-away")).not.toBeInTheDocument();
  });

  it("flashes the right half for an away penalty", () => {
    render(<FinalSecondsFlash clock={running(600000)} homePenalties={[]} awayPenalties={[penalty(8000)]} />);
    expect(screen.getByTestId("final-seconds-away")).toHaveClass("right-0");
    expect(screen.queryByTestId("final-seconds-home")).not.toBeInTheDocument();
  });

  it("flashes both halves when both teams have a penalty ending", () => {
    render(<FinalSecondsFlash clock={running(600000)} homePenalties={[penalty(8000)]} awayPenalties={[penalty(3000)]} />);
    expect(screen.getByTestId("final-seconds-home")).toBeInTheDocument();
    expect(screen.getByTestId("final-seconds-away")).toBeInTheDocument();
  });

  it("flashes the whole screen at the end of a period, in place of the halves", () => {
    render(<FinalSecondsFlash clock={running(9000)} homePenalties={[penalty(8000)]} awayPenalties={[]} />);
    expect(screen.getByTestId("final-seconds-period")).toHaveClass("inset-0");
    expect(screen.queryByTestId("final-seconds-home")).not.toBeInTheDocument();
  });

  it("stays hidden from screen readers and lets clicks through", () => {
    render(<FinalSecondsFlash clock={running(9000)} homePenalties={[]} awayPenalties={[]} />);
    const flash = screen.getByTestId("final-seconds-period");
    expect(flash).toHaveAttribute("aria-hidden", "true");
    expect(flash).toHaveClass("final-seconds-flash");
  });
});
