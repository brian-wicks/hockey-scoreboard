import { Eye, EyeOff } from "lucide-react";
import { cn } from "../../../utils/cn";
import { UpdateGameState } from "../types";

interface OverlayVisibilityToggleProps {
  overlayVisible: boolean;
  updateState: UpdateGameState;
  className?: string;
}

/** Shows or hides the stream overlay. The open eye means it's on screen now. */
export default function OverlayVisibilityToggle({ overlayVisible, updateState, className }: OverlayVisibilityToggleProps) {
  const label = overlayVisible ? "Hide overlay" : "Show overlay";
  return (
    <button
      type="button"
      onClick={() => updateState({ overlayVisible: !overlayVisible })}
      className={cn(
        "inline-flex items-center justify-center p-2 rounded-sm bg-canvas border border-line hover:bg-surface text-ink transition-colors",
        "pointer-coarse:min-h-11 pointer-coarse:min-w-11",
        className,
      )}
      title={label}
      aria-label={label}
      aria-pressed={!overlayVisible}
    >
      {overlayVisible ? <Eye size={16} /> : <EyeOff size={16} />}
    </button>
  );
}
