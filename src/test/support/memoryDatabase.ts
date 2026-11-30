// An in-memory stand-in for src/db/database.ts, so tests never read or write a real
// database. src/test/setup.ts swaps it in for every test file. It follows the SQLite
// adapter's rules: one share link and one second-operator record per user, newest
// saved game first, and copies in and out so nothing shares objects with the store.
//
// The data lives on globalThis so it survives vi.resetModules(), which some tests use to
// restart the server as the desktop app would. Each test file starts with it empty.
import { randomUUID } from "crypto";
import type { DbAdapter, OperatorAccess, SavedGame } from "../../db/types.ts";

interface MemoryData {
  configs: Map<string, string>;
  legacyGameStates: Map<string, string>;
  savedGames: Map<string, SavedGame>;
  /** shareId → userId */
  shares: Map<string, string>;
  /** operatorId → record */
  operatorAccess: Map<string, OperatorAccess>;
}

const KEY = Symbol.for("hockey-scoreboard.memoryDatabase");

function emptyData(): MemoryData {
  return {
    configs: new Map(),
    legacyGameStates: new Map(),
    savedGames: new Map(),
    shares: new Map(),
    operatorAccess: new Map(),
  };
}

function data(): MemoryData {
  const holder = globalThis as unknown as Record<symbol, MemoryData | undefined>;
  return (holder[KEY] ??= emptyData());
}

const copy = <T>(value: T): T => structuredClone(value);
const configKey = (userId: string, key: string) => `${userId}\u0000${key}`;

/** Empties the store. */
export function resetMemoryDatabase() {
  (globalThis as unknown as Record<symbol, MemoryData>)[KEY] = emptyData();
}

/** Stores a game in the old one-game-per-user format, which the server migrates on first load. */
export function seedLegacyGameState(userId: string, state: string) {
  data().legacyGameStates.set(userId, state);
}

export const getUserConfig: DbAdapter["getUserConfig"] = async (userId, key) =>
  data().configs.get(configKey(userId, key)) ?? null;

export const setUserConfig: DbAdapter["setUserConfig"] = async (userId, key, value) => {
  data().configs.set(configKey(userId, key), value);
};

export const getGameState: DbAdapter["getGameState"] = async (userId) => data().legacyGameStates.get(userId) ?? null;

export const getSavedGames: DbAdapter["getSavedGames"] = async (userId) =>
  [...data().savedGames.values()]
    .filter((game) => game.userId === userId)
    .sort((a, b) => b.createdAt - a.createdAt)
    .map(copy);

export const getSavedGame: DbAdapter["getSavedGame"] = async (id, userId) => {
  const game = data().savedGames.get(id);
  return game && game.userId === userId ? copy(game) : null;
};

export const createSavedGame: DbAdapter["createSavedGame"] = async (userId, name, state) => {
  const id = randomUUID();
  const now = Date.now();
  data().savedGames.set(id, { id, userId, name, state, createdAt: now, updatedAt: now });
  return id;
};

export const updateSavedGame: DbAdapter["updateSavedGame"] = async (id, userId, state) => {
  const game = data().savedGames.get(id);
  if (game && game.userId === userId) data().savedGames.set(id, { ...game, state, updatedAt: Date.now() });
};

export const deleteSavedGame: DbAdapter["deleteSavedGame"] = async (id, userId) => {
  if (data().savedGames.get(id)?.userId === userId) data().savedGames.delete(id);
};

export const getShareUserId: DbAdapter["getShareUserId"] = async (shareId) => data().shares.get(shareId) ?? null;

export const getUserIdShare: DbAdapter["getUserIdShare"] = async (userId) => {
  for (const [shareId, owner] of data().shares) if (owner === userId) return shareId;
  return null;
};

export const setUserIdShare: DbAdapter["setUserIdShare"] = async (userId, shareId) => {
  const { shares } = data();
  // One link per user: a new one replaces the old.
  for (const [existing, owner] of shares) if (owner === userId) shares.delete(existing);
  shares.set(shareId, userId);
};

export const claimShareId: DbAdapter["claimShareId"] = async (userId, shareId) => {
  const owner = data().shares.get(shareId);
  if (owner !== undefined) return owner === userId;
  await setUserIdShare(userId, shareId);
  return true;
};

export const getOperatorAccess: DbAdapter["getOperatorAccess"] = async (operatorId) => {
  const access = data().operatorAccess.get(operatorId);
  return access ? copy(access) : null;
};

export const getUserOperatorAccess: DbAdapter["getUserOperatorAccess"] = async (userId) => {
  for (const access of data().operatorAccess.values()) if (access.userId === userId) return copy(access);
  return null;
};

export const setOperatorAccess: DbAdapter["setOperatorAccess"] = async (access) => {
  const records = data().operatorAccess;
  // Like INSERT OR REPLACE with operatorId and userId both unique.
  for (const [operatorId, existing] of records) {
    if (operatorId === access.operatorId || existing.userId === access.userId) records.delete(operatorId);
  }
  records.set(access.operatorId, copy({ ...access, pin: access.pin ?? null }));
};

export const deleteOperatorAccess: DbAdapter["deleteOperatorAccess"] = async (userId) => {
  const records = data().operatorAccess;
  for (const [operatorId, existing] of records) if (existing.userId === userId) records.delete(operatorId);
};

export const pingDatabase: DbAdapter["pingDatabase"] = async () => true;
