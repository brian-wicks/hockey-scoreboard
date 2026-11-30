import type { StateCreator } from "zustand";
import { apiBaseUrl } from "./api";
import type { StoreState, TeamPresetTeam, TeamState } from "./types";

type LibraryActions = Pick<
  StoreState,
  "loadSavedGames" | "openGame" | "deleteGame" | "startNewGame" | "loadTeamLibrary" | "saveTeamToLibrary" | "deleteTeamFromLibrary"
>;

/** Saved games and the team library. */
export const createLibraryActions: StateCreator<StoreState, [], [], LibraryActions> = (set, get) => ({
  loadSavedGames: async () => {
    const { user } = get();
    if (!user) {
      console.warn("loadSavedGames called but no user is logged in");
      return;
    }
    try {
      const token = await user.getIdToken();
      const apiUrl = apiBaseUrl();
      const response = await fetch(`${apiUrl}/api/games`, {
        headers: { "Authorization": `Bearer ${token}` }
      });
      if (!response.ok) {
        const errorText = await response.text();
        console.error(`Failed to load saved games: ${response.status} ${response.statusText}`, errorText);
        return;
      }
      const data = await response.json();
      if (Array.isArray(data)) {
        set({ savedGames: data });
      } else {
        console.error("Received non-array response for saved games:", data);
      }
    } catch (error) {
      console.error("Failed to load saved games:", error);
    }
  },

  openGame: async (id: string) => {
    const { socket } = get();
    if (!socket) return;
    set({ pendingPatches: [] });
    await new Promise<void>((resolve) => {
      socket.emit("openGame", id, (result: { ok: boolean; error?: string }) => {
        if (!result?.ok) {
          console.error(`Failed to open game ${id}:`, result?.error);
        } else {
          set({ undoStack: [] });
        }
        resolve();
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
      }
    } catch (error) {
      console.error("Failed to delete game:", error);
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
