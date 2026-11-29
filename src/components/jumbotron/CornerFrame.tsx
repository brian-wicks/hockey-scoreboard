import type { ReactNode } from "react";
import { useDisplayScale } from "../../hooks/useDisplayScale";

/*
 * The rink's LED controller captures an 800×360 region from the top-left corner of the
 * laptop screen and stretches it across the jumbotron. The page has to be full screen for
 * (0, 0) to be the screen corner.
 */
export const CORNER_WIDTH = 800;
export const CORNER_HEIGHT = 360;

interface CornerFrameProps {
  children: ReactNode;
  /** Size the board in screen pixels rather than points on high-density displays. */
  matchScreenPixels: boolean;
}

export default function CornerFrame({ children, matchScreenPixels }: CornerFrameProps) {
  const displayScale = useDisplayScale();
  const zoom = matchScreenPixels ? 1 / displayScale : 1;

  return (
    <div className="corner-root">
      <div className="corner-board" style={{ zoom }} data-testid="corner-board" data-zoom={zoom}>
        {children}
      </div>
    </div>
  );
}
