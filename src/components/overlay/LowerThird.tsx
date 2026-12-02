import { type CSSProperties, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { GameState, TeamState } from "../../store";
import { getReadableTextColor } from "../../utils/color";

export type LowerThirdStyle = NonNullable<GameState["lowerThirdStyle"]>;

// Long enough for the slowest hide animation (the card's two steps) to finish.
const HIDE_DURATION_MS = 700;

// Text shrinks to this fraction of its size before it's cut off with an ellipsis. Small
// text can't shrink as far and stay readable.
const MIN_TITLE_SCALE = 0.6;
const MIN_SMALL_TEXT_SCALE = 0.85;

/**
 * One line of text that shrinks to fit its box, and is cut off with an ellipsis if it
 * still doesn't fit at the smallest size.
 */
function FitText({ className, children }: { className: string; children: ReactNode }) {
  const minScale = className.endsWith("-title") ? MIN_TITLE_SCALE : MIN_SMALL_TEXT_SCALE;
  const boxRef = useRef<HTMLSpanElement>(null);
  const textRef = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const box = boxRef.current;
    const text = textRef.current;
    if (!box || !text) return;
    const fit = () => {
      text.style.fontSize = "";
      // The box's width depends on the text inside it, so shrinking the text can shrink the
      // box too. A few passes settle it.
      let scale = 1;
      for (let pass = 0; pass < 4 && scale > minScale; pass += 1) {
        if (!box.clientWidth || box.scrollWidth <= box.clientWidth) return;
        scale = Math.max(minScale, Math.floor(scale * (box.clientWidth / box.scrollWidth) * 0.99 * 1000) / 1000);
        text.style.fontSize = `${scale}em`;
      }
    };
    fit();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(fit);
    observer?.observe(box.parentElement ?? box);
    // Text measured in the fallback font is the wrong width, so measure again once the web
    // fonts arrive.
    const fonts = typeof document === "undefined" ? undefined : document.fonts;
    fonts?.addEventListener?.("loadingdone", fit);
    return () => {
      observer?.disconnect();
      fonts?.removeEventListener?.("loadingdone", fit);
    };
  }, [children, minScale]);

  return (
    <span ref={boxRef} className={`lt-fit ${className}`}>
      <span ref={textRef}>{children}</span>
    </span>
  );
}

interface Player {
  number: string;
  name: string;
}

/** Splits a roster label such as "17 Jordan Miller (F)" into its number and name. */
export function parsePlayer(label: string): Player {
  const withoutPosition = label.trim().replace(/\s*\([^)]*\)$/, "");
  const match = withoutPosition.match(/^#?(\d+)\s+(.+)$/);
  if (match) return { number: match[1], name: match[2] };
  if (/^#?\d+$/.test(withoutPosition)) return { number: withoutPosition.replace("#", ""), name: "" };
  return { number: "", name: withoutPosition };
}

export function formatPlayer(label: string) {
  const { number, name } = parsePlayer(label);
  return [number && `#${number}`, name].filter(Boolean).join(" ");
}

export interface LowerThirdGoal {
  team: "home" | "away";
  scorer: string;
  assists: string[];
}

interface LowerThirdProps {
  active: boolean;
  /** A goal to announce. Without one, the title and subtitle are shown. */
  goal?: LowerThirdGoal;
  title?: string;
  subtitle?: string;
  style?: LowerThirdStyle;
  homeTeam: TeamState;
  awayTeam: TeamState;
}

export default function LowerThird({ active, goal: goalProp, title = "", subtitle = "", style = "card", homeTeam, awayTeam }: LowerThirdProps) {
  // Only render once it has been shown, so loading the overlay doesn't play the hide animation.
  const [phase, setPhase] = useState<"hidden" | "showing" | "hiding">(active ? "showing" : "hidden");
  // What was on screen when it was last active. It stays up while the hide animation plays,
  // even after the goal or text it came from has been cleared.
  const contentKey = JSON.stringify({ goal: goalProp?.scorer ? goalProp : undefined, title, subtitle });
  const [heldKey, setHeldKey] = useState(contentKey);

  useEffect(() => {
    if (active) {
      setPhase("showing");
      setHeldKey(contentKey);
      return;
    }
    setPhase((current) => (current === "showing" ? "hiding" : current));
  }, [active, contentKey]);

  useEffect(() => {
    if (phase !== "hiding") return;
    const timer = window.setTimeout(() => setPhase("hidden"), HIDE_DURATION_MS);
    return () => window.clearTimeout(timer);
  }, [phase]);

  if (phase === "hidden") return null;
  const lowerThird = JSON.parse(active ? contentKey : heldKey) as { goal?: LowerThirdGoal; title: string; subtitle: string };
  const goal = lowerThird.goal;
  if (!goal && !lowerThird.title && !lowerThird.subtitle) return null;

  const team = goal ? (goal.team === "home" ? homeTeam : awayTeam) : undefined;
  const assists = goal ? goal.assists.filter(Boolean).map(formatPlayer).join(", ") : "";
  const stateClass = phase === "showing" ? "lt-show" : "lt-hide";
  // Text on the team colour switches between black and white so it stays readable.
  const teamStyle = team
    ? ({ "--lt-team": team.color, "--lt-team-text": getReadableTextColor(team.color) } as CSSProperties)
    : undefined;

  if (style === "card") {
    return (
      <div
        className={`lt-card ${goal ? "lt-goal" : "lt-message"} ${stateClass}`}
        style={teamStyle}
        data-testid="lower-third"
        data-style="card"
      >
        <div className="lt-card-block">{goal && <span className="lt-card-label">Goal</span>}</div>
        <div className="lt-card-clip">
          <div className="lt-card-body">
            {goal ? (
              <>
                <FitText className="lt-card-title">{formatPlayer(goal.scorer)}</FitText>
                {assists && <FitText className="lt-card-subtitle">Assists {assists}</FitText>}
              </>
            ) : (
              <>
                {lowerThird.title && <FitText className="lt-card-title">{lowerThird.title}</FitText>}
                {lowerThird.subtitle && <FitText className="lt-card-subtitle">{lowerThird.subtitle}</FitText>}
              </>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`lt-ticker ${goal ? "lt-goal" : "lt-message"} ${stateClass}`}
      style={teamStyle}
      data-testid="lower-third"
      data-style="ticker"
    >
      {goal && (
        <div className="lt-ticker-chip">
          {team?.logo && <img src={team.logo} alt="" className="lt-ticker-logo" />}
          Goal
        </div>
      )}
      <div className="lt-ticker-body">
        {goal ? (
          <>
            <FitText className="lt-ticker-title">{formatPlayer(goal.scorer)}</FitText>
            {assists && <FitText className="lt-ticker-subtitle">Assists {assists}</FitText>}
          </>
        ) : (
          <>
            {lowerThird.title && <FitText className="lt-ticker-title">{lowerThird.title}</FitText>}
            {lowerThird.subtitle && <FitText className="lt-ticker-subtitle">{lowerThird.subtitle}</FitText>}
          </>
        )}
      </div>
    </div>
  );
}
