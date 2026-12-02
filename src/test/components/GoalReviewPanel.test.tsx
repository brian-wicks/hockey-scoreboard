import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GameEvent, GameState } from "../../store";
import GoalReviewPanel from "../../components/control-panel/GoalReviewPanel";

const baseState: GameState = {
  homeTeam: {
    name: "Home team",
    abbreviation: "HOM",
    score: 1,
    shots: 2,
    timeouts: 1,
    logo: "",
    color: "#000000",
    penalties: [],
    players: [],
  },
  awayTeam: {
    name: "Away team",
    abbreviation: "AWY",
    score: 2,
    shots: 4,
    timeouts: 1,
    logo: "",
    color: "#ffffff",
    penalties: [],
    players: [],
  },
  clock: {
    timeRemaining: 18 * 60 * 1000,
    isRunning: false,
    lastUpdate: 0,
  },
  period: "1st",
  eventLog: [],
  overlayVisible: true,
  overlayLayout: "main",
  overlayCorner: "top-left",
  jumbotronGradientsEnabled: true,
  lowerThird: { active: false, title: "", subtitle: "" },
  jumbotronGoalHighlight: null,
};

describe("GoalReviewPanel", () => {
  const goalLog: GameEvent[] = [
    { id: "g1", type: "goal", team: "home", period: "1st", clockTime: "19:00", scorer: "John Doe", assist1: "A1", assist2: "A2", createdAt: 1 },
  ];

  afterEach(() => vi.useRealTimers());

  it("shows the goal on the stream alone for 10 seconds", () => {
    vi.useFakeTimers({ now: 1_000 });
    const updateState = vi.fn();
    render(<GoalReviewPanel team="home" gameState={baseState} eventLog={goalLog} rosterPlayers={[]} updateState={updateState} />);

    fireEvent.click(screen.getByRole("button", { name: "Show on stream (10s)" }));

    expect(updateState).toHaveBeenCalledWith({
      streamGoalHighlight: { team: "home", scorer: "John Doe", assist1: "A1", assist2: "A2", expiresAt: 11_000 },
    });
  });

  it("times each screen from its own button press", () => {
    vi.useFakeTimers({ now: 1_000 });
    const updateState = vi.fn();
    const stream = { team: "home" as const, scorer: "John Doe", assist1: "A1", assist2: "A2", expiresAt: 11_000 };
    const panel = (state: Partial<GameState>) => (
      <GoalReviewPanel team="home" gameState={{ ...baseState, ...state }} eventLog={goalLog} rosterPlayers={[]} updateState={updateState} />
    );
    const { rerender } = render(panel({ streamGoalHighlight: stream }));

    // Six seconds into the stream's goal, the jumbotron's starts with a full 10 seconds.
    act(() => vi.advanceTimersByTime(6_000));
    fireEvent.click(screen.getByRole("button", { name: "Show on jumbotron (10s)" }));
    const jumbotron = { ...stream, expiresAt: 17_000 };
    expect(updateState).toHaveBeenLastCalledWith({ jumbotronGoalHighlight: jumbotron });
    rerender(panel({ streamGoalHighlight: stream, jumbotronGoalHighlight: jumbotron }));

    // The stream's ends on time and the jumbotron's keeps going.
    act(() => vi.advanceTimersByTime(4_100));
    expect(screen.getByRole("button", { name: "Show on stream (10s)" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Hide from jumbotron" })).toBeInTheDocument();

    act(() => vi.advanceTimersByTime(6_000));
    expect(screen.getByRole("button", { name: "Show on jumbotron (10s)" })).toBeInTheDocument();
  });

  it("offers to hide each screen's goal separately", () => {
    vi.useFakeTimers({ now: 1_000 });
    const shown = { team: "home" as const, scorer: "John Doe", assist1: "A1", assist2: "A2", expiresAt: 5_000 };
    const updateState = vi.fn();
    render(
      <GoalReviewPanel
        team="home"
        gameState={{ ...baseState, streamGoalHighlight: shown }}
        eventLog={goalLog}
        rosterPlayers={[]}
        updateState={updateState}
      />,
    );

    expect(screen.getByRole("button", { name: /show on jumbotron/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Hide from stream" }));
    expect(updateState).toHaveBeenCalledWith({ streamGoalHighlight: null });
  });

  it("only offers the jumbotron while the clock is stopped", () => {
    render(
      <GoalReviewPanel
        team="home"
        gameState={{ ...baseState, serverTime: 1_000, clock: { ...baseState.clock, isRunning: true } }}
        eventLog={goalLog}
        rosterPlayers={[]}
        updateState={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: /show on jumbotron/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /show on stream/i })).toBeEnabled();
  });

  it("shows the goal without touching the operator's lower third", () => {
    const updateState = vi.fn();
    const eventLog: GameEvent[] = [
      {
        id: "g1",
        type: "goal",
        team: "home",
        period: "1st",
        clockTime: "19:00",
        scorer: "John Doe",
        assist1: "A1",
        assist2: "A2",
        createdAt: 1,
      },
    ];

    render(
      <GoalReviewPanel
        team="home"
        gameState={baseState}
        eventLog={eventLog}
        rosterPlayers={[]}
        updateState={updateState}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Show on jumbotron (10s)" }));

    expect(updateState).toHaveBeenCalledWith({
      jumbotronGoalHighlight: expect.objectContaining({
        team: "home",
        scorer: "John Doe",
        assist1: "A1",
        assist2: "A2",
      }),
    });
    // The operator's lower third text is left alone.
    expect(updateState.mock.calls[0][0]).not.toHaveProperty("lowerThird");
  });

  it("collapses and expands the list of goals", () => {
    const eventLog = [
      { id: "g1", type: "goal", team: "home", period: "1st", clockTime: "18:00", scorer: "" },
      { id: "g2", type: "goal", team: "home", period: "1st", clockTime: "18:30", scorer: "" },
    ] as GameEvent[];
    render(
      <GoalReviewPanel team="home" gameState={baseState} eventLog={eventLog} rosterPlayers={[]} updateState={vi.fn()} />,
    );

    const toggle = screen.getByRole("button", { name: /Goal review/ });
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getAllByPlaceholderText("Scorer")[0]).toBeVisible();

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle).toHaveTextContent("2");
    const scorer = screen.getAllByPlaceholderText("Scorer")[0];
    expect(scorer).not.toBeVisible();

    fireEvent.click(toggle);
    expect(scorer).toBeVisible();
  });

  it("keeps a goal listed while it's being edited after it ages out", () => {
    const eventLog = [{ id: "g1", type: "goal", team: "home", period: "1st", clockTime: "19:00", scorer: "John Doe" }] as GameEvent[];
    const panel = (timeRemaining: number) => (
      <GoalReviewPanel
        team="home"
        gameState={{ ...baseState, clock: { ...baseState.clock, timeRemaining }, eventLog }}
        eventLog={eventLog}
        rosterPlayers={[]}
        updateState={vi.fn()}
      />
    );
    const { rerender } = render(panel(18 * 60 * 1000));
    const assist = screen.getByPlaceholderText("Assist 1");
    fireEvent.focus(assist);

    rerender(panel(10 * 60 * 1000));
    expect(screen.getByPlaceholderText("Assist 1")).toBe(assist);

    fireEvent.blur(assist);
    rerender(panel(10 * 60 * 1000));
    expect(screen.queryByPlaceholderText("Assist 1")).toBeNull();
  });

  describe("revoked goals", () => {
    const goal = (id: string, createdAt: number, scorer = ""): GameEvent => ({
      id,
      type: "goal",
      team: "home",
      period: "1st",
      clockTime: "19:00",
      scorer,
      createdAt,
    });
    const revoke = (id: string, createdAt: number): GameEvent => ({
      id,
      type: "goal_revoked",
      team: "home",
      period: "1st",
      clockTime: "18:30",
      scorer: "",
      assist1: "",
      assist2: "",
      createdAt,
    });
    const renderPanel = (eventLog: GameEvent[]) =>
      render(
        <GoalReviewPanel team="home" gameState={{ ...baseState, eventLog }} eventLog={eventLog} rosterPlayers={[]} updateState={vi.fn()} />,
      );

    it("doesn't list a revoked goal with no scorer", () => {
      renderPanel([goal("g1", 1), revoke("r1", 2)]);
      expect(screen.queryByText("Goal review")).toBeNull();
    });

    it("doesn't list a recently revoked goal with a scorer", () => {
      renderPanel([goal("g1", 1, "John Doe"), revoke("r1", 2)]);
      expect(screen.queryByText("Goal review")).toBeNull();
    });

    it("keeps the goals that weren't revoked", () => {
      renderPanel([goal("g1", 1), goal("g2", 2), revoke("r1", 3)]);
      expect(screen.getByRole("button", { name: /Goal review/ })).toHaveTextContent("1");
    });

    it("keeps a goal when the other team's goal is revoked", () => {
      renderPanel([goal("g1", 1), { ...revoke("r1", 2), team: "away" }]);
      expect(screen.getByRole("button", { name: /Goal review/ })).toHaveTextContent("1");
    });
  });
});
