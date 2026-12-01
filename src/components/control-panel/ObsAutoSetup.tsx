import { useEffect, useState } from "react";
import { AlertCircle, Check, Unplug, Wand2 } from "lucide-react";
import { getBaseUrl } from "../../lib/localMode";
import { useStore } from "../../store";
import { Button, inputClass } from "./ui/primitives";

/** Mirrors OBS_SCREENS in src/server/obsLink.ts. */
const SCENES = [
  { scene: "Hockey: Game", what: "the overlay, on a clear background, so you can add your camera underneath" },
  { scene: "Hockey: Pre-show", what: "the pre-show screen" },
  { scene: "Hockey: Results", what: "the results screen" },
  { scene: "Hockey: Jumbotron", what: "the jumbotron" },
];

interface ObsStatus {
  connected: boolean;
  port: number;
  hasPassword: boolean;
  lastSync: { at: number; ok: boolean; message?: string } | null;
}

async function obsRequest(method: "GET" | "POST" | "DELETE", path = "", body?: object): Promise<ObsStatus> {
  const { user } = useStore.getState();
  if (!user) throw new Error("Not signed in");
  const token = await user.getIdToken();
  const response = await fetch(`${getBaseUrl().replace(/\/+$/, "")}/api/obs${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error ?? `OBS request failed: ${response.status}`);
  return data;
}

/** One-click OBS setup in the desktop app (see src/server/obsLink.ts). */
interface ObsAutoSetupProps {
  onSetUpByHand: () => void;
  /** Called with true while the form holds a port or password that hasn't been used yet. */
  onDirtyChange?: (dirty: boolean) => void;
}

export default function ObsAutoSetup({ onSetUpByHand, onDirtyChange }: ObsAutoSetupProps) {
  const [status, setStatus] = useState<ObsStatus | null>(null);
  const [port, setPort] = useState("4455");
  const [password, setPassword] = useState("");
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    obsRequest("GET")
      .then((data) => {
        setStatus(data);
        setPort(String(data.port));
      })
      .catch((loadError) => {
        console.error("Failed to load the OBS connection:", loadError);
        setError("Couldn't check the OBS connection. Close this window and open it again.");
      });
  }, []);

  const setUp = async () => {
    setBusy(true);
    setError(null);
    setDone(false);
    try {
      setStatus(await obsRequest("POST", "/setup", { port: Number(port), ...(password ? { password } : {}) }));
      setPassword("");
      setEditing(false);
      setDone(true);
    } catch (setupError) {
      setError(setupError instanceof Error ? setupError.message : String(setupError));
    } finally {
      setBusy(false);
    }
  };

  const disconnect = async () => {
    setBusy(true);
    setError(null);
    try {
      setStatus(await obsRequest("DELETE"));
      setDone(false);
    } catch (disconnectError) {
      setError(disconnectError instanceof Error ? disconnectError.message : String(disconnectError));
    } finally {
      setBusy(false);
    }
  };

  const showForm = status !== null && (!status.connected || editing);
  const dirty = showForm && (password !== "" || port !== String(status.port));

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  return (
    <div className="space-y-4">
      <div>
        <h3 className="text-sm font-semibold text-ink">Set up OBS in one click</h3>
        <p className="text-sm text-muted mt-1">This adds a scene to OBS for each screen:</p>
        <ul className="text-sm text-ink mt-2 space-y-1">
          {SCENES.map(({ scene, what }) => (
            <li key={scene}>
              <span className="font-semibold">{scene}</span> <span className="text-muted">— {what}</span>
            </li>
          ))}
        </ul>
      </div>

      {status?.connected && !editing && (
        <div className="space-y-3">
          <p className="text-sm text-ink flex items-start gap-2">
            <Check size={16} className="shrink-0 mt-0.5" />
            {done
              ? "Done. The scenes are in OBS."
              : `Connected to OBS on port ${status.port}.`}{" "}
            Each time this app opens, it points the scenes at the right address.
          </p>
          {status.lastSync && !status.lastSync.ok && !done && (
            <p className="text-sm text-muted">The last update didn't work: {status.lastSync.message}</p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => void setUp()} disabled={busy} variant="secondary">
              <Wand2 size={16} />
              {busy ? "Setting up…" : "Set up again"}
            </Button>
            <Button onClick={() => setEditing(true)} disabled={busy} variant="ghost">
              Change port or password
            </Button>
            <Button onClick={() => void disconnect()} disabled={busy} variant="ghost">
              <Unplug size={16} />
              Disconnect
            </Button>
          </div>
        </div>
      )}

      {showForm && (
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            void setUp();
          }}
        >
          <ol className="text-sm text-ink space-y-1 list-decimal list-inside">
            <li>
              In OBS, open <span className="font-semibold">Tools → WebSocket Server Settings</span>.
            </li>
            <li>
              Tick <span className="font-semibold">Enable WebSocket server</span>, then click{" "}
              <span className="font-semibold">Show Connect Info</span>.
            </li>
            <li>Copy the server port and password into the boxes below.</li>
          </ol>
          <div className="grid grid-cols-[6rem_1fr] gap-2">
            <div>
              <label htmlFor="obs-port" className="text-sm font-semibold text-ink">
                Server port
              </label>
              <input
                id="obs-port"
                inputMode="numeric"
                value={port}
                onChange={(event) => setPort(event.target.value.replace(/\D/g, ""))}
                className={`${inputClass} block mt-1 w-full`}
              />
            </div>
            <div>
              <label htmlFor="obs-password" className="text-sm font-semibold text-ink">
                Server password
              </label>
              <input
                id="obs-password"
                type="password"
                autoComplete="off"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder={status?.hasPassword ? "Leave blank to keep the saved one" : undefined}
                className={`${inputClass} block mt-1 w-full`}
              />
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy || !port} variant="primary">
              <Wand2 size={16} />
              {busy ? "Setting up…" : "Set up OBS"}
            </Button>
            {editing && (
              <Button type="button" onClick={() => setEditing(false)} disabled={busy} variant="ghost">
                Cancel
              </Button>
            )}
          </div>
        </form>
      )}

      {error && (
        <p className="text-sm text-danger flex items-start gap-2">
          <AlertCircle size={16} className="shrink-0 mt-0.5" />
          {error}
        </p>
      )}

      <p className="text-xs text-muted">
        Using an older OBS, or want to add the overlay to a scene of your own?{" "}
        <button type="button" onClick={onSetUpByHand} className="underline text-ink hover:no-underline">
          Set it up by hand
        </button>
        .
      </p>
    </div>
  );
}
