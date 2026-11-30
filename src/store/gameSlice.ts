import type { StateCreator } from "zustand";
import { createDeleteEventPatch, createGamePatch, invertGamePatch, isUndoable } from "../utils/gamePatch";
import { clockPressScope, clockScope, MAX_UNDO_STEPS, sendPatch } from "./gameSync";
import type { GameState, StoreState } from "./types";

type GameActions = Pick<
  StoreState,
  "updateState" | "deleteEvent" | "undoLastUpdate" | "startClock" | "stopClock" | "setClock" | "clockIncrease" | "clockDecrease"
>;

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
    set({ undoStack: undoStack.slice(0, -1) });
    sendPatch(socket, undoStack[undoStack.length - 1], get, set);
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

  setClock: (timeMs: number) => {
    const { socket } = get();
    if (socket) {
      socket.emit("setClock", timeMs, ...clockScope(get()));
    }
  },

  clockIncrease: () => {
    const { socket } = get();
    if (socket) {
      socket.emit("clockIncrease", ...clockScope(get()));
    }
  },

  clockDecrease: () => {
    const { socket } = get();
    if (socket) {
      socket.emit("clockDecrease", ...clockScope(get()));
    }
  },
});
