import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GameState, KeyboardShortcut, ShortcutAction } from "../store";

const listeners = new Map<string, (payload: any) => void>();
const socketMock = {
  on: vi.fn((event: string, handler: (payload: any) => void) => {
    listeners.set(event, handler);
  }),
  emit: vi.fn(),
  disconnect: vi.fn(),
};
const ioMock = vi.fn(() => socketMock);

vi.mock("socket.io-client", () => ({
  io: ioMock,
}));

vi.mock("../lib/firebase", () => ({
  auth: {
    currentUser: { getIdToken: vi.fn().mockResolvedValue("test-token") },
  },
  googleProvider: {},
}));

vi.mock("firebase/auth", () => ({
  getAuth: vi.fn(),
  signInWithPopup: vi.fn(),
  signOut: vi.fn(),
  onAuthStateChanged: vi.fn(),
}));

const mockUser = {
  uid: "test-user-id",
  displayName: "Test User",
  photoURL: "https://example.com/photo.jpg",
  getIdToken: vi.fn().mockResolvedValue("test-token"),
};

const baseState: GameState = {
  homeTeam: {
    name: "Home",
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
    name: "Away",
    abbreviation: "AWY",
    score: 0,
    shots: 0,
    timeouts: 1,
    logo: "",
    color: "#ffffff",
    penalties: [],
    players: [],
  },
  clock: {
    timeRemaining: 60000,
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

describe("store", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listeners.clear();
    vi.resetModules();
    if (!globalThis.localStorage || typeof globalThis.localStorage.clear !== "function") {
      const store = new Map<string, string>();
      vi.stubGlobal("localStorage", {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => {
          store.set(key, String(value));
        },
        removeItem: (key: string) => {
          store.delete(key);
        },
        clear: () => {
          store.clear();
        },
      });
    } else {
      localStorage.clear();
    }
  });

  it("connects and hydrates game state with server time offset", async () => {
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(1000);
    const { useStore } = await import("../store");

    useStore.setState({ user: mockUser as any });
    await useStore.getState().connect();
    expect(ioMock).toHaveBeenCalledTimes(1);
    expect(socketMock.on).toHaveBeenCalled();

    const handler = listeners.get("gameState");
    expect(handler).toBeDefined();
    handler?.({ ...baseState, serverTime: 1500 });

    expect(useStore.getState().gameState?.period).toBe("1st");
    expect(useStore.getState().serverTimeOffsetMs).toBe(500);
    nowSpy.mockRestore();
  });

  it("uses a token-refreshing auth callback so a reconnect doesn't reuse an expired token", async () => {
    const { useStore } = await import("../store");
    useStore.setState({ user: mockUser as any });
    await useStore.getState().connect();

    const options = (ioMock.mock.calls[0] as any[])[1] as { auth: unknown };
    // A static { token } object would be resent verbatim by Socket.IO on every
    // reconnection attempt; a function is re-invoked each time, fetching a fresh
    // (auto-refreshed) ID token instead of the one captured at initial connect.
    expect(typeof options.auth).toBe("function");

    mockUser.getIdToken.mockClear();
    const authCallback = vi.fn();
    (options.auth as (cb: (data: { token: string }) => void) => void)(authCallback);
    await Promise.resolve();
    await Promise.resolve();

    expect(mockUser.getIdToken).toHaveBeenCalled();
    expect(authCallback).toHaveBeenCalledWith({ token: "test-token" });
  });

  it("tracks socket connection state", async () => {
    const { useStore } = await import("../store");

    useStore.setState({ user: mockUser as any });
    await useStore.getState().connect();

    listeners.get("connect")?.(undefined);
    expect(useStore.getState().isConnected).toBe(true);

    listeners.get("disconnect")?.(undefined);
    expect(useStore.getState().isConnected).toBe(false);

    listeners.get("connect_error")?.(new Error("err"));
    expect(useStore.getState().isConnected).toBe(false);
  });

  it("emits updates through the socket", async () => {
    const { useStore } = await import("../store");
    useStore.setState({ socket: socketMock as any, gameState: baseState });

    useStore.getState().updateState({ period: "2nd" });
    expect(socketMock.emit).toHaveBeenCalledWith(
      "applyGamePatch",
      expect.objectContaining({ fields: { period: "2nd" } }),
      expect.any(Function),
    );
    expect(useStore.getState().gameState?.period).toBe("2nd");
  });

  it("supports undo for score/shots/penalty updates", async () => {
    const { useStore } = await import("../store");
    useStore.setState({ socket: socketMock as any, gameState: baseState });

    useStore.getState().updateState({
      homeTeam: { ...baseState.homeTeam, score: baseState.homeTeam.score + 1 },
    });

    expect(useStore.getState().undoStack.at(-1)?.home?.scoreDelta).toBe(-1);
    useStore.getState().undoLastUpdate();

    expect(socketMock.emit).toHaveBeenLastCalledWith(
      "applyGamePatch",
      expect.objectContaining({ home: { scoreDelta: -1 }, undoOf: expect.any(String) }),
      expect.any(Function),
    );
    expect(useStore.getState().gameState?.homeTeam.score).toBe(baseState.homeTeam.score);
    expect(useStore.getState().gameState?.period).toBe(baseState.period);
  });

  it("undo erases the event the action created, not just annotates it", async () => {
    const { useStore } = await import("../store");
    useStore.setState({ socket: socketMock as any, gameState: baseState });

    // Operator scores a goal — client sends the score bump...
    useStore.getState().updateState({
      homeTeam: { ...baseState.homeTeam, score: baseState.homeTeam.score + 1 },
    });

    // ...and the server broadcasts back a state with the new "goal" event appended, tagged
    // with the patch that caused it.
    const sent = socketMock.emit.mock.calls.filter(([event]: any[]) => event === "applyGamePatch").at(-1)!;
    const goalEvent = { id: "evt-1", type: "goal", team: "home", period: "1st", clockTime: "20:00", createdAt: 1, opId: sent[1].opId } as const;
    useStore.setState({
      gameState: { ...useStore.getState().gameState!, eventLog: [goalEvent] },
    });
    expect(useStore.getState().gameState?.eventLog).toHaveLength(1);

    useStore.getState().undoLastUpdate();

    // Undo removes that event rather than appending a compensating "goal_revoked" entry.
    expect(socketMock.emit).toHaveBeenLastCalledWith(
      "applyGamePatch",
      expect.objectContaining({ undoOf: sent[1].opId }),
      expect.any(Function),
    );
    expect(useStore.getState().gameState?.eventLog).toEqual([]);
  });

  it("sends nothing and adds no undo step when nothing changed", async () => {
    const { useStore } = await import("../store");
    useStore.setState({ socket: socketMock as any, gameState: baseState, undoStack: [] });
    socketMock.emit.mockClear();

    useStore.getState().updateState({ homeTeam: { ...baseState.homeTeam }, eventLog: [...baseState.eventLog] });

    expect(socketMock.emit).not.toHaveBeenCalled();
    expect(useStore.getState().undoStack).toEqual([]);
  });

  it("finds a share link however the name is capitalised", async () => {
    window.history.pushState({}, "", "/share/New-Cats/overlay");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve(baseState) }));
    const { useStore } = await import("../store");
    ioMock.mockClear();
    useStore.getState().ensureInitialized();
    expect((ioMock.mock.calls.at(-1) as unknown[])[1]).toMatchObject({ auth: { shareId: "new-cats" } });
    window.history.pushState({}, "", "/");
    vi.unstubAllGlobals();
  });

  it("keeps a share link trying to reconnect for as long as it's open", async () => {
    const { useStore } = await import("../store");
    ioMock.mockClear();
    await useStore.getState().connectViewer("share-1");
    expect((ioMock.mock.calls.at(-1) as unknown[])[1]).toMatchObject({ reconnectionAttempts: Infinity });
  });

  it("sends when start and stop were pressed, in server time", async () => {
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(10_000);
    const { useStore } = await import("../store");
    useStore.setState({ socket: socketMock as any, gameState: baseState, serverTimeOffsetMs: 2_500 });

    useStore.getState().stopClock();
    useStore.getState().startClock();

    expect(socketMock.emit.mock.calls).toEqual([
      ["stopClock", { at: 12_500 }],
      ["startClock", { at: 12_500 }],
    ]);
    nowSpy.mockRestore();
  });

  describe("server time", () => {
    it("keeps the estimate from the quickest delivery, so a slow one doesn't move the clock", async () => {
      const nowSpy = vi.spyOn(Date, "now");
      const { useStore } = await import("../store");
      useStore.setState({ user: mockUser as any });
      await useStore.getState().connect();
      const handler = listeners.get("gameState")!;

      nowSpy.mockReturnValue(1_000);
      handler({ ...baseState, serverTime: 1_500 });
      // Took 400ms longer to arrive.
      nowSpy.mockReturnValue(2_000);
      handler({ ...baseState, serverTime: 2_100 });
      expect(useStore.getState().serverTimeOffsetMs).toBe(500);

      // Arrived faster than the first.
      nowSpy.mockReturnValue(3_000);
      handler({ ...baseState, serverTime: 3_600 });
      expect(useStore.getState().serverTimeOffsetMs).toBe(600);
      nowSpy.mockRestore();
    });

    it("lets an old estimate go after 30 seconds", async () => {
      const nowSpy = vi.spyOn(Date, "now");
      const { useStore } = await import("../store");
      useStore.setState({ user: mockUser as any });
      await useStore.getState().connect();
      const handler = listeners.get("gameState")!;

      nowSpy.mockReturnValue(1_000);
      handler({ ...baseState, serverTime: 2_000 });
      nowSpy.mockReturnValue(32_000);
      handler({ ...baseState, serverTime: 32_200 });

      expect(useStore.getState().serverTimeOffsetMs).toBe(200);
      nowSpy.mockRestore();
    });
  });

  describe("clock syncs", () => {
    const penalty = { id: "p1", playerNumber: "7", timeRemaining: 90_000, duration: 120_000, infraction: "Hooking" };
    const running = {
      ...baseState,
      clock: { timeRemaining: 60_000, isRunning: true, lastUpdate: 1_000 },
      homeTeam: { ...baseState.homeTeam, penalties: [penalty] },
    };
    const sync = {
      clock: { timeRemaining: 59_000, isRunning: true, lastUpdate: 2_000 },
      penalties: { home: [{ id: "p1", timeRemaining: 89_000 }], away: [] },
      serverTime: 2_000,
    };

    it("moves the clock and penalty times on, keeping the rest of the game", async () => {
      const { useStore } = await import("../store");
      useStore.setState({ user: mockUser as any });
      await useStore.getState().connect();
      listeners.get("gameState")?.(running);

      listeners.get("clockSync")?.(sync);

      const { gameState } = useStore.getState();
      expect(gameState?.clock).toEqual(sync.clock);
      expect(gameState?.homeTeam.penalties).toEqual([{ ...penalty, timeRemaining: 89_000 }]);
      expect(gameState?.homeTeam.name).toBe("Home");
    });

    it("keeps an unconfirmed change on top", async () => {
      const { useStore } = await import("../store");
      useStore.setState({ user: mockUser as any });
      await useStore.getState().connect();
      listeners.get("gameState")?.(running);
      useStore.getState().updateState({ homeTeam: { ...useStore.getState().gameState!.homeTeam, score: 1 } });

      listeners.get("clockSync")?.(sync);
      listeners.get("clockSync")?.({ ...sync, serverTime: 3_000 });

      expect(useStore.getState().gameState?.homeTeam.score).toBe(1);
      expect(useStore.getState().gameState?.clock).toEqual(sync.clock);
    });

    it("waits for the full game before using one", async () => {
      const { useStore } = await import("../store");
      useStore.setState({ user: mockUser as any });
      await useStore.getState().connect();

      listeners.get("clockSync")?.(sync);

      expect(useStore.getState().gameState).toBeNull();
    });

    it("reaches a share link's screen", async () => {
      vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
      const { useStore } = await import("../store");
      await useStore.getState().connectViewer("share-1");
      listeners.get("gameState")?.(running);

      listeners.get("clockSync")?.(sync);

      expect(useStore.getState().gameState?.clock).toEqual(sync.clock);
      vi.unstubAllGlobals();
    });
  });

  describe("share link screens on a poor connection", () => {
    beforeEach(() => {
      (socketMock as any).connect = vi.fn();
      (socketMock as any).active = true;
    });

    afterEach(() => {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    });

    const failFirstLoad = (response: unknown) => vi.stubGlobal("fetch", vi.fn().mockImplementation(response as any));

    it("keeps connecting when the first load fails with a server error", async () => {
      failFirstLoad(() => Promise.resolve({ ok: false, status: 502, json: () => Promise.resolve({}) }));
      const { useStore } = await import("../store");

      await useStore.getState().connectViewer("share-1");

      expect(socketMock.disconnect).not.toHaveBeenCalled();
      expect(useStore.getState().authError).toBeNull();
      expect(useStore.getState().authLoading).toBe(true);
    });

    it("keeps connecting when the first load can't reach the server", async () => {
      failFirstLoad(() => Promise.reject(new TypeError("Failed to fetch")));
      const { useStore } = await import("../store");

      await useStore.getState().connectViewer("share-1");

      expect(socketMock.disconnect).not.toHaveBeenCalled();
      expect(useStore.getState().authError).toBeNull();
    });

    it("shows no error for a dropped connection that Socket.IO is retrying", async () => {
      failFirstLoad(() => Promise.reject(new TypeError("Failed to fetch")));
      const { useStore } = await import("../store");
      await useStore.getState().connectViewer("share-1");

      listeners.get("connect_error")?.(new Error("xhr poll error"));

      expect(useStore.getState().authError).toBeNull();
      expect(useStore.getState().authLoading).toBe(true);
    });

    it("shows the link is invalid when the server says so", async () => {
      (socketMock as any).active = false;
      failFirstLoad(() => Promise.reject(new TypeError("Failed to fetch")));
      const { useStore } = await import("../store");
      const { INVALID_SHARE_LINK_ERROR } = await import("../lib/shareNames");
      await useStore.getState().connectViewer("share-1");

      listeners.get("connect_error")?.(new Error(INVALID_SHARE_LINK_ERROR));

      expect(useStore.getState().authError).toBeTruthy();
      expect(socketMock.disconnect).toHaveBeenCalled();
    });

    it("tries again after the server turns it down for another reason", async () => {
      (socketMock as any).active = false;
      failFirstLoad(() => Promise.reject(new TypeError("Failed to fetch")));
      const { useStore } = await import("../store");
      await useStore.getState().connectViewer("share-1");
      vi.useFakeTimers();

      listeners.get("connect_error")?.(new Error("Authentication error: Could not check share link"));
      vi.advanceTimersByTime(2000);

      expect(useStore.getState().authError).toBeNull();
      expect((socketMock as any).connect).toHaveBeenCalledTimes(1);
    });

    it("doesn't replace a newer state from the socket with the first load", async () => {
      let resolveLoad: (value: unknown) => void = () => {};
      failFirstLoad(() => new Promise((resolve) => (resolveLoad = resolve)));
      const { useStore } = await import("../store");
      const connecting = useStore.getState().connectViewer("share-1");

      listeners.get("gameState")?.({ ...baseState, period: "2nd" });
      resolveLoad({ ok: true, status: 200, json: () => Promise.resolve({ ...baseState, period: "1st" }) });
      await connecting;

      expect(useStore.getState().gameState?.period).toBe("2nd");
    });
  });

  describe("the owner's connection", () => {
    beforeEach(() => {
      (socketMock as any).connect = vi.fn();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("shows no error while Socket.IO retries a dropped connection", async () => {
      (socketMock as any).active = true;
      const { useStore } = await import("../store");
      useStore.setState({ user: mockUser as any });
      await useStore.getState().connect();

      listeners.get("connect_error")?.(new Error("xhr poll error"));

      expect(useStore.getState().authError).toBeNull();
      expect(useStore.getState().isConnected).toBe(false);
    });

    it("tries again with a fresh token after the server turns it down", async () => {
      (socketMock as any).active = false;
      const { useStore } = await import("../store");
      useStore.setState({ user: mockUser as any });
      await useStore.getState().connect();
      vi.useFakeTimers();

      listeners.get("connect_error")?.(new Error("Authentication error: Invalid token"));
      expect(useStore.getState().authError).toContain("Invalid token");
      vi.advanceTimersByTime(2000);

      expect((socketMock as any).connect).toHaveBeenCalledTimes(1);
      listeners.get("connect")?.(undefined);
      expect(useStore.getState().authError).toBeNull();
    });
  });

  describe("changes still in transit", () => {
    const connected = async () => {
      const { useStore } = await import("../store");
      useStore.setState({ user: mockUser as any });
      await useStore.getState().connect();
      useStore.setState({ gameState: baseState, pendingPatches: [], undoStack: [] });
      socketMock.emit.mockClear();
      return useStore;
    };
    const lastAck = () => socketMock.emit.mock.calls.at(-1)!.at(-1) as () => void;
    const tick = (overrides: Partial<GameState> = {}) => listeners.get("gameState")?.({ ...baseState, ...overrides });

    it("keeps an unconfirmed change on screen through clock ticks", async () => {
      const useStore = await connected();
      useStore.getState().updateState({ lowerThird: { active: false, title: "Typed", subtitle: "" } });

      tick();

      expect(useStore.getState().gameState?.lowerThird?.title).toBe("Typed");
    });

    it("trusts the server again once the change is confirmed", async () => {
      const useStore = await connected();
      useStore.getState().updateState({ homeTeam: { ...baseState.homeTeam, score: baseState.homeTeam.score + 1 } });
      lastAck()();
      expect(useStore.getState().pendingPatches).toEqual([]);

      const serverScore = baseState.homeTeam.score + 1;
      tick({ homeTeam: { ...baseState.homeTeam, score: serverScore } });

      expect(useStore.getState().gameState?.homeTeam.score).toBe(serverScore);
    });

    it("counts two quick goals even if a stale tick arrives between them", async () => {
      const useStore = await connected();
      useStore.getState().updateState({ homeTeam: { ...baseState.homeTeam, score: baseState.homeTeam.score + 1 } });
      tick();
      const current = useStore.getState().gameState!;
      useStore.getState().updateState({ homeTeam: { ...current.homeTeam, score: current.homeTeam.score + 1 } });

      const patches = socketMock.emit.mock.calls.map((call: any[]) => call[1].home.scoreDelta);
      expect(patches).toEqual([1, 1]);
      expect(useStore.getState().gameState?.homeTeam.score).toBe(baseState.homeTeam.score + 2);
    });

    it("stops holding on to a change that's never confirmed", async () => {
      const useStore = await connected();
      useStore.getState().updateState({ lowerThird: { active: false, title: "Lost", subtitle: "" } });
      const realNow = Date.now();
      const clock = vi.spyOn(Date, "now").mockReturnValue(realNow + 16_000);

      tick();
      clock.mockRestore();

      expect(useStore.getState().gameState?.lowerThird?.title).not.toBe("Lost");
      expect(useStore.getState().pendingPatches).toEqual([]);
    });

    it("forgets unconfirmed changes when the connection drops", async () => {
      const useStore = await connected();
      useStore.getState().updateState({ homeTeam: { ...baseState.homeTeam, score: baseState.homeTeam.score + 1 } });

      listeners.get("disconnect")?.(undefined);
      tick();

      expect(useStore.getState().gameState?.homeTeam.score).toBe(baseState.homeTeam.score);
    });
  });

  it("supports undoing multiple actions in sequence, most recent first", async () => {
    const { useStore } = await import("../store");
    useStore.setState({ socket: socketMock as any, gameState: baseState });

    useStore.getState().updateState({
      homeTeam: { ...baseState.homeTeam, score: 1 },
    });
    useStore.getState().updateState({
      homeTeam: { ...baseState.homeTeam, score: 2 },
    });
    useStore.getState().updateState({
      awayTeam: { ...baseState.awayTeam, score: 1 },
    });

    expect(useStore.getState().undoStack).toHaveLength(3);

    useStore.getState().undoLastUpdate();
    expect(useStore.getState().gameState?.awayTeam.score).toBe(baseState.awayTeam.score);
    expect(useStore.getState().gameState?.homeTeam.score).toBe(2);
    expect(useStore.getState().undoStack).toHaveLength(2);

    useStore.getState().undoLastUpdate();
    expect(useStore.getState().gameState?.homeTeam.score).toBe(1);
    expect(useStore.getState().undoStack).toHaveLength(1);

    useStore.getState().undoLastUpdate();
    expect(useStore.getState().gameState?.homeTeam.score).toBe(baseState.homeTeam.score);
    expect(useStore.getState().undoStack).toHaveLength(0);
  });

  it("hydrates from cached state before socket updates arrive", async () => {
    localStorage.setItem("scoreboard:gameStateCache:v1", JSON.stringify({ ...baseState, period: "cached" }));
    localStorage.setItem("scoreboard:activeGameIdCache:v1", "cached-game");
    const fetchMock = vi.fn().mockResolvedValue({ json: () => Promise.resolve([]) });
    vi.stubGlobal("fetch", fetchMock);
    const { useStore } = await import("../store");

    useStore.setState({ user: mockUser as any });
    useStore.getState().ensureInitialized();

    expect(useStore.getState().gameState?.period).toBe("cached");
  });

  it("posts shortcut updates to the server", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", fetchMock);
    const { useStore } = await import("../store");

    useStore.setState({ user: mockUser as any });
    const shortcut: KeyboardShortcut = { key: "A", action: "toggleClock", description: "Toggle clock" };
    await useStore.getState().updateShortcut(0, shortcut);
    expect(fetchMock).toHaveBeenCalled();
  });

  describe("undoing clock changes", () => {
    const stoppedAt = (timeRemaining: number) => ({
      ...baseState,
      clock: { ...baseState.clock, timeRemaining, isRunning: false, lastUpdate: Date.now() },
    });

    it("puts back the time a clock reset took away", async () => {
      const { useStore } = await import("../store");
      useStore.setState({ socket: socketMock as any, gameState: stoppedAt(7 * 60 * 1000), undoStack: [] });

      useStore.getState().setClock(20 * 60 * 1000);
      expect(useStore.getState().undoStack).toHaveLength(1);

      // The server confirms the reset before Undo is pressed.
      useStore.setState({ gameState: stoppedAt(20 * 60 * 1000) });
      socketMock.emit.mockClear();
      useStore.getState().undoLastUpdate();

      expect(socketMock.emit).toHaveBeenCalledWith("setClock", 7 * 60 * 1000);
      expect(socketMock.emit).not.toHaveBeenCalledWith("applyGamePatch", expect.anything(), expect.anything());
      expect(useStore.getState().undoStack).toHaveLength(0);
    });

    it("keeps the time that has run since the change when the clock is running", async () => {
      const { useStore } = await import("../store");
      const running = (timeRemaining: number, lastUpdate: number) => ({
        ...baseState,
        clock: { ...baseState.clock, timeRemaining, isRunning: true, lastUpdate },
      });
      useStore.setState({ socket: socketMock as any, gameState: running(7 * 60 * 1000, Date.now()), undoStack: [], serverTimeOffsetMs: 0 });

      useStore.getState().setClock(20 * 60 * 1000);
      // 30 seconds later the clock shows 19:30.
      useStore.setState({ gameState: running(20 * 60 * 1000, Date.now() - 30_000) });
      socketMock.emit.mockClear();
      useStore.getState().undoLastUpdate();

      const [event, timeMs] = socketMock.emit.mock.calls[0];
      expect(event).toBe("setClock");
      expect(timeMs).toBeGreaterThan(6.5 * 60 * 1000 - 100);
      expect(timeMs).toBeLessThanOrEqual(6.5 * 60 * 1000);
    });

    it("undoes a second added or taken off", async () => {
      const { useStore } = await import("../store");
      useStore.setState({ socket: socketMock as any, gameState: stoppedAt(60_000), undoStack: [] });

      useStore.getState().clockIncrease();
      useStore.setState({ gameState: stoppedAt(61_000) });
      socketMock.emit.mockClear();
      useStore.getState().undoLastUpdate();
      expect(socketMock.emit).toHaveBeenCalledWith("setClock", 60_000);
    });

    it("takes back a move to the next period and its clock in one Undo", async () => {
      const { useStore } = await import("../store");
      const { transitionToPeriod } = await import("../utils/period");
      useStore.setState({ socket: socketMock as any, gameState: { ...stoppedAt(0), period: "1st" }, undoStack: [] });

      const state = useStore.getState();
      transitionToPeriod(state.gameState!, "1st", "2nd", state.updateState, state.setClock);
      expect(useStore.getState().undoStack).toHaveLength(1);

      useStore.setState({ gameState: { ...useStore.getState().gameState!, clock: stoppedAt(20 * 60 * 1000).clock } });
      socketMock.emit.mockClear();
      useStore.getState().undoLastUpdate();

      expect(useStore.getState().gameState?.period).toBe("1st");
      expect(socketMock.emit).toHaveBeenCalledWith("setClock", 0);
    });
  });

  it("rolls back an optimistic shortcut update if the server save fails", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 500, statusText: "Server Error" });
    vi.stubGlobal("fetch", fetchMock);
    const { useStore } = await import("../store");

    useStore.setState({ user: mockUser as any });
    const previousShortcuts = useStore.getState().keyboardShortcuts;
    const shortcut: KeyboardShortcut = { key: "Z", action: "toggleClock", description: "Toggle clock" };
    await useStore.getState().updateShortcut(0, shortcut);
    expect(useStore.getState().keyboardShortcuts).toEqual(previousShortcuts);
    expect(useStore.getState().notice).toMatch(/Couldn't save the keyboard shortcut/);
  });

  it("rolls back a Stream Deck button and says so when the save fails", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    const { useStore } = await import("../store");

    useStore.setState({ user: mockUser as any });
    const previousConfig = useStore.getState().streamDeckConfig;
    await useStore.getState().updateStreamDeckButton(0, { ...previousConfig.buttons[0], label: "Changed" });

    expect(useStore.getState().streamDeckConfig).toEqual(previousConfig);
    expect(useStore.getState().notice).toMatch(/Couldn't save the Stream Deck button/);
  });

  it("tells the operator when a saved game can't be deleted", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 500, statusText: "Server Error", text: () => Promise.resolve("") }));
    const { useStore } = await import("../store");

    useStore.setState({ user: mockUser as any });
    await useStore.getState().deleteGame("game-1");

    expect(useStore.getState().notice).toBe("Couldn't delete the game. Try again.");
  });

  it("records whether the saved games list loaded", async () => {
    const { useStore } = await import("../store");
    useStore.setState({ user: mockUser as any });
    expect(useStore.getState().savedGamesStatus).toBe("loading");

    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    await useStore.getState().loadSavedGames();
    expect(useStore.getState().savedGamesStatus).toBe("failed");

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve([]) }));
    await useStore.getState().loadSavedGames();
    expect(useStore.getState().savedGamesStatus).toBe("loaded");
  });

  it("resolves openGame false with a notice when the server refuses", async () => {
    const { useStore } = await import("../store");
    useStore.setState({ socket: socketMock as any });
    socketMock.emit.mockImplementation((event: string, ...args: any[]) => {
      if (event === "openGame") args[args.length - 1]?.({ ok: false, error: "Game not found" });
    });

    await expect(useStore.getState().openGame("missing")).resolves.toBe(false);
    expect(useStore.getState().notice).toMatch(/Couldn't open the game/);
  });

  it("loads shortcuts and fills missing defaults", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      json: () =>
        Promise.resolve([{ key: " ", action: "toggleClock", description: "Toggle clock" } satisfies KeyboardShortcut]),
    });
    vi.stubGlobal("fetch", fetchMock);
    const { useStore } = await import("../store");

    useStore.setState({ user: mockUser as any });
    await useStore.getState().loadShortcuts();
    const shortcuts = useStore.getState().keyboardShortcuts;
    expect(shortcuts.length).toBeGreaterThan(1);
    expect(shortcuts.some((shortcut) => shortcut.action === "clockIncrease")).toBe(true);
  });

  it("connects as viewer and handles errors", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ ...baseState, serverTime: 2000 }),
    });
    vi.stubGlobal("fetch", fetchMock);
    const { useStore } = await import("../store");

    await useStore.getState().connectViewer("test-share");
    expect(useStore.getState().isViewer).toBe(true);
    expect(useStore.getState().shareId).toBe("test-share");

    const handler = listeners.get("gameState");
    handler?.({ ...baseState, serverTime: 3000 });
    expect(useStore.getState().gameState).toBeDefined();

    // Test error case
    fetchMock.mockResolvedValue({
      ok: false,
      status: 404,
      json: () => Promise.resolve({ error: "Share not found" }),
    });
    await useStore.getState().connectViewer("bad-share");
    expect(useStore.getState().authError).toBe("Share not found");
  });

  it("handles clock operations", async () => {
    const { useStore } = await import("../store");
    useStore.setState({ socket: socketMock as any, gameState: baseState });

    const state = useStore.getState();
    state.startClock();
    expect(socketMock.emit).toHaveBeenCalledWith("startClock", { at: expect.any(Number) });

    state.stopClock();
    expect(socketMock.emit).toHaveBeenCalledWith("stopClock", { at: expect.any(Number) });

    state.setClock(5000);
    expect(socketMock.emit).toHaveBeenCalledWith("setClock", 5000);

    state.clockIncrease();
    expect(socketMock.emit).toHaveBeenCalledWith("clockIncrease");

    state.clockDecrease();
    expect(socketMock.emit).toHaveBeenCalledWith("clockDecrease");
  });

  it("updates streamdeck buttons", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", fetchMock);
    const { useStore } = await import("../store");
    useStore.setState({ user: mockUser as any });

    const button = { id: "btn-0", label: "NEW", action: "homeScoreUp" as ShortcutAction, backgroundColor: "#000", textColor: "#fff" };
    await useStore.getState().updateStreamDeckButton(0, button);
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("/api/streamdeck"), expect.objectContaining({ method: "POST" }));
  });

  it("rolls back an optimistic streamdeck button update if the server save fails", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 500, statusText: "Server Error" });
    vi.stubGlobal("fetch", fetchMock);
    const { useStore } = await import("../store");
    useStore.setState({ user: mockUser as any });

    const previousConfig = useStore.getState().streamDeckConfig;
    const button = { id: "btn-0", label: "NEW", action: "homeScoreUp" as ShortcutAction, backgroundColor: "#000", textColor: "#fff" };
    await useStore.getState().updateStreamDeckButton(0, button);
    expect(useStore.getState().streamDeckConfig).toEqual(previousConfig);
  });

  it("resets shortcuts", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", fetchMock);
    const { useStore } = await import("../store");
    useStore.setState({ user: mockUser as any });

    await useStore.getState().resetShortcuts();
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("/api/shortcuts"), expect.objectContaining({ method: "POST" }));
  });

  it("rolls back an optimistic shortcuts reset if the server save fails", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 500, statusText: "Server Error" });
    vi.stubGlobal("fetch", fetchMock);
    const { useStore } = await import("../store");
    const customShortcuts: KeyboardShortcut[] = [{ key: "Q", action: "toggleClock", description: "Toggle clock" }];
    useStore.setState({ user: mockUser as any, keyboardShortcuts: customShortcuts });

    await useStore.getState().resetShortcuts();
    expect(useStore.getState().keyboardShortcuts).toEqual(customShortcuts);
  });

  it("performs full cleanup on logout, including the undo stack", async () => {
    const { useStore } = await import("../store");
    useStore.setState({ socket: socketMock as any, user: mockUser as any, undoStack: [{ opId: "old", home: { scoreDelta: 1 } }] });

    await useStore.getState().logout();
    expect(socketMock.disconnect).toHaveBeenCalled();
    expect(useStore.getState().user).toBeNull();
    expect(useStore.getState().gameState).toBeNull();
    // A leftover undo entry from the previous operator's session must not be able to
    // splice their data into whichever account signs in next on the same machine.
    expect(useStore.getState().undoStack).toEqual([]);
  });

  it("clears the undo stack when opening a saved game", async () => {
    const savedGameState = { ...baseState, homeTeam: { ...baseState.homeTeam, score: 9 } };
    const { useStore } = await import("../store");
    useStore.setState({ user: mockUser as any });
    await useStore.getState().connect();
    useStore.setState({
      gameState: baseState,
      // Stale undo entry from the previously open/edited game.
      undoStack: [{ opId: "old", home: { scoreDelta: 1 } }],
    });

    // Simulate the server: it broadcasts the opened game's state, then acks.
    socketMock.emit.mockImplementation((event: string, ...args: any[]) => {
      if (event === "openGame") {
        listeners.get("gameState")?.(savedGameState);
        const callback = args[args.length - 1];
        callback?.({ ok: true });
      }
    });

    await useStore.getState().openGame("game-1");

    // The stale entry must not survive — undoing right after opening a game must not
    // splice an unrelated game's team/event data back into the just-opened game.
    expect(useStore.getState().undoStack).toEqual([]);
    expect(useStore.getState().gameState?.homeTeam.score).toBe(9);
  });

  describe("reloading onto a cached game", () => {
    const STATE_KEY = "scoreboard:gameStateCache:v1";
    const GAME_KEY = "scoreboard:activeGameIdCache:v1";
    const cachedScore = 5;

    const reload = async ({ gameId }: { gameId?: string }) => {
      localStorage.setItem(
        STATE_KEY,
        JSON.stringify({ ...baseState, homeTeam: { ...baseState.homeTeam, score: cachedScore } }),
      );
      if (gameId) localStorage.setItem(GAME_KEY, gameId);
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ json: () => Promise.resolve([]) }));
      const { useStore } = await import("../store");
      useStore.setState({ user: mockUser as any });
      useStore.getState().ensureInitialized();
      socketMock.emit.mockClear();
      return useStore;
    };

    const scoreGoal = (useStore: Awaited<ReturnType<typeof reload>>) =>
      useStore.getState().updateState({
        homeTeam: { ...useStore.getState().gameState!.homeTeam, score: useStore.getState().gameState!.homeTeam.score + 1 },
      });

    it("shows the cached game and stamps a change and a clock event with its ID", async () => {
      const useStore = await reload({ gameId: "game-a" });
      expect(useStore.getState().gameState?.homeTeam.score).toBe(cachedScore);
      expect(useStore.getState().activeGameId).toBe("game-a");

      scoreGoal(useStore);
      useStore.getState().setClock(5000);

      expect(socketMock.emit.mock.calls[0][0]).toBe("applyGamePatch");
      expect(socketMock.emit.mock.calls[0][1].gameId).toBe("game-a");
      expect(socketMock.emit.mock.calls[1]).toEqual(["setClock", 5000, { gameId: "game-a" }]);
    });

    it("ignores a cached state that has no game ID and waits for the server", async () => {
      const useStore = await reload({});
      expect(useStore.getState().gameState).toBeNull();
      expect(useStore.getState().activeGameId).toBeUndefined();

      useStore.getState().updateState({ period: "2nd" });
      expect(socketMock.emit).not.toHaveBeenCalledWith("applyGamePatch", expect.anything(), expect.anything());
    });

    it("drops changes made on the cached game when the server is on another one", async () => {
      const useStore = await reload({ gameId: "game-a" });
      scoreGoal(useStore);
      expect(useStore.getState().pendingPatches).toHaveLength(1);
      expect(useStore.getState().undoStack).toHaveLength(1);

      listeners.get("activeGame")?.("game-b");

      expect(useStore.getState().activeGameId).toBe("game-b");
      expect(useStore.getState().pendingPatches).toEqual([]);
      expect(useStore.getState().undoStack).toEqual([]);
    });

    it("keeps changes made on the cached game when the server is still on it", async () => {
      const useStore = await reload({ gameId: "game-a" });
      scoreGoal(useStore);
      listeners.get("activeGame")?.("game-a");
      expect(useStore.getState().pendingPatches).toHaveLength(1);
      expect(useStore.getState().undoStack).toHaveLength(1);
    });

    it("saves the owner's active game, and removes it when there is none", async () => {
      const { useStore } = await import("../store");
      useStore.setState({ user: mockUser as any });
      await useStore.getState().connect();

      listeners.get("activeGame")?.("game-a");
      expect(localStorage.getItem(GAME_KEY)).toBe("game-a");
      listeners.get("activeGame")?.("game-b");
      expect(localStorage.getItem(GAME_KEY)).toBe("game-b");
      listeners.get("activeGame")?.(null);
      expect(localStorage.getItem(GAME_KEY)).toBeNull();
    });

    it("leaves the saved game ID alone on logout, and a new sign-in replaces it", async () => {
      const useStore = await reload({ gameId: "game-a" });
      await useStore.getState().logout();
      expect(useStore.getState().activeGameId).toBeUndefined();
      expect(localStorage.getItem(GAME_KEY)).toBe("game-a");

      useStore.setState({ user: { ...mockUser, uid: "another-user" } as any });
      useStore.getState().ensureInitialized();
      expect(useStore.getState().activeGameId).toBe("game-a");

      listeners.get("activeGame")?.(null);
      expect(useStore.getState().activeGameId).toBeNull();
      expect(localStorage.getItem(GAME_KEY)).toBeNull();
    });
  });

  describe("changes scoped to a game", () => {
    const connectOwner = async () => {
      const { useStore } = await import("../store");
      useStore.setState({ user: mockUser as any });
      await useStore.getState().connect();
      listeners.get("gameState")?.(baseState);
      socketMock.emit.mockClear();
      return useStore;
    };

    const lastPatch = () => socketMock.emit.mock.calls.filter(([event]) => event === "applyGamePatch").at(-1)![1];
    const score = (useStore: Awaited<ReturnType<typeof connectOwner>>) => ({
      homeTeam: { ...useStore.getState().gameState!.homeTeam, score: useStore.getState().gameState!.homeTeam.score + 1 },
    });

    it("stamps patches with the active game", async () => {
      const useStore = await connectOwner();
      listeners.get("activeGame")?.("game-1");
      useStore.getState().updateState(score(useStore));
      expect(lastPatch().gameId).toBe("game-1");
      expect(useStore.getState().pendingPatches[0].patch.gameId).toBe("game-1");
    });

    it("leaves the game ID out when no game is known", async () => {
      const useStore = await connectOwner();
      useStore.getState().updateState(score(useStore));
      expect(lastPatch()).not.toHaveProperty("gameId");

      listeners.get("activeGame")?.(null);
      useStore.getState().updateState(score(useStore));
      expect(lastPatch()).not.toHaveProperty("gameId");
    });

    it("keeps the game ID out of the local game state", async () => {
      const useStore = await connectOwner();
      listeners.get("activeGame")?.("game-1");
      useStore.getState().updateState(score(useStore));
      listeners.get("gameState")?.(baseState);
      expect(useStore.getState().gameState).not.toHaveProperty("gameId");
      expect(useStore.getState().gameState!.homeTeam.score).toBe(1);
    });

    it("stamps an undo with the game it runs in", async () => {
      const useStore = await connectOwner();
      listeners.get("activeGame")?.("game-1");
      useStore.getState().updateState(score(useStore));
      expect(useStore.getState().undoStack[0]).not.toHaveProperty("gameId");
      useStore.getState().undoLastUpdate();
      expect(lastPatch().gameId).toBe("game-1");
    });

    it("stamps a deleted event with the active game", async () => {
      const useStore = await connectOwner();
      listeners.get("activeGame")?.("game-1");
      listeners.get("gameState")?.({
        ...baseState,
        eventLog: [{ id: "e1", type: "shot_on_goal", team: "home" }],
      });
      useStore.getState().deleteEvent("e1");
      expect(lastPatch().gameId).toBe("game-1");
    });

    it("passes the active game after the clock arguments", async () => {
      const useStore = await connectOwner();
      listeners.get("activeGame")?.("game-1");
      const { startClock, stopClock, setClock, clockIncrease, clockDecrease } = useStore.getState();
      startClock();
      stopClock();
      setClock(5000);
      clockIncrease();
      clockDecrease();
      const scope = { gameId: "game-1" };
      const pressed = { ...scope, at: expect.any(Number) };
      expect(socketMock.emit.mock.calls).toEqual([
        ["startClock", pressed],
        ["stopClock", pressed],
        ["setClock", 5000, scope],
        ["clockIncrease", scope],
        ["clockDecrease", scope],
      ]);
    });

    it("emits the clock events as before when no game is known", async () => {
      const useStore = await connectOwner();
      for (const activeGame of [undefined, null]) {
        if (activeGame === null) listeners.get("activeGame")?.(null);
        socketMock.emit.mockClear();
        const { startClock, stopClock, setClock, clockIncrease, clockDecrease } = useStore.getState();
        startClock();
        stopClock();
        setClock(5000);
        clockIncrease();
        clockDecrease();
        const pressed = { at: expect.any(Number) };
        expect(socketMock.emit.mock.calls).toEqual([
          ["startClock", pressed],
          ["stopClock", pressed],
          ["setClock", 5000],
          ["clockIncrease"],
          ["clockDecrease"],
        ]);
      }
    });

    describe("undo and pending patches on the owner's connection", () => {
      const held = () => ({ undoStack: [{ opId: "u" }] as any, pendingPatches: [{ patch: { opId: "p" }, sentAt: Date.now() }] as any });

      it("clears them when another device changes the game", async () => {
        const useStore = await connectOwner();
        listeners.get("activeGame")?.("game-1");
        useStore.setState(held());
        listeners.get("activeGame")?.("game-2");
        expect(useStore.getState().activeGameId).toBe("game-2");
        expect(useStore.getState().undoStack).toEqual([]);
        expect(useStore.getState().pendingPatches).toEqual([]);
      });

      it("keeps them when the game is unchanged", async () => {
        const useStore = await connectOwner();
        listeners.get("activeGame")?.("game-1");
        useStore.setState(held());
        listeners.get("activeGame")?.("game-1");
        expect(useStore.getState().undoStack).toHaveLength(1);
        expect(useStore.getState().pendingPatches).toHaveLength(1);
      });

      it("keeps them when the first active game arrives", async () => {
        const useStore = await connectOwner();
        useStore.setState(held());
        listeners.get("activeGame")?.("game-1");
        expect(useStore.getState().activeGameId).toBe("game-1");
        expect(useStore.getState().undoStack).toHaveLength(1);
        expect(useStore.getState().pendingPatches).toHaveLength(1);
      });
    });
  });

  describe("second operator", () => {
    const operatorId = "3f2b8c1e-9a47-4d21-8f6e-0c1d2e3f4a5b";
    const tokenKey = `scoreboard:operatorToken:${operatorId}`;

    beforeEach(() => {
      sessionStorage.clear();
      window.history.pushState({}, "", `/operate/${operatorId}`);
      (socketMock as any).connect = vi.fn();
      (socketMock as any).active = false;
    });

    afterEach(() => {
      window.history.pushState({}, "", "/");
      vi.useRealTimers();
      vi.unstubAllGlobals();
    });

    const respondWith = (status: number, body: unknown) => {
      const fetchMock = vi.fn().mockResolvedValue({ ok: status < 400, status, json: () => Promise.resolve(body) });
      vi.stubGlobal("fetch", fetchMock);
      return fetchMock;
    };

    it("asks for the PIN when there is no stored token", async () => {
      const { useStore } = await import("../store");
      ioMock.mockClear();
      useStore.getState().ensureInitialized();
      expect(useStore.getState().isOperator).toBe(true);
      expect(useStore.getState().operatorId).toBe(operatorId);
      expect(useStore.getState().operatorAuth).toEqual({ status: "needs-pin" });
      expect(ioMock).not.toHaveBeenCalled();
    });

    it("reconnects with a stored token, for this link only", async () => {
      sessionStorage.setItem(tokenKey, "stored-token");
      const { useStore } = await import("../store");
      ioMock.mockClear();
      useStore.getState().ensureInitialized();
      expect((ioMock.mock.calls.at(-1) as unknown[])[1]).toMatchObject({
        auth: { operatorId, operatorToken: "stored-token" },
        reconnectionAttempts: Infinity,
      });
    });

    it("uses the PIN flow even when the owner is signed in on this browser", async () => {
      const fetchMock = respondWith(200, {});
      const { useStore } = await import("../store");
      ioMock.mockClear();
      useStore.setState({ user: mockUser as any });
      useStore.getState().ensureInitialized();
      expect(useStore.getState().operatorAuth).toEqual({ status: "needs-pin" });
      expect(ioMock).not.toHaveBeenCalled();
      expect(mockUser.getIdToken).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("stores the token and connects after a correct PIN", async () => {
      const fetchMock = respondWith(200, { token: "new-token" });
      const { useStore } = await import("../store");
      useStore.getState().ensureInitialized();
      ioMock.mockClear();

      await useStore.getState().submitOperatorPin("123456");

      expect(fetchMock.mock.calls[0][0]).toContain(`/api/operator/${operatorId}/session`);
      expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ pin: "123456" });
      expect(sessionStorage.getItem(tokenKey)).toBe("new-token");
      expect(useStore.getState().operatorAuth).toEqual({ status: "connecting" });
      expect(ioMock).toHaveBeenCalledTimes(1);

      listeners.get("connect")?.(undefined);
      expect(useStore.getState().operatorAuth).toEqual({ status: "connected" });
      expect(useStore.getState().isConnected).toBe(true);
    });

    it("reports each PIN failure", async () => {
      const { useStore } = await import("../store");
      useStore.getState().ensureInitialized();

      respondWith(401, { attemptsLeft: 3 });
      await useStore.getState().submitOperatorPin("000000");
      expect(useStore.getState().operatorAuth).toEqual({ status: "wrong-pin", attemptsLeft: 3 });

      respondWith(429, { retryAfterSeconds: 600 });
      await useStore.getState().submitOperatorPin("000000");
      expect(useStore.getState().operatorAuth).toEqual({ status: "locked", retryAfterSeconds: 600 });

      respondWith(404, {});
      await useStore.getState().submitOperatorPin("000000");
      expect(useStore.getState().operatorAuth).toEqual({ status: "not-found" });

      respondWith(500, {});
      await useStore.getState().submitOperatorPin("000000");
      expect(useStore.getState().operatorAuth).toEqual({ status: "error" });

      vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
      await useStore.getState().submitOperatorPin("000000");
      expect(useStore.getState().operatorAuth).toEqual({ status: "error" });

      expect(sessionStorage.getItem(tokenKey)).toBeNull();
    });

    it("ends the session when the token is rejected", async () => {
      sessionStorage.setItem(tokenKey, "stale");
      const { useStore } = await import("../store");
      useStore.getState().ensureInitialized();
      listeners.get("gameState")?.({ ...baseState, serverTime: 1 });

      listeners.get("connect_error")?.(new Error("Authentication error: Operator session ended"));

      expect(sessionStorage.getItem(tokenKey)).toBeNull();
      expect(useStore.getState().operatorAuth).toEqual({ status: "needs-pin", sessionEnded: true });
      expect(useStore.getState().gameState).toBeNull();
      expect(useStore.getState().socket).toBeNull();
      expect(socketMock.disconnect).toHaveBeenCalled();
    });

    it("ends the session when the server disconnects the socket", async () => {
      sessionStorage.setItem(tokenKey, "good");
      const { useStore } = await import("../store");
      useStore.getState().ensureInitialized();
      listeners.get("connect")?.(undefined);

      listeners.get("disconnect")?.("io server disconnect");

      expect(sessionStorage.getItem(tokenKey)).toBeNull();
      expect(useStore.getState().operatorAuth).toEqual({ status: "needs-pin", sessionEnded: true });
    });

    it("keeps the token through a dropped connection", async () => {
      sessionStorage.setItem(tokenKey, "good");
      const { useStore } = await import("../store");
      useStore.getState().ensureInitialized();
      listeners.get("connect")?.(undefined);

      listeners.get("disconnect")?.("transport close");

      expect(sessionStorage.getItem(tokenKey)).toBe("good");
      expect(useStore.getState().operatorAuth).toEqual({ status: "connected" });
      expect(useStore.getState().isConnected).toBe(false);
    });

    it("retries after a server fault during the handshake, keeping the token", async () => {
      sessionStorage.setItem(tokenKey, "good");
      const { useStore } = await import("../store");
      vi.useFakeTimers();
      useStore.getState().ensureInitialized();

      listeners.get("connect_error")?.(new Error("Authentication error: Could not check operator session"));

      expect(sessionStorage.getItem(tokenKey)).toBe("good");
      expect((socketMock as any).connect).not.toHaveBeenCalled();
      vi.advanceTimersByTime(2000);
      expect((socketMock as any).connect).toHaveBeenCalledTimes(1);
    });

    it("leaves retries to Socket.IO when it is already reconnecting", async () => {
      (socketMock as any).active = true;
      sessionStorage.setItem(tokenKey, "good");
      const { useStore } = await import("../store");
      vi.useFakeTimers();
      useStore.getState().ensureInitialized();

      listeners.get("connect_error")?.(new Error("xhr poll error"));
      vi.advanceTimersByTime(2000);

      expect((socketMock as any).connect).not.toHaveBeenCalled();
    });

    it("doesn't touch the owner's local game cache", async () => {
      localStorage.setItem("scoreboard:gameStateCache:v1", '{"period":"owner"}');
      sessionStorage.setItem(tokenKey, "good");
      const { useStore } = await import("../store");
      useStore.getState().ensureInitialized();

      listeners.get("gameState")?.({ ...baseState, serverTime: 1 });
      useStore.getState().updateState({ period: "2nd" });

      expect(useStore.getState().gameState?.period).toBe("2nd");
      expect(localStorage.getItem("scoreboard:gameStateCache:v1")).toBe('{"period":"owner"}');
    });

    it("keeps a change on top of older server state until it is confirmed", async () => {
      sessionStorage.setItem(tokenKey, "good");
      const { useStore } = await import("../store");
      useStore.getState().ensureInitialized();
      listeners.get("gameState")?.({ ...baseState, serverTime: 1 });

      useStore.getState().updateState({ period: "2nd" });
      listeners.get("gameState")?.({ ...baseState, serverTime: 2 });

      expect(useStore.getState().gameState?.period).toBe("2nd");
    });

    it("applies the owner's Deck and shortcut config, adding missing default shortcuts", async () => {
      sessionStorage.setItem(tokenKey, "good");
      const { useStore } = await import("../store");
      useStore.getState().ensureInitialized();
      const defaults = useStore.getState().keyboardShortcuts;
      const streamDeck = { buttons: [{ id: "1", label: "Owner" }] };
      const custom = { ...defaults[0], key: "z" };

      listeners.get("operatorConfig")?.({ streamDeck, shortcuts: [custom] });

      expect(useStore.getState().streamDeckConfig).toEqual(streamDeck);
      expect(useStore.getState().keyboardShortcuts).toHaveLength(defaults.length);
      expect(useStore.getState().keyboardShortcuts[0]).toEqual(custom);
    });

    it("keeps the defaults when the config is null", async () => {
      sessionStorage.setItem(tokenKey, "good");
      const { useStore } = await import("../store");
      useStore.getState().ensureInitialized();
      const { streamDeckConfig, keyboardShortcuts } = useStore.getState();

      listeners.get("operatorConfig")?.({ streamDeck: null, shortcuts: null });

      expect(useStore.getState().streamDeckConfig).toBe(streamDeckConfig);
      expect(useStore.getState().keyboardShortcuts).toBe(keyboardShortcuts);
    });

    it("reports that the game has no PIN yet on a 409", async () => {
      const { useStore } = await import("../store");
      useStore.getState().ensureInitialized();
      respondWith(409, { error: "No PIN for this game" });
      await useStore.getState().submitOperatorPin("123456");
      expect(useStore.getState().operatorAuth).toEqual({ status: "no-pin" });
      expect(sessionStorage.getItem(tokenKey)).toBeNull();
    });

    it("neither reads nor writes the owner's cached game ID", async () => {
      const gameKey = "scoreboard:activeGameIdCache:v1";
      localStorage.setItem(gameKey, "owners-game");
      localStorage.setItem("scoreboard:gameStateCache:v1", '{"period":"owner"}');
      sessionStorage.setItem(tokenKey, "good");
      const { useStore } = await import("../store");
      useStore.getState().ensureInitialized();
      expect(useStore.getState().activeGameId).toBeUndefined();
      expect(useStore.getState().gameState).toBeNull();

      listeners.get("activeGame")?.("game-1");
      expect(localStorage.getItem(gameKey)).toBe("owners-game");
      listeners.get("activeGame")?.(null);
      expect(localStorage.getItem(gameKey)).toBe("owners-game");
    });

    it("clears undo and pending patches when the owner switches games", async () => {
      sessionStorage.setItem(tokenKey, "good");
      const { useStore } = await import("../store");
      useStore.getState().ensureInitialized();
      listeners.get("activeGame")?.("game-1");
      useStore.setState({ undoStack: [{ opId: "u" }] as any, pendingPatches: [{ patch: { opId: "p" }, sentAt: Date.now() }] as any });

      listeners.get("activeGame")?.("game-2");

      expect(useStore.getState().undoStack).toEqual([]);
      expect(useStore.getState().pendingPatches).toEqual([]);
    });

    it("keeps undo and pending patches when the active game is unchanged", async () => {
      sessionStorage.setItem(tokenKey, "good");
      const { useStore } = await import("../store");
      useStore.getState().ensureInitialized();
      listeners.get("activeGame")?.("game-1");
      useStore.setState({ undoStack: [{ opId: "u" }] as any, pendingPatches: [{ patch: { opId: "p" }, sentAt: Date.now() }] as any });

      listeners.get("activeGame")?.("game-1");

      expect(useStore.getState().undoStack).toHaveLength(1);
      expect(useStore.getState().pendingPatches).toHaveLength(1);
    });

    it("keeps undo and pending patches when the first active game arrives", async () => {
      sessionStorage.setItem(tokenKey, "good");
      const { useStore } = await import("../store");
      useStore.getState().ensureInitialized();
      useStore.setState({ undoStack: [{ opId: "u" }] as any, pendingPatches: [{ patch: { opId: "p" }, sentAt: Date.now() }] as any });

      listeners.get("activeGame")?.("game-1");

      expect(useStore.getState().undoStack).toHaveLength(1);
      expect(useStore.getState().pendingPatches).toHaveLength(1);
    });

    it("tracks the owner's active game", async () => {
      sessionStorage.setItem(tokenKey, "good");
      const { useStore } = await import("../store");
      useStore.getState().ensureInitialized();
      listeners.get("activeGame")?.(null);
      expect(useStore.getState().activeGameId).toBeNull();
      listeners.get("activeGame")?.("game-1");
      expect(useStore.getState().activeGameId).toBe("game-1");
    });
  });
});
