// @vitest-environment node
import { afterAll, describe, expect, it, beforeAll, vi } from "vitest";
import { mkdir, rm, writeFile } from "fs/promises";
import path from "path";
import { io as createClient } from "socket.io-client";
import { seedLegacyGameState } from "./support/memoryDatabase";
import { createScoreboardServer } from "../../serverApp";

// Mock firebase-admin
vi.mock("firebase-admin/app", () => ({
  initializeApp: vi.fn(),
  cert: vi.fn(),
}));

vi.mock("firebase-admin/auth", () => ({
  getAuth: vi.fn(() => ({
    verifyIdToken: vi.fn().mockImplementation(async (token: string) => {
      if (token === "token-a") return { uid: "user-a" };
      if (token === "token-b") return { uid: "user-b" };
      if (token === "test-token") return { uid: "test-user" };
      if (token === "token-shortcuts") return { uid: "user-shortcuts" };
      if (token === "token-pdf") return { uid: "user-pdf" };
      if (token === "token-streamdeck") return { uid: "user-streamdeck" };
      return { uid: token };
    }),
  })),
}));

vi.mock("firebase-admin", () => ({
  default: {
    apps: [],
    initializeApp: vi.fn(),
    credential: { cert: vi.fn() },
    auth: () => ({
      verifyIdToken: vi.fn().mockImplementation(async (token: string) => {
        if (token === "token-a") return { uid: "user-a" };
        if (token === "token-b") return { uid: "user-b" };
        return { uid: token };
      }),
    }),
  },
}));

describe("server API", () => {
  const dataDir = path.join(process.cwd(), "src/test/.tmp/server-data");
  let server: any;
  let port: number;

  const createShare = async (baseUrl: string, userId: string) => {
    const res = await fetch(`${baseUrl}/api/share`, {
      method: "POST",
      headers: { "Authorization": `Bearer ${userId}` },
    });
    const data = await res.json();
    return data.shareId as string;
  };

  beforeAll(async () => {
    await mkdir(dataDir, { recursive: true });
    server = createScoreboardServer({ dataDir });
    port = await server.start(0);
  });

  afterAll(async () => {
    await server.stop();
    await rm(dataDir, { recursive: true, force: true });
  });

  it("serves static files", async () => {
    const res = await fetch(`http://localhost:${port}/`);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain("<!doctype html>");
  });

  it("handles shortcuts API", async () => {
    const baseUrl = `http://localhost:${port}`;
    const shortcuts = [{ key: "g", action: "homeScoreIncrease", description: "Goal Home" }];
    
    const save = await fetch(`${baseUrl}/api/shortcuts`, {
      method: "POST",
      headers: { 
        "Content-Type": "application/json",
        "Authorization": "Bearer token-a"
      },
      body: JSON.stringify(shortcuts),
    });
    expect(save.ok).toBe(true);

    const loaded = await fetch(`${baseUrl}/api/shortcuts`, {
      headers: { "Authorization": "Bearer token-a" }
    });
    expect(await loaded.json()).toEqual(shortcuts);
  });

  it("handles pdf-layout API", async () => {
    const baseUrl = `http://localhost:${port}`;
    const layout = { version: 2, homePeriodGoals: { yFromTop: 100 } };
    
    const save = await fetch(`${baseUrl}/api/pdf-layout`, {
      method: "POST",
      headers: { 
        "Content-Type": "application/json",
        "Authorization": "Bearer token-a"
      },
      body: JSON.stringify(layout),
    });
    expect(save.ok).toBe(true);

    const loaded = await fetch(`${baseUrl}/api/pdf-layout`, {
      headers: { "Authorization": "Bearer token-a" }
    });
    expect(await loaded.json()).toMatchObject(layout);
  });

  it("manages public shares", async () => {
    const baseUrl = `http://localhost:${port}`;
    
    const resCreate = await fetch(`${baseUrl}/api/share`, {
      method: "POST",
      headers: { "Authorization": "Bearer token-b" }
    });
    const data = await resCreate.json();
    expect(data.shareId).toBeDefined();

    const resLoad = await fetch(`${baseUrl}/api/share/${data.shareId}/state`);
    expect(resLoad.status).toBe(200);
    const state = await resLoad.json();
    expect(state.homeTeam).toBeDefined();

    const resLoadBad = await fetch(`${baseUrl}/api/share/non-existent/state`);
    expect(resLoadBad.status).toBe(404);
  });

  it("only passes on the team logo the game actually has", async () => {
    const baseUrl = `http://localhost:${port}`;
    const userId = "token-logo";
    const shareId = (
      await (await fetch(`${baseUrl}/api/share`, { method: "POST", headers: { Authorization: `Bearer ${userId}` } })).json()
    ).shareId;

    // No remote logo yet: the page reads uploaded and inline logos itself.
    expect((await fetch(`${baseUrl}/api/share/${shareId}/logo/home`)).status).toBe(404);

    const client = createClient(baseUrl, { transports: ["websocket"], forceNew: true, auth: { token: userId } });
    await new Promise<void>((resolve) => client.on("connect", () => resolve()));
    client.emit("updateGameState", { homeTeam: { logo: "https://logos.example/new.png" } as any });
    await new Promise((r) => setTimeout(r, 200));
    client.close();

    // A page still asking for the previous game's logo is told it has changed.
    const stale = await fetch(`${baseUrl}/api/share/${shareId}/logo/home?src=${encodeURIComponent("https://logos.example/old.png")}`);
    expect(stale.status).toBe(409);
    expect((await fetch(`${baseUrl}/api/share/${shareId}/logo/sideways`)).status).toBe(404);
  });

  it("enforces authentication on sensitive endpoints", async () => {
    const baseUrl = `http://localhost:${port}`;
    const res = await fetch(`${baseUrl}/api/shortcuts`, { method: "POST" });
    expect(res.status).toBe(401);
  });

  it("handles viewer state updates (ignoring them if unauthorized)", async () => {
    const baseUrl = `http://localhost:${port}`;
    
    const resCreate = await fetch(`${baseUrl}/api/share`, {
      method: "POST",
      headers: { "Authorization": "Bearer token-a" }
    });
    const { shareId } = await resCreate.json();

    const client = createClient(baseUrl, { 
      transports: ["websocket"],
      auth: { shareId }
    });

    client.emit("updateGameState", { homeTeam: { score: 99 } as any });
    
    await new Promise(r => setTimeout(r, 200));

    const resFinal = await fetch(`${baseUrl}/api/share/${shareId}/state`);
    const finalState = await resFinal.json();
    expect(finalState.homeTeam.score).not.toBe(99);

    client.close();
  });

  it("logs penalties when added via socket updates", async () => {
    const userId = "user-penalty-test";
    const baseUrl = `http://localhost:${port}`;
    const shareId = await createShare(baseUrl, userId);
    const client = createClient(baseUrl, { 
      transports: ["websocket"], 
      forceNew: true,
      auth: { token: userId }
    });

    await new Promise<void>((resolve) => client.on("connect", () => resolve()));
    const newPenalty = { id: "p1", duration: 120000, timeRemaining: 120000, playerNumber: "99", infraction: "Tripping" };
    client.emit("updateGameState", {
      homeTeam: { penalties: [newPenalty] } as any,
    });
     
    await new Promise(r => setTimeout(r, 200));
    const res = await fetch(`${baseUrl}/api/share/${shareId}/state`);
    const state = await res.json();
    expect(state.eventLog.some((e: any) => e.type === "penalty_added")).toBe(true);
    client.close();
  });

  it("logs goal revocation when score decreases", async () => {
    const userId = "user-goal-revoke-test";
    const baseUrl = `http://localhost:${port}`;
    const client = createClient(baseUrl, { 
      transports: ["websocket"], 
      forceNew: true,
      auth: { token: userId }
    });

    const resCreate = await fetch(`${baseUrl}/api/share`, {
      method: "POST",
      headers: { "Authorization": `Bearer ${userId}` }
    });
    const shareData = await resCreate.json();
    const shareId = shareData.shareId;

    await new Promise<void>((resolve) => client.on("connect", () => resolve()));
    client.emit("updateGameState", { homeTeam: { score: 1 } as any });
    await new Promise(r => setTimeout(r, 100));
    client.emit("updateGameState", { homeTeam: { score: 0 } as any });
    await new Promise(r => setTimeout(r, 200));

    const res = await fetch(`${baseUrl}/api/share/${shareId}/state`);
    const state = await res.json();
    expect(state.eventLog.some((e: any) => e.type === "goal_revoked")).toBe(true);
    client.close();
  });

  it("undo removes the event it created instead of logging a revocation", async () => {
    const userId = "user-undo-erase-test";
    const baseUrl = `http://localhost:${port}`;
    const shareId = await createShare(baseUrl, userId);
    const client = createClient(baseUrl, {
      transports: ["websocket"],
      forceNew: true,
      auth: { token: userId }
    });

    await new Promise<void>((resolve) => client.on("connect", () => resolve()));

    client.emit("updateGameState", { homeTeam: { score: 1 } as any });
    await new Promise(r => setTimeout(r, 100));

    const afterGoal = await (await fetch(`${baseUrl}/api/share/${shareId}/state`)).json();
    expect(afterGoal.homeTeam.score).toBe(1);
    expect(afterGoal.eventLog).toHaveLength(1);
    expect(afterGoal.eventLog[0].type).toBe("goal");
    // Simulate the store's undoLastUpdate: revert the team AND the eventLog together,
    // exactly as if the goal had never happened.
    client.emit("updateGameState", {
      homeTeam: { ...afterGoal.homeTeam, score: 0 },
      eventLog: [],
    } as any);
    await new Promise(r => setTimeout(r, 100));

    const afterUndo = await (await fetch(`${baseUrl}/api/share/${shareId}/state`)).json();
    expect(afterUndo.homeTeam.score).toBe(0);
    expect(afterUndo.eventLog).toHaveLength(0);
    expect(afterUndo.eventLog.some((e: any) => e.type === "goal_revoked")).toBe(false);

    client.close();
  });

  it("reconciles a clock left running when a saved game / gamesheet is loaded", async () => {
    const userId = "user-load-stale-clock-test";
    const baseUrl = `http://localhost:${port}`;
    const shareId = await createShare(baseUrl, userId);
    const client = createClient(baseUrl, {
      transports: ["websocket"],
      forceNew: true,
      auth: { token: userId }
    });

    await new Promise<void>((resolve) => client.on("connect", () => resolve()));

    // Simulate loading a saved game (or imported gamesheet) whose clock was left
    // running with a stale lastUpdate — e.g. saved a minute ago, only 5s remained.
    const staleClock = { isRunning: true, timeRemaining: 5000, lastUpdate: Date.now() - 60000 };
    client.emit("updateGameState", { clock: staleClock } as any);
    await new Promise(r => setTimeout(r, 150));

    const state = await (await fetch(`${baseUrl}/api/share/${shareId}/state`)).json();
    // Reconciled immediately against the stale timestamp, not left frozen at
    // isRunning:true forever, nor overshooting negative on some later natural tick.
    expect(state.clock.isRunning).toBe(false);
    expect(state.clock.timeRemaining).toBe(0);
    expect(state.eventLog.some((e: any) => e.type === "period_end")).toBe(true);

    client.close();
  });

  it("handles clock control socket events (set, increase, decrease)", async () => {
    const userId = "user-clock-test";
    const baseUrl = `http://localhost:${port}`;
    const shareId = await createShare(baseUrl, userId);
    const client = createClient(baseUrl, { 
      transports: ["websocket"], 
      forceNew: true,
      auth: { token: userId }
    });

    await new Promise<void>((resolve) => client.on("connect", () => resolve()));
    client.emit("setClock", 300000); // 5 min
    await new Promise(r => setTimeout(r, 100));
    client.emit("clockIncrease");
    await new Promise(r => setTimeout(r, 100));
    client.emit("clockDecrease");
    await new Promise(r => setTimeout(r, 200));

    const res = await fetch(`${baseUrl}/api/share/${shareId}/state`);
    const state = await res.json();
    expect(state.clock.timeRemaining).toBe(300000);
    client.close();
  });

  it("returns 401 for unauthenticated requests", async () => {
    const baseUrl = `http://localhost:${port}`;
    const endpoints = [
      "/api/shortcuts",
      "/api/pdf-layout",
      "/api/team-defaults",
      "/api/team-presets",
      "/api/teams",
      "/api/share"
    ];

    for (const endpoint of endpoints) {
      const res = await fetch(`${baseUrl}${endpoint}`);
      expect(res.status).toBe(401);
    }
  });

  it("handles missing user config (falling back to global or null)", async () => {
    const baseUrl = `http://localhost:${port}`;
    const resShortcuts = await fetch(`${baseUrl}/api/shortcuts`, {
      headers: { "Authorization": "Bearer token-new-user" }
    });
    expect(resShortcuts.ok).toBe(true);

    const resStreamDeck = await fetch(`${baseUrl}/api/streamdeck`, {
      headers: { "Authorization": "Bearer token-new-user" }
    });
    expect(resStreamDeck.ok).toBe(true);
  });

  it("logs penalty removal when removed via socket updates", async () => {
    const userId = "user-penalty-remove-test";
    const baseUrl = `http://localhost:${port}`;
    const shareId = await createShare(baseUrl, userId);
    const client = createClient(baseUrl, { 
      transports: ["websocket"], 
      forceNew: true,
      auth: { token: userId }
    });

    await new Promise<void>((resolve) => client.on("connect", () => resolve()));
    const newPenalty = { id: "p2", duration: 120000, timeRemaining: 120000, playerNumber: "99", infraction: "Tripping" };
    client.emit("updateGameState", { homeTeam: { penalties: [newPenalty] } as any });
    await new Promise(r => setTimeout(r, 100));
    client.emit("updateGameState", { homeTeam: { penalties: [] } as any });
    await new Promise(r => setTimeout(r, 200));

    const res = await fetch(`${baseUrl}/api/share/${shareId}/state`);
    const state = await res.json();
    expect(
      state.eventLog.some((e: any) => e.type === "penalty_over_notice" && e.penaltyId === "p2" && e.removalReason === "manual"),
    ).toBe(true);
    client.close();
  });

  it("ticks penalties when clock is running and then stopped", async () => {
    const userId = "user-clock-tick-test";
    const baseUrl = `http://localhost:${port}`;
    const shareId = await createShare(baseUrl, userId);
    const client = createClient(baseUrl, { 
      transports: ["websocket"], 
      forceNew: true,
      auth: { token: userId }
    });

    await new Promise<void>((resolve) => client.on("connect", () => resolve()));
    const newPenalty = { id: "p3", duration: 120000, timeRemaining: 120000, playerNumber: "99", infraction: "Tripping" };
    client.emit("updateGameState", { homeTeam: { penalties: [newPenalty] } as any });
    await new Promise(r => setTimeout(r, 100));
    client.emit("startClock");
    await new Promise(r => setTimeout(r, 200));
    client.emit("stopClock");
    await new Promise(r => setTimeout(r, 200));

    const res = await fetch(`${baseUrl}/api/share/${shareId}/state`);
    const state = await res.json();
    expect(state.homeTeam.penalties[0].timeRemaining).toBeLessThan(120000);
    client.close();
  });

  it("ends a goal on the jumbotron when the clock starts, and leaves the stream's alone", async () => {
    const userId = "user-goal-highlight-clock-test";
    const baseUrl = `http://localhost:${port}`;
    const shareId = await createShare(baseUrl, userId);
    const client = createClient(baseUrl, { transports: ["websocket"], forceNew: true, auth: { token: userId } });
    await new Promise<void>((resolve) => client.on("connect", () => resolve()));

    const goal = { team: "home", scorer: "#9 Smith", expiresAt: Date.now() + 60_000 };
    client.emit("updateGameState", { jumbotronGoalHighlight: goal, streamGoalHighlight: goal } as any);
    await new Promise((r) => setTimeout(r, 100));
    client.emit("startClock");
    await new Promise((r) => setTimeout(r, 100));
    client.emit("stopClock");
    await new Promise((r) => setTimeout(r, 100));

    const state = await (await fetch(`${baseUrl}/api/share/${shareId}/state`)).json();
    expect(state.jumbotronGoalHighlight).toBeNull();
    expect(state.streamGoalHighlight).toEqual(goal);
    client.close();
  });

  it("closes a penalty as expired (not manual) once its clock tick reaches zero", async () => {
    const userId = "user-penalty-expire-test";
    const baseUrl = `http://localhost:${port}`;
    const shareId = await createShare(baseUrl, userId);
    const client = createClient(baseUrl, {
      transports: ["websocket"],
      forceNew: true,
      auth: { token: userId }
    });

    await new Promise<void>((resolve) => client.on("connect", () => resolve()));
    const shortPenalty = { id: "p5", duration: 150, timeRemaining: 150, playerNumber: "88", infraction: "Slashing" };
    client.emit("updateGameState", { homeTeam: { penalties: [shortPenalty] } as any });
    await new Promise(r => setTimeout(r, 100));
    client.emit("startClock");
    // Clock ticks up to 10x/second — well beyond the 150ms penalty duration.
    await new Promise(r => setTimeout(r, 400));
    client.emit("stopClock");
    await new Promise(r => setTimeout(r, 100));

    const res = await fetch(`${baseUrl}/api/share/${shareId}/state`);
    const state = await res.json();
    expect(state.homeTeam.penalties).toHaveLength(0);
    const closedEvent = state.eventLog.find((e: any) => e.penaltyId === "p5" && e.endClockTime);
    expect(closedEvent.removalReason).toBe("expired");
    client.close();
  });

  describe("game patches", () => {
    const connectPatchClient = async (userId: string) => {
      const baseUrl = `http://127.0.0.1:${port}`;
      const client = createClient(baseUrl, { auth: { token: userId }, transports: ["websocket"] });
      await new Promise<void>((resolve) => client.on("connect", () => resolve()));
      const shareId = await createShare(baseUrl, userId);
      const read = async () => (await fetch(`${baseUrl}/api/share/${shareId}/state`)).json();
      const send = (patch: any) => new Promise<any>((resolve) => client.emit("applyGamePatch", patch, resolve));
      return { client, read, send, shareId };
    };
    const penalty = (id: string) => ({ id, playerNumber: "10", infraction: "HOOK", duration: 120000, timeRemaining: 120000 });

    it("won't put a goal on the jumbotron while the clock runs, but will on the stream", async () => {
      const { client, read, send } = await connectPatchClient("patch-goal-highlight-running");
      client.emit("startClock");
      await new Promise((r) => setTimeout(r, 100));
      const goal = { team: "home", scorer: "#9 Smith", expiresAt: Date.now() + 60_000 };
      expect(await send({ opId: "a", fields: { jumbotronGoalHighlight: goal, streamGoalHighlight: goal } })).toEqual({ ok: true });

      const state = await read();
      expect(state.jumbotronGoalHighlight).toBeNull();
      expect(state.streamGoalHighlight).toEqual(goal);
      client.emit("stopClock");
      client.close();
    });

    it("logs goals and adds to a newer score", async () => {
      const { client, read, send } = await connectPatchClient("patch-goals");
      expect(await send({ opId: "a", home: { scoreDelta: 1 } })).toEqual({ ok: true });
      await send({ opId: "b", home: { scoreDelta: 1 } });

      const state = await read();
      expect(state.homeTeam.score).toBe(2);
      expect(state.eventLog.map((e: any) => [e.type, e.opId])).toEqual([["goal", "a"], ["goal", "b"]]);
      client.close();
    });

    it("keeps a goal logged while another device edits an older event", async () => {
      const { client, read, send } = await connectPatchClient("patch-race");
      await send({ opId: "a", home: { scoreDelta: 1 } });
      const goalId = (await read()).eventLog[0].id;
      // A second goal arrives from another device while this one is typing a scorer.
      await send({ opId: "b", away: { scoreDelta: 1 } });
      await send({ opId: "c", events: { updated: [{ id: goalId, changes: { scorer: "10" } }] } });

      const state = await read();
      expect(state.eventLog).toHaveLength(2);
      expect(state.eventLog[0].scorer).toBe("10");
      expect(state.awayTeam.score).toBe(1);
      client.close();
    });

    it("doesn't rewind a penalty timer or score when a penalty detail is edited", async () => {
      const { client, read, send } = await connectPatchClient("patch-timer");
      await send({ opId: "a", home: { penalties: { added: [penalty("p1")] }, scoreDelta: 3 } });
      await send({ opId: "b", home: { penalties: { updated: [{ id: "p1", changes: { timeRemaining: 40000 } }] } } });
      await send({ opId: "c", home: { penalties: { updated: [{ id: "p1", changes: { infraction: "TRIP" } }] } } });

      const state = await read();
      expect(state.homeTeam.penalties[0]).toMatchObject({ timeRemaining: 40000, infraction: "TRIP" });
      expect(state.homeTeam.score).toBe(3);
      expect(state.eventLog.find((e: any) => e.type === "penalty_added").infraction).toBe("TRIP");
      client.close();
    });

    it("keeps a penalty that ended early on the log, closed", async () => {
      const { client, read, send } = await connectPatchClient("patch-end");
      await send({ opId: "a", away: { penalties: { added: [penalty("p1")] } } });
      await send({ opId: "b", away: { penalties: { removed: [{ id: "p1", reason: "manual" }] } } });

      const state = await read();
      expect(state.awayTeam.penalties).toEqual([]);
      expect(state.eventLog.find((e: any) => e.type === "penalty_added")).toMatchObject({ removalReason: "manual", endClockTime: expect.any(String) });
      expect(state.eventLog.some((e: any) => e.type === "penalty_over_notice")).toBe(true);
      client.close();
    });

    it("takes a deleted penalty off the log completely", async () => {
      const { client, read, send } = await connectPatchClient("patch-delete");
      await send({ opId: "a", away: { penalties: { added: [penalty("p1")] } } });
      await send({ opId: "b", away: { penalties: { removed: [{ id: "p1", reason: "deleted" }] } } });

      const state = await read();
      expect(state.awayTeam.penalties).toEqual([]);
      expect(state.eventLog).toEqual([]);
      client.close();
    });

    it("undoes a goal without logging a revoke or touching a newer goal", async () => {
      const { client, read, send } = await connectPatchClient("patch-undo-goal");
      await send({ opId: "mine", home: { scoreDelta: 1 } });
      await send({ opId: "theirs", home: { scoreDelta: 1 } });
      await send({ opId: "u", undoOf: "mine", home: { scoreDelta: -1 } });

      const state = await read();
      expect(state.homeTeam.score).toBe(1);
      expect(state.eventLog.map((e: any) => [e.type, e.opId])).toEqual([["goal", "theirs"]]);
      client.close();
    });

    it("undoing a revoke restores the goal without logging another", async () => {
      const { client, read, send } = await connectPatchClient("patch-undo-revoke");
      await send({ opId: "a", home: { scoreDelta: 1 } });
      await send({ opId: "b", home: { scoreDelta: -1 } });
      await send({ opId: "u", undoOf: "b", home: { scoreDelta: 1 } });

      const state = await read();
      expect(state.homeTeam.score).toBe(1);
      expect(state.eventLog.map((e: any) => e.type)).toEqual(["goal"]);
      client.close();
    });

    it("undoing an early end puts the penalty back on the clock", async () => {
      const { client, read, send } = await connectPatchClient("patch-undo-end");
      await send({ opId: "a", home: { penalties: { added: [penalty("p1")] } } });
      await send({ opId: "b", home: { penalties: { removed: [{ id: "p1", reason: "manual" }] } } });
      await send({ opId: "u", undoOf: "b", home: { penalties: { added: [penalty("p1")] } } });

      const state = await read();
      expect(state.homeTeam.penalties.map((p: any) => p.id)).toEqual(["p1"]);
      expect(state.eventLog).toHaveLength(1);
      expect(state.eventLog[0]).not.toHaveProperty("endClockTime");
      expect(state.eventLog[0]).not.toHaveProperty("removalReason");
      client.close();
    });

    it("deletes a goal from the log without logging a revoke", async () => {
      const { client, read, send } = await connectPatchClient("patch-delete-goal");
      await send({ opId: "a", home: { scoreDelta: 2 } });
      const [first, second] = (await read()).eventLog;
      await send({ opId: "b", noLog: true, home: { scoreDelta: -1 }, events: { removed: [first.id] } });

      const state = await read();
      expect(state.homeTeam.score).toBe(1);
      expect(state.eventLog.map((e: any) => e.id)).toEqual([second.id]);
      client.close();
    });

    it("starts a new game with a start of period row", async () => {
      const { client, read } = await connectPatchClient("patch-new-game");
      await new Promise<void>((resolve) => client.emit("startNewGame", undefined, () => resolve()));

      const state = await read();
      expect(state.eventLog.map((e: any) => [e.type, e.period, e.clockTime, e.readOnly])).toEqual([["period_start", "1st", "20:00", true]]);
      client.close();
    });

    it("rejects a malformed patch and survives junk fields", async () => {
      const { client, read, send } = await connectPatchClient("patch-junk");
      expect(await send("nonsense")).toEqual({ ok: false });
      expect(await send({ home: { scoreDelta: 1 } })).toEqual({ ok: false });
      expect(await send({ opId: "x", home: { scoreDelta: "lots", penalties: { added: "no", updated: [null], removed: 5 } }, events: { added: [null], updated: "x", removed: [1] }, fields: { eventLog: "gone", homeTeam: null } })).toEqual({ ok: true });

      const state = await read();
      expect(state.homeTeam.score).toBe(0);
      expect(state.eventLog).toEqual([]);
      client.close();
    });

    it("syncs pre-show settings to viewers, and a new game starts them again", async () => {
      const { client, read, send } = await connectPatchClient(`patch-preshow-${Date.now()}`);
      const started = await read();
      expect(started.preshow).toEqual({ view: "teams", rosterPage: 0, faceoffAt: null, rotation: { enabled: false, intervalSeconds: 30, startedAt: 0 } });

      const preshow = { view: "away", rosterPage: 1, faceoffAt: 123456 };
      expect(await send({ opId: "preshow-1", fields: { preshow } })).toEqual({ ok: true });
      expect((await read()).preshow).toEqual(preshow);

      await new Promise((resolve) => client.emit("startNewGame", undefined, resolve));
      expect((await read()).preshow).toEqual({ view: "teams", rosterPage: 0, faceoffAt: null, rotation: { enabled: false, intervalSeconds: 30, startedAt: 0 } });
      client.close();
    });

    it("ignores patches from a share link viewer", async () => {
      const baseUrl = `http://127.0.0.1:${port}`;
      const { client, read, shareId } = await connectPatchClient("patch-viewer");
      const viewer = createClient(baseUrl, { auth: { shareId }, transports: ["websocket"] });
      await new Promise<void>((resolve) => viewer.on("connect", () => resolve()));

      const result = await new Promise((resolve) => viewer.emit("applyGamePatch", { opId: "v", home: { scoreDelta: 5 } }, resolve));

      expect(result).toEqual({ ok: false });
      expect((await read()).homeTeam.score).toBe(0);
      viewer.close();
      client.close();
    });
  });

  it("syncs penalty state when eventLog is updated directly", async () => {
    const userId = "user-eventlog-sync-test";
    const baseUrl = `http://localhost:${port}`;
    const shareId = await createShare(baseUrl, userId);
    const client = createClient(baseUrl, { 
      transports: ["websocket"], 
      forceNew: true,
      auth: { token: userId }
    });

    await new Promise<void>((resolve) => client.on("connect", () => resolve()));
    const penaltyEvent = {
      id: "e1",
      type: "penalty_added",
      team: "home",
      penaltyId: "p4",
      penaltyDurationMs: 120000,
      playerNumber: "99",
      infraction: "Tripping",
      timestamp: Date.now(),
      period: "1st",
      gameTime: "20:00"
    };
    client.emit("updateGameState", { eventLog: [penaltyEvent] });
    await new Promise(r => setTimeout(r, 200));

    const res = await fetch(`${baseUrl}/api/share/${shareId}/state`);
    const state = await res.json();
    expect(state.homeTeam.penalties.some((p: any) => p.id === "p4")).toBe(true);
    client.close();
  });

  it("survives a malformed updateGameState payload without crashing or affecting other users", async () => {
    // homeTeam.penalties as a non-array (or an array containing null) used to crash
    // the whole process synchronously — every connected user, not just this socket —
    // because nothing caught the throw from code that assumes penalties is always an
    // array of objects (e.g. `penalty.id`, `.forEach`, `.map`). Socket.IO dispatches
    // event listeners synchronously from within its own internal event handling, so
    // a throw there becomes a process-level uncaughtException, not something await-ing
    // the emit() call would ever see — listen for it directly rather than relying on
    // requests-after-the-fact to notice the process died.
    const uncaught: unknown[] = [];
    const onUncaught = (error: unknown) => uncaught.push(error);
    process.on("uncaughtException", onUncaught);

    try {
      const baseUrl = `http://localhost:${port}`;
      const attackerId = "user-malformed-payload-test";
      const victimId = "user-unaffected-bystander-test";

      const attacker = createClient(baseUrl, { transports: ["websocket"], forceNew: true, auth: { token: attackerId } });
      const victim = createClient(baseUrl, { transports: ["websocket"], forceNew: true, auth: { token: victimId } });
      await Promise.all([new Promise<void>((resolve) => attacker.on("connect", () => resolve())), new Promise<void>((resolve) => victim.on("connect", () => resolve()))]);

      attacker.emit("updateGameState", { homeTeam: { penalties: "not-an-array" } } as any);
      attacker.emit("updateGameState", { homeTeam: { penalties: [null] } } as any);
      victim.emit("updateGameState", { homeTeam: { score: 1 } } as any);
      await new Promise((r) => setTimeout(r, 200));

      expect(uncaught).toEqual([]);

      // The server process (and this victim's own session) must still be alive and
      // responsive — a crash would make every request below hang/fail.
      const health = await fetch(`${baseUrl}/api/health`);
      expect(health.ok).toBe(true);

      const victimShareId = await createShare(baseUrl, victimId);
      const victimState = await (await fetch(`${baseUrl}/api/share/${victimShareId}/state`)).json();
      expect(victimState.homeTeam.score).toBe(1);

      attacker.close();
      victim.close();
    } finally {
      process.off("uncaughtException", onUncaught);
    }
  });

  it("migrates a legacy user_game_state row into a saved_games row on first load, once", async () => {
    const userId = "user-legacy-migration-test";
    const baseUrl = `http://localhost:${port}`;

    // Nothing writes user_game_state anymore (it's read-only, see src/db/types.ts),
    // so seed it directly the way a pre-refactor row would have looked.
    const legacyState = {
      homeTeam: { name: "Legacy Home", abbreviation: "LHM", score: 3, shots: 10, timeouts: 0, logo: "", color: "#ff0000", penalties: [], players: [] },
      awayTeam: { name: "Legacy Away", abbreviation: "LAW", score: 1, shots: 5, timeouts: 0, logo: "", color: "#0000ff", penalties: [], players: [] },
      clock: { timeRemaining: 600000, isRunning: false, lastUpdate: Date.now() },
      period: "2nd",
      eventLog: [],
      overlayVisible: true,
      overlayLayout: "main",
      jumbotronGradientsEnabled: true,
      lowerThird: { active: false, title: "", subtitle: "" },
      jumbotronGoalHighlight: null,
    };
    seedLegacyGameState(userId, JSON.stringify(legacyState));

    const shareId = await createShare(baseUrl, userId);
    const state = await (await fetch(`${baseUrl}/api/share/${shareId}/state`)).json();
    expect(state.homeTeam.score).toBe(3);
    expect(state.period).toBe("2nd");

    const games = await (
      await fetch(`${baseUrl}/api/games`, { headers: { Authorization: `Bearer ${userId}` } })
    ).json();
    expect(games).toHaveLength(1);
    expect(games[0].name).toBe("Legacy Home vs Legacy Away");

    // A second load of the same running context must not run migration again.
    await fetch(`${baseUrl}/api/share/${shareId}/state`);
    const gamesAfterSecondLoad = await (
      await fetch(`${baseUrl}/api/games`, { headers: { Authorization: `Bearer ${userId}` } })
    ).json();
    expect(gamesAfterSecondLoad).toHaveLength(1);
  });

  it("persists and reads streamdeck config", async () => {
    const baseUrl = `http://localhost:${port}`;
    const config = { buttons: [{ id: "1", action: "test" }] };
    
    await fetch(`${baseUrl}/api/streamdeck`, {
      method: "POST",
      headers: { 
        "Content-Type": "application/json",
        "Authorization": "Bearer test-token"
      },
      body: JSON.stringify(config),
    });

    const res = await fetch(`${baseUrl}/api/streamdeck`, {
      headers: { "Authorization": "Bearer test-token" }
    });
    expect(await res.json()).toMatchObject(config);
  });
});

describe("team, settings and logo routes", () => {
  const dataDir = path.join(process.cwd(), "src/test/.tmp/server-data-teams");
  let server: any;
  let baseUrl: string;

  const call = async (method: string, route: string, user: string, body?: unknown) => {
    const res = await fetch(`${baseUrl}${route}`, {
      method,
      headers: {
        Authorization: `Bearer ${user}`,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: res.status, data: await res.json() };
  };

  beforeAll(async () => {
    await mkdir(dataDir, { recursive: true });
    await writeFile(path.join(dataDir, "streamdeck.json"), JSON.stringify({ buttons: ["from-file"] }));
    server = createScoreboardServer({ dataDir });
    baseUrl = `http://localhost:${await server.start(0)}`;
  });

  afterAll(async () => {
    await server.stop();
    await rm(dataDir, { recursive: true, force: true });
  });

  it("saves, replaces and deletes teams in the library, tidying what's sent", async () => {
    const team = {
      name: " Newcastle Wildcats ",
      abbreviation: "NEW",
      color: "#123456",
      players: [{ jerseyNumber: "12a3", name: " Sam ", position: "c" }],
    };
    const saved = await call("POST", "/api/teams", "lib-user", { name: "Wildcats", team });
    expect(saved.status).toBe(200);
    expect(saved.data.teams[0].team).toMatchObject({
      name: "Newcastle Wildcats",
      players: [{ jerseyNumber: "12", name: "Sam", position: "C" }],
    });

    await call("POST", "/api/teams", "lib-user", { name: "wildcats", team: { ...team, abbreviation: "NWC" } });
    const listed = await call("GET", "/api/teams", "lib-user");
    expect(listed.data).toHaveLength(1);
    expect(listed.data[0].team.abbreviation).toBe("NWC");

    expect((await call("POST", "/api/teams", "lib-user", { name: " " })).status).toBe(400);

    const deleted = await call("DELETE", `/api/teams/${encodeURIComponent("WILDCATS")}`, "lib-user");
    expect(deleted.data.teams).toEqual([]);
  });

  it("saves a preset from the current game's teams and deletes it", async () => {
    await call("POST", "/api/team-defaults", "preset-user", {
      homeTeam: { name: "Newcastle Wildcats", abbreviation: "NEW", color: "#123456" },
      awayTeam: { name: "Northumbria Kings", abbreviation: "NOR", color: "#654321" },
    });
    const defaults = await call("GET", "/api/team-defaults", "preset-user");
    expect(defaults.data.homeTeam).toMatchObject({ name: "Newcastle Wildcats", abbreviation: "NEW" });
    expect(defaults.data.awayTeam).toMatchObject({ name: "Northumbria Kings", color: "#654321" });

    const saved = await call("POST", "/api/team-presets", "preset-user", { name: "Derby" });
    expect(saved.data.presets[0]).toMatchObject({
      name: "Derby",
      homeTeam: { name: "Newcastle Wildcats" },
      awayTeam: { name: "Northumbria Kings" },
    });
    expect((await call("GET", "/api/team-presets", "preset-user")).data).toHaveLength(1);
    expect((await call("DELETE", "/api/team-presets/derby", "preset-user")).data.presets).toEqual([]);
  });

  it("keeps onboarding state per user", async () => {
    expect((await call("GET", "/api/onboarding", "onboard-user")).data).toEqual({});
    await call("POST", "/api/onboarding", "onboard-user", { obsSetupSeen: true });
    expect((await call("GET", "/api/onboarding", "onboard-user")).data).toEqual({ obsSetupSeen: true });
  });

  it("starts a new user from the data folder's file until they save their own", async () => {
    expect((await call("GET", "/api/streamdeck", "deck-user")).data).toEqual({ buttons: ["from-file"] });
    await call("POST", "/api/streamdeck", "deck-user", { buttons: ["mine"] });
    expect((await call("GET", "/api/streamdeck", "deck-user")).data).toEqual({ buttons: ["mine"] });
  });

  it("only passes on a team logo hosted elsewhere", async () => {
    expect((await call("GET", "/api/logo/home", "logo-user")).status).toBe(404);
    expect((await call("GET", "/api/logo/middle", "logo-user")).data).toEqual({ error: "Unknown team" });
    const unauthenticated = await fetch(`${baseUrl}/api/logo/home`);
    expect(unauthenticated.status).toBe(401);
  });
});
