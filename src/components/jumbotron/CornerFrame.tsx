import type { ReactNode } from "react";
import { useDisplayScale } from "../../hooks/useDisplayScale";

/*
 * The rink's LED controller captures an 800×360 region from the top-left corner of the
 * laptop screen and stretches it across the jumbotron. The page has to be full screen for
 * (0, 0) to be the screen corner.
 */
export const CORNER_WIDTH = 800;
export const CORNER_HEIGHT = 360;

/** The board size slider's range. Cmd/Ctrl + and − cover bigger changes. */
export const CORNER_SCALE_MIN = 0.75;
export const CORNER_SCALE_MAX = 1.25;

export function clampCornerScale(scale: number | undefined) {
  if (typeof scale !== "number" || !Number.isFinite(scale)) return 1;
  return Math.min(CORNER_SCALE_MAX, Math.max(CORNER_SCALE_MIN, scale));
}

interface CornerFrameProps {
  children: ReactNode;
  /** Size the board in screen pixels rather than points on high-density displays. */
  matchScreenPixels: boolean;
  /** From the board size slider. Scales both sides equally, so the board keeps its shape. */
  scale?: number;
}

export default function CornerFrame({ children, matchScreenPixels, scale }: CornerFrameProps) {
  const displayScale = useDisplayScale();
  const zoom = (matchScreenPixels ? 1 / displayScale : 1) * clampCornerScale(scale);

  return (
    <div className="corner-root">
      <div className="corner-board" style={{ zoom }} data-testid="corner-board" data-zoom={zoom}>
        {children}
      </div>
    </div>
  );
}
