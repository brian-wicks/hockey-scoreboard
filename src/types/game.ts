// The game as the server and every screen share it. The server holds and sends these,
// and the app's store receives them, so both import them from here.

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
