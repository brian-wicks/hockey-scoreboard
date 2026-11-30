// Keeping this device's copy of the game in step with the server: sending changes, taking in
// the server's updates, and watching the connection.
import type { Socket } from "socket.io-client";
import { applyGamePatch, type GamePatch } from "../utils/gamePatch";
import { addServerTimeSample } from "../utils/clock";
import { trackConnection, type ConnectionDiagnostics } from "../lib/connectionDiagnostics";
import { saveCachedGameId, saveCachedState } from "./localCache";
import type { ClockState, ClockSync, GameState, StoreGet, StoreSet, StoreState, TeamState } from "./types";

// Watches the current socket, so problems at the rink can be looked at after the game.
let diagnostics: ConnectionDiagnostics | null = null;
export const watchConnection = (socket: Socket, options: Parameters<typeof trackConnection>[1]) => {
  diagnostics?.stop();
  diagnostics = null;
  try {
    diagnostics = trackConnection(socket, options);
  } catch (error) {
    // Watching the connection must never stop the screen from connecting.
    console.error("Couldn't start connection diagnostics:", error);
  }
};
export const noteServerMessage = (clock: ClockState | undefined) => diagnostics?.noteMessage(clock?.isRunning === true);

/** Stops watching the current socket, when signing out. */
export const stopWatchingConnection = () => {
  diagnostics?.stop();
  diagnostics = null;
};

export const MAX_UNDO_STEPS = 20;

// Long enough for a very slow connection, short enough that a change the server never
// confirmed doesn't sit on top of its state for long.
const PENDING_PATCH_MAX_AGE_MS = 15_000;

export const sendPatch = (
  socket: Socket,
  patch: GamePatch,
  get: StoreGet,
  set: StoreSet,
) => {
  const { activeGameId } = get();
  const stamped: GamePatch = typeof activeGameId === "string" ? { ...patch, gameId: activeGameId } : patch;
  const newState = applyGamePatch(get().gameState!, stamped);
  set({
    gameState: newState,
    pendingPatches: [...get().pendingPatches, { patch: stamped, sentAt: Date.now() }],
  });
  cacheGameState(get, newState);
  socket.emit("applyGamePatch", stamped, () => {
    set({ pendingPatches: get().pendingPatches.filter((pending) => pending.patch.opId !== stamped.opId) });
  });
};

// The trailing argument on a clock event, naming the game it was made for.
export const clockScope = (state: StoreState): [{ gameId: string }] | [] =>
  typeof state.activeGameId === "string" ? [{ gameId: state.activeGameId }] : [];

// Starting and stopping also say when the button was pressed, in server time. An event sent
// during a dropped connection waits until the connection is back, and the clock should still
// start or stop when the operator pressed the button.
export const clockPressScope = (state: StoreState): [{ gameId?: string; at: number }] => [
  { ...clockScope(state)[0], at: Date.now() + state.serverTimeOffsetMs },
];

export const receiveActiveGame = (
  gameId: string | null,
  get: StoreGet,
  set: StoreSet,
) => {
  if (!get().isOperator) saveCachedGameId(gameId);
  const previous = get().activeGameId;
  if (previous !== undefined && previous !== gameId) {
    // These were worked out against the old game, and undoing or replaying them would change the new one.
    set({ activeGameId: gameId, undoStack: [], pendingPatches: [] });
    return;
  }
  set({ activeGameId: gameId });
};

// A second operator may be on the owner's computer, so their session leaves the cached game alone.
export const cacheGameState = (get: StoreGet, state: GameState) => {
  if (!get().isOperator) saveCachedState(state);
};

export const serverTimeFrom = (serverTime: unknown, get: StoreGet): Pick<StoreState, "serverTimeOffsetMs" | "serverTimeSamples"> => {
  if (typeof serverTime !== "number") return { serverTimeOffsetMs: get().serverTimeOffsetMs, serverTimeSamples: get().serverTimeSamples };
  const { samples, offsetMs } = addServerTimeSample(get().serverTimeSamples, serverTime, Date.now());
  return { serverTimeOffsetMs: offsetMs, serverTimeSamples: samples };
};

/** Puts the times from a clock sync into the game they belong to. */
export const applyClockSync = (state: GameState, sync: ClockSync): GameState => {
  const withPenaltyTimes = (team: TeamState, times: { id: string; timeRemaining: number }[] = []): TeamState => {
    const byId = new Map(times.map((penalty) => [penalty.id, penalty.timeRemaining]));
    return {
      ...team,
      penalties: team.penalties.map((penalty) =>
        byId.has(penalty.id) ? { ...penalty, timeRemaining: byId.get(penalty.id)! } : penalty,
      ),
    };
  };
  return {
    ...state,
    clock: sync.clock,
    homeTeam: withPenaltyTimes(state.homeTeam, sync.penalties?.home),
    awayTeam: withPenaltyTimes(state.awayTeam, sync.penalties?.away),
  };
};

export const receiveGameState = (
  state: GameState,
  get: StoreGet,
  set: StoreSet,
) => {
  // Updates can be from before the server saw the operator's latest change. Keep that
  // change on top until the server confirms it.
  const oldestPending = Date.now() - PENDING_PATCH_MAX_AGE_MS;
  const pendingPatches = get().pendingPatches.filter((pending) => pending.sentAt >= oldestPending);
  const gameState = pendingPatches.reduce((next, pending) => applyGamePatch(next, pending.patch), state);
  noteServerMessage(state.clock);
  set({ gameState, serverGameState: state, pendingPatches, ...serverTimeFrom(state.serverTime, get) });
  cacheGameState(get, gameState);
};

export const receiveClockSync = (
  sync: ClockSync,
  get: StoreGet,
  set: StoreSet,
) => {
  // Every connection is sent the full game first, so a sync before that has nothing to go into.
  const serverGameState = get().serverGameState;
  if (!serverGameState) return;
  receiveGameState({ ...applyClockSync(serverGameState, sync), serverTime: sync.serverTime }, get, set);
};

const HANDSHAKE_RETRY_MS = 2000;

// Socket.IO retries a dropped or unreachable server by itself, but stops when the server
// turns the connection down. That can be a fault on the server's side, like a database
// that didn't answer, so callers use this for every refusal that isn't final.
export const retryRefusedConnection = (socket: Socket, get: StoreGet) => {
  if (socket.active) return;
  setTimeout(() => {
    if (get().socket === socket) socket.connect();
  }, HANDSHAKE_RETRY_MS);
};
