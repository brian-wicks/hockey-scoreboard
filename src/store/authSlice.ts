import type { StateCreator } from "zustand";
import { signInWithPopup, signOut } from "firebase/auth";
import { auth, googleProvider } from "../lib/firebase";
import { isLocalMode } from "../lib/localMode";
import { resetInitialized } from "./connectionSlice";
import { stopWatchingConnection } from "./gameSync";
import type { StoreState } from "./types";

type AuthActions = Pick<StoreState, "setUser" | "setAuthLoading" | "setAuthError" | "login" | "logout">;

/** Signing in and out with Google. */
export const createAuthActions: StateCreator<StoreState, [], [], AuthActions> = (set, get) => ({
  setUser: (user) => set((state) => ({
    user,
    authError: state.isViewer ? state.authError : null
  })),
  setAuthLoading: (authLoading) => set({ authLoading }),
  setAuthError: (authError) => set({ authError, authLoading: false }),

  login: async () => {
    // Local mode is already "signed in" as the local operator (see App.tsx).
    if (isLocalMode() || !auth || !googleProvider) return;
    try {
      set({ authError: null });
      await signInWithPopup(auth, googleProvider);
    } catch (error) {
      console.error("Login failed:", error);
      set({ authError: "Login failed. Please try again." });
    }
  },

  logout: async () => {
    // Signing out of local mode would strand the operator on a sign-in screen
    // that cannot complete without internet.
    if (isLocalMode()) return;
    try {
      const { socket } = get();
      if (socket) {
        socket.disconnect();
      }
      stopWatchingConnection();
      if (auth) await signOut(auth);
      resetInitialized();
      set({ user: null, gameState: null, serverGameState: null, socket: null, isViewer: false, shareId: null, authError: null, savedGames: [], savedGamesStatus: "loading", notice: null, teamLibrary: [], undoStack: [], pendingPatches: [], activeGameId: undefined });
    } catch (error) {
      console.error("Logout failed:", error);
    }
  },
});
