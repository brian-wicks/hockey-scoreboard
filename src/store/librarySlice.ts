import type { StateCreator } from "zustand";
import { apiBaseUrl } from "./api";
import type { StoreState, TeamPresetTeam, TeamState } from "./types";

type LibraryActions = Pick<
  StoreState,
  "loadSavedGames" | "openGame" | "deleteGame" | "startNewGame" | "loadTeamLibrary" | "saveTeamToLibrary" | "deleteTeamFromLibrary"
>;

const OPEN_GAME_TIMEOUT_MS = 15_000;

/** Saved games and the team library. */
export const createLibraryActions: StateCreator<StoreState, [], [], LibraryActions> = (set, get) => ({
  loadSavedGames: async () => {
    const { user } = get();
    if (!user) {
      console.warn("loadSavedGames called but no user is logged in");
      return;
    }
    // Keep showing the list already loaded while refreshing it.
    if (get().savedGamesStatus !== "loaded") set({ savedGamesStatus: "loading" });
    try {
      const token = await user.getIdToken();
      const apiUrl = apiBaseUrl();
      const response = await fetch(`${apiUrl}/api/games`, {
        headers: { "Authorization": `Bearer ${token}` }
      });
      if (!response.ok) {
        const errorText = await response.text();
        console.error(`Failed to load saved games: ${response.status} ${response.statusText}`, errorText);
        set({ savedGamesStatus: "failed" });
        return;
      }
      const data = await response.json();
      if (Array.isArray(data)) {
        set({ savedGames: data, savedGamesStatus: "loaded" });
      } else {
        console.error("Received non-array response for saved games:", data);
        set({ savedGamesStatus: "failed" });
      }
    } catch (error) {
      console.error("Failed to load saved games:", error);
      set({ savedGamesStatus: "failed" });
    }
  },

  openGame: async (id: string) => {
    const { socket } = get();
    if (!socket) {
      get().showNotice("Couldn't open the game because the app isn't connected. Wait for it to reconnect, then try again.");
      return false;
    }
    set({ pendingPatches: [] });
    return new Promise<boolean>((resolve) => {
      let settled = false;
      // Socket.IO holds the request while disconnected, so don't wait on it forever.
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        get().showNotice("The game is taking a long time to open. Check the connection and try again.");
        resolve(false);
      }, OPEN_GAME_TIMEOUT_MS);
      socket.emit("openGame", id, (result: { ok: boolean; error?: string }) => {
        clearTimeout(timer);
        // Even after the timeout, a game that did open mustn't keep the last game's undo steps.
        if (result?.ok) set({ undoStack: [] });
        if (settled) return;
        settled = true;
        if (!result?.ok) {
          console.error(`Failed to open game ${id}:`, result?.error);
          get().showNotice("Couldn't open the game. Refresh the list and try again.");
        }
        resolve(Boolean(result?.ok));
      });
    });
  },

  deleteGame: async (id: string) => {
    const { user } = get();
    if (!user) return;
    try {
      const token = await user.getIdToken();
      const apiUrl = apiBaseUrl();
      const response = await fetch(`${apiUrl}/api/games/${id}`, {
        method: "DELETE",
        headers: { "Authorization": `Bearer ${token}` }
      });
      if (response.ok) {
        await get().loadSavedGames();
      } else {
        const errorText = await response.text();
        console.error(`Failed to delete game: ${response.status} ${response.statusText}`, errorText);
        get().showNotice("Couldn't delete the game. Try again.");
      }
    } catch (error) {
      console.error("Failed to delete game:", error);
      get().showNotice("Couldn't delete the game. Check the connection and try again.");
    }
  },

  startNewGame: async (teams?: { homeTeam: TeamState; awayTeam: TeamState }) => {
    const { socket } = get();
    if (!socket) return;
    await new Promise<void>((resolve) => {
      // The server creates and saves the new game, then acks — team sanitization
      // and persistence happen atomically server-side, rather than this racing a
      // separate updateState call against a clock tick from the outgoing game.
      set({ pendingPatches: [] });
      socket.emit("startNewGame", teams, () => {
        set({ undoStack: [] });
        resolve();
      });
    });
  },

  loadTeamLibrary: async () => {
    const { user } = get();
    if (!user) return;
    try {
      const token = await user.getIdToken();
      const apiUrl = apiBaseUrl();
      const response = await fetch(`${apiUrl}/api/teams`, {
        headers: { "Authorization": `Bearer ${token}` }
      });
      if (!response.ok) {
        console.error(`Failed to load team library: ${response.status} ${response.statusText}`);
        return;
      }
      const data = await response.json();
      if (Array.isArray(data)) {
        set({ teamLibrary: data });
      }
    } catch (error) {
      console.error("Failed to load team library:", error);
    }
  },

  saveTeamToLibrary: async (name: string, team: TeamPresetTeam) => {
    const { user } = get();
    if (!user) return;
    try {
      const token = await user.getIdToken();
      const apiUrl = apiBaseUrl();
      const response = await fetch(`${apiUrl}/api/teams`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`
        },
        body: JSON.stringify({ name, team }),
      });
      if (!response.ok) {
        throw new Error(`Failed to save team: ${response.status} ${response.statusText}`);
      }
      const data = await response.json();
      if (Array.isArray(data?.teams)) {
        set({ teamLibrary: data.teams });
      }
    } catch (error) {
      console.error("Failed to save team to library:", error);
      throw error;
    }
  },

  deleteTeamFromLibrary: async (name: string) => {
    const { user } = get();
    if (!user) return;
    try {
      const token = await user.getIdToken();
      const apiUrl = apiBaseUrl();
      const response = await fetch(`${apiUrl}/api/teams/${encodeURIComponent(name)}`, {
        method: "DELETE",
        headers: { "Authorization": `Bearer ${token}` }
      });
      if (!response.ok) {
        throw new Error(`Failed to delete team: ${response.status} ${response.statusText}`);
      }
      const data = await response.json();
      if (Array.isArray(data?.teams)) {
        set({ teamLibrary: data.teams });
      }
    } catch (error) {
      console.error("Failed to delete team from library:", error);
      throw error;
    }
  },
});
