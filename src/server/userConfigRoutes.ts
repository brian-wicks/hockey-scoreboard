// Per-user settings: keyboard shortcuts, the Stream Deck layout, the gamesheet PDF layout
// and which setup guides the user has seen. Shortcuts, the Stream Deck layout and the PDF
// layout start from a file in the data folder for someone who hasn't saved their own.
import type { Express, RequestHandler } from "express";
import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { getUserConfig, setUserConfig } from "../db/database.ts";
import { authUserId } from "./authUser.ts";

type LogError = (msg: string, error: unknown, context?: Record<string, unknown>) => void;

const FALLBACK_FILES = {
  shortcuts: "shortcuts.json",
  streamdeck: "streamdeck.json",
  "pdf-layout": "gamesheet-layout.json",
} as const;

export type ConfigWithFallback = keyof typeof FALLBACK_FILES;

/** Reads a user's saved setting, or the data folder's file for someone who hasn't saved one. */
export function createConfigLoader(dataDir: string) {
  return async function loadConfigWithFallback(userId: string, key: ConfigWithFallback): Promise<unknown> {
    const dataStr = await getUserConfig(userId, key);
    if (dataStr) return JSON.parse(dataStr);
    const fallbackFile = join(dataDir, FALLBACK_FILES[key]);
    return existsSync(fallbackFile) ? JSON.parse(readFileSync(fallbackFile, "utf-8")) : null;
  };
}

export function registerUserConfigRoutes({
  app,
  authenticate,
  loadConfigWithFallback,
  logError,
}: {
  app: Express;
  authenticate: RequestHandler;
  loadConfigWithFallback: ReturnType<typeof createConfigLoader>;
  logError: LogError;
}) {
  app.get("/api/shortcuts", authenticate, async (req, res) => {
    const userId = authUserId(req);
    try {
      res.json(await loadConfigWithFallback(userId, "shortcuts"));
    } catch (error) {
      logError("Error reading shortcuts", error, { userId });
      res.json(null);
    }
  });

  app.post("/api/shortcuts", authenticate, async (req, res) => {
    const userId = authUserId(req);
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

  app.get("/api/onboarding", authenticate, async (req, res) => {
    const userId = authUserId(req);
    try {
      const dataStr = await getUserConfig(userId, "onboarding");
      res.json(dataStr ? JSON.parse(dataStr) : {});
    } catch (error) {
      logError("Error loading onboarding state", error, { userId });
      res.status(500).json({ success: false, error: "Failed to load onboarding state" });
    }
  });

  app.post("/api/onboarding", authenticate, async (req, res) => {
    const userId = authUserId(req);
    try {
      await setUserConfig(userId, "onboarding", JSON.stringify(req.body));
      res.json({ success: true });
    } catch (error) {
      logError("Error saving onboarding state", error, { userId });
      res.status(500).json({ success: false, error: "Failed to save onboarding state" });
    }
  });

  app.get("/api/streamdeck", authenticate, async (req, res) => {
    const userId = authUserId(req);
    try {
      res.json(await loadConfigWithFallback(userId, "streamdeck"));
    } catch (error) {
      logError("Error reading Stream Deck config", error, { userId });
      res.json(null);
    }
  });

  app.post("/api/streamdeck", authenticate, async (req, res) => {
    const userId = authUserId(req);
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

  app.get("/api/pdf-layout", authenticate, async (req, res) => {
    const userId = authUserId(req);
    let layout: unknown = null;
    try {
      layout = await loadConfigWithFallback(userId, "pdf-layout");
    } catch (error) {
      logError("Error reading PDF layout", error, { userId });
    }
    if (!layout) {
      res.status(404).json({ error: "No saved PDF layout" });
      return;
    }
    res.json(layout);
  });

  app.post("/api/pdf-layout", authenticate, async (req, res) => {
    const userId = authUserId(req);
    try {
      const layout = req.body;
      if (!layout || typeof layout !== "object") {
        res.status(400).json({ error: "Invalid layout" });
        return;
      }
      await setUserConfig(userId, "pdf-layout", JSON.stringify(layout));
      res.json({ success: true });
    } catch (error) {
      logError("Error saving PDF layout", error, { userId });
      res.status(500).json({ success: false, error: "Failed to save PDF layout" });
    }
  });
}
