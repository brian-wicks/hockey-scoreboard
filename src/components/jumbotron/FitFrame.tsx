import { type ReactNode, useEffect, useState } from "react";
import { CORNER_HEIGHT, CORNER_WIDTH } from "./CornerFrame";

function fitZoom() {
  if (typeof window === "undefined" || !window.innerWidth || !window.innerHeight) return 1;
  return Math.min(window.innerWidth / CORNER_WIDTH, window.innerHeight / CORNER_HEIGHT);
}

/**
 * An 800×360 board scaled up to fill the window, keeping its shape and centred with black
 * bars on the sides that don't fit. Used for the rink scoreboard design on a full screen.
 */
export default function FitFrame({ children }: { children: ReactNode }) {
  const [zoom, setZoom] = useState(fitZoom);

  useEffect(() => {
    const update = () => setZoom(fitZoom());
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);

  return (
    <div className="corner-root fit-root">
      <div className="fit-board" style={{ zoom }} data-testid="fit-board" data-zoom={zoom}>
        {children}
      </div>
    </div>
  );
}
