import { describe, expect, it } from "vitest";
import { findHint } from "../src/core/engine.ts";
import { hintLevels, presentHint } from "../src/core/hint-presenter.ts";
import { parsePzprUrl } from "../src/core/pzpr-url.ts";
import type { Problem, PuzzleDefinition } from "../src/core/types.ts";
import { sudoku } from "../src/puzzles/sudoku/index.ts";

const def = sudoku as unknown as PuzzleDefinition<Problem>;

describe("sudoku hints", () => {
  it("name the digit first, then frame the house to look in", () => {
    const problem = def.decode(parsePzprUrl("sudoku/9/9/g3g6i7h2h574k4i2g1m69h7g3h13m5g4i6k852h9h9i8g6g")!);
    const state = def.createState(problem);
    const hint = findHint(def, problem, state, { lastMove: [] });
    expect(hint.type).toBe("deduction");
    expect(hintLevels(hint)).toBe(4);

    const first = presentHint(def, problem, state, hint, 1);
    expect(first.paragraphs[0]).toMatch(/^2 に注目/);
    expect(first.highlights).toEqual([]);

    const second = presentHint(def, problem, state, hint, 2);
    expect(second.highlights).toHaveLength(9);
    expect(second.highlights.every((h) => h.role === "focus" && h.kind === "cell")).toBe(true);
  });

  it("tell that another digit is decided when narrowing down the named one leads to it", () => {
    const technique = def.techniques.find((t) => t.id === "sudoku.hidden-pair")!;
    const { problem, state } = technique.example!();
    const [deduction] = technique.find(problem, state);
    expect(deduction.changes[0].value).toBe(1);
    expect(deduction.pointers![0].message).toMatch(/^4 と 5 に注目.*この手で決まるのは 4 と 5 ではなく、別の数字です/);
  });
});
