import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import SettingsPanel from "../../components/control-panel/SettingsPanel";
import { useStore } from "../../store";

const mockUpdateState = vi.fn();

const flushMicrotasks = async () => {
  // SettingsPanel does async work on mount; flush microtasks so React state settles.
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

describe("SettingsPanel", () => {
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
    render(<SettingsPanel gameState={baseGameState as any} updateState={mockUpdateState} />);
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
    render(<SettingsPanel gameState={baseGameState as any} updateState={mockUpdateState} />);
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
    render(<SettingsPanel gameState={baseGameState as any} updateState={mockUpdateState} />);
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
    const { unmount } = render(<SettingsPanel gameState={baseGameState as any} updateState={mockUpdateState} />);
    
    // Expand roster
    await act(async () => {
      const expandButtons = screen.getAllByLabelText(/Expand.*roster/i);
      fireEvent.click(expandButtons[0]);
    });
    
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

    render(<SettingsPanel gameState={stateWithPlayer as any} updateState={mockUpdateState} />);
    
    await act(async () => {
      const expandButtons = screen.getAllByLabelText(/Expand.*roster/i);
      fireEvent.click(expandButtons[0]);
    });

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

  it("handles resetting shortcuts", async () => {
    const mockResetShortcuts = vi.fn();
    vi.mocked(useStore).mockReturnValue({
      user: { uid: "test-user", getIdToken: vi.fn().mockResolvedValue("token") },
      keyboardShortcuts: [{ key: "g", action: "homeScoreIncrease", description: "Goal Home" }],
      updateShortcut: vi.fn(),
      resetShortcuts: mockResetShortcuts,
    } as any);

    render(<SettingsPanel gameState={baseGameState as any} updateState={mockUpdateState} />);
    await act(flushMicrotasks);

    // Keyboard shortcuts now live under their own sub-tab.
    fireEvent.click(screen.getByText("Keyboard shortcuts"));

    const resetButton = screen.getByText(/Reset to defaults/i);
    await act(async () => {
      fireEvent.click(resetButton);
    });

    expect(mockResetShortcuts).toHaveBeenCalled();
  });

  it("handles logo URL change", async () => {
    render(<SettingsPanel gameState={baseGameState as any} updateState={mockUpdateState} />);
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
    const { rerender } = render(<SettingsPanel gameState={baseGameState as any} updateState={mockUpdateState} />);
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
    rerender(<SettingsPanel gameState={tickedGameState as any} updateState={mockUpdateState} />);

    expect(screen.getByDisplayValue("Mid-edit Name")).toBeInTheDocument();
  });

  it("handles team abbreviation changes", async () => {
    render(<SettingsPanel gameState={baseGameState as any} updateState={mockUpdateState} />);
    await act(flushMicrotasks);
    
    const abbrInput = screen.getByDisplayValue("HOM");
    fireEvent.change(abbrInput, { target: { value: "NEW" } });
    fireEvent.blur(abbrInput);
    expect(mockUpdateState).toHaveBeenCalledWith(expect.objectContaining({
      homeTeam: expect.objectContaining({ abbreviation: "NEW" })
    }));
  });

  it("handles overlay settings", async () => {
    render(<SettingsPanel gameState={baseGameState as any} updateState={mockUpdateState} />);
    await act(flushMicrotasks);

    // Test Corner change
    const buttons = screen.getAllByRole("button");
    const trButton = buttons.find(b => b.textContent?.trim() === "TR");
    if (trButton) {
      fireEvent.click(trButton);
      expect(mockUpdateState).toHaveBeenCalledWith(expect.objectContaining({ overlayCorner: "top-right" }));
    }
  });

  it("switches between Teams, Keyboard shortcuts, and Gamesheet PDF sub-tabs", async () => {
    render(<SettingsPanel gameState={baseGameState as any} updateState={mockUpdateState} />);
    await act(flushMicrotasks);

    // Teams & Rosters is the default.
    expect(screen.getByText("Home team settings")).toBeInTheDocument();
    expect(screen.queryByText("Gamesheet layout")).not.toBeInTheDocument();

    fireEvent.click(screen.getByText("Gamesheet PDF"));
    expect(screen.getByText("Gamesheet layout")).toBeInTheDocument();
    expect(screen.queryByText("Home team settings")).not.toBeInTheDocument();

    fireEvent.click(screen.getByText("Teams and rosters"));
    expect(screen.getByText("Home team settings")).toBeInTheDocument();
    expect(screen.queryByText("Gamesheet layout")).not.toBeInTheDocument();
  });

  it("has a Jumbotron sub-tab with the jumbotron settings", async () => {
    render(<SettingsPanel gameState={baseGameState as any} updateState={mockUpdateState} />);
    await act(flushMicrotasks);

    fireEvent.click(screen.getByRole("button", { name: "Jumbotron" }));
    expect(screen.getByText("Where the board goes")).toBeInTheDocument();
    expect(screen.queryByText("Home team settings")).not.toBeInTheDocument();
  });
});
