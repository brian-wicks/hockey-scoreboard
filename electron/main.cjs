// Electron entry point for the offline rink build.
//
// This exists so an operator can double-click one app at a rink with no usable
// wifi. It starts the normal Express/Socket.IO server inside Electron's main
// process, points it at a writable data directory, and loads it in a window —
// the renderer is the same web app served in the cloud, just talking to
// localhost. Authentication is off in this build (see src/lib/localMode.ts).
const { app, BrowserWindow, Menu, dialog, shell } = require("electron");
const path = require("path");
const fs = require("fs");

// Must be set before the server module loads: it decides auth behaviour and the
// database location at import time.
process.env.LOCAL_MODE = "true";
process.env.VITE_LOCAL_MODE = "true";
process.env.DB_BACKEND = "sqlite";
delete process.env.NODE_ENV; // never "production" — server.ts rejects that with LOCAL_MODE.

const dataDir = path.join(app.getPath("userData"), "data");
fs.mkdirSync(dataDir, { recursive: true });
process.env.SCOREBOARD_DATA_DIR = dataDir;

let mainWindow = null;

// The port the app's server tries first. See startServer().
const APP_PORT = 3969;

// Zoom works like Chrome's: Cmd/Ctrl + and − step through the same levels, Cmd/Ctrl 0
// resets, and each window remembers its own level between launches. The rink corner
// jumbotron relies on this to fine-tune its size against the LED controller's capture
// area (see src/hooks/useDisplayScale.ts).
const ZOOM_STEPS = [0.25, 1 / 3, 0.5, 2 / 3, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];
const zoomFile = path.join(app.getPath("userData"), "window-zoom.json");

function readSavedZooms() {
  try {
    return JSON.parse(fs.readFileSync(zoomFile, "utf8")) || {};
  } catch {
    return {};
  }
}

// Saved per window: "main" for the control panel, the route ("/jumbotron", "/overlay")
// for each pop-out. Not by full URL, because the port can change between launches, and not by
// the current path, because the control panel changes route as the operator works.
const zoomKeys = new WeakMap();

function saveZoom(webContents) {
  const key = zoomKeys.get(webContents);
  if (!key) return;
  const saved = readSavedZooms();
  saved[key] = webContents.getZoomFactor();
  try {
    fs.writeFileSync(zoomFile, JSON.stringify(saved, null, 2));
  } catch {
    // Not worth interrupting a game over; the zoom just won't survive a restart.
  }
}

function rememberZoom(webContents, key) {
  zoomKeys.set(webContents, key);
  webContents.on("did-finish-load", () => {
    const factor = readSavedZooms()[key];
    if (typeof factor === "number" && factor > 0) webContents.setZoomFactor(factor);
  });
}

function stepZoom(direction) {
  const win = BrowserWindow.getFocusedWindow();
  if (!win) return;
  const { webContents } = win;
  const current = webContents.getZoomFactor();
  let next = 1;
  if (direction > 0) next = ZOOM_STEPS.find((step) => step > current + 0.001) ?? ZOOM_STEPS[ZOOM_STEPS.length - 1];
  if (direction < 0) next = [...ZOOM_STEPS].reverse().find((step) => step < current - 0.001) ?? ZOOM_STEPS[0];
  webContents.setZoomFactor(next);
  saveZoom(webContents);
}

function buildMenu() {
  const isMac = process.platform === "darwin";
  // Electron's built-in Zoom In only answers Cmd/Ctrl+Shift+=, so = and the numpad's +
  // get their own hidden items.
  const zoomIn = (accelerator, visible) => ({
    label: "Zoom In",
    accelerator,
    visible,
    acceleratorWorksWhenHidden: true,
    click: () => stepZoom(1),
  });
  const template = [
    ...(isMac ? [{ role: "appMenu" }] : [{ role: "fileMenu" }]),
    { role: "editMenu" },
    {
      label: "View",
      submenu: [
        { role: "reload" },
        { role: "toggleDevTools" },
        { type: "separator" },
        { label: "Actual Size", accelerator: "CommandOrControl+0", click: () => stepZoom(0) },
        zoomIn("CommandOrControl+=", true),
        zoomIn("CommandOrControl+Plus", false),
        zoomIn("CommandOrControl+numadd", false),
        { label: "Zoom Out", accelerator: "CommandOrControl+-", click: () => stepZoom(-1) },
        { label: "Zoom Out", accelerator: "CommandOrControl+numsub", visible: false, acceleratorWorksWhenHidden: true, click: () => stepZoom(-1) },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    { role: "windowMenu" },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// Overlay/Jumbotron/Results/Share links (see ControlPanelHeader.tsx and
// ShareModal.tsx) are all target="_blank" links to the app's own server.
// Electron would otherwise hand every window.open() to the OS default browser,
// which is unnecessary here — there's no separate browser install to rely on at
// a rink, and a second in-app window is enough for a second monitor or preview.
// Keyed by URL so clicking the same link twice focuses the existing window
// instead of spawning a duplicate.
const secondaryWindows = new Map();

function openSecondaryWindow(url) {
  const existing = secondaryWindows.get(url);
  if (existing && !existing.isDestroyed()) {
    existing.focus();
    return;
  }

  let route = "/";
  try {
    route = new URL(url).pathname;
  } catch {
    // Keep the fallback.
  }

  const win = new BrowserWindow({
    width: 1280,
    height: 720,
    backgroundColor: "#18181b",
    // Shortcuts still work with the bar hidden; Alt shows it on Windows. Keeps the bar
    // off a jumbotron window that isn't full screen yet.
    autoHideMenuBar: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      // Chromium shares a zoom level between every window on the same origin, so
      // zooming the jumbotron would zoom the control panel too. A session of its own
      // gives each window its own zoom.
      partition: `window:${route}`,
    },
  });
  rememberZoom(win.webContents, route);
  win.loadURL(url);
  win.on("closed", () => secondaryWindows.delete(url));
  win.on("page-title-updated", (event) => event.preventDefault()); // keep "Hockey Scoreboard", not the route's own <title>
  secondaryWindows.set(url, win);
}

function resolveServerBundle() {
  // Packaged: the bundle sits in resources/. Unpackaged (npm run electron:dev):
  // it's in the repo's build output.
  const packaged = path.join(process.resourcesPath || "", "server", "server.mjs");
  if (fs.existsSync(packaged)) return packaged;
  return path.join(__dirname, "..", "dist-electron", "server.mjs");
}

function resolveClientDir() {
  const packaged = path.join(process.resourcesPath || "", "dist");
  if (fs.existsSync(packaged)) return packaged;
  return path.join(__dirname, "..", "dist");
}

async function startServer() {
  // Resolved here, inside the asar, because the server bundle can't resolve it
  // from its own location — see electron/stubs/better-sqlite3.mjs.
  try {
    process.env.BETTER_SQLITE3_PATH = require.resolve("better-sqlite3");
  } catch {
    // Unpackaged runs fall back to ordinary resolution.
  }

  const bundlePath = resolveServerBundle();
  if (!fs.existsSync(bundlePath)) {
    throw new Error(
      `Server bundle missing at ${bundlePath}. Run "npm run build:electron" before starting.`,
    );
  }

  // The bundle is ESM (the db module resolves its adapter with a top-level
  // await), so it loads by URL rather than require().
  const { pathToFileURL } = require("url");
  const { createScoreboardServer } = await import(pathToFileURL(bundlePath).href);
  // A fixed port keeps the overlay and other screen addresses the same from one launch to
  // the next, so OBS browser sources keep working. If something else already has it (a
  // second copy of the app, say), any free port will do, and the server points the OBS
  // sources it knows about at that one instead (src/server/obsLink.ts).
  const server = createScoreboardServer({ dataDir, clientDir: resolveClientDir() });
  return server.start(APP_PORT, { fallbackToAnyPort: true });
}

function createWindow(port) {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    backgroundColor: "#18181b",
    title: "Hockey Scoreboard",
    webPreferences: {
      // The renderer is ordinary web content talking to localhost over HTTP; it
      // needs no Node access, so it doesn't get any.
      nodeIntegration: false,
      contextIsolation: true,
    },
  });

  rememberZoom(mainWindow.webContents, "main");
  mainWindow.loadURL(`http://localhost:${port}`);

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    // Same-origin (overlay/jumbotron/results/share previews): open as a real
    // window inside the app. Anything else — there's nothing else today, but a
    // future external link shouldn't silently open inside the app's own
    // frameless-auth context — goes to the system browser as before.
    let isOwnOrigin = false;
    try {
      isOwnOrigin = new URL(url).origin === new URL(mainWindow.webContents.getURL()).origin;
    } catch {
      isOwnOrigin = false;
    }

    if (isOwnOrigin) {
      openSecondaryWindow(url);
    } else {
      shell.openExternal(url);
    }
    return { action: "deny" };
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

app.whenReady().then(async () => {
  try {
    const port = await startServer();
    buildMenu();
    createWindow(port);

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow(port);
    });
  } catch (error) {
    dialog.showErrorBox(
      "Hockey Scoreboard could not start",
      String((error && error.stack) || error),
    );
    app.quit();
  }
});

app.on("window-all-closed", () => {
  // Quitting on last window close matches what an operator expects from a
  // single-purpose app, on every platform including macOS.
  app.quit();
});
