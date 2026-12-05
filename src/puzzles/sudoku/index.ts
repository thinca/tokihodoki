import { Grid } from "../../core/grid.ts";
import { decodeNumber16 } from "../../core/pzpr-url.ts";
import type { AssumptionCandidate, BoardState, Change, CheckResult, Highlight, Contradiction, InputHandler, PuzzleDefinition } from "../../core/types.ts";
import { answerClass, cellHighlights, drawGridLines } from "../common.ts";
import { EMPTY, candidates, createSudokuProblem, houseLabel, type SudokuProblem } from "./model.ts";
import { sudokuTechniques } from "./techniques.ts";

function duplicates(problem: SudokuProblem, state: BoardState): Contradiction[] {
  const errors: Contradiction[] = [];
  for (const house of problem.houses) {
    const byDigit = new Map<number, number[]>();
    for (const c of house.cells) {
      const d = state.cells[c];
      if (d === EMPTY) continue;
      byDigit.set(d, [...(byDigit.get(d) ?? []), c]);
    }
    for (const [digit, cells] of byDigit) {
      if (cells.length > 1) {
        errors.push({ message: `同じ${houseLabel(house)}に ${digit} が 2 つあります。`, highlights: cellHighlights(cells, "error") });
      }
    }
  }
  return errors;
}

function findContradiction(problem: SudokuProblem, state: BoardState): Contradiction | null {
  const dup = duplicates(problem, state);
  if (dup.length > 0) return dup[0];
  for (let cell = 0; cell < problem.grid.cellCount; cell++) {
    if (state.cells[cell] === EMPTY && candidates(problem, state, cell).length === 0) {
      return { message: "このマスに入る数字がありません。", highlights: cellHighlights([cell], "error") };
    }
  }
  for (const house of problem.houses) {
    const placed = new Set(house.cells.map((c) => state.cells[c]));
    for (let digit = 1; digit <= problem.size; digit++) {
      if (placed.has(digit)) continue;
      if (!house.cells.some((c) => candidates(problem, state, c).includes(digit))) {
        return { message: `この${houseLabel(house)}には ${digit} を置ける場所がありません。`, highlights: cellHighlights(house.cells, "error") };
      }
    }
  }
  return null;
}

function check(problem: SudokuProblem, state: BoardState): CheckResult {
  const errors = duplicates(problem, state);
  const empty = state.cells.flatMap((v, i) => (v === EMPTY ? [i] : []));
  if (empty.length > 0) errors.push({ message: "数字が入っていないマスがあります。", highlights: cellHighlights(empty, "error") });
  return { solved: errors.length === 0, errors };
}

function assumptionCandidates(problem: SudokuProblem, state: BoardState): AssumptionCandidate[] {
  const result: AssumptionCandidate[] = [];
  for (let cell = 0; cell < problem.grid.cellCount; cell++) {
    const values = candidates(problem, state, cell);
    if (values.length >= 2) result.push({ layer: "cells", index: cell, values });
  }
  return result.sort((a, b) => a.values.length - b.values.length);
}

function describeAssumption(problem: SudokuProblem, state: BoardState, assumption: Change): { message: string; highlights: Highlight[] } | null {
  const values = candidates(problem, state, assumption.index);
  if (values.length > 3) return null;
  return {
    message: `仮 のマスに入る候補は ${values.join(" と ")} の ${values.length} つだけです。候補の少ないマスは、仮定を試しやすい場所です。`,
    highlights: [],
  };
}

const DIGIT_KEYS = "123456789abcdefg";

function createInput(): InputHandler<SudokuProblem> {
  const setDigit = (ctx: Parameters<InputHandler<SudokuProblem>["pointerDown"]>[0], value: number) => {
    if (ctx.cursor === null || ctx.problem.clues[ctx.cursor] > 0) return;
    ctx.apply([{ layer: "cells", index: ctx.cursor, value }]);
  };
  return {
    pointerDown(ctx, pointer) {
      const cell = ctx.problem.grid.cellAt(pointer.x, pointer.y);
      ctx.setCursor(cell >= 0 ? cell : null);
    },
    key(ctx, key) {
      const { grid, size } = ctx.problem;
      const arrows: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
      if (key in arrows) {
        const { r, c } = grid.cellPosition(ctx.cursor ?? 0);
        const [dr, dc] = arrows[key];
        const next = grid.cell((r + dr + grid.rows) % grid.rows, (c + dc + grid.cols) % grid.cols);
        ctx.setCursor(next);
        return true;
      }
      if (["Backspace", "Delete", "0", " "].includes(key)) {
        setDigit(ctx, EMPTY);
        return true;
      }
      const digit = DIGIT_KEYS.indexOf(key.toLowerCase()) + 1;
      if (digit >= 1 && digit <= size) {
        setDigit(ctx, digit);
        return true;
      }
      return false;
    },
    keypad(problem) {
      const keys = Array.from({ length: problem.size }, (_, i) => ({ label: String(i + 1), key: DIGIT_KEYS[i] }));
      return [...keys, { label: "消", key: "Delete" }];
    },
  };
}

export const sudoku: PuzzleDefinition<SudokuProblem> = {
  id: "sudoku",
  name: "数独",
  pzprIds: ["sudoku"],
  rules: ["空いているマスに数字を入れます。", "どの行・列・太線で囲まれたブロックにも、同じ数字は 1 つずつしか入りません。"],
  inputHelp: ["マスをクリックして選び、キーボードまたは数字ボタンで入力します。", "矢印キーで移動、Delete / Backspace で消去します。"],

  decode(url) {
    const size = Math.max(url.cols, url.rows);
    const grid = new Grid(size, size);
    return createSudokuProblem(grid, decodeNumber16(url.body, grid.cellCount));
  },
  createState(problem) {
    return { cells: problem.clues.map((v) => (v > 0 ? v : EMPTY)), edges: [] };
  },
  isEditable(problem, layer, index) {
    return layer === "cells" && !(problem.clues[index] > 0);
  },
  describeValue(_layer, value) {
    return value === EMPTY ? "空欄" : String(value);
  },

  techniques: sudokuTechniques,
  findContradiction,
  check,
  assumptionCandidates,
  describeAssumption,
  completeSolution(_problem, state) {
    return { cells: state.cells.slice(), edges: state.edges.slice() };
  },

  draw(svg, view) {
    const { problem, state, cursor } = view;
    const { grid, clues, boxWidth, boxHeight, size } = problem;
    if (cursor !== null) {
      const { r, c } = grid.cellPosition(cursor);
      svg.rect(c, r, 1, 1, { class: "cursor" });
    }
    drawGridLines(svg, grid);
    svg.group("box-lines", () => {
      for (let r = boxHeight; r < size; r += boxHeight) svg.line(0, r, size, r, { class: "box-line" });
      for (let c = boxWidth; c < size; c += boxWidth) svg.line(c, 0, c, size, { class: "box-line" });
    });
    svg.group("numbers", () => {
      for (let cell = 0; cell < grid.cellCount; cell++) {
        const value = state.cells[cell];
        if (value === EMPTY) continue;
        const { r, c } = grid.cellPosition(cell);
        svg.text(c + 0.5, r + 0.5, String(value), { class: clues[cell] > 0 ? "clue" : answerClass("answer", view, "cells", cell) });
      }
    });
  },
  input: createInput(),
};
