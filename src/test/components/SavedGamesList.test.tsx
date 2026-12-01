import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import SavedGamesList from "../../components/game/SavedGamesList";
import AppNotice from "../../components/AppNotice";
import { useStore } from "../../store";

vi.mock("../../store", () => ({
  useStore: vi.fn(),
}));

const game = { id: "g1", name: "Wildcats v Bulls", createdAt: 1, updatedAt: 1 };

function mockStore(overrides: Record<string, unknown>) {
  const state = {
    savedGames: [],
    savedGamesStatus: "loaded",
    activeGameId: null,
    openGame: vi.fn().mockResolvedValue(true),
    deleteGame: vi.fn(),
    loadSavedGames: vi.fn().mockResolvedValue(undefined),
    notice: null,
    dismissNotice: vi.fn(),
    ...overrides,
  };
  vi.mocked(useStore).mockImplementation(((selector?: (s: typeof state) => unknown) =>
    selector ? selector(state) : state) as any);
  return state;
}

describe("SavedGamesList", () => {
  beforeEach(() => vi.clearAllMocks());

  it("says it's loading rather than that there are no games", () => {
    mockStore({ savedGamesStatus: "loading" });
    render(<SavedGamesList />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading saved games...");
    expect(screen.queryByText("No saved games yet.")).not.toBeInTheDocument();
  });

  it("offers to try again when the list couldn't load", () => {
    const state = mockStore({ savedGamesStatus: "failed" });
    render(<SavedGamesList />);
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load your saved games.");
    expect(screen.queryByText("No saved games yet.")).not.toBeInTheDocument();

    fireEvent.click(screen.getByText("Try again"));
    // Once on mount, once for the retry.
    expect(state.loadSavedGames).toHaveBeenCalledTimes(2);
  });

  it("only says there are no games once the list has loaded", () => {
    mockStore({ savedGamesStatus: "loaded" });
    render(<SavedGamesList />);
    expect(screen.getByText("No saved games yet.")).toBeInTheDocument();
  });

  it("keeps the old list but flags it when a refresh fails", () => {
    mockStore({ savedGames: [game], savedGamesStatus: "failed" });
    render(<SavedGamesList />);
    expect(screen.getByText("Wildcats v Bulls")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't refresh the list");
  });

  it("stays on the list when a game doesn't open", async () => {
    const onOpened = vi.fn();
    const state = mockStore({ savedGames: [game], openGame: vi.fn().mockResolvedValue(false) });
    render(<SavedGamesList onOpened={onOpened} />);

    fireEvent.click(screen.getByLabelText("Open Wildcats v Bulls"));
    await waitFor(() => expect(state.openGame).toHaveBeenCalledWith("g1"));
    expect(onOpened).not.toHaveBeenCalled();
  });
});

describe("AppNotice", () => {
  it("shows the notice and closes it", () => {
    const state = mockStore({ notice: "Couldn't delete the game. Try again." });
    render(<AppNotice />);
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't delete the game. Try again.");
    fireEvent.click(screen.getByLabelText("Dismiss"));
    expect(state.dismissNotice).toHaveBeenCalled();
  });

  it("closes itself after a while", () => {
    vi.useFakeTimers();
    const state = mockStore({ notice: "Couldn't delete the game. Try again." });
    render(<AppNotice />);
    vi.advanceTimersByTime(10_000);
    expect(state.dismissNotice).toHaveBeenCalled();
    vi.useRealTimers();
  });
});
