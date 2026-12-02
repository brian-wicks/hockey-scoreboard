// Types only the server uses. The game itself is in src/types/game.ts, shared with the app.
import type { GameState, TeamPresetTeam } from "../types/game.ts";

export type * from "../types/game.ts";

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
