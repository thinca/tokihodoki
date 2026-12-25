import { describe, expect, it } from "vitest";
import { findHint } from "../src/core/engine.ts";
import { hintLevels, hintSteps, presentHint } from "../src/core/hint-presenter.ts";
import { parsePzprUrl } from "../src/core/pzpr-url.ts";
import type { Problem, PuzzleDefinition } from "../src/core/types.ts";
import { sudoku } from "../src/puzzles/sudoku/index.ts";
import { loadBoard } from "./hint-views.ts";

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

  it("conclude the last digit left of a cell only once every other fails", () => {
    const { problem, state } = loadBoard("", "sudoku/9/9/h241i5h8h54g3h9i2k2g4g1q9g1g8k5i8h3g75h6h4i831h#1VTBJ7cYt5kCglzFbdp0fxpt8oLved");
    const hint = findHint(def, problem, state);
    const level = hintLevels(hint);
    expect(presentHint(def, problem, state, hint, level, hintSteps(hint, level)).paragraphs.at(-1)).toBe(
      "したがって、仮 は「6」ではありません。ほかの候補の「2」も、仮定すると同じように矛盾が見つかるので、残る「7」に決まります。",
    );
  });

  it("tell that another digit is decided when narrowing down the named one leads to it", () => {
    const technique = def.techniques.find((t) => t.id === "sudoku.hidden-pair")!;
    const { problem, state } = technique.example!();
    const [deduction] = technique.find(problem, state);
    expect(deduction.changes[0].value).toBe(1);
    expect(deduction.pointers![0].message).toMatch(/^4 と 5 に注目.*この手で決まるのは 4 と 5 ではなく、別の数字です/);
  });

  it("keep a digit out of the cells that see the far ends of two pairs of places linked in the middle", () => {
    const technique = def.techniques.find((t) => t.id === "sudoku.linked-pairs")!;
    const { problem, state } = technique.example!();
    const [deduction] = technique.find(problem, state);
    expect(deduction.changes.map((ch) => ch.value)).toEqual([2]);
    expect(deduction.message).toBe(
      "ヨコ列の 2 は A か B、タテ列の 2 は C か D に入ります。B と C は同じブロックにあり、両方が 2 になることはないので、A と D の少なくとも一方は 2 です。" +
        "そのため、A とも D とも同じ列かブロックにある E には 2 が入りません。その結果、? を含むブロックで 2 を置けるのは ? だけになります",
    );
    expect(deduction.pointers![0].message).not.toContain("別の数字");
    const at = (label: string) => deduction.reasons.filter((h) => h.label === label).map((h) => h.index);
    const { peers } = problem as unknown as { peers: number[][] };
    for (const cell of at("E")) expect(peers[cell]).toEqual(expect.arrayContaining([...at("A"), ...at("D")]));
  });
});
