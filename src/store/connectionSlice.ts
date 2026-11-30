import type { StateCreator } from "zustand";
import { io } from "socket.io-client";
import { OPERATOR_SESSION_ENDED_ERROR } from "../lib/operatorAccess";
import { INVALID_SHARE_LINK_ERROR } from "../lib/shareNames";
import { apiBaseUrl, socketUrl } from "./api";
import { withMissingDefaultShortcuts } from "./defaults";
import {
  applyClockSync,
  noteServerMessage,
  receiveActiveGame,
  receiveClockSync,
  receiveGameState,
  retryRefusedConnection,
  serverTimeFrom,
  watchConnection,
} from "./gameSync";
import { clearOperatorToken, loadCachedGameId, loadCachedState, loadOperatorToken, saveOperatorToken } from "./localCache";
import type { ClockSync, GameState, KeyboardShortcut, StoreState, StreamDeckConfig } from "./types";

type ConnectionActions = Pick<
  StoreState,
  "connect" | "connectViewer" | "connectOperator" | "submitOperatorPin" | "ensureInitialized"
>;

let hasInitialized = false;

/** Lets ensureInitialized start again, after signing out. */
export const resetInitialized = () => {
  hasInitialized = false;
};

/**
 * Connecting to the server as the signed-in owner, a viewer with a share link, or a second
 * operator, and keeping each connection's game up to date.
 */
export const createConnectionActions: StateCreator<StoreState, [], [], ConnectionActions> = (set, get) => ({
  connectOperator: (operatorId: string, token: string) => {
    get().socket?.disconnect();
    set({ operatorAuth: { status: "connecting" } });

    const socket = io(socketUrl(), {
      auth: { operatorId, operatorToken: token },
      transports: ["polling", "websocket"],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
    });
    watchConnection(socket, { role: "operator" });

    const endSession = () => {
      clearOperatorToken(operatorId);
      socket.disconnect();
      set({
        socket: null,
        isConnected: false,
        gameState: null,
        serverGameState: null,
        activeGameId: undefined,
        undoStack: [],
        pendingPatches: [],
        operatorAuth: { status: "needs-pin", sessionEnded: true },
      });
    };

    socket.on("connect", () => {
      set({ isConnected: true, operatorAuth: { status: "connected" } });
    });

    socket.on("disconnect", (reason: string) => {
      // Socket.IO won't reconnect by itself after this reason, and the owner only
      // disconnects a second operator when signing them out.
      if (reason === "io server disconnect") {
        endSession();
        return;
      }
      set({ isConnected: false, pendingPatches: [] });
    });

    socket.on("connect_error", (error: Error) => {
      if (error.message === OPERATOR_SESSION_ENDED_ERROR) {
        endSession();
        return;
      }
      set({ isConnected: false });
      // A database fault during the handshake shouldn't leave the second operator stuck.
      retryRefusedConnection(socket, get);
    });

    socket.on("gameState", (state: GameState) => {
      receiveGameState(state, get, set);
    });

    socket.on("clockSync", (sync: ClockSync) => {
      receiveClockSync(sync, get, set);
    });

    socket.on("activeGame", (gameId: string | null) => {
      receiveActiveGame(gameId, get, set);
    });

    socket.on("operatorConfig", (config: { streamDeck: StreamDeckConfig | null; shortcuts: KeyboardShortcut[] | null }) => {
      if (config.streamDeck?.buttons) set({ streamDeckConfig: config.streamDeck });
      if (Array.isArray(config.shortcuts)) set({ keyboardShortcuts: withMissingDefaultShortcuts(config.shortcuts) });
    });

    set({ socket, isConnected: socket.connected });
  },

  submitOperatorPin: async (pin: string) => {
    const { operatorId } = get();
    if (!operatorId) return;
    set({ operatorAuth: { status: "submitting" } });
    try {
      const apiUrl = apiBaseUrl();
      const response = await fetch(`${apiUrl}/api/operator/${encodeURIComponent(operatorId)}/session`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin }),
      });
      const data = await response.json().catch(() => ({}));
      if (response.ok && typeof data.token === "string") {
        saveOperatorToken(operatorId, data.token);
        get().connectOperator(operatorId, data.token);
      } else if (response.status === 401) {
        set({ operatorAuth: { status: "wrong-pin", attemptsLeft: data.attemptsLeft } });
      } else if (response.status === 429) {
        set({ operatorAuth: { status: "locked", retryAfterSeconds: data.retryAfterSeconds } });
      } else if (response.status === 404) {
        set({ operatorAuth: { status: "not-found" } });
      } else if (response.status === 409) {
        set({ operatorAuth: { status: "no-pin" } });
      } else {
        set({ operatorAuth: { status: "error" } });
      }
    } catch (error) {
      console.error("Failed to check operator PIN:", error);
      set({ operatorAuth: { status: "error" } });
    }
  },

  connectViewer: async (shareId: string) => {
    set({ shareId, isViewer: true, authLoading: true, authError: null });

    // Disconnect existing socket if any
    get().socket?.disconnect();

    const socket = io(socketUrl(), {
      auth: { shareId },
      transports: ["polling", "websocket"],
      reconnection: true,
      // Share links often drive an unattended overlay or jumbotron, so keep trying for as
      // long as the page is open rather than freezing after a short outage.
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
    });
    watchConnection(socket, { role: "viewer", shareId });

    let socketDelivered = false;
    const receive = (state: GameState) => {
      noteServerMessage(state.clock);
      set({ gameState: state, serverGameState: state, authLoading: false, authError: null, ...serverTimeFrom(state.serverTime, get) });
    };
    const showInvalidLink = (message = "Invalid or expired share link") => {
      set({ authError: message, authLoading: false });
      socket.disconnect();
    };

    socket.on("connect", () => {
      set({ isConnected: true, authLoading: false, authError: null });
    });

    socket.on("disconnect", () => {
      set({ isConnected: false });
    });

    // These screens are often in front of an audience, so a connection problem only shows as
    // "Connecting..." (or the last score) while the socket keeps trying. Only a link that
    // doesn't exist gets an error page.
    socket.on("connect_error", (error) => {
      console.error("Viewer connection error:", error.message);
      set({ isConnected: false });
      if (error.message === INVALID_SHARE_LINK_ERROR) {
        showInvalidLink();
        return;
      }
      retryRefusedConnection(socket, get);
    });

    socket.on("gameState", (state: GameState) => {
      socketDelivered = true;
      receive(state);
    });

    socket.on("clockSync", (sync: ClockSync) => {
      const current = get().gameState;
      if (current) receive({ ...applyClockSync(current, sync), serverTime: sync.serverTime });
    });

    set({ socket, isConnected: socket.connected });

    // Load initial state via API as well to be fast
    try {
      const apiUrl = apiBaseUrl();
      const response = await fetch(`${apiUrl}/api/share/${shareId}/state`);
      if (response.ok) {
        const state = await response.json();
        // Whatever the socket sent is newer.
        if (!socketDelivered) receive(state);
      } else if (response.status === 404) {
        const data = await response.json().catch(() => ({}));
        showInvalidLink(data.error);
      }
      // Any other failure, like a server restarting, is left to the socket, which keeps trying.
    } catch (error) {
      console.error("Failed to load the shared scoreboard, still trying to connect:", error);
    }
  },

  connect: async () => {
    const { user } = get();
    if (!user) return;

    try {
      set({ authError: null });

      // Disconnect existing socket if any
      if (get().socket) {
        get().socket?.disconnect();
      }


      const socket = io(socketUrl(), {
        // A function (rather than a static token) is re-invoked on every reconnection
        // attempt, not just the initial connect — without this, a socket that drops
        // after the ~1hr Firebase ID token lifetime would retry forever with the same
        // stale token and never reconnect.
        auth: (cb) => {
          user.getIdToken().then((token) => cb({ token })).catch(() => cb({ token: null }));
        },
        transports: ["polling", "websocket"],
        reconnection: true,
        reconnectionAttempts: Infinity,
        reconnectionDelay: 1000,
      });
      watchConnection(socket, { role: "owner" });

      socket.on("connect", () => {
        set({ isConnected: true, authError: null, authLoading: false });
      });

      socket.on("disconnect", () => {
        // Anything sent before the drop will never be confirmed. It either reached the server
        // and is in the state it sends on reconnect, or it's gone. Changes made while offline
        // are queued by the socket and added after this.
        set({ isConnected: false, pendingPatches: [] });
      });

      socket.on("connect_error", (error) => {
        console.error("Connection error:", error.message);
        set({ isConnected: false, authLoading: false });
        // A dropped or unreachable server only shows as "Connection lost" while Socket.IO
        // keeps trying. A refusal, like a token the server couldn't check, is shown, and
        // tried again with a fresh token.
        if (!socket.active) {
          set({ authError: `Connection error: ${error.message}` });
          retryRefusedConnection(socket, get);
        }
      });

      socket.on("gameState", (state: GameState) => {
        receiveGameState(state, get, set);
      });

      socket.on("clockSync", (sync: ClockSync) => {
        receiveClockSync(sync, get, set);
      });

      socket.on("activeGame", (gameId: string | null) => {
        receiveActiveGame(gameId, get, set);
      });

      set({ socket, isConnected: socket.connected });
    } catch (error) {
      console.error("Failed to connect to socket:", error);
      set({ authLoading: false, authError: "Failed to connect to server" });
    }
  },

  ensureInitialized: () => {
    if (hasInitialized) return;
    
    // Check for share ID in URL
    const pathParts = window.location.pathname.split("/");
    // Checked before the signed-in user, so this route never uses the owner's account.
    if (pathParts[1] === "operate" && pathParts[2]) {
      const operatorId = pathParts[2];
      hasInitialized = true;
      set({ isOperator: true, operatorId, authLoading: false });
      const token = loadOperatorToken(operatorId);
      if (token) get().connectOperator(operatorId, token);
      return;
    }

    const shareIndex = pathParts.indexOf("share");
    if (shareIndex !== -1 && pathParts[shareIndex + 1]) {
      // Names are stored in lowercase, so a link typed with capitals still finds its game.
      const shareId = pathParts[shareIndex + 1].toLowerCase();
      hasInitialized = true;
      get().connectViewer(shareId);
      return;
    }

    const { user } = get();
    if (!user) return; // Wait for user to be available
    
    hasInitialized = true;
    if (!get().gameState) {
      // A cached game is only live on screen along with its ID, because a change made
      // on it with no ID would be accepted by whichever game the server has moved on to.
      const cachedGameId = loadCachedGameId();
      const cached = cachedGameId ? loadCachedState() : null;
      if (cached) {
        set({ gameState: cached, activeGameId: cachedGameId });
      }
    }
    get().connect();
    void get().loadShortcuts();
    void get().loadStreamDeckConfig();
    void get().loadSavedGames();
    void get().loadTeamLibrary();
  },
});
