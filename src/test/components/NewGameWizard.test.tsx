import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import NewGameWizard from "../../components/new-game/NewGameWizard";
import { useStore } from "../../store";

vi.mock("../../store", () => ({
  useStore: vi.fn(),
}));

const libraryEntry = {
  name: "Boston Bruins",
  team: { name: "Boston Bruins", abbreviation: "BOS", logo: "", color: "#ffb81c", players: [] },
  updatedAt: Date.now(),
};

describe("NewGameWizard", () => {
  const startNewGame = vi.fn().mockResolvedValue(undefined);
  const saveTeamToLibrary = vi.fn().mockResolvedValue(undefined);
  const onStarted = vi.fn();
  const onClose = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    startNewGame.mockResolvedValue(undefined);
    vi.mocked(useStore).mockReturnValue({
      startNewGame,
      saveTeamToLibrary,
      teamLibrary: [libraryEntry],
      loadTeamLibrary: vi.fn().mockResolvedValue(undefined),
      deleteTeamFromLibrary: vi.fn(),
    } as any);
  });

  it("always goes straight to Home team selection — nothing is ever unsaved", () => {
    render(<NewGameWizard isOpen onClose={onClose} onStarted={onStarted} />);
    expect(screen.getByText("Home team")).toBeInTheDocument();
  });

  it("walks through create-new home, library-pick away, review, and starts the game", async () => {
    render(<NewGameWizard isOpen onClose={onClose} onStarted={onStarted} />);

    // Home: create new
    fireEvent.click(screen.getByText("Create new"));
    const nameInput = screen.getAllByDisplayValue("")[0];
    fireEvent.change(nameInput, { target: { value: "Ice Wolves" } });
    fireEvent.blur(nameInput);
    fireEvent.click(screen.getByText("Continue"));

    // Away: pick from library
    expect(await screen.findByText("Away team")).toBeInTheDocument();
    expect(screen.getByText("Boston Bruins")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Select"));

    // Review
    expect(await screen.findByText("Review and start")).toBeInTheDocument();
    expect(screen.getByText("Ice Wolves")).toBeInTheDocument();
    expect(screen.getByText("Boston Bruins")).toBeInTheDocument();
    // There's no opt-out: the newly created home team is always saved.
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();

    fireEvent.click(screen.getByText("Start game"));

    await waitFor(() => {
      expect(saveTeamToLibrary).toHaveBeenCalledWith("Ice Wolves", expect.objectContaining({ name: "Ice Wolves" }));
    });
    expect(startNewGame).toHaveBeenCalledWith({
      homeTeam: expect.objectContaining({ name: "Ice Wolves", score: 0, shots: 0, timeouts: 1, penalties: [] }),
      awayTeam: expect.objectContaining({ name: "Boston Bruins" }),
    });
    await waitFor(() => {
      expect(onStarted).toHaveBeenCalled();
    });
  });

  it("keeps a home team made in the wizard when going back to it", async () => {
    render(<NewGameWizard isOpen onClose={onClose} onStarted={onStarted} />);

    fireEvent.click(screen.getByText("Create new"));
    const nameInput = screen.getAllByDisplayValue("")[0];
    fireEvent.change(nameInput, { target: { value: "Ice Wolves" } });
    fireEvent.blur(nameInput);
    fireEvent.click(screen.getByText("Add player"));
    fireEvent.click(screen.getByText("Continue"));

    expect(await screen.findByText("Away team")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Back"));

    expect(await screen.findByText("Home team")).toBeInTheDocument();
    expect(screen.getByText("Create new")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByDisplayValue("Ice Wolves")).toBeInTheDocument();
    expect(screen.getByText("1 players")).toBeInTheDocument();
  });

  it("keeps the away team made in the wizard when going back from the review", async () => {
    render(<NewGameWizard isOpen onClose={onClose} onStarted={onStarted} />);

    fireEvent.click(await screen.findByText("Select"));
    expect(await screen.findByText("Away team")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Create new"));
    const nameInput = screen.getAllByDisplayValue("")[0];
    fireEvent.change(nameInput, { target: { value: "Lakers" } });
    fireEvent.blur(nameInput);
    fireEvent.click(screen.getByText("Continue"));

    expect(await screen.findByText("Review and start")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Back"));

    expect(await screen.findByDisplayValue("Lakers")).toBeInTheDocument();
  });
});
