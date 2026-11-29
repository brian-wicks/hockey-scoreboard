// @vitest-environment node
import { readFile } from "fs/promises";
import path from "path";
import { describe, expect, it } from "vitest";
import * as stub from "../../electron/stubs/sentry-node.mjs";

// The desktop build swaps @sentry/node for a stub (scripts/build-electron-server.config.mjs).
// A Sentry function the server calls but the stub leaves out compiles to calling
// undefined, which only throws when that code path runs at a rink.
const SERVER_FILES = ["server.ts", "serverApp.ts", "instrument.ts"];
const root = path.resolve(__dirname, "../..");

describe("offline Sentry stub", () => {
  it("provides every Sentry function the server calls", async () => {
    const called = new Set<string>();
    for (const file of SERVER_FILES) {
      const source = await readFile(path.join(root, file), "utf8");
      for (const match of source.matchAll(/\bSentry\.([a-z]\w*)\s*\(/g)) called.add(match[1]);
    }

    expect(called.size).toBeGreaterThan(0);
    const missing = [...called].filter((name) => typeof (stub as Record<string, unknown>)[name] !== "function");
    expect(missing, `missing from electron/stubs/sentry-node.mjs: ${missing.join(", ")}`).toEqual([]);
  });
});
