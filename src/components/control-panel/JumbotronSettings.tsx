import { type ReactNode, useEffect, useRef, useState } from "react";
import { Check, ExternalLink } from "lucide-react";
import { GameState } from "../../store";
import { cn } from "../../utils/cn";
import { UpdateGameState } from "./types";
import { Button, Panel } from "./ui/primitives";
import {
  CORNER_HEIGHT,
  CORNER_SCALE_MAX,
  CORNER_SCALE_MIN,
  CORNER_WIDTH,
  clampCornerScale,
} from "../jumbotron/CornerFrame";

interface JumbotronSettingsProps {
  gameState: GameState;
  updateState: UpdateGameState;
}

type Layout = NonNullable<GameState["jumbotronLayout"]>;
type Design = NonNullable<GameState["jumbotronDesign"]>;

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
  description?: string;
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
        {description && <span className="text-sm text-muted">{description}</span>}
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

// While the slider is dragged, the jumbotron follows at most this often, so every open
// screen isn't redrawn on each pixel of movement. The final value always goes through.
const SLIDER_SEND_INTERVAL_MS = 100;
// Values the server sends back while dragging are older than the slider's own, so they're
// ignored for this long after the last local change.
const SLIDER_ECHO_IGNORE_MS = 600;
const SLIDER_STEP = 0.001;
// Shift with an arrow key moves ten steps, 1%, at a time.
const SLIDER_SHIFT_STEP = 0.01;
const SLIDER_KEY_DIRECTIONS: Record<string, number> = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 };

function BoardSizeSlider({ value, onChange }: { value: number; onChange: (scale: number) => void }) {
  const [draft, setDraft] = useState(value);
  const lastSentAt = useRef(0);
  const lastLocalChangeAt = useRef(0);
  const trailing = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Follow changes made elsewhere, such as another operator's settings page.
  useEffect(() => {
    if (Date.now() - lastLocalChangeAt.current < SLIDER_ECHO_IGNORE_MS) return;
    setDraft(value);
  }, [value]);
  useEffect(() => () => {
    if (trailing.current) clearTimeout(trailing.current);
  }, []);

  const send = (next: number) => {
    if (trailing.current) clearTimeout(trailing.current);
    const wait = SLIDER_SEND_INTERVAL_MS - (Date.now() - lastSentAt.current);
    if (wait <= 0) {
      lastSentAt.current = Date.now();
      onChange(next);
      return;
    }
    trailing.current = setTimeout(() => {
      lastSentAt.current = Date.now();
      onChange(next);
    }, wait);
  };

  const update = (next: number) => {
    const scale = clampCornerScale(Math.round(next * 1000) / 1000);
    lastLocalChangeAt.current = Date.now();
    setDraft(scale);
    send(scale);
  };

  const percent = `${(draft * 100).toFixed(1)}%`;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <label htmlFor="jumbotron-board-size" className="font-semibold">
          Board size
        </label>
        <span className="text-sm tabular-nums">
          {percent}
          <span className="text-muted">
            {" "}
            · {Math.round(CORNER_WIDTH * draft)} × {Math.round(CORNER_HEIGHT * draft)}
          </span>
        </span>
      </div>
      <input
        id="jumbotron-board-size"
        type="range"
        min={CORNER_SCALE_MIN}
        max={CORNER_SCALE_MAX}
        step={SLIDER_STEP}
        value={draft}
        aria-valuetext={percent}
        title="Double-click to reset to 100%"
        onChange={(event) => update(Number(event.target.value))}
        onKeyDown={(event) => {
          const direction = SLIDER_KEY_DIRECTIONS[event.key];
          if (!event.shiftKey || !direction) return;
          event.preventDefault();
          update(draft + direction * SLIDER_SHIFT_STEP);
        }}
        onDoubleClick={() => update(1)}
        className="w-full accent-ink"
      />
      <div className="flex justify-end">
        <Button type="button" variant="secondary" onClick={() => update(1)} disabled={draft === 1} className="px-3 py-1.5 text-xs">
          Reset to 100%
        </Button>
      </div>
    </div>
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
  const design: Design = gameState.jumbotronDesign ?? "standard";
  const inCorner = layout === "rink";
  const usesRinkDesign = design === "rink";

  return (
    <Panel className="flex flex-col gap-8 max-w-3xl">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <h2 className="text-xl font-semibold">Jumbotron</h2>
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

      <Section title="Design">
        <div role="radiogroup" aria-label="Design" className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <ChoiceCard
            selected={design === "standard"}
            onSelect={() => updateState({ jumbotronDesign: "standard" })}
            title="Redesigned jumbotron"
          />
          <ChoiceCard
            selected={design === "rink"}
            onSelect={() => updateState({ jumbotronDesign: "rink" })}
            title="Original design"
          />
        </div>
      </Section>

      <Section title="Display">
        <div className="flex flex-col divide-y divide-line border-y border-line">
          <OptionRow
            checked={gameState.jumbotronGradientsEnabled}
            onChange={(checked) => updateState({ jumbotronGradientsEnabled: checked })}
            disabled={usesRinkDesign}
            title="Team colour gradients"
            description={
              usesRinkDesign
                ? "The original design always has a plain black background."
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
        <Section title="Size">
          <BoardSizeSlider
            value={clampCornerScale(gameState.jumbotronCornerScale)}
            onChange={(scale) => updateState({ jumbotronCornerScale: scale })}
          />
        </Section>
      )}

      {inCorner && (
        <Section title="Setting up at the rink">
          <ol className="flex flex-col gap-2 text-sm list-decimal pl-5">
            <li>Open the jumbotron on the laptop connected to the LED controller.</li>
            <li>
              Make it full screen: F11 on Windows, Ctrl+Cmd+F on a Mac, or View, then Toggle Full Screen in the
              desktop app.
            </li>
            <li>
              If the board doesn't line up with the capture area, resize it with Cmd/Ctrl + and −, then fine-tune
              it with Board size. Cmd/Ctrl 0 and Reset to 100% put it back to 800×360.
            </li>
          </ol>
        </Section>
      )}
    </Panel>
  );
}
