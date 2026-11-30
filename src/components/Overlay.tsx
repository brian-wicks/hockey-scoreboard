import { type CSSProperties, useEffect, useLayoutEffect, useRef, useState } from "react";
import { apiBaseUrl, useStore } from "../store";
import { formatPenaltyTimeMs } from "../utils/clock";
import { useClockDisplay, useLivePenaltyMs } from "../hooks/useClockDisplay";
import LowerThird from "./overlay/LowerThird";
import { getReadableTextColor } from "../utils/color";
import { edgeMaskStyle, type FetchProxiedLogo, useLogoEdgeMask } from "./overlay/useLogoEdgeMask";

// The GOAL band wipes out of the scoring team's logo, holds across the board, then wipes
// off the far end. The new score is put in as it starts to leave, so it's revealed behind it.
const GOAL_STING_DURATION_MS = 2900;
const GOAL_SCORE_REVEAL_MS = 2550;
// How long the new score takes to roll up (.score-roll in index.css).
const SCORE_ROLL_MS = 320;
const PENALTY_ANIMATION_MS = 260;
const MAIN_HIDE_PENALTY_LIFT_MS = 260;
const MAIN_HIDE_SCOREBOARD_CLOSE_MS = 320;
const PENALTY_ROW_HEIGHT_PX = 40;
// Team logos hang half over the outer ends of the scoreboard. A team with a logo gets this
// much room inside its box for the half that overlaps; one without gets none.
const LOGO_INSET_PX = 44;
// The abbreviation and score columns (w-24 + w-16). Penalties sit under exactly this width.
const TEAM_COLUMNS_WIDTH_PX = 160;

/** Gets the current game's logo through this app's server, so its pixels can be read. */
const fetchProxiedLogo: FetchProxiedLogo = async (side, logo) => {
  const { shareId, user } = useStore.getState();
  const base = shareId ? `/api/share/${encodeURIComponent(shareId)}/logo/${side}` : `/api/logo/${side}`;
  // The logo's own address goes in the request, so each logo has its own address here and
  // the browser never hands back a cached copy of another game's logo.
  const path = `${base}?src=${encodeURIComponent(logo)}`;
  const headers: Record<string, string> = {};
  if (!shareId && typeof user?.getIdToken === "function") headers.Authorization = `Bearer ${await user.getIdToken()}`;
  const response = await fetch(`${apiBaseUrl()}${path}`, { headers });
  if (!response.ok) throw new Error(`Logo request failed with ${response.status}`);
  return response.blob();
};
type GoalTeam = "home" | "away";
type MainTransitionStage = "idle" | "hiding-penalties" | "hiding-close" | "showing-open" | "showing-penalties";
interface GoalEvent {
  team: GoalTeam;
  targetScore: number;
}
type PenaltyAnimState = "entering" | "idle" | "exiting";
interface AnimatedPenalty {
  id: string;
  playerNumber: string;
  timeRemaining: number;
  duration: number;
  animState: PenaltyAnimState;
}

function useAnimatedPenalties(penalties: any[], animationMs: number): AnimatedPenalty[] {
  const [animatedPenalties, setAnimatedPenalties] = useState<AnimatedPenalty[]>([]);
  const enterTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const exitTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  useEffect(() => {
    setAnimatedPenalties((current) => {
      const nextById = new Map(penalties.map((penalty) => [penalty.id, penalty]));
      const currentById = new Set(current.map((item) => item.id));

      const nextItems = current.map((item) => {
        const nextPenalty = nextById.get(item.id);
        if (nextPenalty) {
          return {
            ...item,
            ...nextPenalty,
            animState: item.animState === "entering" ? "entering" : "idle",
          };
        }
        return item.animState === "exiting" ? item : { ...item, animState: "exiting" };
      });

      penalties.forEach((penalty) => {
        if (!currentById.has(penalty.id)) {
          nextItems.push({ ...penalty, animState: "entering" });
        }
      });

      return nextItems;
    });
  }, [penalties]);

  useEffect(() => {
    animatedPenalties.forEach((item) => {
      if (item.animState === "entering" && !enterTimersRef.current.has(item.id)) {
        const timer = setTimeout(() => {
          setAnimatedPenalties((current) =>
            current.map((penalty) =>
              penalty.id === item.id && penalty.animState === "entering"
                ? { ...penalty, animState: "idle" }
                : penalty,
            ),
          );
          enterTimersRef.current.delete(item.id);
        }, 16);
        enterTimersRef.current.set(item.id, timer);
      }

      if (item.animState === "exiting" && !exitTimersRef.current.has(item.id)) {
        const timer = setTimeout(() => {
          setAnimatedPenalties((current) => current.filter((penalty) => penalty.id !== item.id));
          exitTimersRef.current.delete(item.id);
          const enterTimer = enterTimersRef.current.get(item.id);
          if (enterTimer) {
            clearTimeout(enterTimer);
            enterTimersRef.current.delete(item.id);
          }
        }, animationMs);
        exitTimersRef.current.set(item.id, timer);
      }
    });
  }, [animatedPenalties, animationMs]);

  useEffect(() => {
    return () => {
      enterTimersRef.current.forEach((timer) => clearTimeout(timer));
      exitTimersRef.current.forEach((timer) => clearTimeout(timer));
      enterTimersRef.current.clear();
      exitTimersRef.current.clear();
    };
  }, []);

  return animatedPenalties;
}

export default function Overlay({
  skipConnect = false,
  embedded = false,
}: {
  skipConnect?: boolean;
  /** Fill the parent element rather than the window, for previews inside another page. */
  embedded?: boolean;
} = {}) {
  const { gameState, serverTimeOffsetMs, updateState, ensureInitialized } = useStore();
  const [renderedLayout, setRenderedLayout] = useState<"main">("main");
  const [displayScores, setDisplayScores] = useState({ home: 0, away: 0 });
  // run counts goals, so back-to-back goals for the same team restart the band.
  const [goalSting, setGoalSting] = useState<{ active: boolean; team: GoalTeam; run: number }>({
    active: false,
    team: "home",
    run: 0,
  });
  // The last score a goal put in, so only that number rolls up.
  const [scoreReveal, setScoreReveal] = useState<{ team: GoalTeam; run: number } | null>(null);
  // Once it has rolled in it's an ordinary number again, so hiding and showing the
  // overlay doesn't roll it a second time.
  useEffect(() => {
    if (!scoreReveal) return;
    const timer = setTimeout(() => setScoreReveal(null), SCORE_ROLL_MS);
    return () => clearTimeout(timer);
  }, [scoreReveal]);
  const [mainTransitionStage, setMainTransitionStage] = useState<MainTransitionStage>("idle");
  const [keepMainVisibleForHide, setKeepMainVisibleForHide] = useState(false);
  const previousScoresRef = useRef<{ home: number; away: number } | null>(null);
  const stingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const revealTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hidePenaltyLiftTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hideCloseTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showOpenTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showPenaltiesTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const overlayVisible = gameState?.overlayVisible ?? true;
  const previousOverlayVisibleRef = useRef<boolean>(overlayVisible);

  const stingStateRef = useRef<{ active: boolean; team: GoalTeam | null }>({ active: false, team: null });
  const goalQueueRef = useRef<GoalEvent[]>([]);
  const shotsPanelRef = useRef<HTMLDivElement | null>(null);
  const scoreboardPanelRef = useRef<HTMLDivElement | null>(null);
  const [mainAnimationVars, setMainAnimationVars] = useState({ penaltiesLift: 58, shotsHide: 58, scoreboardHeight: 56 });
  const mainTransitionStageRef = useRef<MainTransitionStage>("idle");

  const clearStingTimers = () => {
    if (stingTimeoutRef.current) {
      clearTimeout(stingTimeoutRef.current);
    }
    if (revealTimeoutRef.current) {
      clearTimeout(revealTimeoutRef.current);
    }
    stingTimeoutRef.current = null;
    revealTimeoutRef.current = null;
  };

  const stopGoalSting = () => {
    clearStingTimers();
    goalQueueRef.current = [];
    stingStateRef.current = { active: false, team: null };
    setGoalSting((current) => ({ ...current, active: false }));
  };

  const clearMainHideTimers = () => {
    if (hidePenaltyLiftTimeoutRef.current) {
      clearTimeout(hidePenaltyLiftTimeoutRef.current);
      hidePenaltyLiftTimeoutRef.current = null;
    }
    if (hideCloseTimeoutRef.current) {
      clearTimeout(hideCloseTimeoutRef.current);
      hideCloseTimeoutRef.current = null;
    }
    if (showOpenTimeoutRef.current) {
      clearTimeout(showOpenTimeoutRef.current);
      showOpenTimeoutRef.current = null;
    }
    if (showPenaltiesTimeoutRef.current) {
      clearTimeout(showPenaltiesTimeoutRef.current);
      showPenaltiesTimeoutRef.current = null;
    }
  };

  const measureMainAnimationVars = () => {
    const scoreboardHeight = scoreboardPanelRef.current?.offsetHeight ?? 56;
    const shotsHeight = shotsPanelRef.current?.offsetHeight ?? 36;
    const next = {
      penaltiesLift: scoreboardHeight,
      shotsHide: Math.max(scoreboardHeight, shotsHeight),
      scoreboardHeight,
    };

    setMainAnimationVars((current) =>
      current.penaltiesLift !== next.penaltiesLift ||
      current.shotsHide !== next.shotsHide ||
      current.scoreboardHeight !== next.scoreboardHeight
        ? next
        : current,
    );
  };

  const playNextGoalSting = () => {
    const nextGoal = goalQueueRef.current.shift();
    if (!nextGoal) {
      stingStateRef.current = { active: false, team: null };
      setGoalSting((current) => ({ ...current, active: false }));
      return;
    }

    clearStingTimers();
    stingStateRef.current = { active: true, team: nextGoal.team };
    setGoalSting((current) => ({ active: true, team: nextGoal.team, run: current.run + 1 }));

    revealTimeoutRef.current = setTimeout(() => {
      setDisplayScores((current) => ({
        ...current,
        [nextGoal.team]: nextGoal.targetScore,
      }));
      setScoreReveal((current) => ({ team: nextGoal.team, run: (current?.run ?? 0) + 1 }));
    }, goalScoreRevealMs);

    stingTimeoutRef.current = setTimeout(() => {
      stingStateRef.current = { active: false, team: null };
      setGoalSting((current) => ({ ...current, active: false }));
      playNextGoalSting();
    }, goalStingDurationMs);
  };

  useEffect(() => {
    ensureInitialized();
  }, [ensureInitialized]);

  useEffect(() => {
    return () => {
      clearStingTimers();
      clearMainHideTimers();
    };
  }, []);

  const penaltyAnimationMs = PENALTY_ANIMATION_MS;
  const mainHidePenaltyLiftMs = MAIN_HIDE_PENALTY_LIFT_MS;
  const mainHideScoreboardCloseMs = MAIN_HIDE_SCOREBOARD_CLOSE_MS;
  const goalStingDurationMs = GOAL_STING_DURATION_MS;
  const goalScoreRevealMs = GOAL_SCORE_REVEAL_MS;
  const displayTime = useClockDisplay(gameState?.clock ?? null, serverTimeOffsetMs, "20:00");

  useEffect(() => {
    if (!gameState) return;
  }, [gameState]);

  const jumbotronGoalHighlight = gameState?.jumbotronGoalHighlight;
  useEffect(() => {
    if (!jumbotronGoalHighlight) return;
    const remainingMs = jumbotronGoalHighlight.expiresAt - (Date.now() + serverTimeOffsetMs);
    const hide = () => {
      updateState({
        jumbotronGoalHighlight: null,
      });
    };
    if (remainingMs <= 0) {
      hide();
      return;
    }
    const timer = window.setTimeout(hide, remainingMs + 50);
    return () => window.clearTimeout(timer);
  }, [jumbotronGoalHighlight?.expiresAt, serverTimeOffsetMs, updateState]);

  useEffect(() => {
    if (!gameState) return;

    const nextScores = {
      home: gameState.homeTeam.score,
      away: gameState.awayTeam.score,
    };

    if (!previousScoresRef.current) {
      previousScoresRef.current = nextScores;
      setDisplayScores(nextScores);
      return;
    }

    const previousScores = previousScoresRef.current;
    const homeDelta = nextScores.home - previousScores.home;
    const awayDelta = nextScores.away - previousScores.away;

    if (homeDelta < 0 || awayDelta < 0 || (homeDelta > 0 && awayDelta > 0)) {
      stopGoalSting();
      setDisplayScores(nextScores);
    } else if (homeDelta > 0) {
      const goals = Array.from({ length: homeDelta }, (_, index) => ({
        team: "home" as const,
        targetScore: previousScores.home + index + 1,
      }));
      goalQueueRef.current.push(...goals);
      setDisplayScores((current) => ({ ...current, away: nextScores.away }));
      if (!stingStateRef.current.active) {
        playNextGoalSting();
      }
    } else if (awayDelta > 0) {
      const goals = Array.from({ length: awayDelta }, (_, index) => ({
        team: "away" as const,
        targetScore: previousScores.away + index + 1,
      }));
      goalQueueRef.current.push(...goals);
      setDisplayScores((current) => ({ ...current, home: nextScores.home }));
      if (!stingStateRef.current.active) {
        playNextGoalSting();
      }
    } else if (!stingStateRef.current.active && goalQueueRef.current.length === 0) {
      setDisplayScores(nextScores);
    }

    previousScoresRef.current = nextScores;
  }, [gameState?.homeTeam.score, gameState?.awayTeam.score]);

  useLayoutEffect(() => {
    measureMainAnimationVars();
    clearMainHideTimers();
    const wasVisible = previousOverlayVisibleRef.current;
    previousOverlayVisibleRef.current = overlayVisible;

    if (renderedLayout !== "main") {
      setMainTransitionStage("idle");
      mainTransitionStageRef.current = "idle";
      setKeepMainVisibleForHide(false);
      return;
    }

    if (!wasVisible && overlayVisible) {
      setMainTransitionStage("showing-open");
      mainTransitionStageRef.current = "showing-open";
      setKeepMainVisibleForHide(false);
      showOpenTimeoutRef.current = setTimeout(() => {
        setMainTransitionStage("showing-penalties");
        mainTransitionStageRef.current = "showing-penalties";
        showOpenTimeoutRef.current = null;
      }, mainHideScoreboardCloseMs);
      showPenaltiesTimeoutRef.current = setTimeout(() => {
        setMainTransitionStage("idle");
        mainTransitionStageRef.current = "idle";
        showPenaltiesTimeoutRef.current = null;
      }, mainHideScoreboardCloseMs + mainHidePenaltyLiftMs);
      return;
    }

    if (wasVisible && !overlayVisible) {
      setKeepMainVisibleForHide(true);
      setMainTransitionStage("hiding-penalties");
      mainTransitionStageRef.current = "hiding-penalties";
      hidePenaltyLiftTimeoutRef.current = setTimeout(() => {
        setMainTransitionStage("hiding-close");
        mainTransitionStageRef.current = "hiding-close";
        hidePenaltyLiftTimeoutRef.current = null;
      }, mainHidePenaltyLiftMs);
      hideCloseTimeoutRef.current = setTimeout(() => {
        setKeepMainVisibleForHide(false);
        setMainTransitionStage("idle");
        mainTransitionStageRef.current = "idle";
        hideCloseTimeoutRef.current = null;
      }, mainHidePenaltyLiftMs + mainHideScoreboardCloseMs);
      return;
    }

    if (overlayVisible) {
      setMainTransitionStage("idle");
      mainTransitionStageRef.current = "idle";
      setKeepMainVisibleForHide(false);
      return;
    }
  }, [overlayVisible, renderedLayout, mainHidePenaltyLiftMs, mainHideScoreboardCloseMs]);

  const homePenalties = useAnimatedPenalties(gameState?.homeTeam.penalties ?? [], penaltyAnimationMs);
  const awayPenalties = useAnimatedPenalties(gameState?.awayTeam.penalties ?? [], penaltyAnimationMs);
  const homeEdgeMask = useLogoEdgeMask(gameState?.homeTeam.logo, "home", fetchProxiedLogo);
  const awayEdgeMask = useLogoEdgeMask(gameState?.awayTeam.logo, "away", fetchProxiedLogo);
  const homeBoxMask = edgeMaskStyle({ home: homeEdgeMask });
  const awayBoxMask = edgeMaskStyle({ away: awayEdgeMask });
  const goalBandMask = edgeMaskStyle({ home: homeEdgeMask, away: awayEdgeMask });

  useLayoutEffect(() => {
    if (renderedLayout !== "main") return;

    if (mainTransitionStageRef.current !== "idle") return;
    measureMainAnimationVars();
    const resizeHandler = () => {
      if (mainTransitionStageRef.current === "idle") {
        measureMainAnimationVars();
      }
    };
    window.addEventListener("resize", resizeHandler);
    return () => window.removeEventListener("resize", resizeHandler);
  }, [renderedLayout, homePenalties.length, awayPenalties.length, gameState?.period]);

  if (!gameState) return null;

  const { homeTeam, awayTeam, period, lowerThird } = gameState;
  const goalLowerThird = jumbotronGoalHighlight?.scorer
    ? {
        team: jumbotronGoalHighlight.team,
        scorer: jumbotronGoalHighlight.scorer,
        assists: [jumbotronGoalHighlight.assist1 ?? "", jumbotronGoalHighlight.assist2 ?? ""].filter(Boolean),
      }
    : undefined;
  const scoringTeamData = goalSting.team === "home" ? homeTeam : awayTeam;

  const shouldRenderMainHideAnimation =
    renderedLayout === "main" &&
    (keepMainVisibleForHide || mainTransitionStage === "showing-open" || mainTransitionStage === "showing-penalties");
  const shouldRenderMain = overlayVisible || shouldRenderMainHideAnimation;

  const borderClass = "border-zinc-300";
  const bgClass = "bg-zinc-100 text-zinc-900";
  const textClass = "text-zinc-900";
  // Drawn as an inset shadow so the score boxes paint over it, instead of a border that
  // runs across the top and bottom of the team colour.
  const teamBoxOutline = "shadow-[inset_0_0_0_1px_#d4d4d8]";
  const mutedText = "text-zinc-600";
  const homeInset = homeTeam.logo ? LOGO_INSET_PX : 0;
  const awayInset = awayTeam.logo ? LOGO_INSET_PX : 0;
  const penaltiesLifting = mainTransitionStage === "hiding-penalties";
  const penaltiesHiddenStatic = mainTransitionStage === "hiding-close" || mainTransitionStage === "showing-open";
  const penaltiesDropping = mainTransitionStage === "showing-penalties";
  const scoreboardClosing = mainTransitionStage === "hiding-close";
  const scoreboardOpening = mainTransitionStage === "showing-open";
  const shotsHiding = mainTransitionStage === "hiding-penalties";
  const shotsHiddenStatic = mainTransitionStage === "hiding-close" || mainTransitionStage === "showing-open";
  const shotsShowing = mainTransitionStage === "showing-penalties";

  const renderPenaltyTimers = (
    penalties: Array<{ id: string; animState?: "entering" | "exiting" | string; timeRemaining: number; playerNumber?: string }>,
  ) => {
    if (penalties.length === 0) return null;
    return (
      <div className="overflow-hidden">
        <div className="flex flex-col text-xs font-mono font-bold overflow-hidden">
          {penalties.map((p, index) => (
            <PenaltyTimer
              key={p.id}
              penalty={p}
              style={
                {
                  // @ts-ignore custom CSS var
                  "--penalty-hide-shift": `${-(mainAnimationVars.scoreboardHeight / 2 + PENALTY_ROW_HEIGHT_PX / 2 + index * PENALTY_ROW_HEIGHT_PX)}px`,
                } as CSSProperties
              }
              className={
                `${penaltiesLifting ? " penalty-to-scoreboard-hide" : ""}${
                  penaltiesHiddenStatic ? " penalty-hidden-at-scoreboard" : ""
                }${penaltiesDropping ? " penalty-from-scoreboard-show" : ""}${
                  p.animState === "entering"
                    ? "penalty-item-enter"
                    : p.animState === "exiting"
                      ? "penalty-item-exit"
                      : ""
                }`
              }
            />
          ))}
        </div>
      </div>
    );
  };

  return (
    <div
      className={`relative ${embedded ? "w-full h-full" : "w-screen h-screen"} overflow-hidden bg-transparent font-sans text-zinc-900`}
    >
      {/* A goal takes over from the operator's lower third while it's on, then the operator's
          comes back if it's still switched on. The goal comes second so it's drawn on top
          while the two pass each other. */}
      <LowerThird
        active={Boolean(lowerThird?.active) && !goalLowerThird}
        title={lowerThird?.title}
        subtitle={lowerThird?.subtitle}
        style={gameState.lowerThirdStyle}
        homeTeam={homeTeam}
        awayTeam={awayTeam}
      />
      <LowerThird
        active={Boolean(goalLowerThird)}
        goal={goalLowerThird}
        style={gameState.lowerThirdStyle}
        homeTeam={homeTeam}
        awayTeam={awayTeam}
      />
      {shouldRenderMain && (
        <div
          className="absolute top-2 left-1/2 -translate-x-1/2 flex flex-col items-stretch gap-1"
          style={
            {
              "--main-penalties-lift": `${mainAnimationVars.penaltiesLift}px`,
              "--main-shots-hide": `${mainAnimationVars.shotsHide}px`,
              "--main-scoreboard-height": `${mainAnimationVars.scoreboardHeight}px`,
            } as CSSProperties
          }
        >
          <div
            ref={shotsPanelRef}
            style={{ marginLeft: homeInset, marginRight: awayInset }}
            className={`relative z-10 px-4 py-1 border ${borderClass} ${bgClass} flex items-center gap-4 overflow-hidden ${
              shotsHiding ? "main-overlay-shots-hide" : ""
            } ${shotsHiddenStatic ? "main-overlay-shots-hidden-static" : ""} ${shotsShowing ? "main-overlay-shots-show" : ""}`}
          >
            <span className="w-10 text-right font-mono text-lg font-bold">{homeTeam.shots}</span>
            <span className={`flex-1 text-center text-xs font-bold tracking-[0.2em] uppercase ${mutedText}`}>Shots</span>
            <span className="w-10 text-left font-mono text-lg font-bold">{awayTeam.shots}</span>
          </div>

          {/* Scoreboard Bug - Top Center */}
          <div
            ref={scoreboardPanelRef}
            className={`relative z-30 flex items-stretch ${textClass} ${
              scoreboardClosing ? "main-overlay-scoreboard-closing" : ""
            } ${scoreboardOpening ? "main-overlay-scoreboard-opening" : ""}`}
          >
            {goalSting.active && (
              <div
                key={goalSting.run}
                className={`goal-band goal-band-${goalSting.team}`}
                style={{
                  backgroundColor: scoringTeamData.color,
                  color: getReadableTextColor(scoringTeamData.color),
                  ...goalBandMask,
                }}
                data-testid="goal-band"
              >
                <span className="goal-band-content">GOAL</span>
              </div>
            )}

            {/* Home Team */}
            <div className="relative">
              <div
                className={`flex items-center h-14 ${bgClass} ${teamBoxOutline}`}
                style={{ paddingLeft: homeInset, ...homeBoxMask }}
              >
                <div className="px-4 font-bold text-2xl tracking-wider w-24 text-center">
                  {homeTeam.abbreviation}
                </div>
                <div
                  className="relative overflow-hidden px-4 h-full flex items-center justify-center font-mono text-3xl font-bold w-16"
                  style={{ backgroundColor: homeTeam.color, color: getReadableTextColor(homeTeam.color) }}
                  data-testid="home-score"
                >
                  <span
                    key={scoreReveal?.team === "home" ? scoreReveal.run : 0}
                    className={scoreReveal?.team === "home" ? "score-roll" : undefined}
                  >
                    {displayScores.home}
                  </span>
                </div>
              </div>
              {homeTeam.logo && <img src={homeTeam.logo} alt={homeTeam.abbreviation} className="overlay-logo overlay-logo-home" />}
            </div>

            {/* Center Clock & Period */}
            <div className="flex flex-col items-center justify-center px-6 h-14 bg-zinc-900 text-white min-w-35">
              <div className="text-3xl font-mono font-bold tracking-tighter">{displayTime}</div>
              <div className="text-xs font-bold tracking-widest uppercase mt-1 text-zinc-400">{period}</div>
            </div>

            {/* Away Team */}
            <div className="relative">
              <div
                className={`flex items-center h-14 ${bgClass} ${teamBoxOutline}`}
                style={{ paddingRight: awayInset, ...awayBoxMask }}
              >
                <div
                  className="relative overflow-hidden px-4 h-full flex items-center justify-center font-mono text-3xl font-bold w-16"
                  style={{ backgroundColor: awayTeam.color, color: getReadableTextColor(awayTeam.color) }}
                  data-testid="away-score"
                >
                  <span
                    key={scoreReveal?.team === "away" ? scoreReveal.run : 0}
                    className={scoreReveal?.team === "away" ? "score-roll" : undefined}
                  >
                    {displayScores.away}
                  </span>
                </div>
                <div className="px-4 font-bold text-2xl tracking-wider w-24 text-center">
                  {awayTeam.abbreviation}
                </div>
              </div>
              {awayTeam.logo && <img src={awayTeam.logo} alt={awayTeam.abbreviation} className="overlay-logo overlay-logo-away" />}
            </div>
          </div>

          {/* Penalties sit under each team's abbreviation and score, so their outer edges
              line up with the ends of the shots bar. */}
          <div className="absolute top-full left-0 right-0 z-20 flex justify-between">
            <div style={{ marginLeft: homeInset, width: TEAM_COLUMNS_WIDTH_PX }} data-testid="home-penalties">
              {renderPenaltyTimers(homePenalties)}
            </div>

            <div style={{ marginRight: awayInset, width: TEAM_COLUMNS_WIDTH_PX }} data-testid="away-penalties">
              {renderPenaltyTimers(awayPenalties)}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function PenaltyTimer({ penalty, className = "", style }: { penalty: any; className?: string; style?: CSSProperties }) {
  // A penalty's time only makes sense next to the clock it arrived with. The animated list
  // this penalty came from catches up a render after each server update, so for that one
  // render it would pair the new clock with the old penalty time and the timer would jump
  // back. Read the time from the latest game state instead, which always arrives with its
  // clock. Once the penalty has gone and is sliding out, it keeps the last time it showed.
  const { gameState } = useStore();
  const current = [...(gameState?.homeTeam.penalties ?? []), ...(gameState?.awayTeam.penalties ?? [])].find(
    (candidate) => candidate.id === penalty.id,
  );
  const liveDisplay = formatPenaltyTimeMs(useLivePenaltyMs(current?.timeRemaining ?? penalty.timeRemaining ?? 0));
  const lastShownRef = useRef(liveDisplay);
  if (current) lastShownRef.current = liveDisplay;
  const timeDisplay = current ? liveDisplay : lastShownRef.current;
  let playerNumber = String(penalty.playerNumber ?? "").trim();
  playerNumber = playerNumber === "00" ? "" : playerNumber;
  const display = playerNumber ? `${playerNumber} - ${timeDisplay}` : timeDisplay;

  return (
    <div
      className={`penalty-item px-3 py-1 bg-red-600 border-t border-red-200/70 text-white flex justify-center items-center ${className}`}
      style={style}
    >
      <span>{display}</span>
    </div>
  );
}
