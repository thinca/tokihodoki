import { describe, expect, it } from "vitest";
import { withEvidentMarks } from "../src/core/evident-marks.ts";
import { yajilin } from "../src/puzzles/yajilin/index.ts";
import { BLACK, decodeArrowNumbers, encodeArrowNumbers, type Clue } from "../src/puzzles/yajilin/model.ts";
import { solveYajilin } from "../src/puzzles/yajilin/solver.ts";
import { yajilinExample, yajilinTechniques } from "../src/puzzles/yajilin/techniques.ts";

type Pair = [[number, number], [number, number]];

/** What the technique decides, as "r,c black|white" for cells and "r,c-r,c line|cross" for links. */
function deduce(id: string, rows: string[][], lines: Pair[] = []): string[] {
  const { problem, state } = yajilinExample(rows, [], lines);
  const { grid } = problem;
  const technique = yajilinTechniques.find((t) => t.id === id)!;
  return [...technique.find(problem, state)]
    .flatMap((d) => d.changes)
    .map((ch) => {
      if (ch.layer === "cells") {
        const { r, c } = grid.cellPosition(ch.index);
        return `${r},${c} ${ch.value === BLACK ? "black" : "white"}`;
      }
      const [a, b] = grid.edgeCells[ch.index].map((c) => grid.cellPosition(c));
      return `${a.r},${a.c}-${b.r},${b.c} ${ch.value === 1 ? "line" : "cross"}`;
    })
    .sort();
}

const row = (s: string) => s.split(" ");

describe("yajilin decoding", () => {
  it("round-trips clues of every kind and the runs between them", () => {
    const clues: (Clue | null)[] = [{ direction: 0, count: 2 }, null, null, { direction: 3, count: -1 }, { direction: 1, count: 20 }, { direction: -1, count: -2 }, ...new Array(30).fill(null), { direction: 2, count: 0 }];
    expect(decodeArrowNumbers(encodeArrowNumbers(clues), clues.length)).toEqual(clues);
  });
});

describe("yajilin rules", () => {
  it("takes a loop through every cell but the black ones and the clues as solved", () => {
    const lines: Pair[] = [
      [[0, 1], [0, 2]],
      [[0, 2], [1, 2]],
      [[1, 2], [1, 3]],
      [[1, 3], [2, 3]],
      [[2, 3], [2, 2]],
      [[2, 2], [2, 1]],
      [[2, 1], [2, 0]],
      [[2, 0], [1, 0]],
      [[1, 0], [1, 1]],
      [[1, 1], [0, 1]],
    ];
    const { problem, state } = yajilinExample([row(">1 . . #"), row(". . . ."), row(". . . .")], [], lines);
    expect(yajilin.check(problem, state)).toEqual({ solved: true, errors: [] });
  });

  it("takes no black cell with a line through it", () => {
    const loop: Pair[] = [[[0, 0], [0, 1]], [[0, 1], [1, 1]], [[1, 1], [1, 0]], [[1, 0], [0, 0]]];
    const { problem, state } = yajilinExample([row(". ."), row(". .")], [], loop);
    expect(yajilin.check(problem, state).solved).toBe(true);
    state.cells[problem.grid.cell(1, 1)] = BLACK;
    expect(yajilin.check(problem, state).solved).toBe(false);
  });

  it("finds two black cells side by side", () => {
    const { problem, state } = yajilinExample([row("# # ."), row(". . ."), row(". . .")], []);
    expect(yajilin.findContradiction(problem, state)?.message).toBe("黒マスが隣り合っています。");
  });

  it("finds an arrow seeing more black cells than its number", () => {
    const { problem, state } = yajilinExample([row(">0 # ."), row(". . ."), row(". . .")], []);
    expect(yajilin.findContradiction(problem, state)?.message).toBe("矢印の先の黒マスが数字より多くなっています。");
  });
});

describe("yajilin solver", () => {
  it("solves a small board and tells a board without a solution", () => {
    const solvable = yajilinExample([row(">1 . . ."), row(". . . ."), row(". . . .")], []);
    const result = solveYajilin(solvable.problem, yajilin.createState(solvable.problem), 10000);
    expect(["solved", "multiple"]).toContain(result.status);
    expect(yajilin.check(solvable.problem, result.state).solved).toBe(true);
    const none = yajilinExample([row(">3 . . ."), row(". . . ."), row(". . . .")], []);
    expect(solveYajilin(none.problem, yajilin.createState(none.problem), 10000).status).toBe("contradiction");
  });
});

describe("yajilin techniques", () => {
  it("marks white the cells beside a black cell", () => {
    expect(deduce("yajilin.black-around", [row(". . ."), row(". # ."), row(". . .")])).toEqual(["0,1 white", "1,0 white", "1,2 white", "2,1 white"]);
  });

  it("shades a cell the loop cannot go in and out of", () => {
    expect(deduce("yajilin.no-room", [row(". >0 ."), row(">0 . ."), row(". . .")])).toEqual(["0,0 black", "0,2 black", "2,0 black"]);
  });

  it("draws the line through the only two ways a white cell has", () => {
    expect(deduce("yajilin.two-ways", [row("o . ."), row(". . ."), row(". . .")])).toEqual(["0,0-0,1 line", "0,0-1,0 line"]);
  });

  it("marks white what an arrow sees beyond its number", () => {
    expect(deduce("yajilin.arrow", [row(">1 # . ."), row(". . . ."), row(". . . .")])).toEqual(["0,3 white"]);
  });

  it("shades the cells an arrow needs to keep its black cells apart", () => {
    expect(deduce("yajilin.arrow", [row(">2 . . ."), row(". . . ."), row(". . . .")])).toEqual(["0,1 black", "0,3 black"]);
  });

  it("crosses a link closing a loop that leaves out a white cell", () => {
    expect(deduce("yajilin.no-small-loop", [row(". . ."), row(". . ."), row(". . o")], [[[0, 0], [0, 1]], [[0, 1], [1, 1]], [[1, 1], [1, 0]]])).toEqual(["0,0-1,0 cross"]);
  });

  it("keeps white a cell whose neighbor the loop could not pass if it were black", () => {
    expect(deduce("yajilin.black-blocks", [row(". . . ."), row(">0 . . ."), row(". . . .")])).toEqual(["0,1 white", "0,2 white", "1,3 white", "2,1 white", "2,2 white"]);
  });

  it("draws no line between two cells an arrow needs a black cell among", () => {
    expect(deduce("yajilin.arrow-link", [row(">2 . . . ."), row(". . . . ."), row(". . . . .")])).toEqual(["0,1-0,2 cross", "0,3-0,4 cross"]);
  });
});

it("reads the links to a black cell as having no line without marking them", () => {
  const { problem, state } = yajilinExample([row(". . ."), row(". # ."), row(". . .")], []);
  const links = problem.grid.cellEdges[4];
  expect(links.map((e) => state.edges[e])).toEqual([0, 0, 0, 0]);
  const read = withEvidentMarks(yajilin, problem, state);
  expect(links.map((e) => read.edges[e])).toEqual([2, 2, 2, 2]);
});
