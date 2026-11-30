// Saved teams: the defaults a new game starts with, presets of both teams, and the team
// library. Each is stored per user, with a file in the data folder as the starting point
// for someone who hasn't saved their own.
import type { Express, RequestHandler } from "express";
import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { getUserConfig, setUserConfig } from "../db/database.ts";
import { authUserId } from "./authUser.ts";
import type {
  GameState,
  PlayerPosition,
  SavedTeam,
  TeamDefaults,
  TeamIdentity,
  TeamPlayer,
  TeamPreset,
  TeamPresetTeam,
  TeamState,
} from "./gameTypes.ts";

type LogError = (msg: string, error: unknown, context?: Record<string, unknown>) => void;

export function createTeamStore({
  dataDir,
  now,
  randomId,
  logError,
}: {
  dataDir: string;
  now: () => number;
  randomId: () => string;
  logError: LogError;
}) {
  const TEAM_DEFAULTS_FILE = join(dataDir, "team-defaults.json");
  const TEAM_PRESETS_FILE = join(dataDir, "team-presets.json");
  const TEAM_LIBRARY_FILE = join(dataDir, "team-library.json");

  function extractTeamIdentity(team: TeamState): TeamIdentity {
    return {
      name: team.name,
      abbreviation: team.abbreviation,
      logo: team.logo,
      color: team.color,
    };
  }

  function normalizeTeamPlayers(players: unknown): TeamPlayer[] {
    if (!Array.isArray(players)) return [];
    return players.map((player, index) => {
      const raw = (player ?? {}) as Partial<TeamPlayer>;
      const rawPosition = String(raw.position ?? "").toUpperCase();
      const position: PlayerPosition = rawPosition === "C" || rawPosition === "A" || rawPosition === "NM" ? rawPosition : "";
      return {
        id: String(raw.id ?? randomId() ?? `p-${now()}-${index}`),
        jerseyNumber: String(raw.jerseyNumber ?? "")
          .replace(/\D/g, "")
          .slice(0, 2),
        name: String(raw.name ?? "").trim(),
        position,
      };
    });
  }

  function extractPresetTeam(team: TeamState): TeamPresetTeam {
    return {
      ...extractTeamIdentity(team),
      players: normalizeTeamPlayers(team.players),
    };
  }

  function normalizePresetTeam(data: unknown): TeamPresetTeam {
    const raw = (data ?? {}) as Partial<TeamPresetTeam>;
    return {
      name: String(raw.name ?? "").trim(),
      abbreviation: String(raw.abbreviation ?? "").trim(),
      logo: String(raw.logo ?? "").trim(),
      color: String(raw.color ?? "").trim(),
      players: normalizeTeamPlayers(raw.players),
    };
  }

  async function readTeamDefaults(userId: string): Promise<TeamDefaults | null> {
    try {
      const dataStr = await getUserConfig(userId, "team-defaults");
      const data = dataStr ? JSON.parse(dataStr) : null;
      if (!data) {
        // Fallback to global file for initial default if it exists
        if (existsSync(TEAM_DEFAULTS_FILE)) {
          const fileData = JSON.parse(readFileSync(TEAM_DEFAULTS_FILE, "utf-8"));
          return {
            homeTeam: normalizePresetTeam(fileData.homeTeam),
            awayTeam: normalizePresetTeam(fileData.awayTeam),
          } as TeamDefaults;
        }
        return null;
      }
      return {
        homeTeam: normalizePresetTeam(data.homeTeam),
        awayTeam: normalizePresetTeam(data.awayTeam),
      } as TeamDefaults;
    } catch (error) {
      logError("Error reading team defaults", error, { userId });
      return null;
    }
  }

  /** Saves the game's two teams as the ones the next game starts with. */
  async function saveTeamDefaultsFrom(userId: string, gameState: GameState): Promise<void> {
    const defaults: TeamDefaults = {
      homeTeam: extractPresetTeam(gameState.homeTeam),
      awayTeam: extractPresetTeam(gameState.awayTeam),
    };
    await setUserConfig(userId, "team-defaults", JSON.stringify(defaults));
  }

  async function readTeamPresets(userId: string): Promise<TeamPreset[]> {
    try {
      const dataStr = await getUserConfig(userId, "team-presets");
      const data = dataStr ? JSON.parse(dataStr) : null;
      if (!Array.isArray(data)) {
        if (existsSync(TEAM_PRESETS_FILE)) {
          return JSON.parse(readFileSync(TEAM_PRESETS_FILE, "utf-8"));
        }
        return [];
      }
      return data
        .map((preset) => {
          const raw = (preset ?? {}) as Partial<TeamPreset>;
          const name = String(raw.name ?? "").trim();
          if (!name) return null;

          return {
            name,
            homeTeam: normalizePresetTeam(raw.homeTeam),
            awayTeam: normalizePresetTeam(raw.awayTeam),
            updatedAt: typeof raw.updatedAt === "number" ? raw.updatedAt : now(),
          } as TeamPreset;
        })
        .filter((preset): preset is TeamPreset => Boolean(preset));
    } catch (error) {
      logError("Error reading team presets", error, { userId });
      return [];
    }
  }

  async function writeTeamPresets(userId: string, presets: TeamPreset[]): Promise<void> {
    await setUserConfig(userId, "team-presets", JSON.stringify(presets));
  }

  async function readTeamLibrary(userId: string): Promise<SavedTeam[]> {
    try {
      const dataStr = await getUserConfig(userId, "team-library");
      const data = dataStr ? JSON.parse(dataStr) : null;
      if (!Array.isArray(data)) {
        if (existsSync(TEAM_LIBRARY_FILE)) {
          return JSON.parse(readFileSync(TEAM_LIBRARY_FILE, "utf-8"));
        }
        return [];
      }
      return data
        .map((entry) => {
          const raw = (entry ?? {}) as Partial<SavedTeam>;
          const name = String(raw.name ?? "").trim();
          if (!name) return null;
          return {
            name,
            team: normalizePresetTeam(raw.team),
            updatedAt: typeof raw.updatedAt === "number" ? raw.updatedAt : now(),
          } as SavedTeam;
        })
        .filter((entry): entry is SavedTeam => Boolean(entry));
    } catch (error) {
      logError("Error reading team library", error, { userId });
      return [];
    }
  }

  async function writeTeamLibrary(userId: string, teams: SavedTeam[]): Promise<void> {
    await setUserConfig(userId, "team-library", JSON.stringify(teams));
  }

  return {
    normalizeTeamPlayers,
    normalizePresetTeam,
    extractPresetTeam,
    readTeamDefaults,
    saveTeamDefaultsFrom,
    readTeamPresets,
    writeTeamPresets,
    readTeamLibrary,
    writeTeamLibrary,
  };
}

export type TeamStore = ReturnType<typeof createTeamStore>;

/** Takes a preset team's fields onto a team in the game, keeping the game's own where the preset has none. */
function applyPresetTeam(team: TeamState, preset: TeamPresetTeam): TeamState {
  return {
    ...team,
    name: preset.name || team.name,
    abbreviation: preset.abbreviation || team.abbreviation,
    logo: preset.logo ?? team.logo,
    color: preset.color || team.color,
    players: preset.players ?? team.players,
  };
}

export function registerTeamRoutes({
  app,
  authenticate,
  teams,
  getUserContext,
  emitGameState,
  now,
  logError,
}: {
  app: Express;
  authenticate: RequestHandler;
  teams: TeamStore;
  getUserContext: (userId: string) => Promise<{ gameState: GameState }>;
  emitGameState: (userId: string) => void;
  now: () => number;
  logError: LogError;
}) {
  const { normalizePresetTeam, extractPresetTeam } = teams;

  app.get("/api/team-defaults", authenticate, async (req, res) => {
    const userId = authUserId(req);
    const { gameState } = await getUserContext(userId);
    res.json({
      homeTeam: extractPresetTeam(gameState.homeTeam),
      awayTeam: extractPresetTeam(gameState.awayTeam),
    });
  });

  app.post("/api/team-defaults", authenticate, async (req, res) => {
    const userId = authUserId(req);
    try {
      const context = await getUserContext(userId);
      const updates = req.body as Partial<TeamDefaults>;
      if (updates.homeTeam) {
        context.gameState.homeTeam = applyPresetTeam(context.gameState.homeTeam, normalizePresetTeam(updates.homeTeam));
      }
      if (updates.awayTeam) {
        context.gameState.awayTeam = applyPresetTeam(context.gameState.awayTeam, normalizePresetTeam(updates.awayTeam));
      }
      await teams.saveTeamDefaultsFrom(userId, context.gameState);
      emitGameState(userId);
      res.json({ success: true });
    } catch (error) {
      logError("Error saving team defaults", error, { userId });
      res.status(500).json({ success: false, error: "Failed to save team defaults" });
    }
  });

  app.get("/api/team-presets", authenticate, async (req, res) => {
    res.json(await teams.readTeamPresets(authUserId(req)));
  });

  app.post("/api/team-presets", authenticate, async (req, res) => {
    const userId = authUserId(req);
    try {
      const context = await getUserContext(userId);
      const payload = req.body as Partial<TeamPreset>;
      const name = String(payload.name ?? "").trim();
      if (!name) {
        return res.status(400).json({ success: false, error: "Preset name is required" });
      }

      const homeTeam = payload.homeTeam ? normalizePresetTeam(payload.homeTeam) : extractPresetTeam(context.gameState.homeTeam);
      const awayTeam = payload.awayTeam ? normalizePresetTeam(payload.awayTeam) : extractPresetTeam(context.gameState.awayTeam);

      const presets = await teams.readTeamPresets(userId);
      const existingIndex = presets.findIndex((preset) => preset.name.toLowerCase() === name.toLowerCase());
      const nextPreset: TeamPreset = { name, homeTeam, awayTeam, updatedAt: now() };
      if (existingIndex >= 0) {
        presets[existingIndex] = nextPreset;
      } else {
        presets.push(nextPreset);
      }

      await teams.writeTeamPresets(userId, presets);
      res.json({ success: true, presets });
    } catch (error) {
      logError("Error saving team preset", error, { userId });
      res.status(500).json({ success: false, error: "Failed to save team preset" });
    }
  });

  app.delete<{ name: string }>("/api/team-presets/:name", authenticate, async (req, res) => {
    const userId = authUserId(req);
    try {
      const name = decodeURIComponent(req.params.name);
      const presets = await teams.readTeamPresets(userId);
      const filtered = presets.filter((preset) => preset.name.toLowerCase() !== name.toLowerCase());
      await teams.writeTeamPresets(userId, filtered);
      res.json({ success: true, presets: filtered });
    } catch (error) {
      logError("Error deleting team preset", error, { userId });
      res.status(500).json({ success: false, error: "Failed to delete team preset" });
    }
  });

  app.get("/api/teams", authenticate, async (req, res) => {
    res.json(await teams.readTeamLibrary(authUserId(req)));
  });

  app.post("/api/teams", authenticate, async (req, res) => {
    const userId = authUserId(req);
    try {
      const context = await getUserContext(userId);
      const payload = req.body as Partial<SavedTeam>;
      const name = String(payload.name ?? "").trim();
      if (!name) {
        return res.status(400).json({ success: false, error: "Team name is required" });
      }

      const team = payload.team ? normalizePresetTeam(payload.team) : extractPresetTeam(context.gameState.homeTeam);
      const library = await teams.readTeamLibrary(userId);
      const existingIndex = library.findIndex((entry) => entry.name.toLowerCase() === name.toLowerCase());
      const nextEntry: SavedTeam = { name, team, updatedAt: now() };
      if (existingIndex >= 0) {
        library[existingIndex] = nextEntry;
      } else {
        library.push(nextEntry);
      }

      await teams.writeTeamLibrary(userId, library);
      res.json({ success: true, teams: library });
    } catch (error) {
      logError("Error saving team entry", error, { userId });
      res.status(500).json({ success: false, error: "Failed to save team entry" });
    }
  });

  app.delete<{ name: string }>("/api/teams/:name", authenticate, async (req, res) => {
    const userId = authUserId(req);
    try {
      const name = decodeURIComponent(req.params.name);
      const library = await teams.readTeamLibrary(userId);
      const filtered = library.filter((entry) => entry.name.toLowerCase() !== name.toLowerCase());
      await teams.writeTeamLibrary(userId, filtered);
      res.json({ success: true, teams: filtered });
    } catch (error) {
      logError("Error deleting team entry", error, { userId });
      res.status(500).json({ success: false, error: "Failed to delete team entry" });
    }
  });
}
