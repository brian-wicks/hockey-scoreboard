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

  it("opens on Jumbotron and switches between its sub-tabs", async () => {
    render(<SettingsPanel gameState={baseGameState as any} updateState={mockUpdateState} />);
    await act(flushMicrotasks);

    expect(screen.getByText("Where the board goes")).toBeInTheDocument();
    expect(screen.queryByText("Teams and rosters")).not.toBeInTheDocument();

    fireEvent.click(screen.getByText("Gamesheet PDF"));
    expect(screen.getByText("Gamesheet layout")).toBeInTheDocument();
    expect(screen.queryByText("Where the board goes")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Jumbotron" }));
    expect(screen.getByText("Where the board goes")).toBeInTheDocument();
  });

  it("has a Jumbotron sub-tab with the jumbotron settings", async () => {
    render(<SettingsPanel gameState={baseGameState as any} updateState={mockUpdateState} />);
    await act(flushMicrotasks);

    fireEvent.click(screen.getByRole("button", { name: "Jumbotron" }));
    expect(screen.getByText("Where the board goes")).toBeInTheDocument();
    expect(screen.queryByText("Home team settings")).not.toBeInTheDocument();
  });
});
