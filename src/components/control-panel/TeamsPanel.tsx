import { GameState, TeamState } from "../../store";
import { UpdateGameState } from "./types";
import TeamEditorFields from "../team/TeamEditorFields";

interface TeamsPanelProps {
  gameState: GameState;
  updateState: UpdateGameState;
}

/** The Teams tab in a game: both teams' names, logos, colours and rosters. */
export default function TeamsPanel({ gameState, updateState }: TeamsPanelProps) {
  const updateTeam = (team: "home" | "away", updates: Partial<TeamState>) => {
    updateState({ [`${team}Team`]: { ...gameState[`${team}Team`], ...updates } });
  };

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
      <TeamEditorFields
        title="Home team"
        identity={{
          name: gameState.homeTeam.name,
          abbreviation: gameState.homeTeam.abbreviation,
          logo: gameState.homeTeam.logo,
          color: gameState.homeTeam.color,
        }}
        onIdentityCommit={(updates) => updateTeam("home", updates)}
        colorLabel="Home team color"
        roster={gameState.homeTeam.players ?? []}
        onRosterChange={(players) => updateTeam("home", { players })}
      />
      <TeamEditorFields
        title="Away team"
        identity={{
          name: gameState.awayTeam.name,
          abbreviation: gameState.awayTeam.abbreviation,
          logo: gameState.awayTeam.logo,
          color: gameState.awayTeam.color,
        }}
        onIdentityCommit={(updates) => updateTeam("away", updates)}
        colorLabel="Away team color"
        roster={gameState.awayTeam.players ?? []}
        onRosterChange={(players) => updateTeam("away", { players })}
      />
    </div>
  );
}
