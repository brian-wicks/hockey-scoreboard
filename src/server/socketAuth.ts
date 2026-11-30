// Who a socket is, checked once when it connects: a viewer with a share link, a second
// operator with a device token, the desktop app's owner, or a signed-in owner on the website.
import type { Server } from "socket.io";
import type { IncomingMessage } from "http";
import type { Logger } from "pino";
import { getAuth } from "firebase-admin/auth";
import { getShareUserId } from "../db/database.ts";
import { LOCAL_USER_ID } from "../lib/localMode.ts";
import { OPERATOR_SESSION_ENDED_ERROR } from "../lib/operatorAccess.ts";
import { INVALID_SHARE_LINK_ERROR } from "../lib/shareNames.ts";

/** What a device on the rink's network is told when it tries to act as the desktop app's owner. */
export const LOCAL_OWNER_ONLY_ERROR =
  "Authentication error: Only the computer running the app can open the control panel";

export function registerSocketAuth({
  io,
  localMode,
  isOwnerRequest,
  authenticateOperator,
  logger,
  logError,
}: {
  io: Server;
  localMode: boolean;
  /** Whether a connection came from the computer running the desktop app. */
  isOwnerRequest: (request: IncomingMessage) => boolean;
  /** The owner a second operator's device token belongs to, or null when it no longer works. */
  authenticateOperator: (operatorId: unknown, token: unknown) => Promise<string | null>;
  logger: Logger;
  logError: (msg: string, error: unknown, context?: Record<string, unknown>) => void;
}) {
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
        const ownerId = await authenticateOperator(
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
      if (!isOwnerRequest(socket.request)) {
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
}
