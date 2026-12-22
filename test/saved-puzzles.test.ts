import { beforeEach, describe, expect, it } from "vitest";
import { forgetAllPuzzles, forgetPuzzle, markMoved, markOpened, savedKey, savedPuzzles } from "../src/ui/saved-puzzles.ts";

/** The Web Storage API over a map, as the tests run outside a browser. */
class MemoryStorage {
  private items = new Map<string, string>();
  get length(): number {
    return this.items.size;
  }
  key(i: number): string | null {
    return [...this.items.keys()][i] ?? null;
  }
  getItem(key: string): string | null {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.items.set(key, value);
  }
  removeItem(key: string): void {
    this.items.delete(key);
  }
}

describe("saved puzzles", () => {
  beforeEach(() => {
    Object.defineProperty(globalThis, "localStorage", { value: new MemoryStorage(), configurable: true });
  });

  it("orders puzzles by the last move, or by the last opening without one", () => {
    markOpened("slither/5/5/a", 1000);
    markOpened("nurikabe/5/5/b", 2000);
    markMoved("slither/5/5/a", 3000);
    markOpened("sudoku/4/4/c", 4000);
    markOpened("slither/5/5/a", 5000);
    expect(savedPuzzles().map(({ query, playedAt, moved }) => [query, playedAt, moved])).toEqual([
      ["sudoku/4/4/c", 4000, false],
      ["slither/5/5/a", 3000, true],
      ["nurikabe/5/5/b", 2000, false],
    ]);
  });

  it("lists puzzles saved before the dates last, and tells their moves from the record", () => {
    markOpened("slither/5/5/a", 1000);
    localStorage.setItem(savedKey("progress", "heyawake/6/6/d"), JSON.stringify({ state: {}, trials: [], record: { origin: {}, moves: [{ kind: "accept", time: 0 }] } }));
    localStorage.setItem(savedKey("time", "heyawake/6/6/d"), JSON.stringify({ elapsedMs: 60000, finished: true }));
    localStorage.setItem("other-app:key", "1");
    const [first, second] = savedPuzzles();
    expect(savedPuzzles()).toHaveLength(2);
    expect(first.query).toBe("slither/5/5/a");
    expect(second).toMatchObject({ query: "heyawake/6/6/d", playedAt: null, moved: true, time: { elapsedMs: 60000, finished: true } });
  });

  it("forgets one puzzle, or all, without touching what others saved", () => {
    markMoved("slither/5/5/a", 1000);
    localStorage.setItem(savedKey("progress", "slither/5/5/a"), "{}");
    localStorage.setItem(savedKey("hint", "slither/5/5/a"), "1");
    markOpened("nurikabe/5/5/b", 2000);
    localStorage.setItem("other-app:key", "1");
    forgetPuzzle("slither/5/5/a");
    expect(savedPuzzles().map((p) => p.query)).toEqual(["nurikabe/5/5/b"]);
    expect(localStorage.getItem(savedKey("hint", "slither/5/5/a"))).toBeNull();
    forgetAllPuzzles();
    expect(savedPuzzles()).toEqual([]);
    expect(localStorage.getItem("other-app:key")).toBe("1");
  });
});
