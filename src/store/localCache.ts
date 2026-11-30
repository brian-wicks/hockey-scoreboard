// What the store keeps in the browser: the owner's last game, so the control panel shows it
// straight away on reload, and each second operator's sign-in for this tab.
import type { GameState } from "./types";

const STATE_CACHE_KEY = "scoreboard:gameStateCache:v1";
const ACTIVE_GAME_CACHE_KEY = "scoreboard:activeGameIdCache:v1";

export const loadCachedState = (): GameState | null => {
  try {
    const raw = localStorage.getItem(STATE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as GameState;
    if (!parsed || typeof parsed !== "object") return null;
    return parsed;
  } catch {
    return null;
  }
};

export const saveCachedState = (state: GameState) => {
  try {
    localStorage.setItem(STATE_CACHE_KEY, JSON.stringify(state));
  } catch {
    // ignore cache failures
  }
};

export const loadCachedGameId = (): string | null => {
  try {
    return localStorage.getItem(ACTIVE_GAME_CACHE_KEY);
  } catch {
    return null;
  }
};

export const saveCachedGameId = (gameId: string | null) => {
  try {
    if (gameId === null) localStorage.removeItem(ACTIVE_GAME_CACHE_KEY);
    else localStorage.setItem(ACTIVE_GAME_CACHE_KEY, gameId);
  } catch {
    // ignore cache failures
  }
};

const operatorTokenKey = (operatorId: string) => `scoreboard:operatorToken:${operatorId}`;

export const loadOperatorToken = (operatorId: string): string | null => {
  try {
    return sessionStorage.getItem(operatorTokenKey(operatorId));
  } catch {
    return null;
  }
};

export const saveOperatorToken = (operatorId: string, token: string) => {
  try {
    sessionStorage.setItem(operatorTokenKey(operatorId), token);
  } catch {
    // The session still works until the page is reloaded.
  }
};

export const clearOperatorToken = (operatorId: string) => {
  try {
    sessionStorage.removeItem(operatorTokenKey(operatorId));
  } catch {
    // ignore storage failures
  }
};
