import type { SavedProgress } from "../core/play-history.ts";
import type { SavedTime } from "./play-timer.ts";

export const STORAGE_PREFIX = "tokihodoki:";

/** What is saved for each puzzle, under a key of the kind and the puzzle part of its URL. */
type SavedKind = "progress" | "time" | "played" | "hint";
const SAVED_KINDS: SavedKind[] = ["progress", "time", "played", "hint"];

export function savedKey(kind: SavedKind, query: string): string {
  return `${STORAGE_PREFIX}${kind}:${query}`;
}

/** When a puzzle was opened last, and when a move was made in it last, in ms since the epoch. */
interface Played {
  openedAt: number;
  movedAt?: number;
}

export interface SavedPuzzle {
  query: string;
  /** When a move was made last, or, without a move, when it was opened last. */
  playedAt: number | null;
  moved: boolean;
  time: SavedTime | null;
  progress: SavedProgress | null;
}

function read<T>(key: string): T | null {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null") as T | null;
  } catch {
    return null;
  }
}

function updatePlayed(query: string, change: (played: Played | null) => Played): void {
  try {
    const key = savedKey("played", query);
    localStorage.setItem(key, JSON.stringify(change(read<Played>(key))));
  } catch {
    // The date only orders the list of puzzles; failing to persist it must not break solving.
  }
}

export function markOpened(query: string, now = Date.now()): void {
  updatePlayed(query, (played) => ({ ...played, openedAt: now }));
}

export function markMoved(query: string, now = Date.now()): void {
  updatePlayed(query, (played) => ({ openedAt: played?.openedAt ?? now, movedAt: now }));
}

/**
 * Every puzzle with something saved, the one played last first. Puzzles saved before dates were
 * kept come last.
 */
export function savedPuzzles(): SavedPuzzle[] {
  const queries = new Set<string>();
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)!;
      if (!key.startsWith(STORAGE_PREFIX)) continue;
      const rest = key.slice(STORAGE_PREFIX.length);
      const colon = rest.indexOf(":");
      if (SAVED_KINDS.includes(rest.slice(0, colon) as SavedKind)) queries.add(rest.slice(colon + 1));
    }
  } catch {
    return [];
  }
  return [...queries]
    .map((query) => {
      const played = read<Played>(savedKey("played", query));
      const progress = read<SavedProgress>(savedKey("progress", query));
      return {
        query,
        playedAt: played?.movedAt ?? played?.openedAt ?? null,
        moved: played?.movedAt !== undefined || (progress?.record?.moves.length ?? 0) > 0,
        time: read<SavedTime>(savedKey("time", query)),
        progress,
      };
    })
    .sort((a, b) => (b.playedAt ?? -Infinity) - (a.playedAt ?? -Infinity));
}

export function forgetPuzzle(query: string): void {
  try {
    for (const kind of SAVED_KINDS) localStorage.removeItem(savedKey(kind, query));
  } catch {
    // Nothing is left to do when storage cannot be reached.
  }
}

export function forgetAllPuzzles(): void {
  for (const { query } of savedPuzzles()) forgetPuzzle(query);
}
