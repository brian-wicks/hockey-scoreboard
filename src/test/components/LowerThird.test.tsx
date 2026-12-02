import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import LowerThird, { formatPlayer, parsePlayer } from "../../components/overlay/LowerThird";
import { TeamState } from "../../store";

const team = (overrides: Partial<TeamState>): TeamState => ({
  name: "Ice Hawks",
  abbreviation: "HAW",
  score: 0,
  shots: 0,
  timeouts: 0,
  logo: "",
  color: "#1d4ed8",
  penalties: [],
  players: [],
  ...overrides,
});

const homeTeam = team({ logo: "/hawks.png" });
const awayTeam = team({ name: "Wolves", abbreviation: "WOL", color: "#b91c1c" });

const goal = { team: "home" as const, scorer: "17 Jordan Miller (C)", assists: ["9 Sam Patel", "22 Ade Okafor"] };

describe("parsePlayer", () => {
  it("splits a roster label into number and name, without the position", () => {
    expect(parsePlayer("17 Jordan Miller (C)")).toEqual({ number: "17", name: "Jordan Miller" });
    expect(parsePlayer("Jordan Miller")).toEqual({ number: "", name: "Jordan Miller" });
    expect(parsePlayer("17")).toEqual({ number: "17", name: "" });
    expect(formatPlayer("9 Sam Patel")).toBe("#9 Sam Patel");
  });
});

describe("LowerThird", () => {
  afterEach(() => vi.useRealTimers());

  it("draws a goal on the ticker with the logo, scorer and assists but not the team name", () => {
    render(<LowerThird active goal={goal} style="ticker" homeTeam={homeTeam} awayTeam={awayTeam} />);
    const strip = screen.getByTestId("lower-third");
    expect(strip).toHaveAttribute("data-style", "ticker");
    expect(strip.style.getPropertyValue("--lt-team")).toBe("#1d4ed8");
    expect(strip.querySelector("img")).toHaveAttribute("src", "/hawks.png");
    expect(strip).toHaveTextContent("Goal");
    expect(screen.getByText("#17 Jordan Miller").closest(".lt-ticker-title")).not.toBeNull();
    expect(screen.getByText("Assists #9 Sam Patel, #22 Ade Okafor").closest(".lt-ticker-subtitle")).not.toBeNull();
    expect(strip).not.toHaveTextContent("Ice Hawks");
  });

  it("draws a goal on the card with GOAL in the block and the scorer's number before their name", () => {
    render(<LowerThird active goal={goal} style="card" homeTeam={homeTeam} awayTeam={awayTeam} />);
    const card = screen.getByTestId("lower-third");
    expect(card).toHaveAttribute("data-style", "card");
    expect(card.style.getPropertyValue("--lt-team")).toBe("#1d4ed8");
    expect(screen.getByText("Goal")).toHaveClass("lt-card-label");
    expect(screen.getByText("#17 Jordan Miller").closest(".lt-card-title")).not.toBeNull();
    expect(screen.getByText("Assists #9 Sam Patel, #22 Ade Okafor")).toBeInTheDocument();
    expect(card).not.toHaveTextContent("Ice Hawks");
  });

  it("uses the card style when no style is set", () => {
    render(<LowerThird active goal={goal} homeTeam={homeTeam} awayTeam={awayTeam} />);
    expect(screen.getByTestId("lower-third")).toHaveAttribute("data-style", "card");
  });

  it.each(["card", "ticker"] as const)("puts dark text on a light team colour and light text on a dark one (%s)", (style) => {
    const { unmount } = render(
      <LowerThird active goal={goal} style={style} homeTeam={team({ color: "#ffd700" })} awayTeam={awayTeam} />,
    );
    expect(screen.getByTestId("lower-third").style.getPropertyValue("--lt-team-text")).toBe("#000000");
    unmount();

    render(<LowerThird active goal={goal} style={style} homeTeam={team({ color: "#1d4ed8" })} awayTeam={awayTeam} />);
    expect(screen.getByTestId("lower-third").style.getPropertyValue("--lt-team-text")).toBe("#ffffff");
  });

  it("shows a typed message without the goal parts", () => {
    render(
      <LowerThird
        active
        title="Second intermission"
        subtitle="Back in 15 minutes"
        homeTeam={homeTeam}
        awayTeam={awayTeam}
      />,
    );
    expect(screen.getByText("Second intermission")).toBeInTheDocument();
    expect(screen.getByText("Back in 15 minutes")).toBeInTheDocument();
    expect(screen.queryByText("Goal")).not.toBeInTheDocument();
  });

  it("renders nothing on load when inactive, and keeps the goal on screen while it hides", () => {
    vi.useFakeTimers();
    const { rerender } = render(
      <LowerThird active={false} goal={goal} homeTeam={homeTeam} awayTeam={awayTeam} />,
    );
    expect(screen.queryByTestId("lower-third")).not.toBeInTheDocument();

    rerender(<LowerThird active goal={goal} homeTeam={homeTeam} awayTeam={awayTeam} />);
    expect(screen.getByTestId("lower-third")).toHaveClass("lt-show");

    // The goal is cleared at the same moment it's switched off, but stays up while it hides.
    rerender(<LowerThird active={false} homeTeam={homeTeam} awayTeam={awayTeam} />);
    expect(screen.getByTestId("lower-third")).toHaveClass("lt-hide");
    expect(screen.getByText("#17 Jordan Miller")).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(700);
    });
    expect(screen.queryByTestId("lower-third")).not.toBeInTheDocument();
  });
});
