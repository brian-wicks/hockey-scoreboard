import { useEffect, useState } from "react";
import { History, Loader2, Play, Trash2 } from "lucide-react";
import { useStore } from "../../store";
import { ConfirmDialog } from "../control-panel/ui/ConfirmDialog";

interface SavedGamesListProps {
  /** Called after a game finishes opening — e.g. to navigate to the Control Panel. */
  onOpened?: () => void;
}

interface PendingDelete {
  id: string;
  name: string;
}

export default function SavedGamesList({ onOpened }: SavedGamesListProps) {
  const { savedGames, savedGamesStatus, activeGameId, openGame, deleteGame, loadSavedGames } = useStore();
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null);
  // Opening waits for the server, up to 15 seconds, and deleting waits for a request,
  // so the row shows a spinner until the game opens or the notice explains why not.
  // While one runs, the other rows' buttons are disabled and faded so it's clear why taps do nothing.
  const [busy, setBusy] = useState<{ id: string; action: "open" | "delete" } | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const refresh = async () => {
    setRefreshing(true);
    try {
      await loadSavedGames();
    } finally {
      setRefreshing(false);
    }
  };

  const open = async (id: string) => {
    setBusy({ id, action: "open" });
    const opened = await openGame(id);
    setBusy(null);
    // Stay on the list if the game didn't open; the notice says why.
    if (opened) onOpened?.();
  };

  const remove = async (id: string) => {
    setBusy({ id, action: "delete" });
    try {
      await deleteGame(id);
    } finally {
      setBusy(null);
    }
  };

  useEffect(() => {
    loadSavedGames();
  }, [loadSavedGames]);

  // Whatever's currently open floats to the top; everything else falls back to most
  // recently played — autosave means updatedAt already reflects that.
  const games = [...savedGames].sort((a, b) => {
    if (a.id === activeGameId) return -1;
    if (b.id === activeGameId) return 1;
    return b.updatedAt - a.updatedAt;
  });

  const formatDate = (timestamp: number) => {
    return new Date(timestamp).toLocaleString(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
    });
  };

  return (
    <>
      <div className="bg-canvas border border-line rounded-sm overflow-hidden">
        <div className="p-4 border-b border-line flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div>
              <h2 className="font-semibold">Your games</h2>
              <p className="text-xs text-muted">Autosaved &middot; open any game</p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            {/* With no games to show, the empty list explains the failure instead. */}
            {savedGamesStatus === "failed" && games.length > 0 && !refreshing && (
              <p role="alert" className="text-xs text-danger">
                Couldn't refresh the list.
              </p>
            )}
            <button
              onClick={() => void refresh()}
              disabled={refreshing}
              className="text-sm font-semibold underline rounded-sm hover:no-underline disabled:no-underline disabled:text-muted"
            >
              {refreshing ? "Refreshing..." : "Refresh list"}
            </button>
          </div>
        </div>
        <div className="divide-y divide-line max-h-[500px] overflow-y-auto">
          {games.length === 0 ? (
            <div className="p-8 text-center">
              {savedGamesStatus === "failed" ? (
                <div role="alert" className="flex flex-col items-center gap-2">
                  <p className="text-sm text-danger">Couldn't load your saved games.</p>
                  <button
                    onClick={() => void refresh()}
                    disabled={refreshing}
                    className="text-sm font-semibold underline rounded-sm hover:no-underline disabled:no-underline disabled:text-muted"
                  >
                    {refreshing ? "Loading..." : "Try again"}
                  </button>
                </div>
              ) : savedGamesStatus === "loading" ? (
                <p role="status" className="text-sm text-muted">Loading saved games...</p>
              ) : (
                <p className="text-sm text-muted">No saved games yet.</p>
              )}
            </div>
          ) : (
            games.map((game) => {
              const isActive = game.id === activeGameId;
              const opening = busy?.id === game.id && busy.action === "open";
              const deleting = busy?.id === game.id && busy.action === "delete";
              return (
                <div key={game.id} className="p-4 flex items-center justify-between hover:bg-surface transition-colors group">
                  <div className="flex flex-col gap-0.5">
                    <span className="text-sm font-semibold text-ink flex items-center gap-2">
                      {game.name}
                      {isActive && (
                        <span className="text-xs font-semibold text-canvas bg-ink rounded-sm px-1.5 py-0.5">
                          Open
                        </span>
                      )}
                    </span>
                    <span className="text-xs text-muted">{formatDate(game.updatedAt)}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => void open(game.id)}
                      disabled={busy !== null}
                      className={`p-2 text-ink hover:text-canvas hover:bg-action-hover rounded-sm transition-colors disabled:hover:bg-transparent disabled:hover:text-ink disabled:cursor-default ${busy && !opening ? "opacity-40" : ""}`}
                      title="Open game"
                      aria-label={opening ? `Opening ${game.name}` : `Open ${game.name}`}
                      aria-busy={opening}
                    >
                      {opening ? <Loader2 size={16} className="animate-spin" /> : <Play size={16} fill="currentColor" />}
                    </button>
                    <button
                      onClick={() => setPendingDelete({ id: game.id, name: game.name })}
                      disabled={busy !== null}
                      className={`p-2 text-muted hover:text-danger hover:bg-surface rounded-sm transition-colors disabled:hover:bg-transparent disabled:hover:text-muted disabled:cursor-default ${busy && !deleting ? "opacity-40" : ""}`}
                      title="Delete game"
                      aria-label={deleting ? `Deleting ${game.name}` : `Delete ${game.name}`}
                      aria-busy={deleting}
                    >
                      {deleting ? <Loader2 size={16} className="animate-spin" /> : <Trash2 size={16} />}
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      <ConfirmDialog
        open={pendingDelete !== null}
        title="Delete saved game"
        message={`Delete "${pendingDelete?.name}" forever? This can't be undone.`}
        confirmLabel="Delete"
        confirmVariant="destructive"
        onConfirm={() => {
          if (pendingDelete) void remove(pendingDelete.id);
          setPendingDelete(null);
        }}
        onCancel={() => setPendingDelete(null)}
      />
    </>
  );
}
