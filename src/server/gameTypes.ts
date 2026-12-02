// The game as the server holds it. The client has its own copy of these in src/store/types.ts.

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

export interface TeamIdentity {
  name: string;
  abbreviation: string;
  logo: string;
  color: string;
}

export interface TeamPresetTeam extends TeamIdentity {
  players: TeamPlayer[];
}

export interface TeamDefaults {
  homeTeam: TeamPresetTeam;
  awayTeam: TeamPresetTeam;
}

export interface TeamPreset extends TeamDefaults {
  homeTeam: TeamPresetTeam;
  awayTeam: TeamPresetTeam;
  name: string;
  updatedAt: number;
}

export interface SavedTeam {
  name: string;
  team: TeamPresetTeam;
  updatedAt: number;
}

export interface ClockState {
  timeRemaining: number;
  isRunning: boolean;
  lastUpdate: number;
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
  preshow?: {
    view: "teams" | "home" | "away";
    rosterPage: number;
    faceoffAt: number | null;
    rotation?: { enabled: boolean; intervalSeconds: number; startedAt: number };
  };
  /** A goal on the jumbotron, shown only while the clock is stopped. */
  jumbotronGoalHighlight?: GoalHighlight | null;
  /** A goal in the stream overlay's lower third. */
  streamGoalHighlight?: GoalHighlight | null;
}

/** A user's live game on this server, with its clock and saving state. */
export interface UserContext {
  gameState: GameState;
  // The saved_games row this context autosaves into. null only for a brand-new
  // user who has never created a game — nothing is persisted until they do.
  gameId: string | null;
  clockInterval: NodeJS.Timeout | null;
  lastPersistedAt: number;
  // When screens were last sent the running clock, by a clock sync or a full update.
  lastClockSyncAt: number;
  // When the clock last started, so stopping it can't take back time from before then.
  // null when it's stopped, or was already running when this server loaded the game.
  clockStartedAt: number | null;
}
