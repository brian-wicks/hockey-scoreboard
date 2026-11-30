import express from "express";
import { createServer } from "http";
import { randomUUID } from "crypto";
import { Server, Socket } from "socket.io";
import { fileURLToPath } from "url";
import { dirname, join, resolve } from "path";
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "fs";
import { initializeApp, cert } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import pino from "pino";
import pinoHttp from "pino-http";
import * as Sentry from "@sentry/node";
import { isLocalModeEnv, LOCAL_USER_ID } from "./src/lib/localMode.ts";
import { applyGamePatch, type GamePatch, type PenaltyPatch, type TeamPatch } from "./src/utils/gamePatch.ts";
import { requestLogSerializers } from "./src/server/requestLogging.ts";
import { assessConnectionReport, createSentryBudget, sanitizeConnectionReport } from "./src/server/connectionReports.ts";
import { createLanAccess, DEFAULT_LAN_PORT, lanAddresses } from "./src/server/localNetwork.ts";
import { createObsLink, DEFAULT_OBS_PORT, ObsError } from "./src/server/obsLink.ts";
import { operatorRoom, registerOperatorAccess } from "./src/server/operatorAccess.ts";
import { fetchRemoteLogo, LogoFetchError } from "./src/server/logoProxy.ts";
import { OPERATOR_SESSION_ENDED_ERROR } from "./src/lib/operatorAccess.ts";
import { INVALID_SHARE_LINK_ERROR, isValidShareName, normalizeShareName } from "./src/lib/shareNames.ts";
import {
  getUserConfig, 
  setUserConfig, 
  getGameState,
  getShareUserId,
  getUserIdShare,
  setUserIdShare,
  claimShareId,
  getSavedGames,
  getSavedGame,
  createSavedGame,
  updateSavedGame,
  deleteSavedGame,
  pingDatabase
} from "./src/db/database.ts";

// Structured JSON logs — PM2 already captures stdout to file, so this makes
// those files greppable/parseable instead of loose printf-style lines. Silenced
// by default under the test runner so the (very verbose) per-request logs don't
// bury real test failures in the output.
const logger = pino({
  level: process.env.LOG_LEVEL ?? (process.env.NODE_ENV === "test" ? "silent" : "info"),
});

// Pairs a local structured log with a Sentry event for errors worth alerting on
// (storage/parsing failures, not expected-in-normal-operation auth rejections).
function logError(msg: string, error: unknown, context?: Record<string, unknown>) {
  logger.error({ err: error, ...context }, msg);
  Sentry.captureException(error, context ? { extra: context } : undefined);
}

// What a device on the rink's network is told when it tries to act as the desktop app's owner.
const LOCAL_OWNER_ONLY_ERROR = "Authentication error: Only the computer running the app can open the control panel";
const LAN_ACCESS_CONFIG_KEY = "lanAccess";
const OBS_CONFIG_KEY = "obs";

// Initialize Firebase Admin
let serviceAccount = process.env.FIREBASE_SERVICE_ACCOUNT
  ? JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)
  : null;

if (serviceAccount && serviceAccount.private_key) {
  serviceAccount.private_key = serviceAccount.private_key.replace(/\\n/g, '\n');
}

if (serviceAccount) {
  initializeApp({
    credential: cert(serviceAccount)
  });
} else if (!isLocalModeEnv(process.env)) {
  // Expected in local mode, which never authenticates against Firebase at all.
  logger.warn("FIREBASE_SERVICE_ACCOUNT not found in environment variables. Authentication will fail.");
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

interface Penalty {
  id: string;
  playerNumber: string;
  timeRemaining: number;
  duration: number;
  infraction: string;
}

type EventType =
  | "goal"
  | "goal_revoked"
  | "penalty_added"
  | "penalty_over_notice"
  | "shot_on_goal"
  | "goalie_change"
  | "period_start"
  | "period_end";

interface GameEvent {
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

interface TeamState {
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

type PlayerPosition = "" | "C" | "A" | "NM";

interface TeamPlayer {
  id: string;
  jerseyNumber: string;
  name: string;
  position: PlayerPosition;
}

interface TeamIdentity {
  name: string;
  abbreviation: string;
  logo: string;
  color: string;
}

interface TeamPresetTeam extends TeamIdentity {
  players: TeamPlayer[];
}

interface TeamDefaults {
  homeTeam: TeamPresetTeam;
  awayTeam: TeamPresetTeam;
}

interface TeamPreset extends TeamDefaults {
  homeTeam: TeamPresetTeam;
  awayTeam: TeamPresetTeam;
  name: string;
  updatedAt: number;
}

interface SavedTeam {
  name: string;
  team: TeamPresetTeam;
  updatedAt: number;
}

interface ClockState {
  timeRemaining: number;
  isRunning: boolean;
  lastUpdate: number;
}

interface GameState {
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
  jumbotronGoalHighlight?: {
    team: "home" | "away";
    scorer: string;
    assist1?: string;
    assist2?: string;
    expiresAt: number;
  } | null;
}

export interface ScoreboardServerOptions {
  dataDir?: string;
  /** The port the desktop app tries first for devices on the network. */
  lanPort?: number;
  /** Decides whether a serious connection report can go to Sentry. Defaults to the free plan budget. */
  sentryBudget?: (sessionId: string) => boolean;
  /** Where the built client lives. Packaged builds serve it from outside the app bundle. */
  clientDir?: string;
  now?: () => number;
  randomId?: () => string;
}

export function createScoreboardServer(options: ScoreboardServerOptions = {}) {
  const dataDir = options.dataDir ?? __dirname;
  // Resolved to absolute: res.sendFile below rejects a relative path outright,
  // which would 500 every client route rather than serving index.html.
  const clientDir = resolve(options.clientDir ?? join(__dirname, "dist"));
  const now = options.now ?? Date.now;
  const randomId = options.randomId ?? (() => randomUUID());
  // Offline single-operator mode — see src/lib/localMode.ts for what it trades away.
  const localMode = isLocalModeEnv(process.env);
  if (localMode) {
    logger.warn("[Local mode] Authentication is disabled; every request runs as the local operator.");
  }

  const SHORTCUTS_FILE = join(dataDir, "shortcuts.json");
  const STREAMDECK_FILE = join(dataDir, "streamdeck.json");
  const TEAM_DEFAULTS_FILE = join(dataDir, "team-defaults.json");
  const TEAM_PRESETS_FILE = join(dataDir, "team-presets.json");
  const TEAM_LIBRARY_FILE = join(dataDir, "team-library.json");
  const PDF_LAYOUT_FILE = join(dataDir, "gamesheet-layout.json");

  const app = express();

  // Trust the first hop (reverse proxy) so req.ip / rate limiting see the real client IP.
  // The desktop app has no proxy in front of it, and a device on the rink's network could
  // otherwise pick its own address for the rate limiters with an X-Forwarded-For header.
  if (!localMode) app.set("trust proxy", 1);

  // Structured request logger (method/url/status/response time as JSON per request).
  app.use(pinoHttp({ logger, serializers: requestLogSerializers }));

  // signInWithPopup's cross-window relay (separate from the popup window itself) loads
  // Google's gapi client script and an invisible iframe hosted at the Firebase project's
  // authDomain — both need explicit CSP allowances or the whole flow fails before the
  // popup ever opens, reported back as a generic auth/internal-error. authDomain is
  // read from the env at startup rather than hardcoded so this isn't tied to one project.
  const firebaseAuthDomain = process.env.VITE_FIREBASE_AUTH_DOMAIN;

  app.use(helmet({
    // The SPA has no external script sources of its own, so script-src stays locked to
    // 'self' plus apis.google.com for Firebase's gapi-based popup relay (see above).
    // style-src needs 'unsafe-inline' for React's inline style={{...}} (used for
    // dynamic team colors) plus fonts.googleapis.com for the Google Fonts stylesheet
    // import in index.css; font-src needs fonts.gstatic.com for the actual font
    // files it references. img-src is broad (https:/data:) because team logos and
    // Google profile photos are arbitrary user-supplied URLs, not a fixed allowlist.
    // connect-src covers the Firebase Auth endpoints the SDK calls directly from the
    // page, plus firebasestorage.googleapis.com for team logo uploads/downloads
    // (src/lib/uploadTeamLogo.ts) — without it the browser silently blocks the
    // upload XHR client-side (no network request even reaches Storage); frame-src
    // covers the authDomain iframe above (the popup window itself runs in its own
    // origin/CSP context, so it isn't governed by this page's CSP at all) — plus
    // blob:, which the gamesheet PDF layout editor needs for its live preview (it
    // renders a generated PDF via URL.createObjectURL into an <iframe>).
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "https://apis.google.com"],
        styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
        fontSrc: ["'self'", "https://fonts.gstatic.com", "data:"],
        imgSrc: ["'self'", "data:", "https:"],
        connectSrc: [
          "'self'",
          "https://identitytoolkit.googleapis.com",
          "https://securetoken.googleapis.com",
          "https://apis.google.com",
          "https://firebasestorage.googleapis.com",
        ],
        frameSrc: firebaseAuthDomain
          ? ["'self'", "blob:", `https://${firebaseAuthDomain}`]
          : ["'self'", "blob:", "https://*.firebaseapp.com"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'self'"],
        // Devices on the rink's network load the desktop app over plain HTTP, where
        // asking for HTTPS would leave them with a blank page.
        ...(localMode ? { upgradeInsecureRequests: null } : {}),
      },
    },
    strictTransportSecurity: !localMode,
    // Helmet's default COOP (same-origin) cuts off the opener's connection to the
    // signInWithPopup auth window — Google sign-in still succeeds, but the app never
    // hears about it and reports auth/popup-closed-by-user. same-origin-allow-popups
    // keeps COOP's cross-origin isolation while still letting window.opener talk to
    // popups this page opens.
    crossOriginOpenerPolicy: { policy: "same-origin-allow-popups" },
  }));

  // Only the app's own origin (and, outside production, the Vite dev server) may
  // call the API or open a socket. The client never uses cookies (Bearer tokens /
  // handshake auth tokens instead), so credentials: true isn't needed.
  const allowedOrigins = new Set(
    [
      process.env.VITE_BASE_URL,
      process.env.NODE_ENV !== "production" ? "http://localhost:5173" : null,
      process.env.NODE_ENV !== "production" ? "http://127.0.0.1:5173" : null,
    ].filter((value): value is string => Boolean(value))
  );
  const corsOriginCheck: cors.CorsOptions["origin"] = (origin, callback) => {
    // No Origin header means a same-origin request or a non-browser client (curl, server-to-server).
    if (!origin || allowedOrigins.has(origin)) {
      callback(null, true);
      return;
    }
    callback(new Error("Not allowed by CORS"));
  };

  // Scoped to /api rather than applied globally: the SPA's own bundle is served
  // with crossorigin script/link tags, which makes browsers send an Origin header
  // even for same-origin loads. Applying this origin check to static asset
  // serving rejected the app's own JS/CSS with 403 whenever it was reached via
  // any origin other than the exact VITE_BASE_URL (a LAN IP, a different port, a
  // tunnel) — a blank white page with no client-visible error.
  // A device on the rink's network loads the desktop app from the network listener, by
  // whatever address it used, so there the page's own origin is the one that's allowed.
  // Those requests never act as the owner (see src/server/localNetwork.ts).
  const sameHostOrigin = (req: { headers: { host?: string } }): cors.CorsOptions["origin"] => (origin, callback) => {
    if (!origin || origin === `http://${req.headers.host}`) {
      callback(null, true);
      return;
    }
    callback(new Error("Not allowed by CORS"));
  };
  const corsFor: cors.CorsOptionsDelegate<express.Request> = (req, callback) => {
    callback(null, { origin: lanAccess.isLanRequest(req) ? sameHostOrigin(req) : corsOriginCheck });
  };
  app.use("/api", cors(corsFor));
  app.use((err: unknown, req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (err instanceof Error && err.message === "Not allowed by CORS") {
      res.status(403).json({ error: "Not allowed by CORS" });
      return;
    }
    next(err);
  });
  app.use(express.json());

  // Unauthenticated and outside the rate limiter below so uptime monitors can poll
  // it freely without eating into the API's abuse-protection budget.
  app.get("/api/health", async (req, res) => {
    const dbOk = await pingDatabase();
    res.status(dbOk ? 200 : 503).json({
      status: dbOk ? "ok" : "error",
      uptimeSeconds: Math.round(process.uptime()),
      db: dbOk ? "ok" : "unreachable",
    });
  });

  // Broad safety net against scripted abuse of the REST API.
  const apiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 600,
    standardHeaders: true,
    legacyHeaders: false,
  });
  app.use("/api", apiLimiter);

  // Share links are unauthenticated by design, so creating one is limited more
  // tightly than general API traffic.
  const shareCreationLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    standardHeaders: true,
    legacyHeaders: false,
  });

  const httpServer = createServer(app);
  const lanAccess = createLanAccess({ httpServer, preferredPort: options.lanPort ?? DEFAULT_LAN_PORT });
  // OBS set up from the desktop app (src/server/obsLink.ts).
  const obsLink = localMode
    ? createObsLink({
        load: () => getUserConfig(LOCAL_USER_ID, OBS_CONFIG_KEY),
        save: (value) => setUserConfig(LOCAL_USER_ID, OBS_CONFIG_KEY, value),
        logger,
      })
    : null;
  const io = new Server(httpServer, {
    cors: (req, callback) => {
      callback(null, {
        origin: lanAccess.isLanRequest(req) ? sameHostOrigin(req) : corsOriginCheck,
        methods: ["GET", "POST"],
      });
    },
    allowEIO3: true,
    transports: ["polling", "websocket"]
  });

  // Per-user contexts
  interface UserContext {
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
  const userContexts = new Map<string, UserContext>();
  // Guards getUserContext's first-touch creation: getInitialGameState now awaits a
  // DB read, so two concurrent first-touches for the same user (a socket connecting
  // while an HTTP request for the same user is in flight) could otherwise each build
  // and .set() their own UserContext, silently dropping one. Callers awaiting the
  // same in-flight promise instead removes that race.
  const userContextInit = new Map<string, Promise<UserContext>>();

  // Returns fromLegacyState so callers that also need to know whether the state
  // came from the pre-refactor singleton blob (to migrate it) don't have to
  // re-fetch getGameState themselves — see loadActiveGame below.
  async function getInitialGameState(
    userId: string,
    ignoreSavedState = false,
  ): Promise<{ gameState: GameState; fromLegacyState: boolean }> {
    if (!ignoreSavedState) {
      const savedState = await getGameState(userId);
      if (savedState) {
        try {
          const parsed = JSON.parse(savedState) as GameState;
          return { gameState: { ...parsed, ...sanitizeGameStateUpdate(parsed) }, fromLegacyState: true };
        } catch (e) {
          logError("Error parsing saved game state", e, { userId });
        }
      }
    }

    const persistedDefaults = ignoreSavedState ? null : await readTeamDefaults(userId);
    return {
      gameState: {
        homeTeam: persistedDefaults ? { ...baseHomeTeam, ...persistedDefaults.homeTeam } : baseHomeTeam,
        awayTeam: persistedDefaults ? { ...baseAwayTeam, ...persistedDefaults.awayTeam } : baseAwayTeam,
        clock: {
          timeRemaining: 20 * 60 * 1000,
          isRunning: false,
          lastUpdate: now(),
        },
        period: "1st",
        eventLog: [],
        overlayVisible: true,
        overlayLayout: "main",
        jumbotronGradientsEnabled: true,
        lowerThird: { active: false, title: "", subtitle: "" },
        preshow: {
          view: "teams",
          rosterPage: 0,
          faceoffAt: null,
          rotation: { enabled: false, intervalSeconds: 30, startedAt: 0 },
        },
        jumbotronGoalHighlight: null,
      },
      fromLegacyState: false,
    };
  }

  // A stored/loaded gameState can have the clock left running with a stale
  // lastUpdate timestamp (server restarted mid-period, or a saved game/imported
  // gamesheet was captured without stopping the clock first). Reconcile elapsed
  // time against that stale timestamp and resume ticking so the clock and
  // penalties don't silently freeze, or overshoot to 0 on the next natural tick.
  function reconcileRunningClock(userId: string, gameState: GameState) {
    if (!gameState.clock.isRunning) return;

    const currentTime = now();
    const elapsed = currentTime - gameState.clock.lastUpdate;
    gameState.clock.timeRemaining = Math.max(0, gameState.clock.timeRemaining - elapsed);
    gameState.clock.lastUpdate = currentTime;
    gameState.homeTeam.penalties = tickTeamPenalties(gameState, gameState.homeTeam, "home", elapsed);
    gameState.awayTeam.penalties = tickTeamPenalties(gameState, gameState.awayTeam, "away", elapsed);

    if (gameState.clock.timeRemaining <= 0) {
      gameState.clock.timeRemaining = 0;
      appendEvent(gameState, createPeriodEndEvent(gameState));
      gameState.clock.isRunning = false;
    } else {
      startClockInterval(userId);
    }
  }

  // Every game is now its own saved_games row from creation — "the live game" is
  // just whichever row activeGameId (a per-user config value) currently points at.
  // A user who connects with no activeGameId yet is either pre-migration (still has
  // an old singleton user_game_state blob, which gets promoted into a real saved_games
  // row here, once, the first time they connect post-rollout) or genuinely new.
  async function loadActiveGame(userId: string): Promise<{ gameState: GameState; gameId: string | null }> {
    const activeGameId = await getUserConfig(userId, "activeGameId");
    if (activeGameId) {
      const saved = await getSavedGame(activeGameId, userId);
      if (saved) {
        try {
          const parsed = JSON.parse(saved.state) as GameState;
          return { gameState: { ...parsed, ...sanitizeGameStateUpdate(parsed) }, gameId: activeGameId };
        } catch (e) {
          logError("Error parsing active saved game state", e, { userId, gameId: activeGameId });
        }
      }
      // activeGameId pointed at a row that's gone or unparsable — fall through below.
    }

    const { gameState, fromLegacyState } = await getInitialGameState(userId);
    if (fromLegacyState) {
      const name = `${gameState.homeTeam.name} vs ${gameState.awayTeam.name}`;
      const newId = await createSavedGame(userId, name, JSON.stringify(gameState));
      await setUserConfig(userId, "activeGameId", newId);
      return { gameState, gameId: newId };
    }
    return { gameState, gameId: null };
  }

  async function getUserContext(userId: string): Promise<UserContext> {
    const existing = userContexts.get(userId);
    if (existing) return existing;

    let pending = userContextInit.get(userId);
    if (!pending) {
      pending = (async () => {
        const { gameState, gameId } = await loadActiveGame(userId);
        const context: UserContext = {
          gameState,
          gameId,
          clockInterval: null,
          lastPersistedAt: 0,
          lastClockSyncAt: 0,
          clockStartedAt: null,
        };
        userContexts.set(userId, context);
        reconcileRunningClock(userId, gameState);
        return context;
      })();
      userContextInit.set(userId, pending);
    }
    try {
      return await pending;
    } finally {
      userContextInit.delete(userId);
    }
  }

  const baseHomeTeam: TeamState = {
    name: "Team A",
    abbreviation: "TMA",
    score: 0,
    shots: 0,
    timeouts: 1,
    logo: "",
    color: "#3b82f6",
    penalties: [],
    players: [],
  };

  const baseAwayTeam: TeamState = {
    name: "Team B",
    abbreviation: "TMB",
    score: 0,
    shots: 0,
    timeouts: 1,
    logo: "",
    color: "#ef4444",
    penalties: [],
    players: [],
  };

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

  function normalizePenalties(penalties: unknown): Penalty[] {
    if (!Array.isArray(penalties)) return [];
    return penalties
      .filter((penalty): penalty is Record<string, unknown> => penalty !== null && typeof penalty === "object")
      .map((raw) => ({
        id: String(raw.id ?? randomId()),
        playerNumber: String(raw.playerNumber ?? ""),
        timeRemaining: typeof raw.timeRemaining === "number" && Number.isFinite(raw.timeRemaining) ? raw.timeRemaining : 0,
        duration: typeof raw.duration === "number" && Number.isFinite(raw.duration) ? raw.duration : 0,
        infraction: String(raw.infraction ?? ""),
      }));
  }

  function sanitizeTeamPatch(patch: unknown): Partial<TeamState> | undefined {
    if (!patch || typeof patch !== "object" || Array.isArray(patch)) return undefined;
    const raw = patch as Record<string, unknown>;
    const result: Record<string, unknown> = { ...raw };
    if ("players" in raw) result.players = normalizeTeamPlayers(raw.players);
    if ("penalties" in raw) result.penalties = normalizePenalties(raw.penalties);
    return result as Partial<TeamState>;
  }

  /**
   * Socket payloads (and, defensively, whatever was last persisted to the DB) are
   * untrusted — downstream code assumes homeTeam/awayTeam.penalties, .players, and
   * eventLog are always arrays and indexes into them without checking. A malformed
   * shape used to throw synchronously with nothing catching it, which took the whole
   * process down (killing every connected user's session, not just the sender's).
   * This coerces those fields to safe values instead of letting garbage in.
   */
  function sanitizeGameStateUpdate<T extends Partial<GameState>>(updates: T): T {
    const sanitized: T = { ...updates };

    if ("homeTeam" in updates) {
      const patch = sanitizeTeamPatch(updates.homeTeam);
      if (patch) {
        sanitized.homeTeam = patch as T["homeTeam"];
      } else {
        delete sanitized.homeTeam;
      }
    }

    if ("awayTeam" in updates) {
      const patch = sanitizeTeamPatch(updates.awayTeam);
      if (patch) {
        sanitized.awayTeam = patch as T["awayTeam"];
      } else {
        delete sanitized.awayTeam;
      }
    }

    if ("eventLog" in updates) {
      if (Array.isArray(updates.eventLog)) {
        sanitized.eventLog = updates.eventLog.filter(
          (event): event is GameEvent => event !== null && typeof event === "object",
        ) as T["eventLog"];
      } else {
        delete sanitized.eventLog;
      }
    }

    return sanitized;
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

  async function writeTeamDefaults(userId: string, defaults: TeamDefaults): Promise<void> {
    await setUserConfig(userId, "team-defaults", JSON.stringify(defaults));
  }

  async function readPdfLayout(userId: string): Promise<unknown | null> {
    try {
      const dataStr = await getUserConfig(userId, "pdf-layout");
      if (dataStr) return JSON.parse(dataStr);

      if (existsSync(PDF_LAYOUT_FILE)) {
        return JSON.parse(readFileSync(PDF_LAYOUT_FILE, "utf-8"));
      }
      return null;
    } catch (error) {
      logError("Error reading PDF layout", error, { userId });
      return null;
    }
  }

  async function writePdfLayout(userId: string, layout: unknown): Promise<void> {
    await setUserConfig(userId, "pdf-layout", JSON.stringify(layout));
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

  function formatClockTime(timeRemainingMs: number): string {
    const totalSeconds = Math.ceil(Math.max(0, timeRemainingMs) / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return `${minutes}:${seconds.toString().padStart(2, "0")}`;
  }

  function createBaseEvent(gameState: GameState, type: EventType, team: "home" | "away"): Omit<GameEvent, "id" | "createdAt"> {
    return {
      type,
      team,
      period: gameState.period,
      clockTime: formatClockTime(gameState.clock.timeRemaining),
    };
  }

  function createPeriodStartEvent(gameState: GameState): Omit<GameEvent, "id" | "createdAt"> {
    return {
      type: "period_start",
      team: "home",
      period: gameState.period,
      clockTime: formatClockTime(gameState.clock.timeRemaining),
      readOnly: true,
    };
  }

  function createPeriodEndEvent(gameState: GameState): Omit<GameEvent, "id" | "createdAt"> {
    return {
      type: "period_end",
      team: "home",
      period: gameState.period,
      clockTime: "0:00",
      readOnly: true,
      note: "End of period",
    };
  }

  function appendEvent(gameState: GameState, event: Omit<GameEvent, "id" | "createdAt">) {
    gameState.eventLog = [
      ...gameState.eventLog,
      {
        id: randomId(),
        createdAt: now(),
        ...event,
      },
    ];
  }

  function getMostRecentGoalDetails(gameState: GameState, team: "home" | "away"): Pick<GameEvent, "scorer" | "assist1" | "assist2"> {
    const latestGoal = [...gameState.eventLog]
      .reverse()
      .find((event) => event.type === "goal" && event.team === team);
    return {
      scorer: latestGoal?.scorer ?? "",
      assist1: latestGoal?.assist1 ?? "",
      assist2: latestGoal?.assist2 ?? "",
    };
  }

  function getPenaltyDiff(previous: Penalty[] = [], next: Penalty[] = []) {
    const prevById = new Map((previous || []).map((penalty) => [penalty.id, penalty]));
    const nextById = new Map((next || []).map((penalty) => [penalty.id, penalty]));
    const added = (next || []).filter((penalty) => !prevById.has(penalty.id));
    const removed = (previous || []).filter((penalty) => !nextById.has(penalty.id));
    return { added, removed };
  }

  function logGoalChange(gameState: GameState, side: "home" | "away", delta: number) {
    for (let i = 0; i < Math.abs(delta); i += 1) {
      if (delta > 0) {
        appendEvent(gameState, createBaseEvent(gameState, "goal", side));
      } else {
        appendEvent(gameState, {
          ...createBaseEvent(gameState, "goal_revoked", side),
          ...getMostRecentGoalDetails(gameState, side),
        });
      }
    }
  }

  function logPenaltyAdded(gameState: GameState, side: "home" | "away", penalty: Penalty) {
    appendEvent(gameState, {
      ...createBaseEvent(gameState, "penalty_added", side),
      penaltyId: penalty.id,
      penaltyDurationMs: penalty.duration,
      playerNumber: penalty.playerNumber,
      infraction: penalty.infraction,
    });
  }

  function logScoreAndPenaltyChanges(userId: string, gameState: GameState, previousState: GameState, nextState: GameState) {
    logGoalChange(gameState, "home", nextState.homeTeam.score - previousState.homeTeam.score);
    logGoalChange(gameState, "away", nextState.awayTeam.score - previousState.awayTeam.score);

    const homePenaltyDiff = getPenaltyDiff(previousState.homeTeam.penalties, nextState.homeTeam.penalties);
    homePenaltyDiff.added.forEach((penalty) => logPenaltyAdded(gameState, "home", penalty));
    homePenaltyDiff.removed.forEach((penalty) => closePenaltyEvent(gameState, "home", penalty, "manual"));

    const awayPenaltyDiff = getPenaltyDiff(previousState.awayTeam.penalties, nextState.awayTeam.penalties);
    awayPenaltyDiff.added.forEach((penalty) => logPenaltyAdded(gameState, "away", penalty));
    awayPenaltyDiff.removed.forEach((penalty) => closePenaltyEvent(gameState, "away", penalty, "manual"));
  }

  function sanitizePenaltyPatch(raw: unknown): PenaltyPatch | undefined {
    if (!raw || typeof raw !== "object") return undefined;
    const patch = raw as Record<string, unknown>;
    const asList = (value: unknown) => (Array.isArray(value) ? (value as Record<string, unknown>[]) : []);
    const updated = asList(patch.updated)
      .filter((entry) => entry && typeof entry.id === "string" && entry.changes && typeof entry.changes === "object")
      .map((entry) => {
        const changes = entry.changes as Record<string, unknown>;
        const safe: Partial<Penalty> = {};
        if (typeof changes.playerNumber === "string") safe.playerNumber = changes.playerNumber;
        if (typeof changes.infraction === "string") safe.infraction = changes.infraction;
        if (Number.isFinite(changes.timeRemaining)) safe.timeRemaining = changes.timeRemaining as number;
        if (Number.isFinite(changes.duration)) safe.duration = changes.duration as number;
        return { id: entry.id as string, changes: safe };
      });
    const removed = asList(patch.removed)
      .filter((entry) => entry && typeof entry.id === "string")
      .map((entry) => ({ id: entry.id as string, reason: entry.reason === "deleted" ? ("deleted" as const) : ("manual" as const) }));
    return { added: normalizePenalties(patch.added), updated, removed };
  }

  function sanitizeGamePatch(raw: unknown): GamePatch | null {
    if (!raw || typeof raw !== "object") return null;
    const input = raw as Record<string, unknown>;
    if (typeof input.opId !== "string" || !input.opId) return null;
    const patch: GamePatch = { opId: input.opId.slice(0, 64) };
    if (typeof input.undoOf === "string") patch.undoOf = input.undoOf.slice(0, 64);
    if (input.noLog === true) patch.noLog = true;

    if (input.fields && typeof input.fields === "object") {
      const { homeTeam: _home, awayTeam: _away, eventLog: _log, gameId: _gameId, ...fields } = input.fields as Record<string, unknown>;
      patch.fields = fields as GamePatch["fields"];
    }

    for (const side of ["home", "away"] as const) {
      const rawTeam = input[side];
      if (!rawTeam || typeof rawTeam !== "object") continue;
      const team = rawTeam as Record<string, unknown>;
      const teamPatch: TeamPatch = {};
      const set = sanitizeTeamPatch(team.set);
      if (set) {
        const { score: _score, shots: _shots, penalties: _penalties, ...identity } = set;
        teamPatch.set = identity as TeamPatch["set"];
      }
      if (Number.isInteger(team.scoreDelta)) teamPatch.scoreDelta = team.scoreDelta as number;
      if (Number.isInteger(team.shotsDelta)) teamPatch.shotsDelta = team.shotsDelta as number;
      teamPatch.penalties = sanitizePenaltyPatch(team.penalties);
      patch[side] = teamPatch;
    }

    if (input.events && typeof input.events === "object") {
      const events = input.events as Record<string, unknown>;
      const asList = (value: unknown) => (Array.isArray(value) ? (value as Record<string, unknown>[]) : []);
      patch.events = {
        added: asList(events.added).filter((event) => event && typeof event.id === "string") as unknown as GameEvent[],
        updated: asList(events.updated)
          .filter((entry) => entry && typeof entry.id === "string" && entry.changes && typeof entry.changes === "object")
          .map((entry) => {
            const { id: _id, opId: _opId, ...changes } = entry.changes as Record<string, unknown>;
            return { id: entry.id as string, changes };
          }),
        removed: (Array.isArray(events.removed) ? events.removed : []).filter((id): id is string => typeof id === "string"),
      };
    }
    return patch;
  }

  /**
   * Applies what one operator changed to the current game and logs the events that follow
   * from it, tagging them with the patch so that undoing it can remove exactly those events.
   */
  function applyPatchToGame(context: { gameState: GameState }, patch: GamePatch) {
    const previous = context.gameState;
    const gameState = applyGamePatch(previous as never, patch) as unknown as GameState;
    context.gameState = gameState;

    if (patch.undoOf) {
      reopenRestoredPenalties(gameState, patch);
    } else if (!patch.noLog) {
      const loggedBefore = new Set(gameState.eventLog.map((event) => event.id));
      for (const side of ["home", "away"] as const) {
        const teamPatch = patch[side];
        if (!teamPatch) continue;
        const teamKey = side === "home" ? "homeTeam" : "awayTeam";
        logGoalChange(gameState, side, gameState[teamKey].score - previous[teamKey].score);

        const previousById = new Map(previous[teamKey].penalties.map((penalty) => [penalty.id, penalty]));
        for (const penalty of teamPatch.penalties?.added ?? []) {
          if (!previousById.has(penalty.id)) logPenaltyAdded(gameState, side, penalty);
        }
        for (const { id, reason } of teamPatch.penalties?.removed ?? []) {
          const penalty = previousById.get(id);
          if (penalty && reason === "manual") closePenaltyEvent(gameState, side, penalty, "manual");
        }
      }
      gameState.eventLog = gameState.eventLog.map((event) =>
        loggedBefore.has(event.id) ? event : { ...event, opId: patch.opId },
      );
    }

    const editedEventIds = new Set((patch.events?.updated ?? []).map((entry) => entry.id));
    const touchesPenaltyEvents = gameState.eventLog.some((event) => event.type === "penalty_added" && editedEventIds.has(event.id));
    context.gameState = touchesPenaltyEvents ? syncActivePenaltyStateFromEventLog(gameState) : gameState;
    syncActivePenaltyEventDetails(context.gameState);
  }

  // Undoing "end penalty" or "delete penalty" puts the penalty back on the clock, so its
  // event has to read as still running again.
  function reopenRestoredPenalties(gameState: GameState, patch: GamePatch) {
    for (const side of ["home", "away"] as const) {
      for (const penalty of patch[side]?.penalties?.added ?? []) {
        const isItsEvent = (event: GameEvent) => event.type === "penalty_added" && event.team === side && event.penaltyId === penalty.id;
        if (!gameState.eventLog.some(isItsEvent)) {
          logPenaltyAdded(gameState, side, penalty);
          continue;
        }
        gameState.eventLog = gameState.eventLog.map((event) => {
          if (!isItsEvent(event)) return event;
          const { endClockTime: _end, removalReason: _reason, ...open } = event;
          return open;
        });
      }
    }
  }

  function syncActivePenaltyEventDetails(state: GameState) {
    const activePenalties = new Map<string, Penalty>();
    (state.homeTeam.penalties || []).forEach((penalty) => activePenalties.set(`home:${penalty.id}`, penalty));
    (state.awayTeam.penalties || []).forEach((penalty) => activePenalties.set(`away:${penalty.id}`, penalty));

    state.eventLog = (state.eventLog || []).map((event) => {
      if (event.type !== "penalty_added" || !event.penaltyId) {
        return event;
      }
      const activePenalty = activePenalties.get(`${event.team}:${event.penaltyId}`);
      if (!activePenalty) {
        return event;
      }
      return {
        ...event,
        playerNumber: activePenalty.playerNumber,
        infraction: activePenalty.infraction,
        penaltyDurationMs: activePenalty.duration,
      };
    });
  }

  function syncActivePenaltyStateFromEventLog(state: GameState): GameState {
    const applyTeam = (teamKey: "homeTeam" | "awayTeam", side: "home" | "away"): TeamState => {
      const activeEventsByPenaltyId = new Map(
        state.eventLog
          .filter((event) => event.type === "penalty_added" && event.team === side && event.penaltyId && !event.endClockTime)
          .map((event) => [event.penaltyId as string, event]),
      );

      const existingById = new Map<string, Penalty>();
      (state[teamKey].penalties || []).forEach((penalty) => existingById.set(penalty.id, penalty));

      // When the client supplies a full eventLog update, treat it as authoritative for
      // which penalties are currently active (penalty_added without endClockTime).
      const nextPenalties: Penalty[] = [];
      activeEventsByPenaltyId.forEach((sourceEvent, penaltyId) => {
        const existing = existingById.get(penaltyId);
        const duration = sourceEvent.penaltyDurationMs ?? existing?.duration ?? 120000;
        const playerNumber = (sourceEvent.playerNumber ?? existing?.playerNumber ?? "").replace(/\D/g, "").slice(0, 2);
        const infraction = sourceEvent.infraction ?? existing?.infraction ?? "";
        const timeRemaining = existing?.timeRemaining ?? duration;

        nextPenalties.push({
          id: penaltyId,
          duration,
          timeRemaining,
          playerNumber,
          infraction,
        });
      });

      return {
        ...state[teamKey],
        penalties: nextPenalties,
      };
    };

    return {
      ...state,
      homeTeam: applyTeam("homeTeam", "home"),
      awayTeam: applyTeam("awayTeam", "away"),
    };
  }

  function tickTeamPenalties(gameState: GameState, team: TeamState, side: "home" | "away", elapsedMs: number): Penalty[] {
    const nextPenalties: Penalty[] = [];

    team.penalties.forEach((penalty) => {
      // Time given back (a negative elapsedMs) never takes a penalty past its full length.
      const nextRemaining =
        elapsedMs < 0 && penalty.duration > 0
          ? Math.min(penalty.duration, Math.max(penalty.timeRemaining, penalty.timeRemaining - elapsedMs))
          : Math.max(0, penalty.timeRemaining - elapsedMs);
      if (nextRemaining > 100) {
        nextPenalties.push({ ...penalty, timeRemaining: nextRemaining });
        return;
      }

      closePenaltyEvent(gameState, side, penalty, "expired");
    });

    return nextPenalties;
  }

  function closePenaltyEvent(gameState: GameState, side: "home" | "away", penalty: Penalty, reason: "manual" | "expired") {
    const eventIndex = [...gameState.eventLog]
      .map((event, index) => ({ event, index }))
      .reverse()
      .find(({ event }) => event.type === "penalty_added" && event.team === side && event.penaltyId === penalty.id && !event.endClockTime)?.index;

    const endClockTime = formatClockTime(gameState.clock.timeRemaining);

    if (typeof eventIndex === "number") {
      gameState.eventLog = gameState.eventLog.map((event, index) =>
        index === eventIndex
          ? {
              ...event,
              playerNumber: penalty.playerNumber,
              infraction: penalty.infraction,
              endClockTime,
              removalReason: reason,
            }
          : event,
      );
    }

    appendEvent(gameState, {
      ...createBaseEvent(gameState, "penalty_over_notice", side),
      penaltyId: penalty.id,
      playerNumber: penalty.playerNumber,
      infraction: penalty.infraction,
      removalReason: reason,
      note: "Penalty is over",
      readOnly: true,
    });
  }

  function buildGameStatePayload(gameState: GameState) {
    return { ...gameState, serverTime: now() };
  }

  // The clock tick runs 10x/second while a clock is running; a synchronous
  // better-sqlite3 write on every tick would block the event loop for every
  // connected user. Ticks pass throttlePersist so the DB write happens at most once
  // per PERSIST_THROTTLE_MS — reconcileRunningClock() already recovers the exact
  // elapsed time from a stale persisted lastUpdate on reload/restart, so the bounded
  // staleness this introduces is safe.
  const PERSIST_THROTTLE_MS = 1000;

  // Screens count a running clock down by themselves, so between full updates a tick
  // only sends the clock this often, to correct drift and show the screen is still connected.
  const CLOCK_SYNC_INTERVAL_MS = 1000;

  // Every caller already holds (or has just awaited) this user's context, so this
  // reads it straight from the map rather than going through the async
  // getUserContext — keeping this function itself synchronous is what lets the
  // clock tick call it without ever waiting on a network round trip.
  function emitGameState(userId: string, options: { throttlePersist?: boolean } = {}) {
    const context = userContexts.get(userId)!;
    io.to(userId).emit("gameState", buildGameStatePayload(context.gameState));
    context.lastClockSyncAt = now();
    persistGameState(userId, context, options);
  }

  // The clock and penalty times alone. Sending the whole game on every tick, with both
  // rosters and the event log, was enough traffic to swamp a rink's wifi.
  function emitClockSync(userId: string) {
    const context = userContexts.get(userId)!;
    const { gameState } = context;
    const penaltyTimes = (team: TeamState) => team.penalties.map(({ id, timeRemaining }) => ({ id, timeRemaining }));
    io.to(userId).emit("clockSync", {
      clock: gameState.clock,
      penalties: { home: penaltyTimes(gameState.homeTeam), away: penaltyTimes(gameState.awayTeam) },
      serverTime: now(),
    });
    context.lastClockSyncAt = now();
  }

  function persistGameState(userId: string, context: UserContext, options: { throttlePersist?: boolean }) {
    const currentTime = now();
    if (
      context.gameId &&
      (!options.throttlePersist || currentTime - context.lastPersistedAt >= PERSIST_THROTTLE_MS)
    ) {
      // Mark persisted before the write resolves (not after) — otherwise a slow
      // write would let further ticks slip past the throttle window and pile up
      // concurrent writes for the same user. Fire-and-forget: a stale persisted
      // lastUpdate is safely recovered by reconcileRunningClock() on reload, so a
      // failed/delayed write here is bounded, non-fatal staleness, not correctness
      // bug — and awaiting it here would block the tick loop on a DB round trip.
      context.lastPersistedAt = currentTime;
      updateSavedGame(context.gameId, userId, JSON.stringify(context.gameState)).catch((error) =>
        logError("[Clock] Failed to persist throttled game state", error, { userId, gameId: context.gameId }),
      );
    }
  }

  function emitGameStateTo(socket: Socket, gameState: GameState) {
    socket.emit("gameState", buildGameStatePayload(gameState));
  }

  // Lets the client know which saved game (if any) is currently live, independent
  // of the gameState broadcast — used to gate the Control Panel route and to badge
  // the "open" game in the Dashboard's game list.
  function emitActiveGame(userId: string, gameId: string | null) {
    io.to(userId).emit("activeGame", gameId);
  }

  async function persistCurrentTeamDefaults(userId: string, gameState: GameState): Promise<void> {
    await writeTeamDefaults(userId, {
      homeTeam: extractPresetTeam(gameState.homeTeam),
      awayTeam: extractPresetTeam(gameState.awayTeam),
    });
  }

  // Same reasoning as emitGameState: every caller has already established this
  // user's context (either just inside getUserContext's own creation path, or
  // after an earlier `await getUserContext(userId)` in the calling handler), so
  // this reads the map directly rather than awaiting getUserContext again.
  function startClockInterval(userId: string) {
    const context = userContexts.get(userId)!;
    if (context.clockInterval) {
      clearInterval(context.clockInterval);
    }

    context.clockInterval = setInterval(() => {
      try {
        const { gameState } = context;
        if (gameState.clock.isRunning) {
          const currentTime = now();
          const elapsed = currentTime - gameState.clock.lastUpdate;
          gameState.clock.timeRemaining = Math.max(0, gameState.clock.timeRemaining - elapsed);
          gameState.clock.lastUpdate = currentTime;

          const penaltiesBefore = gameState.homeTeam.penalties.length + gameState.awayTeam.penalties.length;
          gameState.homeTeam.penalties = tickTeamPenalties(gameState, gameState.homeTeam, "home", elapsed);
          gameState.awayTeam.penalties = tickTeamPenalties(gameState, gameState.awayTeam, "away", elapsed);
          const penaltyEnded = gameState.homeTeam.penalties.length + gameState.awayTeam.penalties.length < penaltiesBefore;

          let periodEnded = false;
          if (gameState.clock.timeRemaining <= 0) {
            gameState.clock.timeRemaining = 0;
            appendEvent(gameState, createPeriodEndEvent(gameState));
            gameState.clock.isRunning = false;
            context.clockStartedAt = null;
            periodEnded = true;
            if (context.clockInterval) {
              clearInterval(context.clockInterval);
              context.clockInterval = null;
            }
          }

          // Screens can't tell a penalty or period has ended from the clock alone.
          if (periodEnded || penaltyEnded) {
            emitGameState(userId, { throttlePersist: !periodEnded });
          } else {
            if (currentTime - context.lastClockSyncAt >= CLOCK_SYNC_INTERVAL_MS) emitClockSync(userId);
            persistGameState(userId, context, { throttlePersist: true });
          }
        }
      } catch (error) {
        // This runs unattended every 100ms outside any request/socket-event context —
        // an uncaught throw here has nothing to catch it and takes the whole process
        // down for every connected user, not just this one. Stop ticking for this user
        // rather than crash the server.
        logError("[Clock] Unhandled error in tick interval, stopping clock for this user", error, { userId });
        if (context.clockInterval) {
          clearInterval(context.clockInterval);
          context.clockInterval = null;
        }
      }
    }, 100);
  }

  // A user's saved config, or the global file for someone who hasn't saved one.
  async function loadConfigWithFallback(userId: string, key: string, fallbackFile: string): Promise<unknown> {
    const dataStr = await getUserConfig(userId, key);
    if (dataStr) return JSON.parse(dataStr);
    return existsSync(fallbackFile) ? JSON.parse(readFileSync(fallbackFile, "utf-8")) : null;
  }

  async function loadOperatorConfigValue(userId: string, key: string, fallbackFile: string): Promise<unknown> {
    try {
      return await loadConfigWithFallback(userId, key, fallbackFile);
    } catch (error) {
      logError("Error reading config for second operator", error, { userId, key });
      return null;
    }
  }

  // Authentication Middleware for Socket.io
  io.use(async (socket, next) => {
    const token = socket.handshake.auth.token;
    const shareId = socket.handshake.auth.shareId;

    if (shareId) {
      let userId: string | null;
      try {
        userId = await getShareUserId(shareId);
      } catch (error) {
        // A different message from an unknown link, so the screen keeps retrying.
        logError("[Socket] Share link lookup error", error, { socketId: socket.id });
        return next(new Error("Authentication error: Could not check share link"));
      }
      if (userId) {
        socket.data.userId = userId;
        socket.data.isViewer = true;
        logger.info({ shareId, userId, socketId: socket.id }, "[Socket] Auth success: viewer connected via share link");
        return next();
      }
      logger.warn({ shareId, socketId: socket.id }, "[Socket] Auth failed: invalid shareId");
      return next(new Error(INVALID_SHARE_LINK_ERROR));
    }

    if (socket.handshake.auth.operatorId) {
      try {
        const ownerId = await operatorAccess.authenticateHandshake(
          socket.handshake.auth.operatorId,
          socket.handshake.auth.operatorToken,
        );
        if (!ownerId) {
          logger.warn({ socketId: socket.id }, "[Socket] Auth failed: operator session ended");
          return next(new Error(OPERATOR_SESSION_ENDED_ERROR));
        }
        socket.data.userId = ownerId;
        socket.data.isViewer = false;
        socket.data.isOperator = true;
        logger.info({ userId: ownerId, socketId: socket.id }, "[Socket] Auth success: second operator connected");
        return next();
      } catch (error) {
        // A different message from a rejected token, so the client keeps its token and retries.
        logError("[Socket] Operator auth error", error, { socketId: socket.id });
        return next(new Error("Authentication error: Could not check operator session"));
      }
    }

    if (localMode) {
      // Only this computer runs the game. Other devices use share links or second operator access.
      if (!lanAccess.isOwnerRequest(socket.request)) {
        logger.warn({ socketId: socket.id }, "[Socket] Auth failed: owner connection from another device");
        return next(new Error(LOCAL_OWNER_ONLY_ERROR));
      }
      socket.data.userId = LOCAL_USER_ID;
      socket.data.isViewer = false;
      return next();
    }

    if (!token) {
      logger.warn({ socketId: socket.id }, "[Socket] Auth failed: no token provided");
      return next(new Error("Authentication error: Token required"));
    }
    try {
      const decodedToken = await getAuth().verifyIdToken(token);
      socket.data.userId = decodedToken.uid;
      logger.info({ userId: decodedToken.uid, socketId: socket.id }, "[Socket] Auth success");
      next();
    } catch (error) {
      logger.error({ err: error, socketId: socket.id }, "[Socket] Auth error");
      next(new Error("Authentication error: Invalid token"));
    }
  });

  // Authentication Middleware for Express
  const authenticateExpress = async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    // Local mode runs offline, where Firebase can verify nothing — every request
    // is the single local operator. server.ts refuses to start in this mode under
    // NODE_ENV=production, so it can't silently open up a real deployment.
    if (localMode) {
      if (!lanAccess.isOwnerRequest(req)) {
        logger.warn({ method: req.method, url: req.url }, "[Express] Auth failed: owner request from another device");
        res.status(401).json({ error: LOCAL_OWNER_ONLY_ERROR });
        return;
      }
      (req as any).user = { uid: LOCAL_USER_ID };
      next();
      return;
    }

    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith("Bearer ")) {
      logger.warn({ method: req.method, url: req.url }, "[Express] Auth failed: missing or invalid Authorization header");
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    const token = authHeader.split(" ")[1];
    try {
      const decodedToken = await getAuth().verifyIdToken(token);
      (req as any).user = decodedToken;
      next();
    } catch (error) {
      logger.error({ err: error, method: req.method, url: req.url }, "[Express] Auth error");
      res.status(401).json({ error: "Unauthorized" });
    }
  };

  const operatorAccess = registerOperatorAccess({
    app,
    io,
    authenticate: authenticateExpress,
    creationLimiter: shareCreationLimiter,
    // The desktop app's only other devices are on the network, so second operators are
    // off there until network access is turned on.
    isAvailable: () => !localMode || lanAccess.isOn(),
    now,
    logError,
  });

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
      const stillAllowed = await operatorAccess.authenticateHandshake(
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
      await operatorAccess.resetForNewGame(userId);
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
        loadOperatorConfigValue(userId, "streamdeck", STREAMDECK_FILE),
        loadOperatorConfigValue(userId, "shortcuts", SHORTCUTS_FILE),
      ]);
      socket.emit("operatorConfig", { streamDeck, shortcuts });
    }
  });

  app.get("/api/shortcuts", authenticateExpress, async (req, res) => {
    const userId = (req as any).user.uid;
    try {
      res.json(await loadConfigWithFallback(userId, "shortcuts", SHORTCUTS_FILE));
    } catch (error) {
      logError("Error reading shortcuts", error, { userId });
      res.json(null);
    }
  });

  app.post("/api/shortcuts", authenticateExpress, async (req, res) => {
    const userId = (req as any).user.uid;
    if (!Array.isArray(req.body)) {
      res.status(400).json({ success: false, error: "Invalid shortcuts payload" });
      return;
    }
    try {
      await setUserConfig(userId, "shortcuts", JSON.stringify(req.body));
      res.json({ success: true });
    } catch (error) {
      logError("Error saving shortcuts", error, { userId });
      res.status(500).json({ success: false, error: "Failed to save shortcuts" });
    }
  });

  app.get("/api/onboarding", authenticateExpress, async (req, res) => {
    const userId = (req as any).user.uid;
    try {
      const dataStr = await getUserConfig(userId, "onboarding");
      res.json(dataStr ? JSON.parse(dataStr) : {});
    } catch (error) {
      logError("Error loading onboarding state", error, { userId });
      res.status(500).json({ success: false, error: "Failed to load onboarding state" });
    }
  });

  app.post("/api/onboarding", authenticateExpress, async (req, res) => {
    const userId = (req as any).user.uid;
    try {
      await setUserConfig(userId, "onboarding", JSON.stringify(req.body));
      res.json({ success: true });
    } catch (error) {
      logError("Error saving onboarding state", error, { userId });
      res.status(500).json({ success: false, error: "Failed to save onboarding state" });
    }
  });

  // Offline file storage. Firebase Storage is unreachable in local mode, so team
  // logos and gamesheet templates are written next to the local database and
  // served back over the loopback interface instead.
  //
  // Registered only in local mode: this accepts a file from whoever can reach it,
  // and in local mode that's restricted to this machine (start() binds 127.0.0.1).
  // In a normal deployment it must not exist at all.
  if (localMode) {
    const UPLOADS_DIR = join(dataDir, "uploads");

    // Extensions come from this map, never from the client's filename — a name
    // like "../../x.js" or "logo.png.html" must not be able to pick the path or
    // the type the file is later served as.
    const ALLOWED_UPLOAD_TYPES: Record<string, { ext: string; maxBytes: number }> = {
      "image/png": { ext: "png", maxBytes: 3 * 1024 * 1024 },
      "image/jpeg": { ext: "jpg", maxBytes: 3 * 1024 * 1024 },
      "image/webp": { ext: "webp", maxBytes: 3 * 1024 * 1024 },
      "image/gif": { ext: "gif", maxBytes: 3 * 1024 * 1024 },
      "application/pdf": { ext: "pdf", maxBytes: 10 * 1024 * 1024 },
    };
    // SVG is deliberately absent: it can carry script, and these are served from
    // the app's own origin.

    app.post(
      "/api/local-upload",
      authenticateExpress,
      express.raw({ type: Object.keys(ALLOWED_UPLOAD_TYPES), limit: "10mb" }),
      async (req, res) => {
        const userId = (req as any).user.uid;
        const contentType = (req.headers["content-type"] || "").split(";")[0].trim();
        const allowed = ALLOWED_UPLOAD_TYPES[contentType];

        if (!allowed) {
          res.status(415).json({ error: "Unsupported file type" });
          return;
        }
        if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
          res.status(400).json({ error: "Empty upload" });
          return;
        }
        if (req.body.length > allowed.maxBytes) {
          res.status(413).json({ error: "File too large" });
          return;
        }

        try {
          // The uid is server-side (local mode pins it), but keep the path
          // component to a known-safe shape regardless.
          const safeUserId = userId.replace(/[^a-zA-Z0-9_-]/g, "") || "local";
          const dir = join(UPLOADS_DIR, safeUserId);
          mkdirSync(dir, { recursive: true });
          const fileName = `${randomId()}.${allowed.ext}`;
          writeFileSync(join(dir, fileName), req.body);
          res.json({ url: `/uploads/${safeUserId}/${fileName}` });
        } catch (error) {
          logError("Error saving local upload", error, { userId });
          res.status(500).json({ error: "Failed to save file" });
        }
      },
    );

    app.use("/uploads", express.static(UPLOADS_DIR));
  }

  app.get("/api/streamdeck", authenticateExpress, async (req, res) => {
    const userId = (req as any).user.uid;
    try {
      res.json(await loadConfigWithFallback(userId, "streamdeck", STREAMDECK_FILE));
    } catch (error) {
      logError("Error reading Stream Deck config", error, { userId });
      res.json(null);
    }
  });

  app.post("/api/streamdeck", authenticateExpress, async (req, res) => {
    const userId = (req as any).user.uid;
    if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
      res.status(400).json({ success: false, error: "Invalid Stream Deck config" });
      return;
    }
    try {
      await setUserConfig(userId, "streamdeck", JSON.stringify(req.body));
      res.json({ success: true });
    } catch (error) {
      logError("Error saving Stream Deck config", error, { userId });
      res.status(500).json({ success: false, error: "Failed to save Stream Deck config" });
    }
  });

  app.get("/api/pdf-layout", authenticateExpress, async (req, res) => {
    const userId = (req as any).user.uid;
    const layout = await readPdfLayout(userId);
    if (!layout) {
      res.status(404).json({ error: "No saved PDF layout" });
      return;
    }
    res.json(layout);
  });

  app.post("/api/pdf-layout", authenticateExpress, async (req, res) => {
    const userId = (req as any).user.uid;
    try {
      const layout = req.body;
      if (!layout || typeof layout !== "object") {
        res.status(400).json({ error: "Invalid layout" });
        return;
      }
      await writePdfLayout(userId, layout);
      res.json({ success: true });
    } catch (error) {
      logError("Error saving PDF layout", error, { userId });
      res.status(500).json({ success: false, error: "Failed to save PDF layout" });
    }
  });

  app.get("/api/team-defaults", authenticateExpress, async (req, res) => {
    const userId = (req as any).user.uid;
    const { gameState } = await getUserContext(userId);
    res.json({
      homeTeam: extractPresetTeam(gameState.homeTeam),
      awayTeam: extractPresetTeam(gameState.awayTeam),
    });
  });

  app.post("/api/team-defaults", authenticateExpress, async (req, res) => {
    const userId = (req as any).user.uid;
    try {
      const context = await getUserContext(userId);
      const updates = req.body as Partial<TeamDefaults>;
      if (updates.homeTeam) {
        const preset = normalizePresetTeam(updates.homeTeam);
        context.gameState.homeTeam = {
          ...context.gameState.homeTeam,
          name: preset.name || context.gameState.homeTeam.name,
          abbreviation: preset.abbreviation || context.gameState.homeTeam.abbreviation,
          logo: preset.logo ?? context.gameState.homeTeam.logo,
          color: preset.color || context.gameState.homeTeam.color,
          players: preset.players ?? context.gameState.homeTeam.players,
        };
      }
      if (updates.awayTeam) {
        const preset = normalizePresetTeam(updates.awayTeam);
        context.gameState.awayTeam = {
          ...context.gameState.awayTeam,
          name: preset.name || context.gameState.awayTeam.name,
          abbreviation: preset.abbreviation || context.gameState.awayTeam.abbreviation,
          logo: preset.logo ?? context.gameState.awayTeam.logo,
          color: preset.color || context.gameState.awayTeam.color,
          players: preset.players ?? context.gameState.awayTeam.players,
        };
      }
      await persistCurrentTeamDefaults(userId, context.gameState);
      emitGameState(userId);
      res.json({ success: true });
    } catch (error) {
      logError("Error saving team defaults", error, { userId });
      res.status(500).json({ success: false, error: "Failed to save team defaults" });
    }
  });

  app.get("/api/team-presets", authenticateExpress, async (req, res) => {
    const userId = (req as any).user.uid;
    res.json(await readTeamPresets(userId));
  });

  app.post("/api/team-presets", authenticateExpress, async (req, res) => {
    const userId = (req as any).user.uid;
    try {
      const context = await getUserContext(userId);
      const payload = req.body as Partial<TeamPreset>;
      const name = String(payload.name ?? "").trim();
      if (!name) {
        return res.status(400).json({ success: false, error: "Preset name is required" });
      }

      const homeTeam = payload.homeTeam ? normalizePresetTeam(payload.homeTeam) : extractPresetTeam(context.gameState.homeTeam);
      const awayTeam = payload.awayTeam ? normalizePresetTeam(payload.awayTeam) : extractPresetTeam(context.gameState.awayTeam);

      const presets = await readTeamPresets(userId);
      const existingIndex = presets.findIndex((preset) => preset.name.toLowerCase() === name.toLowerCase());
      const nextPreset: TeamPreset = {
        name,
        homeTeam,
        awayTeam,
        updatedAt: now(),
      };

      if (existingIndex >= 0) {
        presets[existingIndex] = nextPreset;
      } else {
        presets.push(nextPreset);
      }

      await writeTeamPresets(userId, presets);
      res.json({ success: true, presets });
    } catch (error) {
      logError("Error saving team preset", error, { userId });
      res.status(500).json({ success: false, error: "Failed to save team preset" });
    }
  });

  app.delete<{ name: string }>("/api/team-presets/:name", authenticateExpress, async (req, res) => {
    const userId = (req as any).user.uid;
    try {
      const name = decodeURIComponent(req.params.name);
      const presets = await readTeamPresets(userId);
      const filtered = presets.filter((preset) => preset.name.toLowerCase() !== name.toLowerCase());
      await writeTeamPresets(userId, filtered);
      res.json({ success: true, presets: filtered });
    } catch (error) {
      logError("Error deleting team preset", error, { userId });
      res.status(500).json({ success: false, error: "Failed to delete team preset" });
    }
  });

  app.get("/api/teams", authenticateExpress, async (req, res) => {
    const userId = (req as any).user.uid;
    res.json(await readTeamLibrary(userId));
  });

  app.post("/api/teams", authenticateExpress, async (req, res) => {
    const userId = (req as any).user.uid;
    try {
      const context = await getUserContext(userId);
      const payload = req.body as Partial<SavedTeam>;
      const name = String(payload.name ?? "").trim();
      if (!name) {
        return res.status(400).json({ success: false, error: "Team name is required" });
      }

      const team = payload.team ? normalizePresetTeam(payload.team) : extractPresetTeam(context.gameState.homeTeam);
      const teams = await readTeamLibrary(userId);
      const existingIndex = teams.findIndex((entry) => entry.name.toLowerCase() === name.toLowerCase());
      const nextEntry: SavedTeam = {
        name,
        team,
        updatedAt: now(),
      };

      if (existingIndex >= 0) {
        teams[existingIndex] = nextEntry;
      } else {
        teams.push(nextEntry);
      }

      await writeTeamLibrary(userId, teams);
      res.json({ success: true, teams });
    } catch (error) {
      logError("Error saving team entry", error, { userId });
      res.status(500).json({ success: false, error: "Failed to save team entry" });
    }
  });

  app.delete<{ name: string }>("/api/teams/:name", authenticateExpress, async (req, res) => {
    const userId = (req as any).user.uid;
    try {
      const name = decodeURIComponent(req.params.name);
      const teams = await readTeamLibrary(userId);
      const filtered = teams.filter((entry) => entry.name.toLowerCase() !== name.toLowerCase());
      await writeTeamLibrary(userId, filtered);
      res.json({ success: true, teams: filtered });
    } catch (error) {
      logError("Error deleting team entry", error, { userId });
      res.status(500).json({ success: false, error: "Failed to delete team entry" });
    }
  });

  app.get("/api/share", authenticateExpress, async (req, res) => {
    const userId = (req as any).user.uid;
    const shareId = await getUserIdShare(userId);
    res.json({ shareId });
  });

  app.post("/api/share", shareCreationLimiter, authenticateExpress, async (req, res) => {
    const userId = (req as any).user.uid;
    const requestedName: unknown = req.body?.shareId;
    if (requestedName !== undefined) {
      const name = typeof requestedName === "string" ? normalizeShareName(requestedName) : requestedName;
      if (!isValidShareName(name)) {
        res.status(400).json({ error: "Use 4 to 40 letters, numbers and hyphens." });
        return;
      }
      if (!(await claimShareId(userId, name))) {
        res.status(409).json({ error: "That name is already taken" });
        return;
      }
      res.json({ shareId: name });
      return;
    }
    // Unlike randomId() (used for non-sensitive event/roster ids), a share link is an
    // unauthenticated bearer token for a user's live game state, so it needs a
    // cryptographically secure generator rather than Math.random().
    const shareId = randomUUID();
    await setUserIdShare(userId, shareId);
    res.json({ shareId });
  });

  // Network access for the desktop app (src/server/localNetwork.ts). Only the computer
  // running the app can see or change it, and it stays on across launches until turned off.
  if (localMode) {
    const networkStatus = () => {
      const port = lanAccess.port();
      return {
        enabled: lanAccess.isOn(),
        port,
        urls: port === null ? [] : lanAddresses().map((address) => `http://${address}:${port}`),
      };
    };

    app.get("/api/local-network", authenticateExpress, (_req, res) => {
      res.json(networkStatus());
    });

    app.post("/api/local-network", authenticateExpress, async (req, res) => {
      const enabled = req.body?.enabled;
      if (typeof enabled !== "boolean") {
        return res.status(400).json({ error: "enabled must be true or false" });
      }
      try {
        if (enabled) await lanAccess.start();
        else await lanAccess.stop();
        await setUserConfig(LOCAL_USER_ID, LAN_ACCESS_CONFIG_KEY, enabled ? "on" : "off");
        logger.info({ enabled, port: lanAccess.port() }, "[Local network] Network access changed");
        res.json(networkStatus());
      } catch (error) {
        logError("[Local network] Couldn't change network access", error, { enabled });
        res.status(500).json({ error: "Couldn't change network access", ...networkStatus() });
      }
    });
  }

  // One-click OBS setup for the desktop app. Only the computer running the app can use it.
  if (obsLink) {
    const appPort = () => {
      const address = httpServer.address();
      return typeof address === "object" && address ? address.port : 0;
    };

    app.get("/api/obs", authenticateExpress, async (_req, res) => {
      res.json(await obsLink.status());
    });

    app.post("/api/obs/setup", authenticateExpress, async (req, res) => {
      const port = req.body?.port ?? DEFAULT_OBS_PORT;
      // Left out to keep the saved password.
      const password = req.body?.password;
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        return res.status(400).json({ error: "The port must be a number from 1 to 65535" });
      }
      if (password !== undefined && (typeof password !== "string" || password.length > 256)) {
        return res.status(400).json({ error: "The password must be text" });
      }
      try {
        const scenes = await obsLink.setUp({ port, password }, appPort());
        res.json({ ...(await obsLink.status()), scenes });
      } catch (error) {
        if (error instanceof ObsError) {
          logger.warn({ err: error, kind: error.kind }, "[OBS] Setup failed");
          return res.status(502).json({ error: error.message });
        }
        logError("[OBS] Setup failed", error);
        res.status(500).json({ error: "Couldn't set up OBS. Try again, or restart the app." });
      }
    });

    app.delete("/api/obs", authenticateExpress, async (_req, res) => {
      await obsLink.forget();
      res.json(await obsLink.status());
    });
  }

  // Connection reports from screens (src/lib/connectionDiagnostics.ts), so a problem at the
  // rink can be looked into afterwards. Screens send one at most every 30 seconds, and only
  // after something went wrong, but every device at a rink can share one IP address.
  const diagnosticsLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 120,
    standardHeaders: true,
    legacyHeaders: false,
  });
  const sentryBudget = options.sentryBudget ?? createSentryBudget({ now });

  app.post("/api/diagnostics/connection", diagnosticsLimiter, async (req, res) => {
    const report = sanitizeConnectionReport(req.body);
    if (!report) {
      return res.status(400).json({ error: "Invalid report" });
    }
    let userId: string | null = null;
    if (report.shareId) {
      try {
        userId = await getShareUserId(report.shareId);
      } catch {
        // The report is still worth logging without it.
      }
    }
    const assessment = assessConnectionReport(report);
    const logFields = { userId, ...report, assessment };
    if (assessment.serious) {
      logger.warn(logFields, `[Diagnostics] ${assessment.headline}`);
      if (sentryBudget(report.sessionId)) {
        Sentry.captureMessage(`Screen connection problem: ${assessment.headline}`, {
          level: "warning",
          fingerprint: ["connection-report", report.screen, assessment.kind],
          tags: { screen: report.screen, role: report.role, kind: assessment.kind, transport: report.transport ?? "unknown", appVersion: report.appVersion },
          extra: { userId, ...report, assessment },
        });
      }
    } else {
      logger.info(logFields, "[Diagnostics] Connection report");
    }
    res.status(204).end();
  });

  // The current game's team logo, fetched and passed on from this server so the overlay
  // can read its pixels to cut the scoreboard to the logo's shape (see logoProxy.ts).
  const sendTeamLogo = async (userId: string, team: string, requested: unknown, res: express.Response) => {
    if (team !== "home" && team !== "away") return res.status(404).json({ error: "Unknown team" });
    const { gameState } = await getUserContext(userId);
    const logo = (team === "home" ? gameState.homeTeam : gameState.awayTeam).logo ?? "";
    // The page names the logo it wants. If the game has moved on to a different one, say
    // so rather than send a logo the page didn't ask for.
    if (typeof requested === "string" && requested !== logo) {
      return res.status(409).json({ error: "That logo is no longer the team's logo" });
    }
    // Uploaded and inline logos are already readable by the page, so there's nothing to fetch.
    if (!/^https?:\/\//i.test(logo)) return res.status(404).json({ error: "No remote logo" });
    try {
      const { body, contentType } = await fetchRemoteLogo(logo);
      res.set({
        "Content-Type": contentType,
        "Cache-Control": "private, max-age=3600",
        "X-Content-Type-Options": "nosniff",
        // An SVG served from this site must never run script if opened directly.
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      });
      return res.send(body);
    } catch (error) {
      const status = error instanceof LogoFetchError ? error.status : 502;
      logger.warn({ err: error, team }, "[Logo] Could not fetch team logo");
      return res.status(status).json({ error: "Could not fetch logo" });
    }
  };

  app.get("/api/logo/:team", authenticateExpress, async (req, res) => {
    await sendTeamLogo((req as any).user.uid, String(req.params.team), req.query.src, res);
  });

  app.get("/api/share/:shareId/logo/:team", async (req, res) => {
    const userId = await getShareUserId(String(req.params.shareId));
    if (!userId) return res.status(404).json({ error: "Invalid share link" });
    await sendTeamLogo(userId, String(req.params.team), req.query.src, res);
  });

  app.get("/api/share/:shareId/state", async (req, res) => {
    const { shareId } = req.params;
    const userId = await getShareUserId(shareId);
    if (!userId) {
      return res.status(404).json({ error: "Invalid share link" });
    }
    const { gameState } = await getUserContext(userId);
    res.json(buildGameStatePayload(gameState));
  });

  app.get("/api/games", authenticateExpress, async (req, res) => {
    const userId = (req as any).user.uid;
    const games = await getSavedGames(userId);
    res.json(games.map(g => ({
      id: g.id,
      name: g.name,
      createdAt: g.createdAt,
      updatedAt: g.updatedAt
    })));
  });

  app.get<{ id: string }>("/api/games/:id", authenticateExpress, async (req, res) => {
    const userId = (req as any).user.uid;
    const game = await getSavedGame(req.params.id, userId);
    if (!game) {
      return res.status(404).json({ error: "Game not found" });
    }
    res.json(game);
  });

  app.delete<{ id: string }>("/api/games/:id", authenticateExpress, async (req, res) => {
    const userId = (req as any).user.uid;
    // Read before the delete, since a context loaded afterwards wouldn't find the game.
    let isActiveGame = false;
    try {
      isActiveGame = (await getUserContext(userId)).gameId === req.params.id;
    } catch (error) {
      logError("Error reading the active game before deleting a game", error, { userId });
    }
    await deleteSavedGame(req.params.id, userId);
    // After a restart this user has no previous game, so the next one would keep the PIN.
    // resetForNewGame only logs a failure, so the delete still succeeds.
    if (isActiveGame) await operatorAccess.resetForNewGame(userId);
    res.json({ success: true });
  });

  // Catches anything thrown by a route/middleware above that wasn't already
  // handled in a try/catch (those report via logError instead) and reports it
  // to Sentry before falling through to Express's default error response.
  Sentry.setupExpressErrorHandler(app);

  app.use(express.static(clientDir));

  app.get("*path", (req, res) => {
    res.sendFile(join(clientDir, "index.html"));
  });

  function listen(port: number, host: string) {
    return new Promise<number>((resolve, reject) => {
      const onError = (error: Error) => {
        httpServer.off("listening", onListening);
        reject(error);
      };
      const onListening = () => {
        httpServer.off("error", onError);
        const address = httpServer.address();
        resolve(typeof address === "object" && address ? address.port : port);
      };
      httpServer.once("error", onError);
      httpServer.once("listening", onListening);
      httpServer.listen(port, host);
    });
  }

  /**
   * Starts listening and resolves with the port. With `fallbackToAnyPort`, a port that's
   * already taken gives way to any free one, so a second copy of the desktop app, or
   * something else on its usual port, can't stop it starting.
   */
  async function start(port: number, { fallbackToAnyPort = false }: { fallbackToAnyPort?: boolean } = {}) {
    // Local mode serves an app with authentication disabled, so it stays on the
    // loopback interface — binding 0.0.0.0 there would hand anyone on the rink's
    // network full control of the game.
    const host = localMode ? "127.0.0.1" : "0.0.0.0";
    let selectedPort: number;
    try {
      selectedPort = await listen(port, host);
    } catch (error) {
      if (!fallbackToAnyPort || port === 0 || (error as NodeJS.ErrnoException).code !== "EADDRINUSE") throw error;
      logger.warn({ port }, "[Server] Port already in use, so taking any free one");
      selectedPort = await listen(0, host);
    }

    // The desktop app can end up on a port other than its usual one (see above), so the
    // origin its window reports isn't known until now. It's added to the CORS allowlist
    // here rather than baked into allowedOrigins above.
    if (localMode) {
      allowedOrigins.add(`http://localhost:${selectedPort}`);
      allowedOrigins.add(`http://127.0.0.1:${selectedPort}`);
    }

    logger.info({ port: selectedPort }, "[Server] Listening");
    if (localMode) {
      await restoreLanAccess();
      // Not awaited: OBS may not be open yet, and the app shouldn't wait for it.
      void obsLink?.onLaunch(selectedPort);
    }
    return selectedPort;
  }

  // Network access stays on across launches, so the tablets' saved links keep working.
  async function restoreLanAccess() {
    try {
      if ((await getUserConfig(LOCAL_USER_ID, LAN_ACCESS_CONFIG_KEY)) === "on") {
        const port = await lanAccess.start();
        logger.info({ port }, "[Local network] Listening for devices on the network");
      }
    } catch (error) {
      logError("[Local network] Couldn't turn network access back on", error);
    }
  }

  async function stop() {
    obsLink?.stop();
    await lanAccess.stop();
    return new Promise<void>((resolve, reject) => {
      for (const context of userContexts.values()) {
        if (context.clockInterval) {
          clearInterval(context.clockInterval);
          context.clockInterval = null;
        }
      }
      const finalizeClose = () => {
        if (!httpServer.listening) {
          resolve();
          return;
        }
        httpServer.close((error) => {
          if (error) {
            if (error instanceof Error && error.message.includes("Server is not running")) {
              resolve();
              return;
            }
            reject(error);
            return;
          }
          resolve();
        });
      };
      io.close(() => finalizeClose());
    });
  }

  return {
    app,
    httpServer,
    io,
    start,
    stop,
  };
}
