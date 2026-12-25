import { describe, expect, it } from "vitest";
import { cloneState, type Change, type Problem, type PuzzleDefinition } from "../src/core/types.ts";
import { withEvidentMarks } from "../src/core/evident-marks.ts";
import { samples } from "../src/samples.ts";
import { FOLLOWING_TIMEOUT, hintsOf, loadBoard } from "./hint-views.ts";

const boards = samples.map((s) => loadBoard(s.name, s.url)).filter((board) => board.def.evidentMarks);

describe.each(boards)("evident marks of $name", (board) => {
  const { def, problem } = board;
  const key = (ch: Change) => `${ch.layer} ${ch.index} ${ch.value}`;

  it("are put by no hint, nor by a step of an assumption", { timeout: FOLLOWING_TIMEOUT }, () => {
    const hints = [...hintsOf(board)];
    expect(hints.at(-1)!.hint.type).toBe("solved");
    for (const { hint, state } of hints) {
      if (hint.type !== "deduction" && hint.type !== "hypothesis") continue;
      const after = cloneState(state);
      const put = hint.type === "deduction" ? [hint.deduction.changes] : [[hint.hypothesis.assumption], ...hint.hypothesis.steps.map((step) => step.changes)];
      for (const changes of put) {
        expect(changes).not.toEqual([]);
        for (const ch of changes) after[ch.layer][ch.index] = ch.value;
      }
      const bare = cloneState(after);
      for (const ch of put.flat()) if (ch.value === 2) bare[ch.layer][ch.index] = 0;
      const evident = new Set(def.evidentMarks!(problem, bare).map(key));
      const [assumption] = hint.type === "hypothesis" ? put[0] : [];
      expect(put.flat().filter((ch) => ch !== assumption && evident.has(key(ch)))).toEqual([]);
    }
  });

  it("hold in the solution, and leave alone what the player has marked", () => {
    const start = def.createState(problem);
    const solution = def.solveAnswer(problem, start, 10_000).state;
    const drawn = { ...cloneState(solution), cells: solution.cells.map((v) => (v === 2 ? 0 : v)), edges: solution.edges.map((v, e) => (v === 2 ? start.edges[e] : v)) };
    const marks = def.evidentMarks!(problem, drawn);
    expect(marks.length).toBeGreaterThan(0);
    const complete = def.completeSolution(problem, solution);
    for (const ch of marks) expect(complete[ch.layer][ch.index]).toBe(ch.value);
    expect(def.evidentMarks!(problem, withEvidentMarks(def, problem, drawn))).toEqual([]);
  });
});

describe.each(boards.filter(({ def }) => def.techniques.some((t) => t.onlyTowardKeyChange)))("crosses only toward a line in $name", (board) => {
  const { def } = board;
  const told = (def: PuzzleDefinition<Problem>) => {
    const hints = [...hintsOf({ ...board, def, state: def.createState(board.problem) })].map(({ hint }) => hint);
    expect(hints.at(-1)!.type).toBe("solved");
    const crosses = hints.filter((hint) => hint.type === "deduction" && hint.deduction.changes.every((ch) => ch.value === 2)).length;
    return { hints: hints.length, crosses, assumptions: hints.filter((hint) => hint.type === "hypothesis").length };
  };

  /** The samples of the others need every cross such a technique puts. */
  const needless = ({ id }: PuzzleDefinition<Problem>) => id === "masyu" || id === "slither";

  it("are left out where no line needs them, without assuming more", { timeout: FOLLOWING_TIMEOUT }, () => {
    const all = told({ ...def, techniques: def.techniques.map((t) => ({ ...t, onlyTowardKeyChange: false })) });
    const needed = told(def);
    if (needless(board.def)) expect(needed.crosses).toBeLessThan(all.crosses);
    expect(needed.hints).toBeLessThanOrEqual(all.hints);
    expect(needed.assumptions).toBeLessThanOrEqual(all.assumptions);
  });
});

it("puts the crosses of one way where two ways lead to the same line, rather than assuming", { timeout: FOLLOWING_TIMEOUT }, () => {
  const board = loadBoard("ましゅ 8×8", "mashu/8/8/040i3010403040c0019a00");
  const hints = [...hintsOf(board)].map(({ hint }) => hint);
  expect(hints.at(-1)!.type).toBe("solved");
  expect(hints.filter((hint) => hint.type === "hypothesis" && hint.hypothesis.steps.length === 0)).toEqual([]);
});
