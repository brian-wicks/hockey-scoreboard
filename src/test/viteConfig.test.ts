// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

describe("vite config", () => {
  it("exposes expected build chunks and defined app version", async () => {
    vi.doMock("vite", async () => {
      const actual: any = await vi.importActual("vite");
      return {
        ...actual,
        loadEnv: () => ({}),
      };
    });

    const mod = await import("../../vite.config");
    const cfgFactory = mod.default as unknown as (args: { mode: string }) => any;
    const cfg = cfgFactory({ mode: "test" });

    expect(cfg.define).toBeTruthy();
    expect(cfg.define.__APP_VERSION__).toMatch(/"\d+\.\d+\.\d+"/);
    // Only the version is built into the page. Nothing from .env may be copied into it.
    expect(Object.keys(cfg.define)).toEqual(["__APP_VERSION__"]);

    const manualChunks = cfg.build?.rollupOptions?.output?.manualChunks;
    if (typeof manualChunks === "function") {
      expect(manualChunks("node_modules/pdf-lib/index.js")).toBe("pdf-vendor");
      expect(manualChunks("node_modules/react/index.js")).toBe("react-vendor");
    } else {
      expect(manualChunks["pdf-vendor"]).toContain("pdf-lib");
      expect(manualChunks["react-vendor"]).toContain("react");
    }
  });
});

