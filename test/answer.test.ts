import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { solve, type SolveResult } from "../src/core/engine.ts";
import { Grid } from "../src/core/grid.ts";
import { parsePzprUrl } from "../src/core/pzpr-url.ts";
import { cloneState, statesEqual, type Problem, type PuzzleDefinition } from "../src/core/types.ts";
import { heyawake } from "../src/puzzles/heyawake/index.ts";
import { createHeyawakeProblem } from "../src/puzzles/heyawake/model.ts";
import { nurikabe } from "../src/puzzles/nurikabe/index.ts";
import { slither } from "../src/puzzles/slither/index.ts";
import { sudoku } from "../src/puzzles/sudoku/index.ts";
import { createSudokuProblem } from "../src/puzzles/sudoku/model.ts";
import { findPuzzleByPzprId } from "../src/puzzles/registry.ts";
import { samples } from "../src/samples.ts";

function load(url: string) {
  const parsed = parsePzprUrl(url)!;
  const def = findPuzzleByPzprId(parsed.pid)!;
  return { def, problem: def.decode(parsed) };
}

describe("answer", () => {
  it.each(samples.map((s) => s.url))("is the solution the hints lead to: %s", (url) => {
    const { def, problem } = load(url);
    const answer = def.solveAnswer(problem, def.createState(problem), 10000);
    const hints = solve(def, problem, def.createState(problem));
    expect(answer.status).toBe("solved");
    expect(def.check(problem, answer.state).solved).toBe(true);
    expect(statesEqual(def.completeSolution(problem, answer.state), hints.state)).toBe(true);
  });
});

/** A small linear congruential generator, so that failures can be replayed. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) % 2 ** 31;
    return state / 2 ** 31;
  };
}

/** How the puzzle can be solved, by checking every way to fill the board, up to two solutions. */
function bruteForce<P extends Problem>(def: PuzzleDefinition<P>, problem: P, layer: "cells" | "edges", values: number[]): SolveResult["status"] {
  const initial = def.createState(problem);
  const free = initial[layer].flatMap((v, i) => (def.isEditable(problem, layer, i) && v === 0 ? [i] : []));
  let found = 0;
  for (let n = 0; n < values.length ** free.length && found < 2; n++) {
    const state = cloneState(initial);
    let rest = n;
    for (const i of free) {
      state[layer][i] = values[rest % values.length];
      rest = Math.floor(rest / values.length);
    }
    if (def.check(problem, state).solved) found++;
  }
  return found === 0 ? "contradiction" : found === 1 ? "solved" : "multiple";
}

/** Solves the puzzle with the answer solver and by brute force, expecting the same, and returns it. */
function expectSame<P extends Problem>(def: PuzzleDefinition<P>, problem: P, layer: "cells" | "edges", values: number[]): string {
  const status = def.solveAnswer(problem, def.createState(problem), 10000).status;
  expect(status).toBe(bruteForce(def, problem, layer, values));
  return status;
}

describe("answer of small boards, against every way to fill them", () => {
  const next = random(5);
  const statuses = new Set<string>();
  beforeEach(() => statuses.clear());
  afterEach(() => expect([...statuses].sort()).toEqual(["contradiction", "multiple", "solved"]));
  const pick = (choices: number[]) => choices[Math.floor(next() * choices.length)];

  it("Nurikabe", () => {
    for (let round = 0; round < 60; round++) {
      const grid = new Grid(4, 3);
      const clues = Array.from({ length: grid.cellCount }, () => (next() < 0.2 ? pick([-2, 1, 2, 3, 4, 5]) : -1));
      const problem = { grid, clues };
      statuses.add(expectSame(nurikabe, problem, "cells", [1, 2]));
    }
  });

  it("Heyawake", () => {
    for (let round = 0; round < 60; round++) {
      const grid = new Grid(4, 3);
      const walls = new Set(Array.from({ length: grid.edgeCount }, (_, e) => e).filter((e) => grid.edgeCells[e].length === 2 && next() < 0.3));
      const { roomOf, rooms } = createHeyawakeProblem(grid, walls, null);
      const borders = new Set([...walls].filter((e) => roomOf[grid.edgeCells[e][0]] !== roomOf[grid.edgeCells[e][1]]));
      const problem = createHeyawakeProblem(grid, borders, rooms.map(() => (next() < 0.6 ? pick([0, 1, 1, 2, 2, 3]) : -1)));
      statuses.add(expectSame(heyawake, problem, "cells", [1, 2]));
    }
  });

  it("Slitherlink", () => {
    for (let round = 0; round < 60; round++) {
      const grid = new Grid(2, 2);
      const problem = { grid, clues: Array.from({ length: grid.cellCount }, () => (next() < 0.5 ? pick([0, 1, 2, 3]) : -1)) };
      statuses.add(expectSame(slither, problem, "edges", [1, 2]));
    }
  });

  it("sudoku", () => {
    for (let round = 0; round < 20; round++) {
      const grid = new Grid(4, 4);
      const digits = [1, 2, 3, 4].sort(() => next() - 0.5);
      const solved = [0, 1, 2, 3, 2, 3, 0, 1, 1, 0, 3, 2, 3, 2, 1, 0].map((i) => digits[i]);
      if (next() < 0.3) solved[Math.floor(next() * grid.cellCount)] = pick(digits);
      const blanks = new Set<number>();
      while (blanks.size < 6) blanks.add(Math.floor(next() * grid.cellCount));
      const problem = createSudokuProblem(grid, solved.map((d, c) => (blanks.has(c) ? -1 : d)));
      statuses.add(expectSame(sudoku, problem, "cells", [1, 2, 3, 4]));
    }
  });
});
