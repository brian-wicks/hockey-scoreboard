// Sets up OBS from the desktop app, over OBS's own WebSocket server (obs-websocket 5,
// built into OBS 28 and later). One click adds a scene with a browser source for each
// screen, and each launch after that points those sources at the port the app is on.
//
// Only the desktop app uses this: OBS's WebSocket server is on the operator's computer,
// which the website's server can't reach.
import { createHash } from "crypto";

export const DEFAULT_OBS_PORT = 4455;

/** The scenes and browser sources the setup creates, one per screen. */
export const OBS_SCREENS = [
  { route: "/overlay", scene: "Hockey: Game", source: "Scoreboard overlay" },
  { route: "/preshow", scene: "Hockey: Pre-show", source: "Scoreboard pre-show" },
  { route: "/results", scene: "Hockey: Results", source: "Scoreboard results" },
  { route: "/jumbotron", scene: "Hockey: Jumbotron", source: "Scoreboard jumbotron" },
] as const;

const OUR_SOURCES = new Set<string>(OBS_SCREENS.map((screen) => screen.source));
const SCREEN_PATH = /^\/(share\/[^/]+\/)?(overlay|preshow|results|jumbotron)$/;
// obs-websocket's code for a scene, source or scene item that doesn't exist.
const RESOURCE_NOT_FOUND = 600;
// obs-websocket closes the connection with this code when the password is wrong.
const AUTHENTICATION_FAILED = 4009;

export type ObsErrorKind = "unreachable" | "auth" | "timeout" | "conflict" | "request";

export class ObsError extends Error {
  constructor(
    readonly kind: ObsErrorKind,
    message: string,
    readonly code?: number,
  ) {
    super(message);
    this.name = "ObsError";
  }
}

const MESSAGES: Record<Exclude<ObsErrorKind, "conflict" | "request">, string> = {
  unreachable:
    "Couldn't reach OBS. Check OBS is open and its WebSocket server is on (Tools → WebSocket Server Settings).",
  auth: "OBS didn't accept the password. Copy it again from Tools → WebSocket Server Settings → Show Connect Info.",
  timeout: "OBS didn't answer. Check the port matches the one in Tools → WebSocket Server Settings.",
};

export interface ObsConnection {
  call<T = any>(requestType: string, requestData?: Record<string, unknown>): Promise<T>;
  close(): void;
}

/** The parts of the WebSocket API this uses, so tests can stand in for OBS. */
export interface WebSocketLike {
  send(data: string): void;
  close(): void;
  addEventListener(type: "message", listener: (event: { data: unknown }) => void): void;
  addEventListener(type: "close", listener: (event: { code: number }) => void): void;
  addEventListener(type: "error", listener: () => void): void;
}
export type WebSocketFactory = (url: string, protocol: string) => WebSocketLike;

const defaultWebSocket: WebSocketFactory = (url, protocol) =>
  new (globalThis as any).WebSocket(url, protocol) as WebSocketLike;

/** obs-websocket's answer to its password challenge. */
export function authResponse(password: string, salt: string, challenge: string) {
  const sha256 = (text: string) => createHash("sha256").update(text).digest("base64");
  return sha256(sha256(password + salt) + challenge);
}

export function connectToObs({
  port,
  password = "",
  createSocket = defaultWebSocket,
  timeoutMs = 5000,
}: {
  port: number;
  password?: string;
  createSocket?: WebSocketFactory;
  timeoutMs?: number;
}): Promise<ObsConnection> {
  return new Promise((resolve, reject) => {
    let socket: WebSocketLike;
    try {
      socket = createSocket(`ws://127.0.0.1:${port}`, "obswebsocket.json");
    } catch {
      reject(new ObsError("unreachable", MESSAGES.unreachable));
      return;
    }

    const pending = new Map<string, { resolve: (data: any) => void; reject: (error: Error) => void }>();
    let identified = false;
    let nextId = 1;

    const fail = (error: ObsError) => {
      clearTimeout(timer);
      if (!identified) reject(error);
      for (const request of pending.values()) request.reject(error);
      pending.clear();
    };
    const timer = setTimeout(() => {
      fail(new ObsError("timeout", MESSAGES.timeout));
      socket.close();
    }, timeoutMs);

    const connection: ObsConnection = {
      call(requestType, requestData) {
        const requestId = String(nextId++);
        return new Promise((resolveCall, rejectCall) => {
          pending.set(requestId, { resolve: resolveCall, reject: rejectCall });
          socket.send(JSON.stringify({ op: 6, d: { requestType, requestId, requestData } }));
        });
      },
      close: () => socket.close(),
    };

    socket.addEventListener("message", (event) => {
      let message: any;
      try {
        message = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (message?.op === 0) {
        // Hello. OBS includes a challenge only when its server has a password.
        const challenge = message.d?.authentication;
        socket.send(
          JSON.stringify({
            op: 1,
            d: {
              rpcVersion: 1,
              eventSubscriptions: 0,
              ...(challenge ? { authentication: authResponse(password, challenge.salt, challenge.challenge) } : {}),
            },
          }),
        );
      } else if (message?.op === 2) {
        identified = true;
        clearTimeout(timer);
        resolve(connection);
      } else if (message?.op === 7) {
        const request = pending.get(message.d?.requestId);
        if (!request) return;
        pending.delete(message.d.requestId);
        const status = message.d.requestStatus ?? {};
        if (status.result) {
          request.resolve(message.d.responseData ?? {});
        } else {
          const detail = status.comment ? `: ${status.comment}` : "";
          request.reject(new ObsError("request", `OBS couldn't do ${message.d.requestType}${detail}`, status.code));
        }
      }
    });

    socket.addEventListener("close", (event) => {
      if (event.code === AUTHENTICATION_FAILED) fail(new ObsError("auth", MESSAGES.auth));
      else fail(new ObsError("unreachable", MESSAGES.unreachable));
    });
    // A close event always follows, and that's where the error is reported.
    socket.addEventListener("error", () => {});
  });
}

function screenUrl(appPort: number, route: string) {
  return `http://localhost:${appPort}${route}`;
}

/**
 * Adds a scene with a browser source for each screen, or brings ones from an earlier
 * setup up to date. Returns the scene names.
 */
export async function setUpScenes(obs: ObsConnection, appPort: number): Promise<string[]> {
  const { baseWidth, baseHeight } = await obs.call("GetVideoSettings");
  const { scenes } = await obs.call<{ scenes: Array<{ sceneName: string }> }>("GetSceneList");
  const sceneNames = new Set(scenes.map((scene) => scene.sceneName));
  const { inputs } = await obs.call<{ inputs: Array<{ inputName: string; inputKind: string; unversionedInputKind?: string }> }>(
    "GetInputList",
  );
  const inputKinds = new Map(inputs.map((input) => [input.inputName, input.unversionedInputKind ?? input.inputKind]));

  for (const { route, scene, source } of OBS_SCREENS) {
    const inputSettings = {
      url: screenUrl(appPort, route),
      width: baseWidth,
      height: baseHeight,
      // Keeps the screen connected and up to date while another scene is live.
      shutdown: false,
      // A reload on each scene change would redraw the text in the fallback font for a moment.
      restart_when_active: false,
    };
    const kind = inputKinds.get(source);
    if (kind !== undefined && kind !== "browser_source") {
      throw new ObsError(
        "conflict",
        `OBS already has a source called "${source}" that isn't a browser source. Rename it in OBS, then try again.`,
      );
    }
    if (!sceneNames.has(scene)) await obs.call("CreateScene", { sceneName: scene });

    if (kind === undefined) {
      await obs.call("CreateInput", {
        sceneName: scene,
        inputName: source,
        inputKind: "browser_source",
        inputSettings,
        sceneItemEnabled: true,
      });
      continue;
    }
    await obs.call("SetInputSettings", { inputName: source, inputSettings, overlay: true });
    try {
      await obs.call("GetSceneItemId", { sceneName: scene, sourceName: source });
    } catch (error) {
      if (!(error instanceof ObsError) || error.code !== RESOURCE_NOT_FOUND) throw error;
      // The source is left from an earlier setup but was taken out of its scene.
      await obs.call("CreateSceneItem", { sceneName: scene, sourceName: source });
    }
  }
  return OBS_SCREENS.map((screen) => screen.scene);
}

/**
 * The address a browser source should move to now the app is on `appPort`, or null to
 * leave it alone. Only screens on this computer change: ones the setup made, and ones set
 * up by hand on a port this app has used before, so another local app's page isn't touched.
 */
export function repointedUrl(url: unknown, appPort: number, knownPorts: number[], isOurSource: boolean): string | null {
  if (typeof url !== "string") return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" || !["localhost", "127.0.0.1"].includes(parsed.hostname)) return null;
  if (!SCREEN_PATH.test(parsed.pathname)) return null;
  const port = Number(parsed.port || 80);
  if (port === appPort) return null;
  if (!isOurSource && !knownPorts.includes(port)) return null;
  parsed.port = String(appPort);
  return parsed.toString();
}

/** Points this app's browser sources in OBS at `appPort`. Returns how many changed. */
export async function repointSources(obs: ObsConnection, appPort: number, knownPorts: number[]): Promise<number> {
  const { inputs } = await obs.call<{ inputs: Array<{ inputName: string }> }>("GetInputList", {
    inputKind: "browser_source",
  });
  let changed = 0;
  for (const { inputName } of inputs) {
    const { inputSettings } = await obs.call("GetInputSettings", { inputName });
    const url = repointedUrl(inputSettings?.url, appPort, knownPorts, OUR_SOURCES.has(inputName));
    if (!url) continue;
    await obs.call("SetInputSettings", { inputName, inputSettings: { url }, overlay: true });
    changed += 1;
  }
  return changed;
}

export interface ObsSettings {
  port: number;
  password: string;
}

interface SavedState {
  settings: ObsSettings | null;
  /** Ports the app has run on, newest first, for repointing sources set up by hand. */
  appPorts: number[];
}

export interface ObsStatus {
  /** Whether OBS has been set up from this app, so each launch updates it. */
  connected: boolean;
  port: number;
  hasPassword: boolean;
  /** What happened the last time the app updated OBS. */
  lastSync: { at: number; ok: boolean; message?: string } | null;
}

const MAX_APP_PORTS = 10;

export function createObsLink({
  load,
  save,
  connect = connectToObs,
  logger,
  retryMs = 15_000,
  now = Date.now,
}: {
  load: () => Promise<string | null | undefined>;
  save: (value: string) => Promise<void>;
  connect?: typeof connectToObs;
  logger?: { info: (data: object, message: string) => void; warn: (data: object, message: string) => void };
  retryMs?: number;
  now?: () => number;
}) {
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let lastSync: ObsStatus["lastSync"] = null;
  let stopped = false;

  const read = async (): Promise<SavedState> => {
    try {
      const parsed = JSON.parse((await load()) || "{}");
      const settings =
        parsed.settings && typeof parsed.settings.port === "number"
          ? { port: parsed.settings.port, password: String(parsed.settings.password ?? "") }
          : null;
      const appPorts = Array.isArray(parsed.appPorts) ? parsed.appPorts.filter(Number.isInteger) : [];
      return { settings, appPorts };
    } catch {
      return { settings: null, appPorts: [] };
    }
  };
  const write = (state: SavedState) => save(JSON.stringify(state));

  const clearRetry = () => {
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = null;
  };

  async function withConnection<T>(settings: ObsSettings, work: (obs: ObsConnection) => Promise<T>) {
    const obs = await connect({ port: settings.port, password: settings.password });
    try {
      return await work(obs);
    } finally {
      obs.close();
    }
  }

  async function sync(appPort: number) {
    retryTimer = null;
    if (stopped) return;
    const { settings, appPorts } = await read();
    if (!settings) return;
    try {
      const changed = await withConnection(settings, (obs) => repointSources(obs, appPort, appPorts));
      lastSync = { at: now(), ok: true };
      logger?.info({ appPort, changed }, "[OBS] Browser sources checked");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      lastSync = { at: now(), ok: false, message };
      // OBS is often opened after the app, so keep trying until it's there. A wrong
      // password won't fix itself, so that waits for the operator to set up again.
      const kind = error instanceof ObsError ? error.kind : "request";
      if ((kind === "unreachable" || kind === "timeout") && !stopped) {
        retryTimer = setTimeout(() => void sync(appPort), retryMs);
        retryTimer.unref?.();
      } else {
        logger?.warn({ err: error }, "[OBS] Couldn't update OBS");
      }
    }
  }

  return {
    async status(): Promise<ObsStatus> {
      const { settings } = await read();
      return {
        connected: settings !== null,
        port: settings?.port ?? DEFAULT_OBS_PORT,
        hasPassword: Boolean(settings?.password),
        lastSync: settings ? lastSync : null,
      };
    },

    /**
     * Connects with these settings, sets up the scenes, and remembers the settings for later
     * launches. With no password, the saved one is used.
     */
    async setUp({ port, password }: { port: number; password?: string }, appPort: number) {
      clearRetry();
      const before = await read();
      const settings = { port, password: password ?? before.settings?.password ?? "" };
      const scenes = await withConnection(settings, (obs) => setUpScenes(obs, appPort));
      const state = await read();
      await write({ ...state, settings });
      lastSync = { at: now(), ok: true };
      logger?.info({ port: settings.port, appPort }, "[OBS] Scenes set up");
      return scenes;
    },

    /** Stops updating OBS at launch. The scenes stay in OBS. */
    async forget() {
      clearRetry();
      const state = await read();
      await write({ ...state, settings: null });
      lastSync = null;
    },

    /** Records the port the app is on, then updates OBS if it was set up from this app. */
    async onLaunch(appPort: number) {
      try {
        const state = await read();
        const appPorts = [appPort, ...state.appPorts.filter((port) => port !== appPort)].slice(0, MAX_APP_PORTS);
        // Earlier ports are what sources set up by hand may still point at.
        await write({ ...state, appPorts });
        await sync(appPort);
      } catch (error) {
        logger?.warn({ err: error }, "[OBS] Couldn't check OBS at launch");
      }
    },

    stop() {
      stopped = true;
      clearRetry();
    },
  };
}

export type ObsLink = ReturnType<typeof createObsLink>;
