import { describe, expect, it } from "vitest";
import { findHint } from "../src/core/engine.ts";
import { withEvidentMarks } from "../src/core/evident-marks.ts";
import { Grid } from "../src/core/grid.ts";
import type { BoardState, Change, Problem, Technique } from "../src/core/types.ts";
import { nurikabe } from "../src/puzzles/nurikabe/index.ts";
import { slither } from "../src/puzzles/slither/index.ts";
import { CROSS, LINE } from "../src/puzzles/slither/model.ts";
import { createSudokuProblem } from "../src/puzzles/sudoku/model.ts";
import { sudoku } from "../src/puzzles/sudoku/index.ts";
import { loadBoard } from "./hint-views.ts";

function changesOf<P extends Problem>(techniques: Technique<P>[], id: string, problem: P, state: BoardState): Change[] {
  const technique = techniques.find((t) => t.id === id)!;
  return [...technique.find(problem, state)].flatMap((d) => d.changes);
}

describe("slither two corners", () => {
  it("draws the border edges next to a 2 in a corner", () => {
    const grid = new Grid(3, 3);
    const clues = [2, -1, -1, -1, -1, -1, -1, -1, -1];
    const problem = { grid, clues };
    const changes = changesOf(slither.techniques, "slither.two-corners", problem, slither.createState(problem));
    expect(changes).toContainEqual({ layer: "edges", index: grid.hEdge(0, 1), value: LINE });
    expect(changes).toContainEqual({ layer: "edges", index: grid.vEdge(1, 0), value: LINE });
  });
});

describe("slither corners with a way out left open", () => {
  const grid = new Grid(3, 3);
  const cell = grid.cell(1, 1);
  const [top, , left, right] = grid.cellEdges[cell];
  const [topLeftOut, topLeftUp] = [grid.hEdge(1, 0), grid.vEdge(0, 1)];
  const [bottomRightOut, bottomRightDown] = [grid.hEdge(2, 2), grid.vEdge(2, 2)];

  function decided(id: string, clue: number, lines: number[], crosses: number[]): Change[] {
    const problem = { grid, clues: grid.cellNeighbors.map((_, c) => (c === cell ? clue : -1)) };
    const state = slither.createState(problem);
    for (const e of lines) state.edges[e] = LINE;
    for (const e of crosses) state.edges[e] = CROSS;
    return changesOf(slither.techniques, id, problem, state);
  }
  const edge = (index: number, value: number) => ({ layer: "edges", index, value });

  it("tells that a line coming to a 3 goes on along it, whatever else is open there", () => {
    const [, bottom] = grid.cellEdges[cell];
    expect(decided("slither.corner-entry-3", 3, [topLeftOut], [])).toEqual([edge(bottom, LINE), edge(right, LINE), edge(topLeftUp, CROSS)]);
    expect(decided("slither.corner-entry-1", 1, [topLeftOut], [])).toEqual([]);
  });

  it("crosses the one way out left where a 2 takes no line or two", () => {
    expect(decided("slither.two-corners", 2, [], [bottomRightOut, bottomRightDown, topLeftOut])).toContainEqual(edge(topLeftUp, CROSS));
    expect(decided("slither.two-corners", 2, [], [bottomRightOut, topLeftOut])).toEqual([]);
  });

  it("leads the last line of a clue out of the corner left to it", () => {
    expect(decided("slither.last-line-corner", 1, [], [top, left, bottomRightOut])).toEqual([edge(bottomRightDown, LINE)]);
    expect(decided("slither.last-line-corner", 3, [top, left, bottomRightOut], [])).toEqual([edge(bottomRightDown, CROSS)]);
    expect(decided("slither.last-line-corner", 1, [], [top, left])).toEqual([]);
    expect(decided("slither.last-line-corner", 2, [], [top, left, bottomRightOut])).toEqual([]);
  });
});

describe("slither diagonal corners", () => {
  it("tells that a line come to the corner goes on beside it where the cell of the corner takes none", () => {
    const { def, problem, state } = loadBoard("", "slither/3/3/1d66c");
    for (const edge of [1, 5, 10, 11, 13, 19, 23]) state.edges[edge] = LINE;
    const technique = def.techniques.find((t) => t.id === "slither.diagonal-corners")!;
    const drawing = [...technique.find(problem, withEvidentMarks(def, problem, state))].filter((d) => d.changes.some((ch) => ch.value === LINE) && d.changes.some((ch) => ch.value !== LINE));
    expect(drawing.map((d) => d.message.split("。").at(-1))).toEqual(["1 のマスの角は 2 本にはできないので 0 本になり、外から C に来た線は ? へ続くしかありません"]);
  });
});

describe("nurikabe last cell", () => {
  it("shades the diagonal of a 2", () => {
    const grid = new Grid(3, 3);
    const problem = { grid, clues: [2, -1, -1, -1, -1, -1, -1, -1, -1] };
    const changes = changesOf(nurikabe.techniques, "nurikabe.last-cell", problem, nurikabe.createState(problem));
    expect(changes).toEqual([{ layer: "cells", index: grid.cell(1, 1), value: 1 }]);
  });
});

describe("nurikabe wall link", () => {
  const grid = new Grid(5, 3);
  const problem = { grid, clues: new Array<number>(15).fill(-1) };
  function linking(blacks: number[], whites: number[]) {
    const state = nurikabe.createState(problem);
    for (const c of blacks) state.cells[c] = 1;
    for (const c of whites) state.cells[c] = 2;
    return [...nurikabe.techniques.find((t) => t.id === "nurikabe.wall-link")!.find(problem, state)];
  }

  it("shades the cells every way between black cells takes, though more than one way leaves the cells", () => {
    const found = linking([grid.cell(0, 0), grid.cell(0, 4), grid.cell(1, 4)], [grid.cell(0, 2), grid.cell(2, 2)]);
    expect(found.map((d) => d.changes)).toEqual([[1, 2, 3].map((c) => grid.cell(1, c)).map((index) => ({ layer: "cells", index, value: 1 }))]);
    expect(found[0].reasons.map((h) => h.index)).toEqual([grid.cell(0, 0)]);
  });

  it("leaves the cells alone where another way is open", () => {
    expect(linking([grid.cell(0, 0), grid.cell(0, 4)], [grid.cell(0, 2)])).toEqual([]);
  });
});

describe("nurikabe island shapes", () => {
  it("are left uncounted where a large island may take too many, so that the search goes on without them", () => {
    const { def, problem, state } = loadBoard("", "nurikabe/10/7/l1g1k-23q1g1p1l3y1g3g#1XPo4WvKT7Cvo7Hun6b");
    expect(findHint(def, problem, state).type).toBe("hypothesis");
  });
});

describe("sudoku locked candidates", () => {
  it("places a digit after removing it from a line", () => {
    const grid = new Grid(4, 4);
    const clues = new Array<number>(16).fill(-1);
    clues[grid.cell(1, 0)] = 2;
    clues[grid.cell(1, 1)] = 3;
    clues[grid.cell(3, 2)] = 1;
    const problem = createSudokuProblem(grid, clues);
    const changes = changesOf(sudoku.techniques, "sudoku.locked-candidates", problem, sudoku.createState(problem));
    expect(changes).toContainEqual({ layer: "cells", index: grid.cell(1, 3), value: 1 });
  });
});

describe("sudoku full house", () => {
  it("fills the last empty cell of a house with the missing digit", () => {
    const grid = new Grid(4, 4);
    const clues = new Array<number>(16).fill(-1);
    clues[grid.cell(2, 0)] = 3;
    clues[grid.cell(2, 1)] = 1;
    clues[grid.cell(2, 3)] = 4;
    const problem = createSudokuProblem(grid, clues);
    const changes = changesOf(sudoku.techniques, "sudoku.full-house", problem, sudoku.createState(problem));
    expect(changes).toEqual([{ layer: "cells", index: grid.cell(2, 2), value: 2 }]);
  });
});

describe("slither shapes", () => {
  it("crosses the edge between two 1s along the border", () => {
    const grid = new Grid(4, 3);
    const clues = [-1, 1, 1, -1, -1, -1, -1, -1, -1, -1, -1, -1];
    const problem = { grid, clues };
    const changes = changesOf(slither.techniques, "slither.shape-edge-11", problem, slither.createState(problem));
    expect(changes).toEqual([{ layer: "edges", index: grid.vEdge(0, 2), value: 2 }]);
  });

  it("matches rotated arrangements", () => {
    const grid = new Grid(3, 4);
    const clues = [-1, -1, -1, -1, 3, -1, -1, 0, -1, -1, -1, -1];
    const problem = { grid, clues };
    const changes = changesOf(slither.techniques, "slither.shape-03", problem, slither.createState(problem));
    expect(changes).toContainEqual({ layer: "edges", index: grid.hEdge(1, 1), value: LINE });
    expect(changes).toContainEqual({ layer: "edges", index: grid.hEdge(2, 0), value: LINE });
  });
});
