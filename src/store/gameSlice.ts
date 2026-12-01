import type { StateCreator } from "zustand";
import { createDeleteEventPatch, createGamePatch, invertGamePatch, isUndoable, newOpId } from "../utils/gamePatch";
import { clockPressScope, clockScope, MAX_UNDO_STEPS, sendPatch } from "./gameSync";
import type { GameState, StoreState, UndoStep } from "./types";
import { liveClockMs } from "../utils/clock";

type GameActions = Pick<
  StoreState,
  "updateState" | "deleteEvent" | "undoLastUpdate" | "startClock" | "stopClock" | "setClock" | "clockIncrease" | "clockDecrease"
>;

type StoreGet = () => StoreState;
type StoreSet = (partial: Partial<StoreState>) => void;

/** Where the clock is right now, as this device sees it. */
const currentClockMs = (state: StoreState) =>
  state.gameState ? liveClockMs(state.gameState.clock, Date.now() + state.serverTimeOffsetMs) : 0;

/** Remembers a clock change for Undo, as its own step or added to the step before it. */
function recordClockChange(get: StoreGet, set: StoreSet, deltaMs: number, joinLastUndo: boolean) {
  if (deltaMs === 0) return;
  const { undoStack } = get();
  const last = undoStack[undoStack.length - 1];
  if (joinLastUndo && last) {
    const joined: UndoStep = { ...last, clockDeltaMs: (last.clockDeltaMs ?? 0) + deltaMs };
    set({ undoStack: [...undoStack.slice(0, -1), joined] });
  } else {
    const step: UndoStep = { opId: newOpId(), clockDeltaMs: deltaMs };
    set({ undoStack: [...undoStack, step].slice(-MAX_UNDO_STEPS) });
  }
}

/** Changes to the live game: edits, undo and the clock. */
export const createGameActions: StateCreator<StoreState, [], [], GameActions> = (set, get) => ({
  updateState: (updates: Partial<GameState>) => {
    const { socket, gameState, undoStack } = get();
    if (socket && gameState) {
      const patch = createGamePatch(gameState, updates);
      if (!patch) return;
      if (isUndoable(patch)) {
        set({ undoStack: [...undoStack, invertGamePatch(patch, gameState)].slice(-MAX_UNDO_STEPS) });
      }
      sendPatch(socket, patch, get, set);
    }
  },

  deleteEvent: (eventId: string) => {
    const { socket, gameState, undoStack } = get();
    if (!socket || !gameState) return;
    const patch = createDeleteEventPatch(gameState, eventId);
    if (!patch) return;
    set({ undoStack: [...undoStack, invertGamePatch(patch, gameState)].slice(-MAX_UNDO_STEPS) });
    sendPatch(socket, patch, get, set);
  },

  undoLastUpdate: () => {
    const { socket, undoStack, gameState } = get();
    if (!socket || !gameState || undoStack.length === 0) return;
    const { clockDeltaMs, ...patch } = undoStack[undoStack.length - 1];
    set({ undoStack: undoStack.slice(0, -1) });
    // A step that only moved the clock has no patch to send.
    if (clockDeltaMs === undefined || isUndoable(patch) || patch.fields) sendPatch(socket, patch, get, set);
    if (clockDeltaMs) {
      socket.emit("setClock", Math.max(0, currentClockMs(get()) - clockDeltaMs), ...clockScope(get()));
    }
  },

  startClock: () => {
    const { socket } = get();
    if (socket) {
      socket.emit("startClock", ...clockPressScope(get()));
    }
  },

  stopClock: () => {
    const { socket } = get();
    if (socket) {
      socket.emit("stopClock", ...clockPressScope(get()));
    }
  },

  setClock: (timeMs: number, options?: { joinLastUndo?: boolean }) => {
    const { socket } = get();
    if (socket) {
      recordClockChange(get, set, Math.max(0, timeMs) - currentClockMs(get()), Boolean(options?.joinLastUndo));
      socket.emit("setClock", timeMs, ...clockScope(get()));
    }
  },

  clockIncrease: () => {
    const { socket } = get();
    if (socket) {
      recordClockChange(get, set, 1000, false);
      socket.emit("clockIncrease", ...clockScope(get()));
    }
  },

  clockDecrease: () => {
    const { socket } = get();
    if (socket) {
      // The server stops at 0:00, so only what actually comes off can go back on.
      recordClockChange(get, set, -Math.min(1000, currentClockMs(get())), false);
      socket.emit("clockDecrease", ...clockScope(get()));
    }
  },
});
