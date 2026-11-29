import { describe, expect, it } from "vitest";
import { measurePageZoom } from "../../hooks/useDisplayScale";

describe("measurePageZoom", () => {
  it("reads the zoom from outer and inner window widths", () => {
    expect(measurePageZoom(1920, 1920)).toBe(1);
    expect(measurePageZoom(1920, 1536)).toBe(1.25);
    expect(measurePageZoom(1920, 1745)).toBe(1.1);
    expect(measurePageZoom(1920, 2880)).toBe(2 / 3);
  });

  it("treats a ratio far from any zoom step as no zoom", () => {
    // A docked dev tools panel, not a zoom.
    expect(measurePageZoom(1920, 1400)).toBe(1);
  });

  it("copes with a window that hasn't been measured", () => {
    expect(measurePageZoom(0, 0)).toBe(1);
  });
});
