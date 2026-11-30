import type { Request } from "express";

/** Who a request is from, once the server's authenticate middleware has checked it. */
export interface AuthUser {
  uid: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** Set by the authenticate middleware. Routes without it in front never see one. */
      user?: AuthUser;
    }
  }
}

/** The signed-in user's id, for a route that has the authenticate middleware in front of it. */
export function authUserId(req: Request): string {
  if (!req.user) throw new Error(`${req.method} ${req.path} needs the authenticate middleware in front of it`);
  return req.user.uid;
}
