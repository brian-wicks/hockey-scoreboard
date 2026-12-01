import { useEffect } from "react";
import { AlertCircle, X } from "lucide-react";
import { useStore } from "../store";

/** How long a notice stays up unless it's closed first. Long enough to read mid-game. */
export const NOTICE_MS = 10_000;

/** Shows the store's notice, such as a setting that didn't save, at the foot of the screen. */
export default function AppNotice() {
  const notice = useStore((state) => state.notice);
  const dismissNotice = useStore((state) => state.dismissNotice);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(dismissNotice, NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice, dismissNotice]);

  if (!notice) return null;

  return (
    <div className="ui fixed inset-x-0 bottom-4 z-[60] flex justify-center px-4 pointer-events-none">
      <div
        role="alert"
        className="pointer-events-auto flex items-start gap-3 w-full max-w-md bg-canvas border border-line rounded-sm p-4"
      >
        <AlertCircle size={18} className="text-danger shrink-0 mt-0.5" />
        <p className="text-sm text-ink flex-1">{notice}</p>
        <button
          type="button"
          onClick={dismissNotice}
          aria-label="Dismiss"
          className="p-1 -m-1 text-muted hover:text-ink rounded-sm pointer-coarse:p-2.5 pointer-coarse:-m-2.5"
        >
          <X size={16} />
        </button>
      </div>
    </div>
  );
}
