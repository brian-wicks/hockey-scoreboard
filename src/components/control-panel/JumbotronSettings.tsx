import type { ReactNode } from "react";
import { Check, ExternalLink } from "lucide-react";
import { GameState } from "../../store";
import { cn } from "../../utils/cn";
import { UpdateGameState } from "./types";
import { Panel } from "./ui/primitives";

interface JumbotronSettingsProps {
  gameState: GameState;
  updateState: UpdateGameState;
}

type Layout = NonNullable<GameState["jumbotronLayout"]>;
type CornerDesign = NonNullable<GameState["jumbotronCornerDesign"]>;

/** A screen outline with the board drawn where it'll appear. */
function LayoutDiagram({ layout }: { layout: Layout }) {
  return (
    <svg viewBox="0 0 96 54" className="w-24 shrink-0" aria-hidden="true">
      <rect x="0.5" y="0.5" width="95" height="53" rx="2" className="fill-surface stroke-line" />
      {layout === "standard" ? (
        <rect x="4" y="4" width="88" height="46" rx="1" className="fill-ink" />
      ) : (
        <rect x="1" y="1" width="40" height="18" className="fill-ink" />
      )}
    </svg>
  );
}

interface ChoiceCardProps {
  selected: boolean;
  onSelect: () => void;
  title: string;
  description: string;
  visual?: ReactNode;
}

/** A selection card used as a radio option. design.md: Selection card. */
function ChoiceCard({ selected, onSelect, title, description, visual }: ChoiceCardProps) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      className={cn(
        "relative flex items-center gap-4 rounded-sm bg-canvas p-4 text-left",
        selected ? "border-2 border-ink" : "border border-line hover:border-ink m-px",
      )}
    >
      {visual}
      <span className="flex flex-col gap-1 pr-6">
        <span className="font-semibold">{title}</span>
        <span className="text-sm text-muted">{description}</span>
      </span>
      {selected && <Check size={16} className="absolute top-3 right-3" aria-hidden="true" />}
    </button>
  );
}

interface OptionRowProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  title: string;
  description: string;
  disabled?: boolean;
}

function OptionRow({ checked, onChange, title, description, disabled }: OptionRowProps) {
  return (
    <label className={cn("flex items-start gap-3 py-4", disabled ? "cursor-not-allowed" : "cursor-pointer")}>
      <input
        type="checkbox"
        className="mt-1 size-4 shrink-0 accent-ink"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="flex flex-col gap-1">
        <span className={cn("font-semibold", disabled && "text-muted")}>{title}</span>
        <span className="text-sm text-muted">{description}</span>
      </span>
    </label>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <h3 className="text-xs text-muted">{title}</h3>
      {children}
    </section>
  );
}

export default function JumbotronSettings({ gameState, updateState }: JumbotronSettingsProps) {
  const layout: Layout = gameState.jumbotronLayout ?? "standard";
  const design: CornerDesign = gameState.jumbotronCornerDesign ?? "standard";
  const inCorner = layout === "rink";
  const usesRinkDesign = inCorner && design === "rink";

  return (
    <Panel className="flex flex-col gap-8 max-w-3xl">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h2 className="text-xl font-semibold">Jumbotron</h2>
          <p className="text-sm text-muted">Changes show on every open jumbotron straight away.</p>
        </div>
        <a
          href="/jumbotron"
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-2 rounded-sm border border-line bg-canvas px-3 py-2 text-sm font-semibold text-ink hover:bg-surface"
        >
          Open jumbotron <ExternalLink size={14} aria-hidden="true" />
        </a>
      </div>

      <Section title="Where the board goes">
        <div role="radiogroup" aria-label="Where the board goes" className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <ChoiceCard
            selected={layout === "standard"}
            onSelect={() => updateState({ jumbotronLayout: "standard" })}
            title="Full screen"
            description="Fills the window. Use this when the jumbotron has its own display."
            visual={<LayoutDiagram layout="standard" />}
          />
          <ChoiceCard
            selected={inCorner}
            onSelect={() => updateState({ jumbotronLayout: "rink" })}
            title="Rink LED corner"
            description="800×360 in the top-left of the screen, where the rink's LED controller captures it."
            visual={<LayoutDiagram layout="rink" />}
          />
        </div>
      </Section>

      {inCorner && (
        <Section title="Design in the corner">
          <div role="radiogroup" aria-label="Design in the corner" className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <ChoiceCard
              selected={design === "standard"}
              onSelect={() => updateState({ jumbotronCornerDesign: "standard" })}
              title="Redesigned jumbotron"
              description="The redesigned board, sized down to fit the corner."
            />
            <ChoiceCard
              selected={design === "rink"}
              onSelect={() => updateState({ jumbotronCornerDesign: "rink" })}
              title="Rink scoreboard"
              description="Matches the rink's own scoreboard software, position for position."
            />
          </div>
        </Section>
      )}

      <Section title="Display">
        <div className="flex flex-col divide-y divide-line border-y border-line">
          <OptionRow
            checked={gameState.jumbotronGradientsEnabled}
            onChange={(checked) => updateState({ jumbotronGradientsEnabled: checked })}
            disabled={usesRinkDesign}
            title="Team colour gradients"
            description={
              usesRinkDesign
                ? "The rink scoreboard design always has a plain black background."
                : "Glows in each team's colour behind the board."
            }
          />
          {inCorner && (
            <OptionRow
              checked={gameState.jumbotronMatchScreenPixels !== false}
              onChange={(checked) => updateState({ jumbotronMatchScreenPixels: checked })}
              title="Match screen pixels"
              description="Keeps the board at 800×360 real pixels on Retina Macs and Windows laptops with display scaling. Turn it off if the board fills only half the LED screen."
            />
          )}
        </div>
      </Section>

      {inCorner && (
        <Section title="Setting up at the rink">
          <ol className="flex flex-col gap-2 text-sm list-decimal pl-5">
            <li>Open the jumbotron on the laptop connected to the LED controller.</li>
            <li>
              Make it full screen: F11 on Windows, Ctrl+Cmd+F on a Mac, or View, then Toggle Full Screen in the
              desktop app.
            </li>
            <li>
              If the board doesn't line up with the capture area, resize it with Cmd/Ctrl + and −. Cmd/Ctrl 0 puts
              it back to 800×360.
            </li>
          </ol>
        </Section>
      )}
    </Panel>
  );
}
