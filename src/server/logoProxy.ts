import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";
import type { Express, RequestHandler, Response } from "express";
import { authUserId } from "./authUser.ts";

/*
 * The overlay cuts the scoreboard's ends to the shape of each team's logo, which means
 * reading the logo's pixels. Browsers only allow that for images from the page's own site
 * or from hosts that send CORS headers, and many logo hosts don't. So the server fetches
 * the current game's logo and passes it on from its own address.
 *
 * Only the game's own logos are fetched, never an arbitrary URL from the request, and
 * addresses on private networks are refused so the server can't be pointed at itself or
 * anything else behind it.
 */

export const MAX_LOGO_BYTES = 3 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 5000;
const MAX_REDIRECTS = 3;

export class LogoFetchError extends Error {
  constructor(
    message: string,
    readonly status = 502,
  ) {
    super(message);
  }
}

function ipv4Parts(address: string) {
  return address.split(".").map(Number);
}

/** Loopback, private, link-local, carrier-grade NAT, multicast and other non-public ranges. */
export function isPrivateAddress(address: string): boolean {
  const mapped = address.toLowerCase().match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isPrivateAddress(mapped[1]);

  if (isIP(address) === 4) {
    const [a, b] = ipv4Parts(address);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    );
  }

  if (isIP(address) === 6) {
    const lower = address.toLowerCase();
    return (
      lower === "::" ||
      lower === "::1" ||
      lower.startsWith("fc") ||
      lower.startsWith("fd") ||
      /^fe[89ab]/.test(lower) ||
      lower.startsWith("ff")
    );
  }

  // Not an IP address at all: treat as unsafe.
  return true;
}

export interface LogoFetchDeps {
  fetch?: typeof fetch;
  lookup?: (hostname: string) => Promise<Array<{ address: string }>>;
}

async function assertPublicUrl(url: URL, lookup: NonNullable<LogoFetchDeps["lookup"]>) {
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new LogoFetchError("Logo must be an http or https address", 400);
  }
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = isIP(hostname) ? [{ address: hostname }] : await lookup(hostname);
  if (addresses.length === 0 || addresses.some(({ address }) => isPrivateAddress(address))) {
    throw new LogoFetchError("Logo address is not allowed", 400);
  }
}

/** Fetches a remote logo image, following a few redirects and checking each hop. */
export async function fetchRemoteLogo(
  rawUrl: string,
  deps: LogoFetchDeps = {},
): Promise<{ body: Buffer; contentType: string }> {
  const fetchImpl = deps.fetch ?? fetch;
  const lookup = deps.lookup ?? ((hostname: string) => dnsLookup(hostname, { all: true }));

  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new LogoFetchError("Logo address is not valid", 400);
  }

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    await assertPublicUrl(url, lookup);
    const response = await fetchImpl(url, {
      redirect: "manual",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: { Accept: "image/*" },
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) throw new LogoFetchError("Logo redirect has no destination");
      url = new URL(location, url);
      continue;
    }
    if (!response.ok) throw new LogoFetchError(`Logo host returned ${response.status}`);

    const contentType = response.headers.get("content-type") ?? "";
    if (!contentType.startsWith("image/")) throw new LogoFetchError("Logo is not an image");
    const declaredLength = Number(response.headers.get("content-length"));
    if (declaredLength > MAX_LOGO_BYTES) throw new LogoFetchError("Logo is too large");

    const body = Buffer.from(await response.arrayBuffer());
    if (body.length > MAX_LOGO_BYTES) throw new LogoFetchError("Logo is too large");
    return { body, contentType };
  }
  throw new LogoFetchError("Logo redirects too many times");
}

/** The routes the overlay fetches team logos from: the signed-in user's, and a share link's. */
export function registerLogoRoutes({
  app,
  authenticate,
  getShareUserId,
  getGameState,
  onFetchFailed,
  fetchLogo = fetchRemoteLogo,
}: {
  app: Express;
  authenticate: RequestHandler;
  getShareUserId: (shareId: string) => Promise<string | null>;
  getGameState: (userId: string) => Promise<{ homeTeam: { logo?: string }; awayTeam: { logo?: string } }>;
  onFetchFailed: (error: unknown, team: string) => void;
  fetchLogo?: (url: string) => Promise<{ body: Buffer; contentType: string }>;
}) {
  const sendTeamLogo = async (userId: string, team: string, requested: unknown, res: Response) => {
    if (team !== "home" && team !== "away") return res.status(404).json({ error: "Unknown team" });
    const gameState = await getGameState(userId);
    const logo = (team === "home" ? gameState.homeTeam : gameState.awayTeam).logo ?? "";
    // The page names the logo it wants. If the game has moved on to a different one, say
    // so rather than send a logo the page didn't ask for.
    if (typeof requested === "string" && requested !== logo) {
      return res.status(409).json({ error: "That logo is no longer the team's logo" });
    }
    // Uploaded and inline logos are already readable by the page, so there's nothing to fetch.
    if (!/^https?:\/\//i.test(logo)) return res.status(404).json({ error: "No remote logo" });
    try {
      const { body, contentType } = await fetchLogo(logo);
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
      onFetchFailed(error, team);
      return res.status(status).json({ error: "Could not fetch logo" });
    }
  };

  app.get("/api/logo/:team", authenticate, async (req, res) => {
    await sendTeamLogo(authUserId(req), String(req.params.team), req.query.src, res);
  });

  app.get("/api/share/:shareId/logo/:team", async (req, res) => {
    const userId = await getShareUserId(String(req.params.shareId));
    if (!userId) return res.status(404).json({ error: "Invalid share link" });
    await sendTeamLogo(userId, String(req.params.team), req.query.src, res);
  });
}
