// The client's state, built from the parts in this folder. Components import everything
// from here.
import { create } from "zustand";
import { createAuthActions } from "./authSlice";
import { createConnectionActions } from "./connectionSlice";
import { defaultShortcuts, defaultStreamDeckConfig } from "./defaults";
import { createGameActions } from "./gameSlice";
import { createLibraryActions } from "./librarySlice";
import { createSettingsActions } from "./settingsSlice";
import type { StoreState } from "./types";

export * from "./types";
export { apiBaseUrl } from "./api";
export { applyClockSync, MAX_UNDO_STEPS } from "./gameSync";

export const useStore = create<StoreState>()((...args) => ({
  socket: null,
  gameState: null,
  serverGameState: null,
  isConnected: false,
  serverTimeOffsetMs: 0,
  serverTimeSamples: [],
  keyboardShortcuts: [...defaultShortcuts],
  streamDeckConfig: defaultStreamDeckConfig,
  undoStack: [],
  pendingPatches: [],
  user: null,
  authLoading: true,
  authError: null,
  shareId: null,
  isViewer: false,
  isOperator: false,
  operatorId: null,
  operatorAuth: { status: "needs-pin" },
  savedGames: [],
  savedGamesStatus: "loading",
  teamLibrary: [],
  notice: null,
  showNotice: (notice) => args[0]({ notice }),
  dismissNotice: () => args[0]({ notice: null }),
  activeGameId: undefined,

  ...createAuthActions(...args),
  ...createConnectionActions(...args),
  ...createLibraryActions(...args),
  ...createGameActions(...args),
  ...createSettingsActions(...args),
}));
