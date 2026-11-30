import type { Express, RequestHandler } from "express";
import { randomUUID } from "crypto";
import rateLimit from "express-rate-limit";
import type { Server } from "socket.io";
import {
  deleteOperatorAccess,
  getOperatorAccess,
  getUserOperatorAccess,
  setOperatorAccess,
} from "../db/database.ts";
import { isValidOperatorPin } from "../lib/operatorAccess.ts";
import {
  MAX_FAILED_PIN_ATTEMPTS,
  PIN_LOCK_MS,
  generatePin,
  hasValidDeviceToken,
  hashPin,
  isValidOperatorId,
  issueDeviceToken,
  verifyPin,
} from "./operatorCredentials.ts";
import { authUserId } from "./authUser.ts";

const SESSION_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const SESSION_LIMIT = 30;

export interface OperatorAccessOptions {
  app: Express;
  io: Server;
  authenticate: RequestHandler;
  creationLimiter: RequestHandler;
  /** Whether second operators can reach this server. The desktop app turns it on with network access. */
  isAvailable: () => boolean;
  now: () => number;
  logError: (msg: string, error: unknown, context?: Record<string, unknown>) => void;
}

export interface OperatorAccessControls {
  authenticateHandshake(operatorId: unknown, token: unknown): Promise<string | null>;
  resetForNewGame(userId: string): Promise<void>;
}

/**
 * The room that reaches every second operator socket of an owner, including one still
 * waiting on its session re-check. Those sockets join the owner's own room, which carries
 * the game state, only once the re-check passes.
 */
export const operatorRoom = (userId: string) => `operators:${userId}`;

export function registerOperatorAccess({
  app,
  io,
  authenticate,
  creationLimiter,
  isAvailable,
  now,
  logError,
}: OperatorAccessOptions): OperatorAccessControls {
  // The desktop app can only tell a second operator apart from its owner when they're on
  // another device, so these routes exist there only while network access is on. The
  // explicit 404 stops GETs reaching the SPA catch-all.
  app.use(["/api/operator-access", "/api/operator"], (_req, res, next) => {
    if (isAvailable()) {
      next();
      return;
    }
    res.status(404).json({ error: "Not found" });
  });

  // Every read-then-write of a record runs through this queue. Parallel PIN guesses
  // can't all see the same attempt count, and a guess in flight can't save its stale
  // copy over a new PIN or bring back a removed record.
  const queues = new Map<string, Promise<unknown>>();
  function runExclusive<T>(operatorId: string, task: () => Promise<T>): Promise<T> {
    const previous = queues.get(operatorId) ?? Promise.resolve();
    const run = previous.then(task, task);
    const settled = run.catch(() => undefined);
    queues.set(operatorId, settled);
    void settled.then(() => {
      if (queues.get(operatorId) === settled) queues.delete(operatorId);
    });
    return run;
  }

  async function disconnectOperators(userId: string) {
    const sockets = await io.in(operatorRoom(userId)).fetchSockets();
    for (const socket of sockets) {
      if (socket.data.isOperator) socket.disconnect(true);
    }
  }

  const sessionLimiter = rateLimit({
    windowMs: SESSION_LIMIT_WINDOW_MS,
    limit: SESSION_LIMIT,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many attempts. Try again later.", retryAfterSeconds: SESSION_LIMIT_WINDOW_MS / 1000 },
  });

  app.get("/api/operator-access", authenticate, async (req, res) => {
    const userId = authUserId(req);
    try {
      const access = await getUserOperatorAccess(userId);
      res.json({ operatorId: access?.operatorId ?? null, needsPin: access?.pinHash === "", pin: access?.pin || null });
    } catch (error) {
      logError("Error reading operator access", error, { userId });
      res.status(500).json({ error: "Failed to read operator access" });
    }
  });

  app.post("/api/operator-access", creationLimiter, authenticate, async (req, res) => {
    const userId = authUserId(req);
    try {
      // The whole request holds the owner's lock, so two requests can't both see no
      // record and pick different links, and a removal can't be undone by a request
      // that read the record before it. Lock order is always owner, then operator.
      const result = await runExclusive(`user:${userId}`, async () => {
        const existing = await getUserOperatorAccess(userId);
        const operatorId = existing?.operatorId ?? randomUUID();
        const pin = generatePin();
        const credentials = await hashPin(pin);
        await runExclusive(operatorId, () =>
          setOperatorAccess({ operatorId, userId, ...credentials, pin, failedAttempts: 0, lockedUntil: null, tokens: [] }),
        );
        return { operatorId, pin };
      });
      await disconnectOperators(userId);
      res.json(result);
    } catch (error) {
      logError("Error saving operator access", error, { userId });
      res.status(500).json({ error: "Failed to save operator access" });
    }
  });

  app.delete("/api/operator-access", authenticate, async (req, res) => {
    const userId = authUserId(req);
    try {
      await runExclusive(`user:${userId}`, async () => {
        const existing = await getUserOperatorAccess(userId);
        if (existing) {
          await runExclusive(existing.operatorId, () => deleteOperatorAccess(userId));
        }
      });
      await disconnectOperators(userId);
      res.json({ success: true });
    } catch (error) {
      logError("Error removing operator access", error, { userId });
      res.status(500).json({ error: "Failed to remove operator access" });
    }
  });

  app.post("/api/operator/:operatorId/session", sessionLimiter, async (req, res) => {
    const { operatorId } = req.params;
    if (!isValidOperatorId(operatorId)) {
      res.status(404).json({ error: "Unknown link" });
      return;
    }
    const pin: unknown = req.body?.pin;
    if (!isValidOperatorPin(pin)) {
      res.status(400).json({ error: "PIN must be six digits" });
      return;
    }

    try {
      await runExclusive(operatorId, async () => {
        const access = await getOperatorAccess(operatorId);
        if (!access) {
          res.status(404).json({ error: "Unknown link" });
          return;
        }
        if (access.pinHash === "") {
          res.status(409).json({ error: "No PIN for this game" });
          return;
        }

        const nowMs = now();
        if (access.lockedUntil !== null && access.lockedUntil > nowMs) {
          res.status(429).json({
            error: "Too many wrong PINs",
            retryAfterSeconds: Math.ceil((access.lockedUntil - nowMs) / 1000),
          });
          return;
        }

        if (await verifyPin(pin, access)) {
          const { token, tokens } = issueDeviceToken(access.tokens, nowMs);
          await setOperatorAccess({ ...access, failedAttempts: 0, lockedUntil: null, tokens });
          res.json({ token });
          return;
        }

        // A lock that has run out starts a new count.
        const failedAttempts = (access.lockedUntil === null ? access.failedAttempts : 0) + 1;
        if (failedAttempts >= MAX_FAILED_PIN_ATTEMPTS) {
          await setOperatorAccess({ ...access, failedAttempts, lockedUntil: nowMs + PIN_LOCK_MS });
          res.status(429).json({ error: "Too many wrong PINs", retryAfterSeconds: PIN_LOCK_MS / 1000 });
          return;
        }
        await setOperatorAccess({ ...access, failedAttempts, lockedUntil: null });
        res.status(401).json({ error: "Wrong PIN", attemptsLeft: MAX_FAILED_PIN_ATTEMPTS - failedAttempts });
      });
    } catch (error) {
      logError("Error checking operator PIN", error);
      res.status(500).json({ error: "Failed to check PIN" });
    }
  });

  return {
    async authenticateHandshake(operatorId: unknown, token: unknown): Promise<string | null> {
      if (!isAvailable() || !isValidOperatorId(operatorId) || typeof token !== "string") return null;
      const access = await getOperatorAccess(operatorId);
      return access && hasValidDeviceToken(access.tokens, token, now()) ? access.userId : null;
    },

    // Never rejects, because the owner's game has to change whatever happens here. If
    // the write fails the old PIN and tokens stay valid until the owner creates a new
    // PIN, and the second operator is still signed out of this connection.
    async resetForNewGame(userId: string): Promise<void> {
      let hasRecord = true;
      try {
        hasRecord = await runExclusive(`user:${userId}`, async () => {
          const existing = await getUserOperatorAccess(userId);
          if (!existing) return false;
          const { operatorId } = existing;
          await runExclusive(operatorId, () =>
            setOperatorAccess({ operatorId, userId, pinHash: "", pinSalt: "", pin: null, failedAttempts: 0, lockedUntil: null, tokens: [] }),
          );
          return true;
        });
      } catch (error) {
        logError("Error clearing second operator PIN for a new game", error, { userId });
      }
      if (!hasRecord) return;
      try {
        await disconnectOperators(userId);
      } catch (error) {
        logError("Error signing out second operators for a new game", error, { userId });
      }
    },
  };
}
