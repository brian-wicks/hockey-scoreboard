import { MutableRefObject, useEffect, useState } from "react";
import { ChevronRight } from "lucide-react";
import { SavedTeam, TeamPlayer } from "../../store";
import { Button, insetClass } from "../control-panel/ui/primitives";
import TeamEditorFields, { TeamIdentityDraft } from "../team/TeamEditorFields";
import TeamLibraryGrid from "../team/TeamLibraryGrid";

/** What the wizard needs from the current step to handle Enter and Escape. */
export interface WizardStepHandle {
  /** Runs the step's main button, or is missing when the step has no single one. */
  submit?: () => void;
  /** Something has been typed or added in this step. */
  dirty: boolean;
}

export interface TeamDraft {
  source: "library" | "new";
  identity: TeamIdentityDraft;
  players: TeamPlayer[];
}

interface TeamSelectStepProps {
  side: "home" | "away";
  onConfirm: (draft: TeamDraft) => void;
  onBack?: () => void;
  /** The other side's already-confirmed team, if there is one — shown as a small
   * summary at the top so it stays clear which team was already picked while
   * choosing this one. */
  otherSelection?: { label: string; draft: TeamDraft };
  stepRef?: MutableRefObject<WizardStepHandle>;
  /** What was chosen for this side last time the step was shown, when coming Back to it. */
  initialDraft?: TeamDraft;
}

const DEFAULT_COLOR: Record<"home" | "away", string> = {
  home: "#3b82f6",
  away: "#ef4444",
};

export default function TeamSelectStep({ side, onConfirm, onBack, otherSelection, stepRef, initialDraft }: TeamSelectStepProps) {
  // A team made here earlier reopens in Create new with everything entered. A library pick
  // reopens on the library, where picking again is one tap.
  const madeEarlier = initialDraft?.source === "new" ? initialDraft : undefined;
  const [mode, setMode] = useState<"library" | "create">(madeEarlier ? "create" : "library");
  const [identity, setIdentity] = useState<TeamIdentityDraft>(
    madeEarlier?.identity ?? {
      name: "",
      abbreviation: "",
      logo: "",
      color: DEFAULT_COLOR[side],
    },
  );
  const [roster, setRoster] = useState<TeamPlayer[]>(madeEarlier?.players ?? []);

  const sideLabel = side === "home" ? "Home" : "Away";

  useEffect(() => {
    if (!stepRef) return;
    stepRef.current = {
      submit: mode === "create" ? handleCreateContinue : undefined,
      dirty:
        identity.name !== "" ||
        identity.abbreviation !== "" ||
        identity.logo !== "" ||
        identity.color !== DEFAULT_COLOR[side] ||
        roster.length > 0,
    };
  });

  const handleLibrarySelect = (entry: SavedTeam) => {
    onConfirm({
      source: "library",
      identity: {
        name: entry.team.name,
        abbreviation: entry.team.abbreviation,
        logo: entry.team.logo,
        color: entry.team.color,
      },
      players: entry.team.players ?? [],
    });
  };

  const handleCreateContinue = () => {
    if (!identity.name.trim()) return;
    onConfirm({ source: "new", identity, players: roster });
  };

  return (
    <div className="flex flex-col gap-5">
      <h3 className="text-[1.75rem] leading-[1.2] font-semibold">{sideLabel} team</h3>

      {otherSelection && (
        <div className={`flex items-center gap-3 p-3 ${insetClass}`}>
          <div className="w-8 h-8 rounded-sm border border-line overflow-hidden flex items-center justify-center shrink-0 bg-canvas">
            {otherSelection.draft.identity.logo ? (
              <img
                src={otherSelection.draft.identity.logo}
                alt=""
                className="w-full h-full object-contain"
              />
            ) : (
              <div className="w-full h-full" style={{ backgroundColor: otherSelection.draft.identity.color }} />
            )}
          </div>
          <div className="min-w-0">
            <div className="text-xs text-muted">
              {otherSelection.label} team selected
            </div>
            <div className="text-sm font-semibold text-ink truncate">
              {otherSelection.draft.identity.name || "Unnamed team"}
            </div>
          </div>
        </div>
      )}

      <div className="inline-flex self-start rounded-sm border border-line overflow-hidden">
        <button
          type="button"
          onClick={() => setMode("library")}
          aria-pressed={mode === "library"}
          className={`px-3 py-2 text-sm font-semibold transition-colors ${
            mode === "library" ? "bg-ink text-canvas" : "bg-canvas text-ink hover:bg-surface"
          }`}
        >
          Pick from library
        </button>
        <button
          type="button"
          onClick={() => setMode("create")}
          aria-pressed={mode === "create"}
          className={`px-3 py-2 text-sm font-semibold transition-colors ${
            mode === "create" ? "bg-ink text-canvas" : "bg-canvas text-ink hover:bg-surface"
          }`}
        >
          Create new
        </button>
      </div>

      {mode === "library" ? (
        <TeamLibraryGrid
          emptyMessage="No saved teams yet. Switch to Create new to add one."
          renderActions={(entry) => (
            <Button onClick={() => handleLibrarySelect(entry)} variant="primary" className="w-full justify-between">
              Select
              <ChevronRight size={16} />
            </Button>
          )}
        />
      ) : (
        <div className="flex flex-col gap-4">
          <TeamEditorFields
            identity={identity}
            onIdentityCommit={(updates) => setIdentity((prev) => ({ ...prev, ...updates }))}
            colorLabel={`${sideLabel} team color`}
            roster={roster}
            onRosterChange={setRoster}
            framed={false}
            logoInput="upload"
          />
          <p className="text-xs text-muted">Roster is optional. You can add players later from the Teams tab in the game.</p>
          <Button onClick={handleCreateContinue} disabled={!identity.name.trim()} variant="primary" className="self-end">
            Continue
            <ChevronRight size={16} />
          </Button>
        </div>
      )}

      {onBack && (
        <div className="pt-2 border-t border-line">
          <Button onClick={onBack} variant="ghost">
            Back
          </Button>
        </div>
      )}
    </div>
  );
}
