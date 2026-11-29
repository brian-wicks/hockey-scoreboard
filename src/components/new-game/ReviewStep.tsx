import { ChevronRight } from "lucide-react";
import { TeamDraft } from "./TeamSelectStep";
import { Button, insetClass } from "../control-panel/ui/primitives";

interface ReviewStepProps {
  homeDraft: TeamDraft;
  awayDraft: TeamDraft;
  onBack: () => void;
  onStart: () => void;
  starting: boolean;
}

function TeamSummaryCard({ draft }: { draft: TeamDraft }) {
  return (
    <div className={`p-4 flex flex-col items-center gap-3 ${insetClass}`}>
      <div className="w-12 h-12 rounded-sm border border-line overflow-hidden flex items-center justify-center bg-canvas" aria-hidden>
        {draft.identity.logo ? (
          <img src={draft.identity.logo} alt="" className="w-full h-full object-contain" />
        ) : (
          <div className="w-full h-full" style={{ backgroundColor: draft.identity.color }} />
        )}
      </div>
      <div className="text-center">
        <div className="font-semibold text-ink">{draft.identity.name || "Unnamed team"}</div>
        <div className="text-xs tabular-nums text-muted">{draft.identity.abbreviation || "-"}</div>
      </div>
      <div className="text-xs text-muted">{draft.players.length} players</div>
    </div>
  );
}

export default function ReviewStep({
  homeDraft,
  awayDraft,
  onBack,
  onStart,
  starting,
}: ReviewStepProps) {
  return (
    <div className="flex flex-col gap-5">
      <h3 className="text-[1.75rem] leading-[1.2] font-semibold">Review and start</h3>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <TeamSummaryCard draft={homeDraft} />
        <TeamSummaryCard draft={awayDraft} />
      </div>

      <div className="flex justify-between pt-2 border-t border-line">
        <Button onClick={onBack} variant="ghost" disabled={starting}>
          Back
        </Button>
        <Button onClick={onStart} disabled={starting} variant="primary">
          {starting ? "Starting..." : "Start game"}
          {!starting && <ChevronRight size={16} />}
        </Button>
      </div>
    </div>
  );
}
