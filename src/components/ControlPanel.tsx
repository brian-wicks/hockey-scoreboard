import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useKeyboardShortcuts } from "../hooks/useKeyboardShortcuts";
import { useStore } from "../store";
import AppSidebar, { ActiveTab, OPERATOR_TABS } from "./control-panel/AppSidebar";
import ClockControl from "./control-panel/ClockControl";
import ControlPanelHeader from "./control-panel/ControlPanelHeader";
import EventLogPanel from "./control-panel/EventLogPanel";
import FinalSecondsFlash from "./control-panel/FinalSecondsFlash";
import GameActionsPanel from "./control-panel/GameActionsPanel";
import LowerThirdPanel from "./control-panel/LowerThirdPanel";
import PreshowControlsPanel from "./control-panel/PreshowControlsPanel";
import SettingsPanel from "./control-panel/SettingsPanel";
import TeamsPanel from "./control-panel/TeamsPanel";
import TeamControls from "./control-panel/TeamControls";
import StreamDeckPanel from "./StreamDeckPanel";
import ShareModal from "./control-panel/ShareModal";

export default function ControlPanel() {
  const {
    gameState,
    isConnected,
    ensureInitialized,
    updateState,
    startClock,
    stopClock,
    setClock,
    serverTimeOffsetMs,
    undoLastUpdate,
    undoStack = [],
    isOperator,
    activeGameId,
  } = useStore();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const requestedTab = searchParams.get("tab");
  const validTabs: ActiveTab[] = isOperator ? OPERATOR_TABS : ["controls", "settings", "teams", "streamdeck"];
  const initialTab = validTabs.includes(requestedTab as ActiveTab) ? (requestedTab as ActiveTab) : "controls";
  const [activeTab, setActiveTab] = useState<ActiveTab>(initialTab);
  const [isShareModalOpen, setIsShareModalOpen] = useState(false);

  useKeyboardShortcuts(activeTab === "controls" || activeTab === "streamdeck");

  ensureInitialized();

  // activeGameId === null (not undefined — that's still "loading") means the operator
  // has never opened/created a game — there's nothing to control here, so bounce back
  // to the Dashboard's file browser rather than operating on an unsaved phantom game.
  useEffect(() => {
    if (!isOperator && activeGameId === null) {
      navigate("/", { replace: true });
    }
  }, [isOperator, activeGameId, navigate]);

  if (!gameState) {
    return <div className="ui flex items-center justify-center h-screen bg-canvas">Connecting...</div>;
  }

  if (!isOperator && activeGameId === null) {
    return null;
  }

  const {
    homeTeam,
    awayTeam,
    clock,
    period,
    overlayVisible,
    eventLog,
    lowerThird,
    preshow,
  } = gameState;

  return (
    <div className="ui relative min-h-screen bg-canvas">
      {(activeTab === "controls" || activeTab === "streamdeck") && (
        <FinalSecondsFlash
          clock={clock}
          homePenalties={homeTeam.penalties}
          awayPenalties={awayTeam.penalties}
          serverTimeOffsetMs={serverTimeOffsetMs}
        />
      )}
      <div className="relative z-10 flex flex-col min-h-screen">
        <ControlPanelHeader
          isConnected={isConnected}
          onUndo={undoLastUpdate}
          canUndo={undoStack.length > 0}
          undoCount={undoStack.length}
          onShare={isOperator ? undefined : () => setIsShareModalOpen(true)}
        />

        <div className="flex-1 flex">
          <AppSidebar activeTab={activeTab} onSelectTab={setActiveTab} tabs={isOperator ? OPERATOR_TABS : undefined} />

          <main className="flex-1 min-w-0 p-3 sm:p-6 pb-20 md:pb-6 max-w-7xl mx-auto w-full">
            {activeTab === "controls" ? (
              <div className="flex flex-col gap-6">
                <div className="grid grid-cols-1 min-[950px]:grid-cols-3 gap-6">
                  <TeamControls team="home" state={homeTeam} eventLog={eventLog} updateState={updateState} />

                  <div className="flex flex-col gap-6">
                    <ClockControl
                      clock={clock}
                      period={period}
                      startClock={startClock}
                      stopClock={stopClock}
                      setClock={setClock}
                      updateState={updateState}
                      serverTimeOffsetMs={serverTimeOffsetMs}
                      overlayVisible={overlayVisible}
                    />
                    <GameActionsPanel period={period} updateState={updateState} setClock={setClock} />
                  </div>

                  <TeamControls team="away" state={awayTeam} eventLog={eventLog} updateState={updateState} />
                </div>

                <LowerThirdPanel updateState={updateState} lowerThird={lowerThird} lowerThirdStyle={gameState.lowerThirdStyle} />
                <PreshowControlsPanel
                  preshow={preshow}
                  homePlayers={homeTeam.players ?? []}
                  awayPlayers={awayTeam.players ?? []}
                  updateState={updateState}
                  serverTimeOffsetMs={serverTimeOffsetMs}
                />
                <EventLogPanel
                  eventLog={eventLog}
                  homeTeam={homeTeam}
                  awayTeam={awayTeam}
                  homePlayers={homeTeam.players ?? []}
                  awayPlayers={awayTeam.players ?? []}
                  updateState={updateState}
                />
              </div>
            ) : activeTab === "settings" ? (
              <SettingsPanel gameState={gameState} updateState={updateState} />
            ) : activeTab === "teams" ? (
              <TeamsPanel gameState={gameState} updateState={updateState} />
            ) : activeTab === "streamdeck" ? (
              <StreamDeckPanel />
            ) : null}
          </main>
        </div>
      </div>

      {!isOperator && (
        <ShareModal
          isOpen={isShareModalOpen}
          onClose={() => setIsShareModalOpen(false)}
        />
      )}
    </div>
  );
}
