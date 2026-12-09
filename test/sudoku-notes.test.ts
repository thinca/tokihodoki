import { describe, expect, it } from "vitest";
import { parsePzprUrl } from "../src/core/pzpr-url.ts";
import type { BoardState, Change, InputContext } from "../src/core/types.ts";
import type { SudokuProblem } from "../src/puzzles/sudoku/model.ts";
import { sudoku } from "../src/puzzles/sudoku/index.ts";

// 4×4 with 1 at r0c1, 2 at r1c3 and 3 at r2c0 and r3c2; r0c0 (cell 0) is empty.
const problem = sudoku.decode(parsePzprUrl("sudoku/4/4/g1k23k3g")!);

function bits(...digits: number[]): number {
  return digits.reduce((mask, d) => mask | (1 << d), 0);
}

function play(state: BoardState, notes: boolean, cursor: number, keys: string[]): void {
  const ctx: InputContext<SudokuProblem> = {
    problem,
    state,
    cursor,
    notes,
    setCursor: () => {},
    apply: (changes: Change[]) => {
      for (const ch of [...changes, ...sudoku.impliedChanges!(problem, state, changes)]) state[ch.layer][ch.index] = ch.value;
    },
  };
  for (const key of keys) sudoku.input.key!(ctx, key);
}

describe("sudoku notes", () => {
  it("toggles digits in the notes of the selected cell", () => {
    const state = sudoku.createState(problem);
    play(state, true, 0, ["2", "4", "3", "4"]);
    expect(state.notes[0]).toBe(bits(2, 3));
    expect(state.cells[0]).toBe(0);
  });

  it("removes a placed digit from the notes of the same row, column and box", () => {
    const state = sudoku.createState(problem);
    for (const cell of [0, 2, 5, 12, 15]) state.notes[cell] = bits(2, 4);
    play(state, false, 4, ["4"]);
    expect(state.cells[4]).toBe(4);
    expect([0, 2, 5, 12, 15].map((c) => state.notes[c])).toEqual([bits(2), bits(2, 4), bits(2), bits(2), bits(2, 4)]);
  });

  it("clears the digit first, then the notes", () => {
    const state = sudoku.createState(problem);
    play(state, true, 0, ["2", "3"]);
    play(state, false, 0, ["4", "Delete"]);
    expect([state.cells[0], state.notes[0]]).toEqual([0, bits(2, 3)]);
    play(state, false, 0, ["Delete"]);
    expect(state.notes[0]).toBe(0);
  });

  it("keeps notes off given digits and placed digits", () => {
    const state = sudoku.createState(problem);
    play(state, false, 0, ["4"]);
    play(state, true, 0, ["2"]);
    expect(state.notes[0]).toBe(0);
    expect(sudoku.isEditable(problem, "notes", 1)).toBe(false);
  });
});

describe("sudoku cycling", () => {
  function tap(state: BoardState, notes: boolean, cell: number, action: "cycle" | "cycleBack" | "primary") {
    const { r, c } = problem.grid.cellPosition(cell);
    const ctx: InputContext<SudokuProblem> = {
      problem,
      state,
      cursor: null,
      notes,
      setCursor: () => {},
      apply: (changes: Change[]) => {
        for (const ch of changes) state[ch.layer][ch.index] = ch.value;
      },
    };
    sudoku.input.pointerDown(ctx, { x: c + 0.5, y: r + 0.5, action });
  }

  it("steps through the digits and blank both ways", () => {
    const state = sudoku.createState(problem);
    for (let i = 0; i < 4; i++) tap(state, false, 0, "cycle");
    expect(state.cells[0]).toBe(4);
    tap(state, false, 0, "cycle");
    expect(state.cells[0]).toBe(0);
    tap(state, false, 0, "cycleBack");
    expect(state.cells[0]).toBe(4);
  });

  it("only selects for the panel, for notes and on given digits", () => {
    const state = sudoku.createState(problem);
    tap(state, false, 0, "primary");
    tap(state, true, 0, "cycle");
    tap(state, false, 1, "cycle");
    expect(state.cells).toEqual(sudoku.createState(problem).cells);
  });
});
