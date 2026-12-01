import type { StateCreator } from "zustand";
import { apiBaseUrl } from "./api";
import { defaultShortcuts, withMissingDefaultShortcuts } from "./defaults";
import type { KeyboardShortcut, StoreState, StreamDeckButton } from "./types";

type SettingsActions = Pick<
  StoreState,
  "updateShortcut" | "resetShortcuts" | "loadShortcuts" | "updateStreamDeckButton" | "loadStreamDeckConfig"
>;

/** The owner's keyboard shortcuts and Stream Deck layout, saved to the server. */
export const createSettingsActions: StateCreator<StoreState, [], [], SettingsActions> = (set, get) => ({
  updateShortcut: async (index: number, shortcut: KeyboardShortcut) => {
    const { user } = get();
    if (!user) return;

    const previousShortcuts = get().keyboardShortcuts;
    const shortcuts = [...previousShortcuts];
    shortcuts[index] = shortcut;
    set({ keyboardShortcuts: shortcuts });

    try {
      const token = await user.getIdToken();
      // Use relative path if BASE_URL matches origin
      const apiUrl = apiBaseUrl();

      // Save to server
      const response = await fetch(`${apiUrl}/api/shortcuts`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`
        },
        body: JSON.stringify(shortcuts),
      });
      if (!response.ok) {
        throw new Error(`Failed to save shortcuts: ${response.status} ${response.statusText}`);
      }
    } catch (error) {
      // Roll back the optimistic update so the UI doesn't keep showing a change
      // that never actually made it to the server — otherwise it would silently
      // revert only on the next reload, with no indication anything went wrong.
      console.error("Failed to save shortcuts:", error);
      set({ keyboardShortcuts: previousShortcuts });
      get().showNotice("Couldn't save the keyboard shortcut, so it's back to how it was. Check the connection and try again.");
    }
  },

  resetShortcuts: async () => {
    const { user } = get();
    if (!user) return;

    const previousShortcuts = get().keyboardShortcuts;
    set({ keyboardShortcuts: [...defaultShortcuts] });

    try {
      const token = await user.getIdToken();
      const apiUrl = apiBaseUrl();

      // Save to server
      const response = await fetch(`${apiUrl}/api/shortcuts`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`
        },
        body: JSON.stringify(defaultShortcuts),
      });
      if (!response.ok) {
        throw new Error(`Failed to reset shortcuts: ${response.status} ${response.statusText}`);
      }
    } catch (error) {
      console.error("Failed to reset shortcuts:", error);
      set({ keyboardShortcuts: previousShortcuts });
      get().showNotice("Couldn't reset the keyboard shortcuts. Check the connection and try again.");
    }
  },

  loadShortcuts: async () => {
    const { user } = get();
    if (!user) return;

    try {
      const token = await user.getIdToken();
      const apiUrl = apiBaseUrl();
      const response = await fetch(`${apiUrl}/api/shortcuts`, {
        headers: { "Authorization": `Bearer ${token}` }
      });
      const data = await response.json();
      if (data && Array.isArray(data)) {
        set({ keyboardShortcuts: withMissingDefaultShortcuts(data) });
      }
    } catch (error) {
      console.error("Failed to load shortcuts from server:", error);
    }
  },

  updateStreamDeckButton: async (index: number, button: StreamDeckButton) => {
    const { user } = get();
    if (!user) return;

    const previousConfig = get().streamDeckConfig;
    const config = { ...previousConfig };
    config.buttons = [...config.buttons];
    config.buttons[index] = button;
    set({ streamDeckConfig: config });

    try {
      const token = await user.getIdToken();
      const apiUrl = apiBaseUrl();

      // Save to server
      const response = await fetch(`${apiUrl}/api/streamdeck`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`
        },
        body: JSON.stringify(config),
      });
      if (!response.ok) {
        throw new Error(`Failed to save Stream Deck config: ${response.status} ${response.statusText}`);
      }
    } catch (error) {
      console.error("Failed to save Stream Deck config:", error);
      set({ streamDeckConfig: previousConfig });
      get().showNotice("Couldn't save the Stream Deck button, so it's back to how it was. Check the connection and try again.");
    }
  },

  loadStreamDeckConfig: async () => {
    const { user } = get();
    if (!user) return;

    try {
      const token = await user.getIdToken();
      const apiUrl = apiBaseUrl();
      const response = await fetch(`${apiUrl}/api/streamdeck`, {
        headers: { "Authorization": `Bearer ${token}` }
      });
      const data = await response.json();
      if (data && data.buttons) {
        set({ streamDeckConfig: data });
      }
    } catch (error) {
      console.error("Failed to load Stream Deck config from server:", error);
    }
  },
});
