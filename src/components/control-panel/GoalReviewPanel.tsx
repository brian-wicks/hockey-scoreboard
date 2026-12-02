import { useEffect, useId, useReducer, useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { GameEvent, GameState, GoalHighlight, TeamPlayer, useStore } from "../../store";
import { getLiveGoals } from "../../utils/eventLog";
import { toSkaterLabel } from "../../utils/roster";
import { SearchDropdownInput, SearchOption } from "./DropdownInputs";
import { UpdateGameState } from "./types";
import { Button, Panel, inputClass } from "./ui/primitives";

interface GoalReviewPanelProps {
  team: "home" | "away";
  gameState: GameState;
  eventLog: GameEvent[];
  rosterPlayers: TeamPlayer[];
  updateState: UpdateGameState;
  className?: string;
}

/** How long a goal stays on the stream or the jumbotron. */
export const GOAL_HIGHLIGHT_MS = 10_000;

/** Whether this goal, with these names, is the one a screen is showing now. */
function isShowing(current: GoalHighlight | null | undefined, goal: Omit<GoalHighlight, "expiresAt">, nowMs: number) {
  return Boolean(
    current &&
      current.team === goal.team &&
      current.scorer === goal.scorer &&
      (current.assist1 ?? "") === goal.assist1 &&
      (current.assist2 ?? "") === goal.assist2 &&
      nowMs < current.expiresAt,
  );
}

function HighlightButton({
  showing,
  disabled,
  showLabel,
  hideLabel,
  onShow,
  onHide,
}: {
  showing: boolean;
  disabled: boolean;
  showLabel: string;
  hideLabel: string;
  onShow: () => void;
  onHide: () => void;
}) {
  return showing ? (
    <Button type="button" onClick={onHide} variant="secondary" className="font-semibold">
      {hideLabel}
    </Button>
  ) : (
    <Button type="button" onClick={onShow} disabled={disabled} variant="primary" className="font-semibold">
      {showLabel}
    </Button>
  );
}

function parseClockSeconds(clockTime: string) {
  const [minPart, secPart] = clockTime.split(":");
  const minutes = Number(minPart);
  const seconds = Number(secPart);
  if (!Number.isFinite(minutes) || !Number.isFinite(seconds)) return null;
  return minutes * 60 + seconds;
}

export default function GoalReviewPanel({
  team,
  gameState,
  eventLog,
  rosterPlayers,
  updateState,
  className = "",
}: GoalReviewPanelProps) {
  const [expanded, setExpanded] = useState(true);
  const [editingId, setEditingId] = useState<string | null>(null);
  const listId = useId();

  const skaterOptions: SearchOption[] = Array.from(
    new Map(
      rosterPlayers
        .map((player) => ({ value: toSkaterLabel(player), label: "" }))
        .filter((option) => option.value.length > 0)
        .map((option) => [option.value, option]),
    ).values(),
  );

  const updateEvent = (id: string, updates: Partial<GameEvent>) => {
    const nextLog = eventLog.map((event) => (event.id === id ? { ...event, ...updates } : event));
    updateState({ eventLog: nextLog });
  };

  const currentClockSeconds = Math.max(0, Math.floor(gameState.clock.timeRemaining / 1000));
  // Server time now. gameState.serverTime is when the last update arrived, which can be minutes
  // old while the clock is stopped, and a goal timed from it would end early or not show at all.
  const offset = useStore((state) => state.serverTimeOffsetMs);
  const offsetMs = typeof offset === "number" ? offset : 0;
  const serverNow = () => Date.now() + offsetMs;
  const nowMs = serverNow();

  // The stream and the jumbotron each run their own 10 seconds. Redraw as each one ends so its
  // button goes back to Show, even when that screen isn't open to clear it.
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  const streamEndsAt = gameState.streamGoalHighlight?.expiresAt;
  const jumbotronEndsAt = gameState.jumbotronGoalHighlight?.expiresAt;
  useEffect(() => {
    const timers = [streamEndsAt, jumbotronEndsAt]
      .filter((endsAt): endsAt is number => typeof endsAt === "number" && endsAt > Date.now() + offsetMs)
      .map((endsAt) => window.setTimeout(redraw, endsAt - (Date.now() + offsetMs) + 50));
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [streamEndsAt, jumbotronEndsAt, offsetMs]);

  const goalReviewItems = getLiveGoals(eventLog).filter((event) => {
    if (event.team !== team) return false;
    const scorerMissing = !(event.scorer ?? "").trim();
    const clockSeconds = parseClockSeconds(event.clockTime ?? "");
    const isRecentGoal =
      event.period === gameState.period &&
      typeof clockSeconds === "number" &&
      clockSeconds >= currentClockSeconds &&
      clockSeconds - currentClockSeconds <= 120;
    // A goal can age out of the list while its details are being typed.
    return scorerMissing || isRecentGoal || event.id === editingId;
  });

  if (goalReviewItems.length === 0) return null;

  return (
    <Panel className={`p-3 ${className}`}>
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        aria-controls={listId}
        className={`w-full flex items-center justify-between gap-2 rounded-sm text-xs text-muted hover:text-ink transition-colors pointer-coarse:min-h-11 ${expanded ? "mb-3" : ""}`}
      >
        <span>Goal review</span>
        <span className="flex items-center gap-1">
          <span className="tabular-nums">{goalReviewItems.length}</span>
          {expanded ? <ChevronUp size={16} aria-hidden="true" /> : <ChevronDown size={16} aria-hidden="true" />}
        </span>
      </button>
      <div id={listId} hidden={!expanded} className={expanded ? "flex flex-col gap-3" : undefined}>
        {goalReviewItems.map((event) => (
          <div
            key={event.id}
            className="pt-3 border-t border-line"
            onFocus={() => setEditingId(event.id)}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget)) setEditingId(null);
            }}
          >
            {(() => {
              const highlight = {
                team: event.team as GoalHighlight["team"],
                scorer: (event.scorer ?? "").trim(),
                assist1: (event.assist1 ?? "").trim(),
                assist2: (event.assist2 ?? "").trim(),
              };
              // Each screen's 10 seconds start when its own button is pressed.
              const showFromNow = (): GoalHighlight => ({ ...highlight, expiresAt: serverNow() + GOAL_HIGHLIGHT_MS });
              const onStream = isShowing(gameState.streamGoalHighlight, highlight, nowMs);
              const onJumbotron = isShowing(gameState.jumbotronGoalHighlight, highlight, nowMs);
              return (
                <>
            <div className="flex items-center justify-between text-xs text-muted tabular-nums">
              <span>{event.period}</span>
              <span>{event.clockTime}</span>
            </div>
            <div className="grid grid-cols-1 gap-2 mt-2">
              <SearchDropdownInput
                value={event.scorer ?? ""}
                onChange={(nextValue) => updateEvent(event.id, { scorer: nextValue })}
                inputClassName={`${inputClass} w-full`}
                placeholder="Scorer"
                options={skaterOptions}
              />
              <SearchDropdownInput
                value={event.assist1 ?? ""}
                onChange={(nextValue) => updateEvent(event.id, { assist1: nextValue })}
                inputClassName={`${inputClass} w-full`}
                placeholder="Assist 1"
                options={skaterOptions}
              />
              <SearchDropdownInput
                value={event.assist2 ?? ""}
                onChange={(nextValue) => updateEvent(event.id, { assist2: nextValue })}
                inputClassName={`${inputClass} w-full`}
                placeholder="Assist 2"
                options={skaterOptions}
              />
              <HighlightButton
                showing={onStream}
                disabled={!highlight.scorer}
                showLabel={`Show on stream (${GOAL_HIGHLIGHT_MS / 1000}s)`}
                hideLabel="Hide from stream"
                onShow={() => updateState({ streamGoalHighlight: showFromNow() })}
                onHide={() => updateState({ streamGoalHighlight: null })}
              />
              <HighlightButton
                showing={onJumbotron}
                disabled={!highlight.scorer || gameState.clock.isRunning}
                showLabel={`Show on jumbotron (${GOAL_HIGHLIGHT_MS / 1000}s)`}
                hideLabel="Hide from jumbotron"
                onShow={() => updateState({ jumbotronGoalHighlight: showFromNow() })}
                onHide={() => updateState({ jumbotronGoalHighlight: null })}
              />
            </div>
                </>
              );
            })()}
          </div>
        ))}
      </div>
    </Panel>
  );
}
