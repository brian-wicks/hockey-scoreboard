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
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't refresh the list.");
  });

  it("turns the play button into a spinner while the game opens", async () => {
    let finishOpening: (opened: boolean) => void = () => {};
    const onOpened = vi.fn();
    mockStore({
      savedGames: [game],
      openGame: vi.fn(() => new Promise<boolean>((resolve) => (finishOpening = resolve))),
    });
    render(<SavedGamesList onOpened={onOpened} />);

    fireEvent.click(screen.getByLabelText("Open Wildcats v Bulls"));
    const opening = await screen.findByLabelText("Opening Wildcats v Bulls");
    expect(opening).toBeDisabled();
    expect(opening.querySelector(".animate-spin")).not.toBeNull();
    expect(screen.getByLabelText("Delete Wildcats v Bulls")).toBeDisabled();
    expect(screen.getByLabelText("Delete Wildcats v Bulls")).toHaveClass("opacity-40");
    expect(opening).not.toHaveClass("opacity-40");

    finishOpening(true);
    await waitFor(() => expect(onOpened).toHaveBeenCalled());
  });

  it("spins the delete button until the delete finishes", async () => {
    let finishDeleting: () => void = () => {};
    mockStore({ savedGames: [game], deleteGame: vi.fn(() => new Promise<void>((resolve) => (finishDeleting = resolve))) });
    render(<SavedGamesList />);

    fireEvent.click(screen.getByLabelText("Delete Wildcats v Bulls"));
    fireEvent.click(screen.getByText("Delete"));
    expect(await screen.findByLabelText("Deleting Wildcats v Bulls")).toBeDisabled();

    finishDeleting();
    expect(await screen.findByLabelText("Delete Wildcats v Bulls")).not.toBeDisabled();
  });

  it("shows the list is refreshing", async () => {
    let finishLoading: () => void = () => {};
    const state = mockStore({ savedGames: [game] });
    render(<SavedGamesList />);
    state.loadSavedGames.mockImplementation(() => new Promise<void>((resolve) => (finishLoading = resolve)));

    fireEvent.click(screen.getByText("Refresh list"));
    expect(await screen.findByText("Refreshing...")).toBeDisabled();
    finishLoading();
    expect(await screen.findByText("Refresh list")).not.toBeDisabled();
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
