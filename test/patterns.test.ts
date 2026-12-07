import { describe, expect, it } from "vitest";
import { Grid } from "../src/core/grid.ts";
import type { BoardState, Change, Problem, Technique } from "../src/core/types.ts";
import { nurikabe } from "../src/puzzles/nurikabe/index.ts";
import { slither } from "../src/puzzles/slither/index.ts";
import { LINE } from "../src/puzzles/slither/model.ts";
import { createSudokuProblem } from "../src/puzzles/sudoku/model.ts";
import { sudoku } from "../src/puzzles/sudoku/index.ts";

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

describe("nurikabe last cell", () => {
  it("shades the diagonal of a 2", () => {
    const grid = new Grid(3, 3);
    const problem = { grid, clues: [2, -1, -1, -1, -1, -1, -1, -1, -1] };
    const changes = changesOf(nurikabe.techniques, "nurikabe.last-cell", problem, nurikabe.createState(problem));
    expect(changes).toEqual([{ layer: "cells", index: grid.cell(1, 1), value: 1 }]);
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
