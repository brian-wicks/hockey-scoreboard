import type { Socket } from "socket.io-client";
import type { User } from "firebase/auth";
import type { GamePatch } from "../utils/gamePatch";

/**
 * One press of Undo. The patch puts back the game's fields, scores and events. Clock changes
 * aren't patches (the server runs the clock), so a step that changed the clock records how far
 * it moved and Undo moves it back by that much from wherever it is by then.
 */
export type UndoStep = GamePatch & { clockDeltaMs?: number };
import type { ServerTimeSample } from "../utils/clock";

export interface Penalty {
  id: string;
  playerNumber: string;
  timeRemaining: number;
  duration: number;
  infraction: string;
}

export type EventType =
  | "goal"
  | "goal_revoked"
  | "penalty_added"
  | "penalty_over_notice"
  | "shot_on_goal"
  | "goalie_change"
  | "period_start"
  | "period_end";

export interface GameEvent {
  id: string;
  type: EventType;
  team: "home" | "away";
  penaltyId?: string;
  penaltyDurationMs?: number;
  period: string;
  clockTime: string;
  endClockTime?: string;
  playerNumber?: string;
  infraction?: string;
  scorer?: string;
  assist1?: string;
  assist2?: string;
  goalie?: string;
  shotDelta?: number;
  removalReason?: "manual" | "expired";
  /** The patch that caused the server to log this event, so that undoing the patch can remove it. */
  opId?: string;
  note?: string;
  readOnly?: boolean;
  createdAt: number;
}

export interface TeamState {
  name: string;
  abbreviation: string;
  score: number;
  shots: number;
  timeouts: number;
  logo: string;
  color: string;
  penalties: Penalty[];
  players: TeamPlayer[];
}

export type PlayerPosition = "" | "C" | "A" | "NM";

export interface TeamPlayer {
  id: string;
  jerseyNumber: string;
  name: string;
  position: PlayerPosition;
}

export interface ClockState {
  timeRemaining: number;
  isRunning: boolean;
  lastUpdate: number;
}

export interface TeamIdentity {
  name: string;
  abbreviation: string;
  logo: string;
  color: string;
}

export interface TeamPresetTeam extends TeamIdentity {
  players: TeamPlayer[];
}

export interface SavedTeam {
  name: string;
  team: TeamPresetTeam;
  updatedAt: number;
}

export interface PreshowRotation {
  enabled: boolean;
  intervalSeconds: number;
  /** When the first slide began, in server time. Screens work out the current slide from this. */
  startedAt: number;
}

export interface PreshowSettings {
  view: "teams" | "home" | "away";
  rosterPage: number;
  /** When the game starts, in server time. */
  faceoffAt: number | null;
  rotation?: PreshowRotation;
}

/** A goal shown on a screen for a few seconds, until expiresAt (server time). */
export interface GoalHighlight {
  team: "home" | "away";
  scorer: string;
  assist1?: string;
  assist2?: string;
  expiresAt: number;
}

export interface GameState {
  homeTeam: TeamState;
  awayTeam: TeamState;
  clock: ClockState;
  period: string;
  eventLog: GameEvent[];
  overlayVisible: boolean;
  overlayLayout: "main";
  overlayCorner?: "top-left" | "top-right" | "bottom-left" | "bottom-right";
  jumbotronGradientsEnabled: boolean;
  /** "rink" draws the 800×360 board the rink's LED controller captures from the top-left of the screen. */
  jumbotronLayout?: "standard" | "rink";
  /** Rink layout only: size the board in screen pixels on high-density displays. Defaults to on. */
  jumbotronMatchScreenPixels?: boolean;
  /** Corner layout only: extra size for the board on top of page zoom, as a factor. 1 is 800×360. */
  jumbotronCornerScale?: number;
  /** The redesigned jumbotron, or the rink software's design. Applies full screen and in the corner. Defaults to "standard", the redesigned one. */
  jumbotronDesign?: "rink" | "standard";
  lowerThird?: {
    active: boolean;
    title: string;
    subtitle?: string;
  };
  /** How the overlay draws the lower third. Defaults to "ticker". */
  lowerThirdStyle?: "ticker" | "card";
  preshow?: PreshowSettings;
  /** A goal on the jumbotron, shown only while the clock is stopped. */
  jumbotronGoalHighlight?: GoalHighlight | null;
  /** A goal in the stream overlay's lower third. */
  streamGoalHighlight?: GoalHighlight | null;
  serverTime?: number;
}

/** What the server sends each second while the clock runs, between full updates. */
export interface ClockSync {
  clock: ClockState;
  penalties: Record<"home" | "away", { id: string; timeRemaining: number }[]>;
  serverTime: number;
}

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
