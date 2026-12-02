import type { Socket } from "socket.io-client";
import type { User } from "firebase/auth";
import type { GamePatch } from "../utils/gamePatch";
import type { ServerTimeSample } from "../utils/clock";

/**
 * One press of Undo. The patch puts back the game's fields, scores and events. Clock changes
 * aren't patches (the server runs the clock), so a step that changed the clock records how far
 * it moved and Undo moves it back by that much from wherever it is by then.
 */
export type UndoStep = GamePatch & { clockDeltaMs?: number };

import type { TeamState, TeamPresetTeam, SavedTeam, GameState } from "../types/game";

export * from "../types/game";

export type ShortcutAction =
  | "toggleClock"
  | "clockIncrease"
  | "clockDecrease"
  | "homeScoreUp"
  | "awayScoreUp"
  | "homeShotsUp"
  | "awayShotsUp"
  | "homeScoreDown"
  | "awayScoreDown"
  | "homeShotsDown"
  | "awayShotsDown"
  | "homePenaltyAdd"
  | "awayPenaltyAdd"
  | "homePenaltyRemoveEarliest"
  | "awayPenaltyRemoveEarliest"
  | "nextPeriod"
  | "prevPeriod";

export interface KeyboardShortcut {
  key: string;
  ctrl?: boolean;
  shift?: boolean;
  alt?: boolean;
  action: ShortcutAction;
  description: string;
}

export interface StreamDeckButton {
  id: string;
  label: string;
  action: ShortcutAction | "none";
  backgroundColor: string;
  textColor: string;
  icon?: string;
  image?: string;
  colorSource?: "custom" | "home" | "away";
}

export interface StreamDeckConfig {
  buttons: StreamDeckButton[];
}

export type OperatorAuth =
  | { status: "needs-pin"; sessionEnded?: boolean }
  | { status: "submitting" }
  | { status: "wrong-pin"; attemptsLeft: number }
  | { status: "locked"; retryAfterSeconds: number }
  | { status: "not-found" }
  | { status: "no-pin" }
  | { status: "error" }
  | { status: "connecting" }
  | { status: "connected" };

export interface StoreState {
  socket: Socket | null;
  gameState: GameState | null;
  /** The last game state the server sent, before this device's unconfirmed changes go on top. */
  serverGameState: GameState | null;
  isConnected: boolean;
  serverTimeOffsetMs: number;
  serverTimeSamples: ServerTimeSample[];
  keyboardShortcuts: KeyboardShortcut[];
  streamDeckConfig: StreamDeckConfig;
  /** The patch that reverses each undoable action, oldest first. */
  undoStack: UndoStep[];
  /** Changes sent to the server and not yet confirmed. */
  pendingPatches: { patch: GamePatch; sentAt: number }[];

  // Auth State
  user: User | null;
  authLoading: boolean;
  authError: string | null;
  shareId: string | null;
  isViewer: boolean;
  isOperator: boolean;
  operatorId: string | null;
  operatorAuth: OperatorAuth;
  savedGames: { id: string; name: string; createdAt: number; updatedAt: number }[];
  /** "failed" means the last load didn't work, so an empty savedGames says nothing. */
  savedGamesStatus: "loading" | "loaded" | "failed";
  teamLibrary: SavedTeam[];
  /** A problem to show the operator, such as a save that didn't reach the server. */
  notice: string | null;
  showNotice: (message: string) => void;
  dismissNotice: () => void;
  // undefined = not yet known (still connecting); null = known to have no game open.
  activeGameId: string | null | undefined;

  connect: () => void;
  connectViewer: (shareId: string) => void;
  connectOperator: (operatorId: string, token: string) => void;
  submitOperatorPin: (pin: string) => Promise<void>;
  ensureInitialized: () => void;
  setAuthError: (error: string | null) => void;
  updateState: (updates: Partial<GameState>) => void;
  deleteEvent: (eventId: string) => void;
  undoLastUpdate: () => void;
  startClock: () => void;
  stopClock: () => void;
  clockIncrease: () => void;
  clockDecrease: () => void;
  /** With joinLastUndo, the change is undone together with the step before it. */
  setClock: (timeMs: number, options?: { joinLastUndo?: boolean }) => void;
  updateShortcut: (index: number, shortcut: KeyboardShortcut) => void;
  resetShortcuts: () => void;
  loadShortcuts: () => Promise<void>;
  updateStreamDeckButton: (index: number, button: StreamDeckButton) => void;
  loadStreamDeckConfig: () => Promise<void>;

  // Game Management Actions
  loadSavedGames: () => Promise<void>;
  /** Resolves true once the game is open. */
  openGame: (id: string) => Promise<boolean>;
  deleteGame: (id: string) => Promise<void>;
  startNewGame: (teams?: { homeTeam: TeamState; awayTeam: TeamState }) => Promise<void>;

  // Team Library Actions
  loadTeamLibrary: () => Promise<void>;
  saveTeamToLibrary: (name: string, team: TeamPresetTeam) => Promise<void>;
  deleteTeamFromLibrary: (name: string) => Promise<void>;

  // Auth Actions
  setUser: (user: User | null) => void;
  setAuthLoading: (loading: boolean) => void;
  login: () => Promise<void>;
  logout: () => Promise<void>;
}

/** Reads the store's current state. */
export type StoreGet = () => StoreState;
/** Changes part of the store's state. */
export type StoreSet = (partial: Partial<StoreState>) => void;
