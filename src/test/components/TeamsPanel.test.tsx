import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import TeamsPanel from "../../components/control-panel/TeamsPanel";
import { useStore } from "../../store";

const mockUpdateState = vi.fn();

const flushMicrotasks = async () => {
  // The team editor does async work on mount; flush microtasks so React state settles.
  await Promise.resolve();
  await Promise.resolve();
};

const baseGameState = {
  homeTeam: {
    name: "Home team",
    abbreviation: "HOM",
    score: 0,
    shots: 0,
    timeouts: 1,
    logo: "",
    color: "#000000",
    penalties: [],
    players: [],
  },
  awayTeam: {
    name: "Away team",
    abbreviation: "AWY",
    score: 0,
    shots: 0,
    timeouts: 1,
    logo: "",
    color: "#ffffff",
    penalties: [],
    players: [],
  },
  clock: { timeRemaining: 0, isRunning: false, lastUpdate: 0 },
  period: "1st",
  eventLog: [],
  overlayVisible: true,
  overlayLayout: "main" as const,
  jumbotronGradientsEnabled: true,
};

vi.mock("../../store", () => ({
  useStore: vi.fn(),
}));

describe("TeamsPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useStore).mockReturnValue({
      user: { uid: "test-user", getIdToken: vi.fn().mockResolvedValue("token") },
      keyboardShortcuts: [],
      updateShortcut: vi.fn(),
      resetShortcuts: vi.fn(),
    } as any);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve([]),
    }));
  });

  it("renders team names and allows editing", async () => {
    render(<TeamsPanel gameState={baseGameState as any} updateState={mockUpdateState} />);
    await act(flushMicrotasks);
    
    const homeNameInput = screen.getByDisplayValue("Home team");
    await act(async () => {
      fireEvent.change(homeNameInput, { target: { value: "New Home" } });
      fireEvent.blur(homeNameInput);
    });
    
    expect(mockUpdateState).toHaveBeenCalledWith(expect.objectContaining({
      homeTeam: expect.objectContaining({ name: "New Home" })
    }));
  });

  it("does not broadcast a blank team name", async () => {
    render(<TeamsPanel gameState={baseGameState as any} updateState={mockUpdateState} />);
    await act(flushMicrotasks);

    const homeNameInput = screen.getByDisplayValue("Home team");
    await act(async () => {
      fireEvent.change(homeNameInput, { target: { value: "   " } });
      fireEvent.blur(homeNameInput);
    });

    expect(mockUpdateState).not.toHaveBeenCalled();
    expect((homeNameInput as HTMLInputElement).value).toBe("Home team");
  });

  it("handles team color changes", async () => {
    render(<TeamsPanel gameState={baseGameState as any} updateState={mockUpdateState} />);
    await act(flushMicrotasks);
    
    const homeColorInput = screen.getByLabelText("Home team color");
    await act(async () => {
      fireEvent.change(homeColorInput, { target: { value: "#ff0000" } });
    });
    
    expect(mockUpdateState).toHaveBeenCalledWith(expect.objectContaining({
      homeTeam: expect.objectContaining({ color: "#ff0000" })
    }));
  });

  it("allows adding players and updating details", async () => {
    const { unmount } = render(<TeamsPanel gameState={baseGameState as any} updateState={mockUpdateState} />);
    
    // The roster is always shown; there's no toggle to open it.
    expect(screen.queryByLabelText(/Expand.*roster/i)).not.toBeInTheDocument();

    await act(async () => {
      const addButton = screen.getAllByText(/Add player/i)[0];
      fireEvent.click(addButton);
    });
    
    expect(mockUpdateState).toHaveBeenCalledWith(expect.objectContaining({
      homeTeam: expect.objectContaining({
        players: expect.arrayContaining([expect.objectContaining({ jerseyNumber: "" })])
      })
    }));

    unmount();

    // Test editing and removal with pre-existing player
    const stateWithPlayer = {
      ...baseGameState,
      homeTeam: {
        ...baseGameState.homeTeam,
        players: [{ id: "p1", jerseyNumber: "10", name: "Player 1", position: "F" }]
      }
    };

    render(<TeamsPanel gameState={stateWithPlayer as any} updateState={mockUpdateState} />);

    const jerseyInputs = screen.getAllByDisplayValue("10");
    await act(async () => {
      fireEvent.change(jerseyInputs[0], { target: { value: "11" } });
      fireEvent.blur(jerseyInputs[0]);
    });

    expect(mockUpdateState).toHaveBeenCalledWith(expect.objectContaining({
      homeTeam: expect.objectContaining({
        players: expect.arrayContaining([expect.objectContaining({ jerseyNumber: "11" })])
      })
    }));

    const removeButton = screen.getByTitle(/Remove player/i);
    await act(async () => {
      fireEvent.click(removeButton);
    });

    expect(mockUpdateState).toHaveBeenCalledWith(expect.objectContaining({
      homeTeam: expect.objectContaining({
        players: []
      })
    }));
  });

  it("handles logo URL change", async () => {
    render(<TeamsPanel gameState={baseGameState as any} updateState={mockUpdateState} />);
    await act(flushMicrotasks);
    
    const logoInputs = screen.getAllByPlaceholderText(/example.com\/logo.png/i);
    await act(async () => {
      fireEvent.change(logoInputs[0], { target: { value: "https://newlogo.png" } });
      fireEvent.blur(logoInputs[0]);
    });
    
    expect(mockUpdateState).toHaveBeenCalledWith(expect.objectContaining({
      homeTeam: expect.objectContaining({ logo: "https://newlogo.png" })
    }));
  });

  it("does not wipe in-progress edits when gameState is replaced with unchanged team data", async () => {
    // Simulates a clock-tick broadcast: server sends a brand-new gameState object
    // every ~100ms while the clock runs, giving homeTeam/awayTeam new references
    // even though name/abbreviation/logo/color/roster didn't actually change.
    const { rerender } = render(<TeamsPanel gameState={baseGameState as any} updateState={mockUpdateState} />);
    await act(flushMicrotasks);

    const homeNameInput = screen.getByDisplayValue("Home team");
    await act(async () => {
      fireEvent.change(homeNameInput, { target: { value: "Mid-edit Name" } });
    });
    // Not blurred yet — this is still local draft state, not committed to the server.

    const tickedGameState = {
      ...baseGameState,
      homeTeam: { ...baseGameState.homeTeam },
      awayTeam: { ...baseGameState.awayTeam },
      clock: { ...baseGameState.clock, timeRemaining: baseGameState.clock.timeRemaining - 100 },
    };
    rerender(<TeamsPanel gameState={tickedGameState as any} updateState={mockUpdateState} />);

    expect(screen.getByDisplayValue("Mid-edit Name")).toBeInTheDocument();
  });

  it("handles team abbreviation changes", async () => {
    render(<TeamsPanel gameState={baseGameState as any} updateState={mockUpdateState} />);
    await act(flushMicrotasks);
    
    const abbrInput = screen.getByDisplayValue("HOM");
    fireEvent.change(abbrInput, { target: { value: "NEW" } });
    fireEvent.blur(abbrInput);
    expect(mockUpdateState).toHaveBeenCalledWith(expect.objectContaining({
      homeTeam: expect.objectContaining({ abbreviation: "NEW" })
    }));
  });
});
