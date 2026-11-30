// Share links: read-only links to a user's live game, for screens and viewers that don't
// sign in. A link is a bearer token for that game, so anyone holding it can watch.
import type { Express, RequestHandler } from "express";
import { randomUUID } from "crypto";
import { claimShareId, getShareUserId, getUserIdShare, setUserIdShare } from "../db/database.ts";
import { isValidShareName, normalizeShareName } from "../lib/shareNames.ts";
import { authUserId } from "./authUser.ts";
import type { GameState } from "./gameTypes.ts";

export function registerShareRoutes({
  app,
  authenticate,
  creationLimiter,
  getUserContext,
  buildGameStatePayload,
}: {
  app: Express;
  authenticate: RequestHandler;
  /** Creating links is limited more tightly than other API calls. */
  creationLimiter: RequestHandler;
  getUserContext: (userId: string) => Promise<{ gameState: GameState }>;
  buildGameStatePayload: (gameState: GameState) => unknown;
}) {
  app.get("/api/share", authenticate, async (req, res) => {
    const shareId = await getUserIdShare(authUserId(req));
    res.json({ shareId });
  });

  app.post("/api/share", creationLimiter, authenticate, async (req, res) => {
    const userId = authUserId(req);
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
    // Unlike the ids used for events and rosters, a share link is an unauthenticated
    // bearer token for a user's live game, so it needs a cryptographically secure
    // generator rather than Math.random().
    const shareId = randomUUID();
    await setUserIdShare(userId, shareId);
    res.json({ shareId });
  });

  app.get("/api/share/:shareId/state", async (req, res) => {
    const userId = await getShareUserId(req.params.shareId);
    if (!userId) {
      return res.status(404).json({ error: "Invalid share link" });
    }
    const { gameState } = await getUserContext(userId);
    res.json(buildGameStatePayload(gameState));
  });
}
