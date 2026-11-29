import { UpdateGameState } from "./types";
import { Button, Panel, inputClass } from "./ui/primitives";
import { CommitInput } from "./ui/CommitInput";

interface LowerThirdPanelProps {
  updateState: UpdateGameState;
  lowerThird?: {
    active: boolean;
    title: string;
    subtitle?: string;
  };
}

export default function LowerThirdPanel({ updateState, lowerThird }: LowerThirdPanelProps) {
  const currentLowerThird = lowerThird ?? { active: false, title: "", subtitle: "" };
  return (
    <Panel className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Lower third</h2>
          <p className="text-sm text-muted">A title and subtitle banner along the bottom of the overlay.</p>
        </div>
        <Button
          type="button"
          onClick={() => updateState({ lowerThird: { ...currentLowerThird, active: !currentLowerThird.active } })}
          variant="secondary"
          className="px-3 py-1.5 text-xs font-semibold"
        >
          {currentLowerThird.active ? "Hide" : "Show"}
        </Button>
      </div>
      <div className="grid grid-cols-1 gap-2">
        <CommitInput
          value={currentLowerThird.title}
          onCommit={(title) => updateState({ lowerThird: { ...currentLowerThird, title } })}
          placeholder="Title"
          className={`${inputClass} w-full`}
        />
        <CommitInput
          value={currentLowerThird.subtitle ?? ""}
          onCommit={(subtitle) => updateState({ lowerThird: { ...currentLowerThird, subtitle } })}
          placeholder="Subtitle"
          className={`${inputClass} w-full`}
        />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          onClick={() => updateState({ lowerThird: { active: false, title: "", subtitle: "" } })}
          variant="secondary"
          className="px-3 py-2 text-xs font-semibold"
        >
          Clear
        </Button>
      </div>
    </Panel>
  );
}
