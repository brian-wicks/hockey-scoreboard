import { GameState } from "../../store";
import { UpdateGameState } from "./types";
import { Button, Panel, inputClass } from "./ui/primitives";
import { CommitInput } from "./ui/CommitInput";

type LowerThirdStyle = NonNullable<GameState["lowerThirdStyle"]>;

const STYLES: Array<{ value: LowerThirdStyle; label: string }> = [
  { value: "ticker", label: "Ticker" },
  { value: "card", label: "Card" },
];

interface LowerThirdPanelProps {
  updateState: UpdateGameState;
  lowerThird?: GameState["lowerThird"];
  lowerThirdStyle?: LowerThirdStyle;
}

export default function LowerThirdPanel({ updateState, lowerThird, lowerThirdStyle = "ticker" }: LowerThirdPanelProps) {
  const currentLowerThird = lowerThird ?? { active: false, title: "", subtitle: "" };
  const editText = (changes: { title?: string; subtitle?: string }) =>
    updateState({ lowerThird: { ...currentLowerThird, ...changes } });

  return (
    <Panel className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">Lower third</h2>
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
          onCommit={(title) => editText({ title })}
          placeholder="Title"
          className={`${inputClass} w-full`}
        />
        <CommitInput
          value={currentLowerThird.subtitle ?? ""}
          onCommit={(subtitle) => editText({ subtitle })}
          placeholder="Subtitle"
          className={`${inputClass} w-full`}
        />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button
          type="button"
          onClick={() => updateState({ lowerThird: { active: false, title: "", subtitle: "" } })}
          variant="secondary"
          className="px-3 py-2 text-xs font-semibold"
        >
          Clear
        </Button>
        <div role="group" aria-label="Lower third style" className="flex gap-1">
          {STYLES.map(({ value, label }) => (
            <Button
              key={value}
              type="button"
              onClick={() => updateState({ lowerThirdStyle: value })}
              variant={lowerThirdStyle === value ? "primary" : "secondary"}
              aria-pressed={lowerThirdStyle === value}
              className="px-3 py-2 text-xs font-semibold"
            >
              {label}
            </Button>
          ))}
        </div>
      </div>
    </Panel>
  );
}
