import { type CSSProperties, type ReactNode, useLayoutEffect, useRef } from "react";

/*
 * The rink's own scoreboard software, redrawn for the 800×360 corner (see CornerFrame).
 * Every position and size below was measured from a screenshot of that software, so
 * swapping between the two doesn't move anything on the big screen. The penalty rows are
 * the one exception (see PENALTY_SIZE).
 */

// Arial's ascent is 0.905em and its descent 0.212em, so with line-height 1 the baseline
// sits 0.8465em below the top of the line box.
const ARIAL_BASELINE = 0.8465;

const YELLOW = "#ffff00";
const RED = "#ff0000";
const GREEN = "#80ff00";
const WHITE = "#ffffff";

interface TextProps {
  children: ReactNode;
  size: number;
  centerX: number;
  baseline: number;
  color?: string;
  width?: number;
  testId?: string;
}

/** A single line of text, centred on `centerX` with its baseline on `baseline`. */
function Text({ children, size, centerX, baseline, color = WHITE, width = 300, testId }: TextProps) {
  const style: CSSProperties = {
    left: centerX - width / 2,
    top: baseline - ARIAL_BASELINE * size,
    width,
    fontSize: size,
    color,
  };
  return (
    <div className="rink-text" style={style} data-testid={testId}>
      {children}
    </div>
  );
}

interface FitTextProps {
  text: string;
  left: number;
  top: number;
  width: number;
  height: number;
  maxSize: number;
  minSize?: number;
  color?: string;
  testId?: string;
}

/**
 * Text that wraps inside a fixed box and steps its size down until it fits, the way the
 * rink software sizes team names: "Hull Ice Hogs B" stays on one line at 34px while
 * "Newcastle Wildcats B" drops to two lines at 29px.
 */
function FitText({ text, left, top, width, height, maxSize, minSize = 10, color = WHITE, testId }: FitTextProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const box = boxRef.current;
    const inner = textRef.current;
    if (!box || !inner) return;
    // Compared against each other rather than against `width`/`height`, so the check
    // still holds when the board is zoomed for a high-density screen.
    const overflows = () => inner.scrollWidth > inner.clientWidth || inner.offsetHeight > box.clientHeight;
    let size = maxSize;
    inner.style.fontSize = `${size}px`;
    while (size > minSize && overflows()) {
      size -= 1;
      inner.style.fontSize = `${size}px`;
    }
  }, [text, width, height, maxSize, minSize]);

  return (
    <div ref={boxRef} className="rink-fit" style={{ left, top, width, height }}>
      <div ref={textRef} className="rink-fit-text" style={{ fontSize: maxSize, color }} data-testid={testId}>
        {text}
      </div>
    </div>
  );
}

function Logo({ src, alt, centerX }: { src: string; alt: string; centerX: number }) {
  if (!src) return null;
  const width = 120;
  return <img className="rink-logo" src={src} alt={alt} style={{ left: centerX - width / 2, top: 6, width, height: 64 }} />;
}

export interface RinkTeam {
  name: string;
  logo: string;
  score: number;
  shots: number;
}

export interface RinkPenalty {
  id: string;
  number: string;
  remaining: string;
}

export interface RinkGoal {
  teamName: string;
  scorer: string;
  assists: string;
}

interface RinkBoardProps {
  home: RinkTeam;
  away: RinkTeam;
  clock: string;
  period: string;
  homePenalties: RinkPenalty[];
  awayPenalties: RinkPenalty[];
  goal: RinkGoal | null;
}

/** "1st" → "1", "OT" → "OT". */
export function rinkPeriodNumber(period: string | null | undefined) {
  const raw = String(period ?? "").trim().toUpperCase();
  const leadingDigits = raw.match(/^\d+/);
  return leadingDigits ? leadingDigits[0] : raw;
}

// Two penalties per team can run at once on the ice; more than that won't fit. The rows are
// larger than the rink software's 30px so they can be read from the far end of the rink:
// 42px is as big as two rows go between the headings and the foot of the board.
const PENALTY_BASELINES = [298, 345];
const PENALTY_SIZE = 42;

function PenaltyColumn({ penalties, numberX, timeX }: { penalties: RinkPenalty[]; numberX: number; timeX: number }) {
  return (
    <>
      {penalties.slice(0, PENALTY_BASELINES.length).map((penalty, index) => (
        <div key={penalty.id} data-testid="rink-penalty">
          <Text size={PENALTY_SIZE} centerX={numberX} baseline={PENALTY_BASELINES[index]} color={YELLOW} width={100}>
            {penalty.number}
          </Text>
          <Text size={PENALTY_SIZE} centerX={timeX} baseline={PENALTY_BASELINES[index]} color={YELLOW} width={120}>
            {penalty.remaining}
          </Text>
        </div>
      ))}
    </>
  );
}

function GoalCard({ goal }: { goal: RinkGoal }) {
  return (
    <>
      <FitText text={`${goal.teamName} Goal`.trim()} left={20} top={40} width={760} height={60} maxSize={44} color={YELLOW} testId="rink-goal-team" />
      <FitText text={goal.scorer} left={20} top={115} width={760} height={130} maxSize={88} testId="rink-goal-scorer" />
      {goal.assists && (
        <FitText text={`Assists: ${goal.assists}`} left={20} top={260} width={760} height={70} maxSize={36} testId="rink-goal-assists" />
      )}
    </>
  );
}

export default function RinkBoard({
  home,
  away,
  clock,
  period,
  homePenalties,
  awayPenalties,
  goal,
}: RinkBoardProps) {
  return (
    <div className="rink-board" data-testid="rink-board">
      {goal ? (
        <GoalCard goal={goal} />
      ) : (
        <>
          <Logo src={home.logo} alt={home.name} centerX={130} />
          <Logo src={away.logo} alt={away.name} centerX={670} />
          <FitText text={home.name} left={10} top={76} width={240} height={69} maxSize={34} testId="rink-home-name" />
          <FitText text={away.name} left={550} top={76} width={240} height={69} maxSize={34} testId="rink-away-name" />

          <div className="rink-clock-frame" />
          <Text size={87} centerX={404.5} baseline={94.5} color={YELLOW} testId="rink-clock">
            {clock}
          </Text>

          <div className="rink-text rink-period-label" style={{ left: 290, top: 183 - ARIAL_BASELINE * 39, fontSize: 39 }}>
            PERIOD
          </div>
          <Text size={70} centerX={490} baseline={194} color={YELLOW} width={110} testId="rink-period">
            {rinkPeriodNumber(period)}
          </Text>

          <Text size={69} centerX={130} baseline={206} color={RED} width={200} testId="rink-home-score">
            {home.score}
          </Text>
          <Text size={69} centerX={670} baseline={206} color={RED} width={200} testId="rink-away-score">
            {away.score}
          </Text>

          <Text size={28} centerX={50} baseline={253} width={100}>Player</Text>
          <Text size={30} centerX={180.5} baseline={253} width={140}>Penalty</Text>
          <Text size={28} centerX={590} baseline={253} width={100}>Player</Text>
          <Text size={30} centerX={720.5} baseline={253} width={140}>Penalty</Text>
          <PenaltyColumn penalties={homePenalties} numberX={50} timeX={180.5} />
          <PenaltyColumn penalties={awayPenalties} numberX={590} timeX={720.5} />

          <Text size={31} centerX={400} baseline={265.5}>Shots on GOAL</Text>
          <Text size={63} centerX={330.5} baseline={337.5} color={GREEN} width={140} testId="rink-home-shots">
            {home.shots}
          </Text>
          <Text size={63} centerX={470.5} baseline={337.5} color={GREEN} width={140} testId="rink-away-shots">
            {away.shots}
          </Text>
        </>
      )}
    </div>
  );
}
