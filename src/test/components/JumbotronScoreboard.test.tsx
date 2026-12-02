import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const connect = vi.fn();
const ensureInitialized = vi.fn();
const updateState = vi.fn();

const baseState = {
  homeTeam: {
    name: "Ice Bears",
    abbreviation: "",
    score: 2,
    shots: 5,
    timeouts: 1,
    logo: "",
    color: "#123456",
    penalties: [
      { id: "p1", playerNumber: "12", timeRemaining: 60000, duration: 120000, infraction: "Hooking" },
      { id: "p2", playerNumber: "7", timeRemaining: 30000, duration: 120000, infraction: "Tripping" },
    ],
    players: [],
  },
  awayTeam: {
    name: "Storm",
    abbreviation: "STM",
    score: 3,
    shots: 7,
    timeouts: 1,
    logo: "",
    color: "#654321",
    penalties: [{ id: "p3", playerNumber: "9", timeRemaining: 45000, duration: 120000, infraction: "Slashing" }],
    players: [],
  },
  clock: { timeRemaining: 60000, isRunning: false, lastUpdate: 0 },
  period: "2nd",
  eventLog: [],
  overlayVisible: true,
  overlayLayout: "main" as const,
  overlayCorner: "top-left" as const,
  jumbotronGradientsEnabled: true,
  lowerThird: { active: false, title: "", subtitle: "" },
  jumbotronGoalHighlight: null,
};

let currentState = baseState;

vi.mock("../../store", () => ({
  useStore: () => ({
    gameState: currentState,
    connect,
    ensureInitialized,
    serverTimeOffsetMs: 0,
    updateState,
  }),
}));

import JumbotronScoreboard from "../../components/JumbotronScoreboard";

describe("JumbotronScoreboard", () => {
  afterEach(() => {
    currentState = baseState;
    vi.restoreAllMocks();
  });

  it("keeps the scores up while the clock runs, even with a goal set", () => {
    const goal = { team: "home", scorer: "#9 Smith", expiresAt: Date.now() + 60_000 };
    currentState = { ...baseState, jumbotronGoalHighlight: goal, clock: { timeRemaining: 60000, isRunning: true, lastUpdate: Date.now() } } as any;
    const { rerender } = render(<JumbotronScoreboard />);
    expect(screen.queryByText("#9 Smith")).not.toBeInTheDocument();
    expect(screen.getByText("STM")).toBeInTheDocument();

    currentState = { ...baseState, jumbotronGoalHighlight: goal } as any;
    rerender(<JumbotronScoreboard />);
    expect(screen.getByText("#9 Smith")).toBeInTheDocument();
  });

  it("ignores a goal sent only to the stream", () => {
    currentState = { ...baseState, streamGoalHighlight: { team: "home", scorer: "#9 Smith", expiresAt: Date.now() + 60_000 } } as any;
    render(<JumbotronScoreboard />);
    expect(screen.queryByText("#9 Smith")).not.toBeInTheDocument();
  });

  it("renders period label and team labels", () => {
    render(<JumbotronScoreboard />);
    expect(screen.getByText("2ND PERIOD")).toBeInTheDocument();
    expect(screen.getByText("ICE")).toBeInTheDocument();
    expect(screen.getByText("STM")).toBeInTheDocument();
  });

  it("sorts penalties by remaining time", () => {
    render(<JumbotronScoreboard />);
    const rows = screen.getAllByText(/Hooking|Tripping/);
    expect(rows[0]).toHaveTextContent("Tripping");
    expect(rows[1]).toHaveTextContent("Hooking");
  });

  it("counts penalties down with a running clock between updates", () => {
    vi.spyOn(Date, "now").mockReturnValue(5_000);
    currentState = { ...baseState, clock: { timeRemaining: 60000, isRunning: true, lastUpdate: 0 } } as typeof baseState;

    render(<JumbotronScoreboard />);

    expect(screen.getByText("0:55")).toBeInTheDocument();
    expect(screen.getByText("0:25")).toBeInTheDocument();
    expect(screen.getByText("0:40")).toBeInTheDocument();
  });

  describe("rink LED layout", () => {
    const rinkState = (extra: Record<string, unknown> = {}) =>
      ({
        ...baseState,
        homeTeam: { ...baseState.homeTeam, name: "Newcastle Wildcats B", score: 4, shots: 21 },
        awayTeam: { ...baseState.awayTeam, name: "Hull Ice Hogs B" },
        jumbotronLayout: "rink",
        jumbotronDesign: "rink",
        ...extra,
      }) as typeof baseState;

    it("draws the 800x360 board with full team names", () => {
      currentState = rinkState();
      render(<JumbotronScoreboard />);
      expect(screen.getByTestId("rink-board")).toBeInTheDocument();
      expect(screen.getByTestId("rink-home-name")).toHaveTextContent("Newcastle Wildcats B");
      expect(screen.getByTestId("rink-away-name")).toHaveTextContent("Hull Ice Hogs B");
      expect(screen.getByTestId("rink-home-score")).toHaveTextContent("4");
      expect(screen.getByTestId("rink-home-shots")).toHaveTextContent("21");
      expect(screen.getByTestId("rink-period")).toHaveTextContent(/^2$/);
      expect(screen.getByTestId("rink-clock")).toHaveTextContent("1:00");
      expect(screen.getByText("Shots on GOAL")).toBeInTheDocument();
    });

    it("lists penalties soonest-expiring first", () => {
      currentState = rinkState();
      render(<JumbotronScoreboard />);
      const rows = screen.getAllByTestId("rink-penalty");
      expect(rows).toHaveLength(3);
      expect(rows[0]).toHaveTextContent("7");
      expect(rows[0]).toHaveTextContent("0:30");
      expect(rows[1]).toHaveTextContent("12");
    });

    it("shrinks the board to screen pixels on a high-density display", () => {
      vi.spyOn(window, "devicePixelRatio", "get").mockReturnValue(2);
      currentState = rinkState();
      render(<JumbotronScoreboard />);
      expect(screen.getByTestId("corner-board")).toHaveAttribute("data-zoom", "0.5");
    });

    it("keeps CSS pixels when matching screen pixels is off", () => {
      vi.spyOn(window, "devicePixelRatio", "get").mockReturnValue(2);
      currentState = rinkState({ jumbotronMatchScreenPixels: false });
      render(<JumbotronScoreboard />);
      expect(screen.getByTestId("corner-board")).toHaveAttribute("data-zoom", "1");
    });

    it("leaves page zoom alone so Cmd/Ctrl + and - still resize the board", () => {
      // 125% zoom on a 2x display: the browser reports 2.5 pixels per CSS pixel.
      vi.spyOn(window, "devicePixelRatio", "get").mockReturnValue(2.5);
      vi.spyOn(window, "outerWidth", "get").mockReturnValue(1280);
      vi.spyOn(window, "innerWidth", "get").mockReturnValue(1024);
      currentState = rinkState();
      render(<JumbotronScoreboard />);
      expect(screen.getByTestId("corner-board")).toHaveAttribute("data-zoom", "0.5");
    });

    it("draws the redesigned jumbotron in the corner by default", () => {
      currentState = rinkState({ jumbotronDesign: undefined });
      render(<JumbotronScoreboard />);
      expect(screen.getByTestId("corner-board")).toContainElement(screen.getByTestId("jumbotron-standard"));
      expect(screen.queryByTestId("rink-board")).not.toBeInTheDocument();
      expect(screen.getByText("2ND PERIOD")).toBeInTheDocument();
    });

    it("applies the board size slider on top of the screen-pixel correction", () => {
      vi.spyOn(window, "devicePixelRatio", "get").mockReturnValue(2);
      currentState = rinkState({ jumbotronCornerScale: 1.02 });
      render(<JumbotronScoreboard />);
      expect(Number(screen.getByTestId("corner-board").dataset.zoom)).toBeCloseTo(0.51);
    });

    it("keeps an out-of-range board size within the slider's limits", () => {
      currentState = rinkState({ jumbotronCornerScale: 9 });
      render(<JumbotronScoreboard />);
      expect(Number(screen.getByTestId("corner-board").dataset.zoom)).toBeCloseTo(1.25);
    });

    it("scales the original design to fill a full screen", () => {
      vi.spyOn(window, "innerWidth", "get").mockReturnValue(1920);
      vi.spyOn(window, "innerHeight", "get").mockReturnValue(1080);
      currentState = rinkState({ jumbotronLayout: "standard" });
      render(<JumbotronScoreboard />);
      expect(screen.queryByTestId("corner-board")).not.toBeInTheDocument();
      // 1920 / 800 = 2.4 and 1080 / 360 = 3, so the width decides.
      expect(screen.getByTestId("fit-board")).toHaveAttribute("data-zoom", "2.4");
      expect(screen.getByTestId("fit-board")).toContainElement(screen.getByTestId("rink-board"));
    });

    it("draws penalty rows at 42px, larger than the rink software's 30px", () => {
      currentState = rinkState();
      render(<JumbotronScoreboard />);
      const row = screen.getAllByTestId("rink-penalty")[0];
      for (const cell of Array.from(row.children) as HTMLElement[]) expect(cell.style.fontSize).toBe("42px");
    });

    it("shows a goal inside the board", () => {
      currentState = rinkState({
        jumbotronGoalHighlight: { team: "home", scorer: "#9 Smith", assist1: "#4 Jones", expiresAt: Date.now() + 60_000 },
      });
      render(<JumbotronScoreboard />);
      expect(screen.getByTestId("rink-goal-team")).toHaveTextContent("Newcastle Wildcats B Goal");
      expect(screen.getByTestId("rink-goal-scorer")).toHaveTextContent("#9 Smith");
      expect(screen.getByTestId("rink-goal-assists")).toHaveTextContent("Assists: #4 Jones");
    });

    it("keeps the board up while the clock runs, and shows the goal when it stops", () => {
      const goal = { team: "home", scorer: "#9 Smith", expiresAt: Date.now() + 60_000 };
      currentState = rinkState({ jumbotronGoalHighlight: goal, clock: { timeRemaining: 60_000, isRunning: true, lastUpdate: Date.now() } });
      const { rerender } = render(<JumbotronScoreboard />);
      expect(screen.queryByTestId("rink-goal-scorer")).not.toBeInTheDocument();
      expect(screen.getByTestId("rink-clock")).toBeInTheDocument();

      currentState = rinkState({ jumbotronGoalHighlight: goal, clock: { timeRemaining: 60_000, isRunning: false, lastUpdate: Date.now() } });
      rerender(<JumbotronScoreboard />);
      expect(screen.getByTestId("rink-goal-scorer")).toHaveTextContent("#9 Smith");
    });
  });
});
