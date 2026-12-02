// The game events screens send over their socket: changes to the game, the clock, and
// starting or opening a game. Each runs behind a per-socket rate limit and an error guard,
// so one client can't slow the server down or take it down for everyone else.
import type { Server, Socket } from "socket.io";
import type { Logger } from "pino";
import type { GamePatch } from "../utils/gamePatch.ts";
import { createSavedGame, getSavedGame, setUserConfig } from "../db/database.ts";
import { operatorRoom } from "./operatorAccess.ts";
import type { ConfigWithFallback } from "./userConfigRoutes.ts";
import type { GameEvent, GameState, Penalty, TeamState, UserContext } from "./gameTypes.ts";

/** The game rules and state handling the events use, which live in serverApp.ts. */
export interface GameServer {
  getUserContext(userId: string): Promise<UserContext>;
  getInitialGameState(userId: string, ignoreSavedState?: boolean): Promise<{ gameState: GameState; fromLegacyState: boolean }>;
  sanitizeGameStateUpdate<T extends Partial<GameState>>(updates: T): T;
  sanitizeGamePatch(raw: unknown): GamePatch | null;
  applyPatchToGame(context: { gameState: GameState }, patch: GamePatch): void;
  syncActivePenaltyStateFromEventLog(state: GameState): GameState;
  syncActivePenaltyEventDetails(state: GameState): void;
  logScoreAndPenaltyChanges(userId: string, gameState: GameState, previousState: GameState, nextState: GameState): void;
  reconcileRunningClock(userId: string, gameState: GameState): void;
  tickTeamPenalties(gameState: GameState, team: TeamState, side: "home" | "away", elapsedMs: number): Penalty[];
  appendEvent(gameState: GameState, event: Omit<GameEvent, "id" | "createdAt">): void;
  createPeriodStartEvent(gameState: GameState): Omit<GameEvent, "id" | "createdAt">;
  emitGameState(userId: string): void;
  emitGameStateTo(socket: Socket, gameState: GameState): void;
  emitActiveGame(userId: string, gameId: string | null): void;
  /** A second operator's saved Stream Deck layout or shortcuts, or null if they can't be read. */
  loadOperatorConfigValue(userId: string, key: ConfigWithFallback): Promise<unknown>;
}

export function registerSocketEvents({
  io,
  game,
  authenticateOperator,
  resetOperatorAccessForNewGame,
  now,
  logger,
  logError,
}: {
  io: Server;
  game: GameServer;
  authenticateOperator: (operatorId: unknown, token: unknown) => Promise<string | null>;
  /** Signs out the second operators of a user's previous game and gives the next one a new PIN. */
  resetOperatorAccessForNewGame: (userId: string) => Promise<void>;
  now: () => number;
  logger: Logger;
  logError: (msg: string, error: unknown, context?: Record<string, unknown>) => void;
}) {
  const {
    getUserContext,
    getInitialGameState,
    sanitizeGameStateUpdate,
    sanitizeGamePatch,
    applyPatchToGame,
    syncActivePenaltyStateFromEventLog,
    syncActivePenaltyEventDetails,
    logScoreAndPenaltyChanges,
    reconcileRunningClock,
    tickTeamPenalties,
    appendEvent,
    createPeriodStartEvent,
    emitGameState,
    emitGameStateTo,
    emitActiveGame,
    loadOperatorConfigValue,
  } = game;

  // Every mutating socket event goes through this: it (a) drops events past a generous
  // per-socket rate so one client spamming events can't peg the event loop, and (b)
  // catches anything the handler throws so a bad/malformed payload can only fail that
  // one event instead of taking down the whole process for every connected user.
  const SOCKET_EVENT_RATE_WINDOW_MS = 10_000;
  const SOCKET_EVENT_RATE_LIMIT = 200;

  function isSocketEventRateLimited(socket: Socket): boolean {
    const nowMs = now();
    const state = socket.data.rateLimit as { windowStart: number; count: number } | undefined;
    if (!state || nowMs - state.windowStart > SOCKET_EVENT_RATE_WINDOW_MS) {
      socket.data.rateLimit = { windowStart: nowMs, count: 1 };
      return false;
    }
    state.count += 1;
    return state.count > SOCKET_EVENT_RATE_LIMIT;
  }

  function onSocketEvent<Args extends unknown[]>(
    socket: Socket,
    event: string,
    handler: (...args: Args) => void | Promise<void>,
  ) {
    socket.on(event, async (...args: Args) => {
      // A client waiting on an ack shouldn't wait forever for an event that was dropped.
      const ack = args[args.length - 1];
      if (isSocketEventRateLimited(socket)) {
        logger.warn({ userId: socket.data.userId, socketId: socket.id, event }, "[Socket] Rate limit exceeded, dropping event");
        if (typeof ack === "function") ack({ ok: false, error: "Rate limited" });
        return;
      }
      try {
        // Events held here resume in the order they arrived, since a promise runs its
        // waiting callbacks in the order they were added.
        if (!(await socket.data.sessionCheck)) {
          if (typeof ack === "function") ack({ ok: false });
          return;
        }
        await handler(...args);
      } catch (error) {
        logError(`[Socket] Unhandled error in "${event}" handler`, error, {
          userId: socket.data.userId,
          socketId: socket.id,
        });
      }
    });
  }

  // A revocation that committed while the handshake was reading its record missed this
  // socket, since it wasn't in the room yet. Check again now that it is. The read can
  // also be older than a revocation that signed this socket out while it was running,
  // so a socket that's gone fails the check too.
  async function checkOperatorSession(socket: Socket): Promise<boolean> {
    try {
      const stillAllowed = await authenticateOperator(
        socket.handshake.auth.operatorId,
        socket.handshake.auth.operatorToken,
      );
      if (!stillAllowed) {
        socket.disconnect(true);
        return false;
      }
      return socket.connected;
    } catch (error) {
      logError("Error re-checking second operator session, disconnecting", error, {
        userId: socket.data.userId,
        socketId: socket.id,
      });
      // Closing the transport, not disconnecting, so the client reconnects and keeps its token.
      socket.conn.close();
      return false;
    }
  }

  // The game has already changed in memory by now, so the clients still have to hear
  // about it. Stopping here would leave them stamping the old game, with every change
  // dropped. A failed write only means a restart comes back to the previous game.
  async function saveActiveGameId(userId: string, gameId: string) {
    try {
      await setUserConfig(userId, "activeGameId", gameId);
    } catch (error) {
      logError("Error saving the active game", error, { userId, gameId });
    }
  }

  // Each game gets its own PIN. Runs while the old game is still live, so no second
  // operator from that game is connected once the new one exists. With no previous
  // game, a PIN set up ahead of the first game carries over to it.
  async function resetOperatorAccessIfGameChanges(userId: string, context: UserContext, nextGameId: string) {
    if (context.gameId !== null && context.gameId !== nextGameId) {
      await resetOperatorAccessForNewGame(userId);
    }
  }

  io.on("connection", async (socket) => {
    const userId = socket.data.userId;
    const isViewer = socket.data.isViewer === true;
    const isOperator = socket.data.isOperator === true;
    const connectedAt = now();
    logger.info(
      { userId, socketId: socket.id, isViewer, isOperator, transport: socket.conn.transport.name },
      "User connected via socket",
    );
    // Screens start on HTTP polling and move to a WebSocket when the network allows it.
    // One that never does is on a network that blocks WebSockets, and is slower for it.
    socket.conn.once("upgrade", () => {
      logger.info({ userId, socketId: socket.id, transport: socket.conn.transport.name }, "Socket upgraded transport");
    });

    // Join a room for this user to enable per-user broadcasts. A second operator joins
    // it after the re-check below, so a session from the previous game can't be sent the
    // next game's state. The sign-out room reaches the socket in the meantime.
    socket.join(isOperator ? operatorRoom(userId) : userId);

    // Every handler below is registered before the first await. Socket.IO discards an
    // event with no listener, and a reconnecting client flushes its buffer on connect.
    socket.data.sessionCheck = isOperator ? checkOperatorSession(socket) : Promise.resolve(true);

    // When the operator pressed a clock button, from the time the client sends with the event.
    // It's limited to between `earliest` and now, so a client with a wrong clock can at worst
    // leave things as they'd have been without it.
    const clockPressTime = (scope: unknown, earliest: number) => {
      const currentTime = now();
      const pressedAt = scope && typeof scope === "object" ? (scope as { at?: unknown }).at : undefined;
      if (typeof pressedAt !== "number" || !Number.isFinite(pressedAt)) return currentTime;
      return Math.min(currentTime, Math.max(earliest, pressedAt));
    };

    // A client names the game each change was made for, so one buffered through a dropped
    // connection or in flight during a switch can't land in the next game. An event that
    // names no game is accepted, so a tab still open across a deploy keeps working.
    const isForAnotherGame = (context: UserContext, scope: unknown, event: string) => {
      const gameId = scope && typeof scope === "object" ? (scope as { gameId?: unknown }).gameId : undefined;
      if (typeof gameId !== "string" || gameId === context.gameId) return false;
      logger.warn({ userId, socketId: socket.id }, `[Socket] Dropped ${event} made for a game that isn't active`);
      return true;
    };

    onSocketEvent(socket, "updateGameState", async (updates: Partial<GameState>) => {
      if (isViewer) {
        logger.warn({ userId, socketId: socket.id }, "[Socket] Unauthorized update attempt from viewer");
        return;
      }
      if (isOperator) {
        logger.warn({ userId, socketId: socket.id }, "[Socket] Refused full state update from second operator");
        return;
      }
      const context = await getUserContext(userId);
      const sanitizedUpdates = sanitizeGameStateUpdate(updates);
      const previousState = { ...context.gameState };
      let nextState: GameState = { ...context.gameState, ...sanitizedUpdates };
      const hasEventLogUpdate = Array.isArray(sanitizedUpdates.eventLog);

      if (hasEventLogUpdate) {
        nextState = syncActivePenaltyStateFromEventLog(nextState);
      }

      context.gameState = nextState;
      if (!hasEventLogUpdate) {
        logScoreAndPenaltyChanges(userId, context.gameState, previousState, nextState);
      }
      syncActivePenaltyEventDetails(context.gameState);

      // updates.clock only ever arrives here from a full-state replacement (loading a
      // saved game, importing a gamesheet) — normal clock control goes through the
      // dedicated startClock/stopClock/setClock handlers below. Reconcile in case the
      // incoming clock was left running against a now-stale lastUpdate timestamp.
      if (updates.clock) {
        context.clockStartedAt = null;
        reconcileRunningClock(userId, context.gameState);
      }

      emitGameState(userId);
    });

    onSocketEvent(socket, "applyGamePatch", async (rawPatch: unknown, ack?: (result: { ok: boolean }) => void) => {
      const respond = typeof ack === "function" ? ack : () => {};
      if (isViewer) {
        logger.warn({ userId, socketId: socket.id }, "[Socket] Unauthorized patch attempt from viewer");
        respond({ ok: false });
        return;
      }
      const patch = sanitizeGamePatch(rawPatch);
      if (!patch) {
        respond({ ok: false });
        return;
      }
      const context = await getUserContext(userId);
      if (isForAnotherGame(context, rawPatch, "applyGamePatch")) {
        respond({ ok: false });
        // The sender has already shown this change, and no broadcast is coming to replace it.
        emitGameStateTo(socket, context.gameState);
        return;
      }
      applyPatchToGame(context, patch);
      if (patch.fields?.clock) {
        context.clockStartedAt = null;
        reconcileRunningClock(userId, context.gameState);
      }
      // The jumbotron only shows a goal while play is stopped.
      if (context.gameState.clock.isRunning) context.gameState.jumbotronGoalHighlight = null;
      // The ack goes first so the client has stopped counting this change as in transit by
      // the time the state that includes it arrives.
      respond({ ok: true });
      emitGameState(userId);
    });

    onSocketEvent(socket, "startClock", async (scope?: unknown) => {
      if (isViewer) {
        logger.warn({ userId, socketId: socket.id }, "[Socket] Unauthorized startClock attempt from viewer");
        return;
      }
      const context = await getUserContext(userId);
      if (isForAnotherGame(context, scope, "startClock")) return;
      const { gameState } = context;
      if (!gameState.clock.isRunning && gameState.clock.timeRemaining > 0) {
        // Started when the operator pressed the button, which can be a while ago if the
        // event waited out a dropped connection. Never before the clock last changed.
        const startedAt = clockPressTime(scope, gameState.clock.lastUpdate);
        gameState.clock.isRunning = true;
        gameState.clock.lastUpdate = startedAt;
        // Play restarting ends a goal on the jumbotron for good, so stopping again doesn't bring it back.
        gameState.jumbotronGoalHighlight = null;
        context.clockStartedAt = startedAt;
        reconcileRunningClock(userId, gameState);
        if (!gameState.clock.isRunning) context.clockStartedAt = null;
        emitGameState(userId);
      }
    });

    onSocketEvent(socket, "stopClock", async (scope?: unknown) => {
      if (isViewer) {
        logger.warn({ userId, socketId: socket.id }, "[Socket] Unauthorized stopClock attempt from viewer");
        return;
      }
      const context = await getUserContext(userId);
      if (isForAnotherGame(context, scope, "stopClock")) return;
      const { gameState } = context;
      if (gameState.clock.isRunning) {
        // Stopped when the operator pressed the button. If the event waited out a dropped
        // connection, the clock has run on since then, so that time is given back.
        const stoppedAt = clockPressTime(scope, context.clockStartedAt ?? gameState.clock.lastUpdate);
        const elapsed = stoppedAt - gameState.clock.lastUpdate;
        gameState.clock.timeRemaining = Math.max(0, gameState.clock.timeRemaining - elapsed);
        // A negative elapsed time gives the penalties that are still running their time back too.
        // One that ran out in between stays ended.
        gameState.homeTeam.penalties = tickTeamPenalties(gameState, gameState.homeTeam, "home", elapsed);
        gameState.awayTeam.penalties = tickTeamPenalties(gameState, gameState.awayTeam, "away", elapsed);
        gameState.clock.isRunning = false;
        // A start pressed later during the same dropout can then go back as far as this.
        gameState.clock.lastUpdate = stoppedAt;
        context.clockStartedAt = null;
        if (context.clockInterval) {
          clearInterval(context.clockInterval);
          context.clockInterval = null;
        }
        emitGameState(userId);
      }
    });

    onSocketEvent(socket, "setClock", async (timeMs: number, scope?: unknown) => {
      if (isViewer) {
        logger.warn({ userId, socketId: socket.id }, "[Socket] Unauthorized setClock attempt from viewer");
        return;
      }
      if (!Number.isFinite(timeMs)) return;
      const context = await getUserContext(userId);
      if (isForAnotherGame(context, scope, "setClock")) return;
      const { gameState } = context;
      gameState.clock.timeRemaining = Math.max(0, timeMs);
      gameState.clock.lastUpdate = now();
      // A stop pressed before this change mustn't give back time from before it.
      if (gameState.clock.isRunning) context.clockStartedAt = gameState.clock.lastUpdate;
      emitGameState(userId);
    });

    onSocketEvent(socket, "clockIncrease", async (scope?: unknown) => {
      if (isViewer) {
        logger.warn({ userId, socketId: socket.id }, "[Socket] Unauthorized clockIncrease attempt from viewer");
        return;
      }
      const context = await getUserContext(userId);
      if (isForAnotherGame(context, scope, "clockIncrease")) return;
      const { gameState } = context;
      gameState.clock.timeRemaining = Math.max(0, gameState.clock.timeRemaining + 1000);
      emitGameState(userId);
    });

    onSocketEvent(socket, "clockDecrease", async (scope?: unknown) => {
      if (isViewer) {
        logger.warn({ userId, socketId: socket.id }, "[Socket] Unauthorized clockDecrease attempt from viewer");
        return;
      }
      const context = await getUserContext(userId);
      if (isForAnotherGame(context, scope, "clockDecrease")) return;
      const { gameState } = context;
      gameState.clock.timeRemaining = Math.max(0, gameState.clock.timeRemaining - 1000);
      emitGameState(userId);
    });

    onSocketEvent(
      socket,
      "startNewGame",
      async (
        teams: { homeTeam?: TeamState; awayTeam?: TeamState } | undefined,
        callback?: (result: { gameId: string }) => void,
      ) => {
        if (isViewer || isOperator) return;
        logger.info({ userId }, "User starting a new game");
        const context = await getUserContext(userId);
        if (context.clockInterval) {
          clearInterval(context.clockInterval);
          context.clockInterval = null;
        }
        let { gameState } = await getInitialGameState(userId, true);
        const teamsPatch: Partial<GameState> = {};
        if (teams?.homeTeam) teamsPatch.homeTeam = teams.homeTeam;
        if (teams?.awayTeam) teamsPatch.awayTeam = teams.awayTeam;
        if (Object.keys(teamsPatch).length > 0) {
          gameState = { ...gameState, ...sanitizeGameStateUpdate(teamsPatch) };
        }
        appendEvent(gameState, createPeriodStartEvent(gameState));
        const name = `${gameState.homeTeam.name} vs ${gameState.awayTeam.name}`.trim() || "New Game";
        const gameId = await createSavedGame(userId, name, JSON.stringify(gameState));
        await resetOperatorAccessIfGameChanges(userId, context, gameId);
        context.gameState = gameState;
        context.gameId = gameId;
        context.clockStartedAt = null;
        await saveActiveGameId(userId, gameId);
        emitGameState(userId);
        emitActiveGame(userId, gameId);
        // Acknowledge directly to the requesting client once the new-game broadcast
        // has gone out, rather than having the client listen for the next arbitrary
        // "gameState" event — a clock still ticking from the outgoing game could
        // otherwise emit its own broadcast in between, racing a generic listener.
        if (typeof callback === "function") callback({ gameId });
      },
    );

    onSocketEvent(
      socket,
      "openGame",
      async (gameId: string, callback?: (result: { ok: boolean; error?: string }) => void) => {
        if (isViewer || isOperator) return;
        if (typeof gameId !== "string" || !gameId) {
          if (typeof callback === "function") callback({ ok: false, error: "Invalid game id" });
          return;
        }
        const saved = await getSavedGame(gameId, userId);
        if (!saved) {
          if (typeof callback === "function") callback({ ok: false, error: "Game not found" });
          return;
        }
        let gameState: GameState;
        try {
          const parsed = JSON.parse(saved.state) as GameState;
          gameState = { ...parsed, ...sanitizeGameStateUpdate(parsed) };
        } catch (e) {
          logError("Error parsing opened saved game state", e, { userId, gameId });
          if (typeof callback === "function") callback({ ok: false, error: "Corrupt saved game" });
          return;
        }
        logger.info({ userId, gameId }, "User opening a saved game");
        const context = await getUserContext(userId);
        await resetOperatorAccessIfGameChanges(userId, context, gameId);
        if (context.clockInterval) {
          clearInterval(context.clockInterval);
          context.clockInterval = null;
        }
        context.gameState = gameState;
        context.gameId = gameId;
        context.clockStartedAt = null;
        await saveActiveGameId(userId, gameId);
        reconcileRunningClock(userId, context.gameState);
        emitGameState(userId);
        emitActiveGame(userId, gameId);
        if (typeof callback === "function") callback({ ok: true });
      },
    );

    socket.on("disconnect", (reason) => {
      // "ping timeout" and "transport close" mean the screen's network went away, as
      // opposed to the page being closed ("client namespace disconnect").
      logger.info(
        { userId, socketId: socket.id, isViewer, isOperator, reason, connectedMs: now() - connectedAt, transport: socket.conn.transport.name },
        "User disconnected from socket",
      );
    });

    if (!(await socket.data.sessionCheck)) return;
    if (isOperator) socket.join(userId);

    let initialContext: UserContext;
    try {
      initialContext = await getUserContext(userId);
    } catch (error) {
      if (!isOperator) throw error;
      logError("Error loading game for second operator, disconnecting", error, { userId, socketId: socket.id });
      // Without a game the client would wait forever. Closing the transport makes it reconnect and try again.
      socket.conn.close();
      return;
    }
    emitGameStateTo(socket, initialContext.gameState);
    socket.emit("activeGame", initialContext.gameId);

    if (isOperator) {
      const [streamDeck, shortcuts] = await Promise.all([
        loadOperatorConfigValue(userId, "streamdeck"),
        loadOperatorConfigValue(userId, "shortcuts"),
      ]);
      socket.emit("operatorConfig", { streamDeck, shortcuts });
    }
  });
}
