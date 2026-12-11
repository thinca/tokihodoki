import { describe, expect, it } from "vitest";
import { decodeBoard, decodeSharedBoard, encodeBoard } from "../src/core/board-code.ts";
import { parsePzprUrl } from "../src/core/pzpr-url.ts";
import { cloneState, statesEqual, type Layer } from "../src/core/types.ts";
import { findPuzzleByPzprId } from "../src/puzzles/registry.ts";
import { samples } from "../src/samples.ts";

function random(seed: number): () => number {
  return () => {
    seed = (seed * 1103515245 + 12345) % 2 ** 31;
    return seed / 2 ** 31;
  };
}

describe.each(samples)("$name", ({ url }) => {
  const parsed = parsePzprUrl(url)!;
  const def = findPuzzleByPzprId(parsed.pid)!;
  const problem = def.decode(parsed);
  const initial = def.createState(problem);

  it.each([0, 0.05, 0.3, 0.7, 1])("restores a board with %f of the elements decided", (ratio) => {
    const next = random(Math.round(ratio * 1000) + 1);
    const state = cloneState(initial);
    for (const layer of ["cells", "edges", "notes"] as Layer[]) {
      state[layer].forEach((_, i) => {
        if (!def.isEditable(problem, layer, i) || next() >= ratio) return;
        state[layer][i] = layer === "notes" ? Math.floor(next() * 1024) & ~1 : 1 + Math.floor(next() * (parsed.pid === "sudoku" ? 9 : 2));
      });
    }
    const text = encodeBoard(def, problem, state);
    expect(text).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(statesEqual(decodeBoard(def, problem, text)!, state)).toBe(true);
  });

  it("restores the last move, writing nothing for none", () => {
    const state = cloneState(initial);
    const layer = (["cells", "edges"] as Layer[]).find((l) => state[l].some((_, i) => def.isEditable(problem, l, i)))!;
    const editable = state[layer].flatMap((_, i) => (def.isEditable(problem, layer, i) ? [i] : []));
    const moved = [editable[0], editable[editable.length - 1]];
    for (const i of moved) state[layer][i] = 1;
    const lastMove = moved.map((index) => ({ layer, index, value: 1 }));
    expect(decodeSharedBoard(def, problem, encodeBoard(def, problem, state, lastMove))!.lastMove).toEqual(lastMove);
    expect(encodeBoard(def, problem, state, [])).toBe(encodeBoard(def, problem, state));
    expect(decodeSharedBoard(def, problem, encodeBoard(def, problem, state))!.lastMove).toEqual([]);
  });

  it("restores the hint level and step shared with the board", () => {
    const state = cloneState(initial);
    for (const hint of [{ level: 3 }, { level: 4, step: 0 }, { level: 2, step: 5 }]) {
      expect(decodeSharedBoard(def, problem, encodeBoard(def, problem, state, [], hint))!.hint).toEqual(hint);
    }
    expect(decodeSharedBoard(def, problem, encodeBoard(def, problem, state))!.hint).toBeUndefined();
  });

  it("rejects text that is not a board", () => {
    expect(decodeBoard(def, problem, "x")).toBeNull();
    expect(decodeBoard(def, problem, "1!")).toBeNull();
  });
});
