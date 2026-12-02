import { act, render, screen } from "@testing-library/react";
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import Overlay from "../../components/Overlay";
import { useStore } from "../../store";

const baseGameState = {
  homeTeam: {
    name: "Home",
    abbreviation: "HOM",
    score: 2,
    shots: 5,
    timeouts: 1,
    logo: "",
    color: "#000000",
    penalties: [],
  },
  awayTeam: {
    name: "Away",
    abbreviation: "AWY",
    score: 3,
    shots: 7,
    timeouts: 1,
    logo: "",
    color: "#ffffff",
    penalties: [],
  },
  clock: { timeRemaining: 120000, isRunning: false, lastUpdate: 0 },
  period: "1st",
  eventLog: [],
  overlayVisible: true,
  overlayLayout: "main",
  jumbotronGradientsEnabled: true,
};

vi.mock("../../store", () => ({
  useStore: vi.fn(),
}));

describe("Overlay Component", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("counts penalties down with a running clock between updates", () => {
    vi.spyOn(Date, "now").mockReturnValue(5_000);
    vi.mocked(useStore).mockReturnValue({
      gameState: {
        ...baseGameState,
        clock: { timeRemaining: 120000, isRunning: true, lastUpdate: 0 },
        homeTeam: {
          ...baseGameState.homeTeam,
          penalties: [{ id: "p1", playerNumber: "12", timeRemaining: 60000, duration: 120000, infraction: "Hooking" }],
        },
      },
      ensureInitialized: vi.fn(),
      updateState: vi.fn(),
      serverTimeOffsetMs: 0,
    } as any);

    render(<Overlay />);

    // Five seconds since the last update, so the penalty shows 0:55 rather than 1:00.
    expect(screen.getByText("12 - 0:55")).toBeInTheDocument();
  });

  it("renders the scoreboard with team abbreviations and scores", () => {
    vi.mocked(useStore).mockReturnValue({
      gameState: baseGameState,
      ensureInitialized: vi.fn(),
      serverTimeOffsetMs: 0,
    } as any);

    render(<Overlay />);

    expect(screen.getByText("HOM")).toBeInTheDocument();
    expect(screen.getByText("AWY")).toBeInTheDocument();
    expect(screen.getByText("2")).toBeInTheDocument();
    expect(screen.getByText("3")).toBeInTheDocument();
    expect(screen.getByText("2:00")).toBeInTheDocument();
  });

  it("shows penalties when they exist", () => {
    const stateWithPenalties = {
      ...baseGameState,
      homeTeam: {
        ...baseGameState.homeTeam,
        penalties: [{ id: "1", number: "10", duration: 120000, startTime: Date.now() }],
      },
    };

    vi.mocked(useStore).mockReturnValue({
      gameState: stateWithPenalties,
      ensureInitialized: vi.fn(),
      serverTimeOffsetMs: 0,
    } as any);

    render(<Overlay />);

    expect(screen.getByText("2:00")).toBeInTheDocument();
  });

  it("renders nothing when overlayVisible is false", () => {
    const hiddenState = { ...baseGameState, overlayVisible: false };
    vi.mocked(useStore).mockReturnValue({
      gameState: hiddenState,
      ensureInitialized: vi.fn(),
      serverTimeOffsetMs: 0,
    } as any);

    render(<Overlay />);
    expect(screen.queryByText("HOM")).not.toBeInTheDocument();
  });

  it("triggers goal sting when score increases", async () => {
    const { rerender } = render(<Overlay />);

    const goalState = {
      ...baseGameState,
      homeTeam: { ...baseGameState.homeTeam, score: baseGameState.homeTeam.score + 1 },
    };

    vi.mocked(useStore).mockReturnValue({
      gameState: goalState,
      ensureInitialized: vi.fn(),
      serverTimeOffsetMs: 0,
    } as any);

    rerender(<Overlay />);

    // The GOAL band comes out of the scoring team's end, in their colour.
    const band = await screen.findByTestId("goal-band");
    expect(band).toHaveClass("goal-band-home");
    expect(band).toHaveTextContent("GOAL");
    expect(band).toHaveStyle({ backgroundColor: baseGameState.homeTeam.color });
  });

  it("renders penalties when present", () => {
    const penaltyState = {
      ...baseGameState,
      homeTeam: {
        ...baseGameState.homeTeam,
        penalties: [{ id: "p1", playerNumber: "10", timeRemaining: 120000, duration: 120000 }],
      },
    };

    vi.mocked(useStore).mockReturnValue({
      gameState: penaltyState,
      ensureInitialized: vi.fn(),
      serverTimeOffsetMs: 0,
    } as any);

    render(<Overlay />);

    expect(screen.getByText("10 - 2:00")).toBeInTheDocument();
  });
  
  it("leaves a goal sent only to the jumbotron off the stream", () => {
    vi.spyOn(Date, "now").mockReturnValue(1_000);
    vi.mocked(useStore).mockReturnValue({
      gameState: { ...baseGameState, jumbotronGoalHighlight: { team: "home", scorer: "17 Jordan Miller", expiresAt: 16_000 } },
      ensureInitialized: vi.fn(),
      updateState: vi.fn(),
      serverTimeOffsetMs: 0,
    } as any);

    render(<Overlay />);
    expect(screen.queryByText(/Jordan Miller/)).not.toBeInTheDocument();
  });

  it("shows a goal in place of the operator's lower third, then gives it back when the goal clears", () => {
    vi.spyOn(Date, "now").mockReturnValue(1_000);
    const updateState = vi.fn();
    const lowerThird = { active: true, title: "Second intermission", subtitle: "" };
    const goalHighlight = { team: "home", scorer: "17 Jordan Miller", assist1: "9 Sam Patel", expiresAt: 16_000 };
    const mockStore = (streamGoalHighlight: unknown) =>
      vi.mocked(useStore).mockReturnValue({
        gameState: { ...baseGameState, lowerThird, streamGoalHighlight },
        ensureInitialized: vi.fn(),
        updateState,
        serverTimeOffsetMs: 0,
      } as any);

    mockStore(null);
    const { rerender } = render(<Overlay />);
    mockStore(goalHighlight);
    rerender(<Overlay />);
    const shown = () => screen.getAllByTestId("lower-third").filter((el) => el.classList.contains("lt-show"));
    expect(shown()).toHaveLength(1);
    expect(shown()[0]).toHaveTextContent("#17 Jordan Miller");
    // No style has been picked, so the card is used.
    expect(shown()[0]).toHaveAttribute("data-style", "card");
    expect(shown()[0]).not.toHaveTextContent("Second intermission");
    // The goal is drawn after, so on top of, the operator's message as it slides away.
    const [first, second] = screen.getAllByTestId("lower-third");
    expect(second).toBe(shown()[0]);
    expect(first).toHaveClass("lt-hide");

    mockStore(null);
    rerender(<Overlay />);
    expect(shown()).toHaveLength(1);
    expect(shown()[0]).toHaveTextContent("Second intermission");
    // Clearing the goal never rewrites the operator's text.
    for (const [patch] of updateState.mock.calls) expect(patch).not.toHaveProperty("jumbotronGoalHighlight");
    for (const [patch] of updateState.mock.calls) expect(patch).not.toHaveProperty("lowerThird");
  });

  it("hangs the logos over the ends and lines the shots bar up with the penalties", () => {
    vi.mocked(useStore).mockReturnValue({
      gameState: {
        ...baseGameState,
        homeTeam: { ...baseGameState.homeTeam, logo: "/home.png", color: "#1d4ed8" },
        awayTeam: { ...baseGameState.awayTeam, logo: "", color: "#facc15" },
      },
      ensureInitialized: vi.fn(),
      serverTimeOffsetMs: 0,
    } as any);

    const { container } = render(<Overlay />);

    const homeLogo = screen.getByAltText("HOM");
    expect(homeLogo).toHaveClass("overlay-logo", "overlay-logo-home");
    // The away team has no logo, so there's no logo and no room left for one.
    expect(container.querySelector(".overlay-logo-away")).toBeNull();

    const shots = screen.getByText("Shots").parentElement!;
    expect(shots.style.marginLeft).toBe("44px");
    expect(shots.style.marginRight).toBe("0px");
    expect(screen.getByTestId("home-penalties").style.marginLeft).toBe("44px");
    expect(screen.getByTestId("away-penalties").style.marginRight).toBe("0px");

    // Scores sit in the team colour, with text that stays readable on light colours.
    expect(screen.getByTestId("home-score")).toHaveStyle({ backgroundColor: "#1d4ed8", color: "#ffffff" });
    expect(screen.getByTestId("away-score")).toHaveStyle({ backgroundColor: "#facc15", color: "#000000" });
  });

  it("holds the old score under the GOAL band and rolls the new one in as it leaves", () => {
    vi.useFakeTimers();
    try {
      vi.mocked(useStore).mockReturnValue({ gameState: baseGameState, ensureInitialized: vi.fn(), serverTimeOffsetMs: 0 } as any);
      const { rerender } = render(<Overlay />);
      vi.mocked(useStore).mockReturnValue({
        gameState: { ...baseGameState, awayTeam: { ...baseGameState.awayTeam, score: 4 } },
        ensureInitialized: vi.fn(),
        serverTimeOffsetMs: 0,
      } as any);
      rerender(<Overlay />);

      expect(screen.getByTestId("goal-band")).toHaveClass("goal-band-away");
      act(() => vi.advanceTimersByTime(2000));
      expect(screen.getByTestId("away-score")).toHaveTextContent("3");

      act(() => vi.advanceTimersByTime(600));
      expect(screen.getByTestId("away-score")).toHaveTextContent("4");
      expect(screen.getByText("4")).toHaveClass("score-roll");

      act(() => vi.advanceTimersByTime(400));
      expect(screen.queryByTestId("goal-band")).not.toBeInTheDocument();

      // Once the roll has finished it's a plain number, so hiding and showing the
      // overlay doesn't roll it again.
      act(() => vi.advanceTimersByTime(400));
      expect(screen.getByText("4")).not.toHaveClass("score-roll");
    } finally {
      vi.useRealTimers();
    }
  });

  it("fills its frame instead of the window when embedded in a preview", () => {
    vi.mocked(useStore).mockReturnValue({ gameState: baseGameState, ensureInitialized: vi.fn(), serverTimeOffsetMs: 0 } as any);
    const { container, rerender } = render(<Overlay />);
    expect(container.firstChild).toHaveClass("w-screen", "h-screen");
    rerender(<Overlay embedded />);
    expect(container.firstChild).toHaveClass("w-full", "h-full");
    expect(container.firstChild).not.toHaveClass("w-screen");
  });

  it("never shows a penalty jumping back when a server update arrives", () => {
    vi.spyOn(Date, "now").mockReturnValue(5_000);
    const penalty = { id: "p1", playerNumber: "12", duration: 120000 };
    const mockState = (clock: object, timeRemaining: number) =>
      vi.mocked(useStore).mockReturnValue({
        gameState: { ...baseGameState, clock, homeTeam: { ...baseGameState.homeTeam, penalties: [{ ...penalty, timeRemaining }] } },
        ensureInitialized: vi.fn(),
        updateState: vi.fn(),
        serverTimeOffsetMs: 0,
      } as any);

    // Five seconds after the last update: 1:40 left then, so 1:35 now.
    mockState({ timeRemaining: 600000, isRunning: true, lastUpdate: 0 }, 100000);
    const { rerender } = render(<Overlay />);
    const timer = screen.getByText("12 - 1:35");

    // Record every text the timer shows from here on, including ones replaced before the
    // test gets to look: each change keeps the text it replaced.
    const observer = new MutationObserver(() => {});
    observer.observe(timer, { characterData: true, characterDataOldValue: true, subtree: true });

    // The server's next update: the clock and the penalty have both moved on five seconds.
    mockState({ timeRemaining: 595000, isRunning: true, lastUpdate: 5_000 }, 95000);
    rerender(<Overlay />);
    const shown = observer.takeRecords().map((record) => record.oldValue);
    observer.disconnect();

    expect(shown.join(" | ")).not.toContain("1:40");
    expect(timer).toHaveTextContent("12 - 1:35");
  });

  it("keeps a removed penalty's last time while it slides out", () => {
    vi.spyOn(Date, "now").mockReturnValue(5_000);
    const penalty = { id: "p1", playerNumber: "12", duration: 120000, timeRemaining: 1000 };
    const mockState = (clock: object, penalties: object[]) =>
      vi.mocked(useStore).mockReturnValue({
        gameState: { ...baseGameState, clock, homeTeam: { ...baseGameState.homeTeam, penalties } },
        ensureInitialized: vi.fn(),
        updateState: vi.fn(),
        serverTimeOffsetMs: 0,
      } as any);

    // A second left when the last update came, five seconds ago: it has run out.
    mockState({ timeRemaining: 600000, isRunning: true, lastUpdate: 0 }, [penalty]);
    const { rerender } = render(<Overlay />);
    expect(screen.getByText("12 - 0:00")).toBeInTheDocument();

    // The server removes it along with the next clock update.
    mockState({ timeRemaining: 595000, isRunning: true, lastUpdate: 5_000 }, []);
    rerender(<Overlay />);
    expect(screen.getByText("12 - 0:00")).toBeInTheDocument();
    expect(screen.queryByText("12 - 0:01")).not.toBeInTheDocument();
  });
});
