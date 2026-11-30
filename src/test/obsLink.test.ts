// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  authResponse,
  connectToObs,
  createObsLink,
  OBS_SCREENS,
  ObsError,
  repointedUrl,
  type WebSocketLike,
} from "../server/obsLink";

interface FakeInput {
  kind: string;
  settings: Record<string, unknown>;
}

/** Just enough of obs-websocket 5 for these tests, run in memory. */
class FakeObs {
  scenes = new Map<string, string[]>();
  inputs = new Map<string, FakeInput>();
  password: string | null = null;
  running = true;
  requests: string[] = [];

  createSocket = (_url: string, _protocol: string): WebSocketLike => {
    const listeners: Record<string, Array<(event: any) => void>> = {};
    const emit = (type: string, event: object) => queueMicrotask(() => listeners[type]?.forEach((l) => l(event)));
    const send = (message: object) => emit("message", { data: JSON.stringify(message) });
    const salt = "salt";
    const challenge = "challenge";
    let closed = false;
    const close = (code: number) => {
      if (closed) return;
      closed = true;
      emit("close", { code });
    };

    if (!this.running) {
      queueMicrotask(() => {
        listeners.error?.forEach((l) => l({}));
        close(1006);
      });
    } else {
      queueMicrotask(() =>
        send({ op: 0, d: { rpcVersion: 1, ...(this.password ? { authentication: { salt, challenge } } : {}) } }),
      );
    }

    return {
      addEventListener: (type: string, listener: (event: any) => void) => {
        (listeners[type] ??= []).push(listener);
      },
      close: () => close(1000),
      send: (raw: string) => {
        const message = JSON.parse(raw);
        if (message.op === 1) {
          if (this.password && message.d.authentication !== authResponse(this.password, salt, challenge)) {
            close(4009);
            return;
          }
          send({ op: 2, d: { negotiatedRpcVersion: 1 } });
        } else if (message.op === 6) {
          const { requestType, requestId, requestData } = message.d;
          this.requests.push(requestType);
          try {
            const responseData = this.handle(requestType, requestData ?? {});
            send({ op: 7, d: { requestType, requestId, requestStatus: { result: true, code: 100 }, responseData } });
          } catch (error) {
            const { code, comment } = error as { code: number; comment: string };
            send({ op: 7, d: { requestType, requestId, requestStatus: { result: false, code, comment } } });
          }
        }
      },
    } as WebSocketLike;
  };

  private handle(type: string, data: any): unknown {
    const notFound = () => {
      throw { code: 600, comment: "Not found" };
    };
    switch (type) {
      case "GetVideoSettings":
        return { baseWidth: 1920, baseHeight: 1080 };
      case "GetSceneList":
        return { scenes: [...this.scenes.keys()].map((sceneName) => ({ sceneName })) };
      case "CreateScene":
        this.scenes.set(data.sceneName, []);
        return {};
      case "GetInputList":
        return {
          inputs: [...this.inputs]
            .filter(([, input]) => !data.inputKind || input.kind === data.inputKind)
            .map(([inputName, input]) => ({ inputName, inputKind: input.kind, unversionedInputKind: input.kind })),
        };
      case "CreateInput":
        this.inputs.set(data.inputName, { kind: data.inputKind, settings: { ...data.inputSettings } });
        this.scenes.get(data.sceneName)!.push(data.inputName);
        return {};
      case "GetInputSettings":
        return { inputSettings: this.inputs.get(data.inputName)?.settings ?? notFound() };
      case "SetInputSettings": {
        const input = this.inputs.get(data.inputName) ?? notFound();
        input.settings = { ...input.settings, ...data.inputSettings };
        return {};
      }
      case "GetSceneItemId":
        return this.scenes.get(data.sceneName)?.includes(data.sourceName) ? { sceneItemId: 1 } : notFound();
      case "CreateSceneItem":
        this.scenes.get(data.sceneName)!.push(data.sourceName);
        return {};
      default:
        throw { code: 204, comment: `Unknown request ${type}` };
    }
  }
}

function memoryStore(initial: string | null = null) {
  let value = initial;
  return {
    load: async () => value,
    save: async (next: string) => {
      value = next;
    },
    read: () => JSON.parse(value ?? "{}"),
  };
}

describe("connectToObs", () => {
  it("answers OBS's password challenge", async () => {
    const obs = new FakeObs();
    obs.password = "secret";
    const connection = await connectToObs({ port: 4455, password: "secret", createSocket: obs.createSocket });
    await expect(connection.call("GetVideoSettings")).resolves.toEqual({ baseWidth: 1920, baseHeight: 1080 });
    connection.close();
  });

  it("says so when the password is wrong", async () => {
    const obs = new FakeObs();
    obs.password = "secret";
    const attempt = connectToObs({ port: 4455, password: "nope", createSocket: obs.createSocket });
    await expect(attempt).rejects.toMatchObject({ kind: "auth" });
  });

  it("says so when OBS isn't running", async () => {
    const obs = new FakeObs();
    obs.running = false;
    await expect(connectToObs({ port: 4455, createSocket: obs.createSocket })).rejects.toMatchObject({
      kind: "unreachable",
    });
  });

  it("turns a failed request into an error with OBS's code", async () => {
    const obs = new FakeObs();
    const connection = await connectToObs({ port: 4455, createSocket: obs.createSocket });
    const error = await connection.call("GetSceneItemId", { sceneName: "x", sourceName: "y" }).catch((e) => e);
    expect(error).toBeInstanceOf(ObsError);
    expect(error.code).toBe(600);
  });
});

describe("repointedUrl", () => {
  it("moves this app's screens to the new port", () => {
    expect(repointedUrl("http://localhost:51234/overlay", 3969, [51234], false)).toBe("http://localhost:3969/overlay");
    expect(repointedUrl("http://127.0.0.1:51234/share/abc/jumbotron", 3969, [51234], false)).toBe(
      "http://127.0.0.1:3969/share/abc/jumbotron",
    );
  });

  it("leaves other pages alone", () => {
    // A port this app never used: some other local app's page.
    expect(repointedUrl("http://localhost:8080/overlay", 3969, [51234], false)).toBeNull();
    expect(repointedUrl("http://localhost:51234/some-other-page", 3969, [51234], false)).toBeNull();
    expect(repointedUrl("https://example.com/overlay", 3969, [51234], false)).toBeNull();
    expect(repointedUrl("http://localhost:3969/overlay", 3969, [3969], false)).toBeNull();
  });

  it("moves the setup's own sources even from a port it doesn't remember", () => {
    expect(repointedUrl("http://localhost:8080/overlay", 3969, [], true)).toBe("http://localhost:3969/overlay");
  });
});

describe("createObsLink", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const connectTo = (obs: FakeObs) => (options: Parameters<typeof connectToObs>[0]) =>
    connectToObs({ ...options, createSocket: obs.createSocket });

  it("adds a scene with a browser source for each screen, sized to the canvas", async () => {
    const obs = new FakeObs();
    const store = memoryStore();
    const link = createObsLink({ ...store, connect: connectTo(obs) });

    const scenes = await link.setUp({ port: 4455, password: "" }, 3969);

    expect(scenes).toEqual(OBS_SCREENS.map((screen) => screen.scene));
    for (const { scene, source, route } of OBS_SCREENS) {
      expect(obs.scenes.get(scene)).toEqual([source]);
      expect(obs.inputs.get(source)).toEqual({
        kind: "browser_source",
        settings: expect.objectContaining({ url: `http://localhost:3969${route}`, width: 1920, height: 1080, shutdown: false, restart_when_active: false }),
      });
    }
    expect((await link.status()).connected).toBe(true);
  });

  it("brings an earlier setup up to date instead of adding more", async () => {
    const obs = new FakeObs();
    const link = createObsLink({ ...memoryStore(), connect: connectTo(obs) });
    await link.setUp({ port: 4455 }, 51234);
    // The operator took the overlay out of its scene.
    obs.scenes.set("Hockey: Game", []);

    await link.setUp({ port: 4455 }, 3969);

    expect(obs.scenes.size).toBe(OBS_SCREENS.length);
    expect(obs.inputs.size).toBe(OBS_SCREENS.length);
    expect(obs.scenes.get("Hockey: Game")).toEqual(["Scoreboard overlay"]);
    expect(obs.inputs.get("Scoreboard overlay")!.settings.url).toBe("http://localhost:3969/overlay");
  });

  it("won't take over a source of another kind with the same name", async () => {
    const obs = new FakeObs();
    obs.inputs.set("Scoreboard overlay", { kind: "image_source", settings: {} });
    const link = createObsLink({ ...memoryStore(), connect: connectTo(obs) });
    await expect(link.setUp({ port: 4455 }, 3969)).rejects.toMatchObject({ kind: "conflict" });
    expect((await link.status()).connected).toBe(false);
  });

  it("keeps the saved password when none is given", async () => {
    const obs = new FakeObs();
    obs.password = "secret";
    const store = memoryStore();
    const link = createObsLink({ ...store, connect: connectTo(obs) });
    await link.setUp({ port: 4455, password: "secret" }, 3969);
    await expect(link.setUp({ port: 4455 }, 3969)).resolves.toHaveLength(OBS_SCREENS.length);
    expect(store.read().settings.password).toBe("secret");
  });

  it("points the sources at the new port on launch, including ones set up by hand", async () => {
    const obs = new FakeObs();
    const store = memoryStore();
    const link = createObsLink({ ...store, connect: connectTo(obs) });
    await link.onLaunch(3969);
    await link.setUp({ port: 4455 }, 3969);
    obs.inputs.set("My overlay", { kind: "browser_source", settings: { url: "http://localhost:3969/overlay" } });
    obs.inputs.set("Other app", { kind: "browser_source", settings: { url: "http://localhost:8080/overlay" } });

    // 3969 was taken this time.
    await link.onLaunch(52000);

    expect(obs.inputs.get("Scoreboard overlay")!.settings.url).toBe("http://localhost:52000/overlay");
    expect(obs.inputs.get("Scoreboard results")!.settings.url).toBe("http://localhost:52000/results");
    expect(obs.inputs.get("My overlay")!.settings.url).toBe("http://localhost:52000/overlay");
    expect(obs.inputs.get("Other app")!.settings.url).toBe("http://localhost:8080/overlay");
    expect(store.read().appPorts).toEqual([52000, 3969]);
  });

  it("does nothing at launch until OBS has been set up from the app", async () => {
    const obs = new FakeObs();
    const link = createObsLink({ ...memoryStore(), connect: connectTo(obs) });
    await link.onLaunch(3969);
    expect(obs.requests).toEqual([]);
  });

  it("keeps trying at launch until OBS is open", async () => {
    const obs = new FakeObs();
    const link = createObsLink({ ...memoryStore(), connect: connectTo(obs), retryMs: 1000 });
    await link.setUp({ port: 4455 }, 51234);
    obs.running = false;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    await link.onLaunch(3969);
    expect((await link.status()).lastSync).toMatchObject({ ok: false });

    obs.running = true;
    await vi.advanceTimersByTimeAsync(1000);
    await vi.waitFor(async () => expect((await link.status()).lastSync).toMatchObject({ ok: true }));
    expect(obs.inputs.get("Scoreboard overlay")!.settings.url).toBe("http://localhost:3969/overlay");
    link.stop();
  });

  it("stops updating OBS after disconnecting", async () => {
    const obs = new FakeObs();
    const link = createObsLink({ ...memoryStore(), connect: connectTo(obs) });
    await link.setUp({ port: 4455 }, 51234);
    await link.forget();
    obs.requests = [];
    await link.onLaunch(3969);
    expect(obs.requests).toEqual([]);
    expect(obs.inputs.get("Scoreboard overlay")!.settings.url).toBe("http://localhost:51234/overlay");
  });
});
