import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { TeamState, useStore } from "../../store";
import TeamSelectStep, { TeamDraft, WizardStepHandle } from "./TeamSelectStep";
import { useConfirmClose, useModalKeyboard } from "../../hooks/useModalKeyboard";
import ReviewStep from "./ReviewStep";

interface NewGameWizardProps {
  isOpen: boolean;
  onClose: () => void;
  onStarted: () => void;
}

type WizardStep = "home" | "away" | "review";

const EMPTY_DRAFT: TeamDraft = { source: "new", identity: { name: "", abbreviation: "", logo: "", color: "#3b82f6" }, players: [] };

function draftToTeamState(draft: TeamDraft): TeamState {
  return {
    name: draft.identity.name,
    abbreviation: draft.identity.abbreviation,
    logo: draft.identity.logo,
    color: draft.identity.color,
    players: draft.players,
    score: 0,
    shots: 0,
    timeouts: 1,
    penalties: [],
  };
}

export default function NewGameWizard({ isOpen, onClose, onStarted }: NewGameWizardProps) {
  const { startNewGame, saveTeamToLibrary } = useStore();
  const [step, setStep] = useState<WizardStep>("home");
  const [homeDraft, setHomeDraft] = useState<TeamDraft>(EMPTY_DRAFT);
  const [awayDraft, setAwayDraft] = useState<TeamDraft>(EMPTY_DRAFT);
  const [starting, setStarting] = useState(false);
  const stepRef = useRef<WizardStepHandle>({ dirty: false });

  useEffect(() => {
    if (!isOpen) return;
    setStep("home");
    setHomeDraft(EMPTY_DRAFT);
    setAwayDraft(EMPTY_DRAFT);
    setStarting(false);
  }, [isOpen]);

  // A team already chosen or made counts as entered data, as does anything typed in this step.
  const { requestClose, discardDialog } = useConfirmClose(
    () => step !== "home" || homeDraft !== EMPTY_DRAFT || stepRef.current.dirty,
    onClose,
  );
  const close = () => {
    if (!starting) requestClose();
  };
  useModalKeyboard({
    enabled: isOpen,
    onSubmit: () => {
      if (step === "review") {
        if (!starting) void handleStart();
      } else {
        stepRef.current.submit?.();
      }
    },
    onEscape: close,
  });

  if (!isOpen) return null;

  const handleStart = async () => {
    setStarting(true);
    try {
      // Every new team goes into the library, so it can be picked for the next game.
      if (homeDraft.source === "new" && homeDraft.identity.name.trim()) {
        await saveTeamToLibrary(homeDraft.identity.name.trim(), { ...homeDraft.identity, players: homeDraft.players });
      }
      if (awayDraft.source === "new" && awayDraft.identity.name.trim()) {
        await saveTeamToLibrary(awayDraft.identity.name.trim(), { ...awayDraft.identity, players: awayDraft.players });
      }
      await startNewGame({ homeTeam: draftToTeamState(homeDraft), awayTeam: draftToTeamState(awayDraft) });
      onStarted();
    } finally {
      setStarting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6">
      {/* No backdrop-click-to-close here — this is a multi-step form, and an accidental
       * click outside shouldn't silently discard progress the way it's fine to for the
       * single-screen ShareModal. */}
      <div className="absolute inset-0 bg-ink/60" />

      <div className="relative w-full max-w-2xl max-h-[90vh] overflow-y-auto bg-canvas border border-line rounded-sm">
        <div className="sticky top-0 z-10 flex items-center justify-between p-4 sm:p-6 border-b border-line bg-canvas">
          <h2 className="text-xl font-semibold">
            New game
          </h2>
          <button
            onClick={close}
            className="p-2 text-muted hover:text-ink hover:bg-surface rounded-sm transition-colors"
            aria-label="Close"
          >
            <X size={20} />
          </button>
        </div>

        <div className="p-4 sm:p-6">
          {step === "home" && (
            <TeamSelectStep
              side="home"
              stepRef={stepRef}
              initialDraft={homeDraft === EMPTY_DRAFT ? undefined : homeDraft}
              onConfirm={(draft) => {
                setHomeDraft(draft);
                setStep("away");
              }}
            />
          )}
          {step === "away" && (
            <TeamSelectStep
              side="away"
              stepRef={stepRef}
              initialDraft={awayDraft === EMPTY_DRAFT ? undefined : awayDraft}
              onConfirm={(draft) => {
                setAwayDraft(draft);
                setStep("review");
              }}
              onBack={() => setStep("home")}
              otherSelection={{ label: "Home", draft: homeDraft }}
            />
          )}
          {step === "review" && (
            <ReviewStep
              homeDraft={homeDraft}
              awayDraft={awayDraft}
              onBack={() => setStep("away")}
              onStart={handleStart}
              starting={starting}
            />
          )}
        </div>
      </div>
      {discardDialog}
    </div>
  );
}
