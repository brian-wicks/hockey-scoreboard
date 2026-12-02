import { type CSSProperties, useEffect } from "react";
import { useStore } from "../store";
import { formatClockDisplay, formatPenaltyTimeMs, livePenaltyMs } from "../utils/clock";
import { useLiveClockMs } from "../hooks/useClockDisplay";
import CornerFrame from "./jumbotron/CornerFrame";
import FitFrame from "./jumbotron/FitFrame";
import RinkBoard from "./jumbotron/RinkBoard";

function formatPeriodLabel(period: string | undefined | null) {
  const raw = String(period ?? "").trim().toUpperCase();
  if (!raw) return "PERIOD";
  if (raw.startsWith("1")) return "1ST PERIOD";
  if (raw.startsWith("2")) return "2ND PERIOD";
  if (raw.startsWith("3")) return "3RD PERIOD";
  if (raw.startsWith("OT")) return "OVERTIME";
  return raw;
}

function formatTeamLabel(name: string | undefined | null, abbreviation: string | undefined | null) {
  const abbr = String(abbreviation ?? "").trim().toUpperCase();
  if (abbr) return abbr;
  const cleanedName = String(name ?? "").trim();
  if (!cleanedName) return "";
  return cleanedName.replace(/\s+/g, " ").slice(0, 3).toUpperCase();
}

export default function JumbotronScoreboard() {
  const { gameState, ensureInitialized, serverTimeOffsetMs, updateState } = useStore();

  useEffect(() => {
    ensureInitialized();
  }, [ensureInitialized]);

  const clockMs = useLiveClockMs(gameState?.clock ?? null, serverTimeOffsetMs);
  const displayTime = clockMs === null ? "20:00" : formatClockDisplay(clockMs);
  const penaltyTime = (penaltyMs: number) =>
    formatPenaltyTimeMs(gameState && clockMs !== null ? livePenaltyMs(penaltyMs, gameState.clock, clockMs) : penaltyMs);

  const fallbackTeam = {
    name: "",
    abbreviation: "",
    score: 0,
    shots: 0,
    timeouts: 0,
    logo: "",
    color: "#ffffff",
    penalties: [],
    players: [],
  };
  const safeState = gameState ?? {
    homeTeam: fallbackTeam,
    awayTeam: fallbackTeam,
    clock: { timeRemaining: 20 * 60 * 1000, isRunning: false, lastUpdate: Date.now() },
    period: "",
    eventLog: [],
    overlayVisible: true,
    overlayLayout: "main" as const,
    overlayCorner: "top-left" as const,
    jumbotronGradientsEnabled: true,
    lowerThird: { active: false, title: "", subtitle: "" },
    jumbotronGoalHighlight: null,
  };

  const { homeTeam, awayTeam, period, jumbotronGradientsEnabled } = safeState;
  // The server clears the goal when the clock starts. Until that arrives, the running clock
  // still wins, so a goal never covers it during play.
  const storedGoalHighlight = safeState.jumbotronGoalHighlight;
  const jumbotronGoalHighlight = safeState.clock?.isRunning ? null : storedGoalHighlight;
  const lowerThird = safeState.lowerThird ?? { active: false, title: "", subtitle: "" };
  const periodLabel = formatPeriodLabel(period);
  const homeLabel = formatTeamLabel(homeTeam.name, homeTeam.abbreviation);
  const awayLabel = formatTeamLabel(awayTeam.name, awayTeam.abbreviation);
  const highlightActive = Boolean(jumbotronGoalHighlight);
  const highlightTeamLabel =
    jumbotronGoalHighlight?.team === "home"
      ? (homeTeam.name || homeTeam.abbreviation || "").trim()
      : (awayTeam.name || awayTeam.abbreviation || "").trim();
  const highlightAssists = [jumbotronGoalHighlight?.assist1, jumbotronGoalHighlight?.assist2]
    .map((value) => String(value ?? "").trim())
    .filter(Boolean);
  const highlightAssistText = highlightAssists.length > 0 ? highlightAssists.join(", ") : "";
  const homePenalties = homeTeam.penalties ?? [];
  const awayPenalties = awayTeam.penalties ?? [];
  const penaltyRows = (penalties: typeof homePenalties) =>
    penalties
      .slice()
      .sort((a, b) => a.timeRemaining - b.timeRemaining)
      .map((penalty) => ({
        id: penalty.id,
        number: penalty.playerNumber,
        infraction: penalty.infraction,
        remaining: penaltyTime(penalty.timeRemaining ?? 0),
      }));
  const homePenaltyRows = penaltyRows(homePenalties);
  const awayPenaltyRows = penaltyRows(awayPenalties);

  useEffect(() => {
    if (!storedGoalHighlight) return;
    const remainingMs = storedGoalHighlight.expiresAt - (Date.now() + serverTimeOffsetMs);
    if (remainingMs <= 0) {
      updateState({
        jumbotronGoalHighlight: null,
      });
      return;
    }
    const timer = window.setTimeout(() => {
      updateState({
        jumbotronGoalHighlight: null,
      });
    }, remainingMs + 50);
    return () => window.clearTimeout(timer);
  }, [storedGoalHighlight?.expiresAt, serverTimeOffsetMs, updateState]);

  const inCorner = gameState?.jumbotronLayout === "rink";
  const matchScreenPixels = gameState?.jumbotronMatchScreenPixels !== false;
  const cornerScale = gameState?.jumbotronCornerScale;

  if (gameState?.jumbotronDesign === "rink") {
    const rinkTeam = (team: typeof homeTeam) => ({
      name: (team.name || team.abbreviation || "").trim(),
      logo: team.logo,
      score: team.score,
      shots: team.shots,
    });
    const rinkPenalties = (rows: typeof homePenaltyRows) =>
      rows.filter((row) => row.number).map(({ id, number, remaining }) => ({ id, number, remaining }));
    const rinkBoard = (
      <RinkBoard
        home={rinkTeam(homeTeam)}
        away={rinkTeam(awayTeam)}
        clock={displayTime}
        period={period}
        homePenalties={rinkPenalties(homePenaltyRows)}
        awayPenalties={rinkPenalties(awayPenaltyRows)}
        goal={
          jumbotronGoalHighlight
            ? { teamName: highlightTeamLabel, scorer: jumbotronGoalHighlight.scorer, assists: highlightAssistText }
            : null
        }
      />
    );
    return inCorner ? (
      <CornerFrame matchScreenPixels={matchScreenPixels} scale={cornerScale}>{rinkBoard}</CornerFrame>
    ) : (
      <FitFrame>{rinkBoard}</FitFrame>
    );
  }

  const board = (
    <div className="bg-black text-white jumbotron-root" data-testid="jumbotron-standard">
      {jumbotronGradientsEnabled && (
        <div
          className="jumbotron-gradient"
          style={
            {
              "--home-glow": homeTeam.color || "#3b82f6",
              "--away-glow": awayTeam.color || "#ef4444",
            } as CSSProperties
          }
        />
      )}
      {highlightActive && jumbotronGoalHighlight ? (
        <div className="jumbotron-goal-fullscreen">
          <div
            className="jumbotron-goal-tag"
            style={{ "--goal-line-ch": Math.max(1, `${highlightTeamLabel} Goal`.length) } as CSSProperties}
          >
            {highlightTeamLabel} Goal
          </div>
          <div
            className="jumbotron-goal-scorer"
            style={{ "--goal-line-ch": Math.max(1, jumbotronGoalHighlight.scorer.length) } as CSSProperties}
          >
            {jumbotronGoalHighlight.scorer}
          </div>
          {highlightAssistText && (
            <div
              className="jumbotron-goal-assists"
              style={{ "--goal-line-ch": Math.max(1, `Assists: ${highlightAssistText}`.length) } as CSSProperties}
            >
              Assists: {highlightAssistText}
            </div>
          )}
        </div>
      ) : (
        <div className="jumbotron-content">
          <div className="jumbotron-main">
          <div className="jumbotron-side">
            <div className="jumbotron-side-top">
              <div className="jumbotron-logo">
                {homeTeam.logo ? (
                  <img src={homeTeam.logo} alt={homeTeam.abbreviation} />
                ) : (
                  <div className="jumbotron-logo-placeholder" />
                )}
              </div>
              <div className="jumbotron-team-name">{homeLabel}</div>
              <div className="jumbotron-score" style={{ color: "white" }}>
                {homeTeam.score}
              </div>
            </div>
          </div>

          <div className="jumbotron-center">
            <div className="jumbotron-period-label">{periodLabel}</div>
            <div className="jumbotron-clock">{displayTime}</div>
            <div className="jumbotron-shots">
              <span className="jumbotron-shots-value">{homeTeam.shots}</span>
              <span className="jumbotron-shots-label">Shots</span>
              <span className="jumbotron-shots-value">{awayTeam.shots}</span>
            </div>
          </div>

          <div className="jumbotron-side">
            <div className="jumbotron-side-top">
              <div className="jumbotron-logo">
                {awayTeam.logo ? (
                  <img src={awayTeam.logo} alt={awayTeam.abbreviation} />
                ) : (
                  <div className="jumbotron-logo-placeholder" />
                )}
              </div>
              <div className="jumbotron-team-name">{awayLabel}</div>
              <div className="jumbotron-score" style={{ color: "white" }}>
                {awayTeam.score}
              </div>
            </div>
          </div>
        </div>

          <div className="jumbotron-penalties">
            <div className="jumbotron-penalty-column">
              {homePenaltyRows.map((penalty) => (
                  penalty.number ? (
                      <div key={penalty.id} className="jumbotron-penalty-row">
                        <span className="jumbotron-penalty-number">{penalty.number || ""}</span>
                        <span className="jumbotron-penalty-time">{penalty.remaining}</span>
                        <span className="jumbotron-penalty-desc">{penalty.infraction || ""}</span>
                      </div>
                  ) : ""
              ))}
            </div>

            <div className="jumbotron-penalty-column right">
              {awayPenaltyRows.map((penalty) => (
                  penalty.number ? (
                      <div key={penalty.id} className="jumbotron-penalty-row right">
                        <span className="jumbotron-penalty-desc">{penalty.infraction || ""}</span>
                        <span className="jumbotron-penalty-time">{penalty.remaining}</span>
                        <span className="jumbotron-penalty-number">{penalty.number || ""}</span>
                      </div>
                  ) : ""
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );

  return inCorner ? (
    <CornerFrame matchScreenPixels={matchScreenPixels} scale={cornerScale}>{board}</CornerFrame>
  ) : (
    <div className="jumbotron-frame">{board}</div>
  );
}
