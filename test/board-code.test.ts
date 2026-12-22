import { describe, expect, it } from "vitest";
import { decodeBoard, decodeSharedBoard, encodeBoard } from "../src/core/board-code.ts";
import { decodeRecord, encodeRecord } from "../src/core/play-record.ts";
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

  it("reads the same once elements of another layer can be changed too", () => {
    const layer = (["cells", "edges"] as Layer[]).find((l) => initial[l].some((_, i) => def.isEditable(problem, l, i)))!;
    const index = initial[layer].findIndex((_, i) => def.isEditable(problem, layer, i));
    const state = cloneState(initial);
    state[layer][index] = 1;
    const lastMove = [{ layer, index, value: 1 }];
    const text = encodeBoard(def, problem, state, lastMove, { level: 2 });
    const record = encodeRecord(def, problem, { origin: state, moves: [{ kind: "changes", time: 0, changes: [{ layer, index, value: 2 }] }] }, "none");
    const others = (["cells", "edges", "notes"] as Layer[]).filter((l) => !initial[l].some((_, i) => def.isEditable(problem, l, i)));
    const extended: typeof def = {
      ...def,
      isEditable: (p, l, i) => others.includes(l) || def.isEditable(p, l, i),
      createState: (p) => {
        const created = def.createState(p);
        for (const l of others) created[l] = new Array(7).fill(0);
        return created;
      },
    };
    const shared = decodeSharedBoard(extended, problem, text)!;
    expect(shared.state[layer]).toEqual(state[layer]);
    expect(shared.lastMove).toEqual(lastMove);
    expect(shared.hint).toEqual({ level: 2 });
    expect(decodeRecord(extended, problem, record)!.record.moves).toEqual(decodeRecord(def, problem, record)!.record.moves);
  });

  it("rejects a text with a wrong character, two swapped or the end missing", () => {
    const state = cloneState(initial);
    for (const layer of ["cells", "edges"] as Layer[]) state[layer].forEach((_, i) => def.isEditable(problem, layer, i) && (state[layer][i] = (i % 2) + 1));
    const text = encodeBoard(def, problem, state);
    for (let i = 1; i < text.length; i++) {
      for (const ch of "Aq7_") if (ch !== text[i]) expect(decodeBoard(def, problem, text.slice(0, i) + ch + text.slice(i + 1))).toBeNull();
      if (i > 1 && text[i] !== text[i - 1]) expect(decodeBoard(def, problem, text.slice(0, i - 1) + text[i] + text[i - 1] + text.slice(i + 1))).toBeNull();
    }
    const cut = Array.from({ length: text.length }, (_, i) => text.slice(0, i)).filter((t) => decodeBoard(def, problem, t));
    expect(cut).toEqual([]);
  });

  it("rejects text that is not a board", () => {
    expect(decodeBoard(def, problem, "x")).toBeNull();
    expect(decodeBoard(def, problem, "3AA!")).toBeNull();
  });
});
