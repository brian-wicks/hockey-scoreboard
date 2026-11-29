import { useEffect, useState } from "react";

// Chrome's and Electron's zoom steps. A measured zoom this close to one is that step.
const ZOOM_STEPS = [0.25, 1 / 3, 0.5, 2 / 3, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];

/**
 * The page zoom the viewer has set with Cmd/Ctrl + and −.
 *
 * Browsers don't report it directly. The window's outer width is in screen points and
 * its inner width in CSS pixels, so their ratio is the zoom. That's exact in full screen,
 * which the corner layouts need anyway; in a window, borders and docked dev tools can
 * skew it, and anything not close to a known zoom step counts as 100%.
 */
export function measurePageZoom(outerWidth: number, innerWidth: number) {
  if (!outerWidth || !innerWidth) return 1;
  const ratio = outerWidth / innerWidth;
  let nearest = 1;
  for (const step of ZOOM_STEPS) {
    if (Math.abs(step - ratio) < Math.abs(nearest - ratio)) nearest = step;
  }
  return Math.abs(nearest - ratio) / nearest <= 0.02 ? nearest : 1;
}

function read() {
  if (typeof window === "undefined") return 1;
  const pixelRatio = window.devicePixelRatio || 1;
  return pixelRatio / measurePageZoom(window.outerWidth, window.innerWidth);
}

/**
 * How many screen pixels the display packs into one point: 2 on a Retina Mac, 1.25 on
 * Windows at 125% scaling. Page zoom is taken out, so Cmd/Ctrl + and − still scale
 * whatever is sized against this. Kept current when the window moves to another display
 * or the zoom changes.
 */
export function useDisplayScale() {
  const [scale, setScale] = useState(read);

  useEffect(() => {
    let query: MediaQueryList | null = null;
    const update = () => {
      setScale(read());
      if (typeof window.matchMedia !== "function") return;
      query?.removeEventListener("change", update);
      // A resolution query only fires when the ratio leaves this exact value, so it's
      // rebuilt for the new ratio each time.
      query = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
      query.addEventListener("change", update);
    };
    update();
    // Zooming resizes the viewport in CSS pixels, so a resize covers zoom changes too.
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("resize", update);
      query?.removeEventListener("change", update);
    };
  }, []);

  return scale;
}
