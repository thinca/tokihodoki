import { Grid } from "../../core/grid.ts";
import { decodeNumber16 } from "../../core/pzpr-url.ts";
import { cloneState, type AssumptionCandidate, type BoardState, type Change, type CheckResult, type Highlight, type Contradiction, type InputHandler, type PuzzleDefinition } from "../../core/types.ts";
import { FEW_WAYS, answerClass, cellHighlights, drawGridLines } from "../common.ts";
import { EMPTY, candidates, createSudokuProblem, houseLabel, type SudokuProblem } from "./model.ts";
import { sudokuTechniques } from "./techniques.ts";
import { solveSudoku } from "./solver.ts";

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
  if (values.length > FEW_WAYS) return null;
  return {
    message: `仮 のマスに入る候補は ${values.join(" と ")} の ${values.length} つだけです。候補の少ないマスは、仮定を試しやすい場所です。`,
    highlights: [],
  };
}

const DIGIT_KEYS = "123456789abcdefg";

/** Notes of the peers that a digit placed in a cell rules out. */
function impliedChanges(problem: SudokuProblem, state: BoardState, changes: Change[]): Change[] {
  const notes = new Map<number, number>();
  for (const { layer, index, value } of changes) {
    if (layer !== "cells" || value === EMPTY) continue;
    for (const peer of problem.peers[index]) {
      const current = notes.get(peer) ?? state.notes[peer];
      if (current & (1 << value)) notes.set(peer, current & ~(1 << value));
    }
  }
  return [...notes].map(([index, value]) => ({ layer: "notes", index, value }));
}

function createInput(): InputHandler<SudokuProblem> {
  type Context = Parameters<InputHandler<SudokuProblem>["pointerDown"]>[0];
  const setDigit = (ctx: Context, value: number) => {
    if (ctx.cursor === null || ctx.problem.clues[ctx.cursor] > 0) return;
    ctx.apply([{ layer: "cells", index: ctx.cursor, value }]);
  };
  const toggleNote = (ctx: Context, digit: number) => {
    if (ctx.cursor === null || ctx.state.cells[ctx.cursor] !== EMPTY) return;
    ctx.apply([{ layer: "notes", index: ctx.cursor, value: ctx.state.notes[ctx.cursor] ^ (1 << digit) }]);
  };
  const clear = (ctx: Context) => {
    if (ctx.cursor === null) return;
    if (ctx.notes || ctx.state.cells[ctx.cursor] === EMPTY) ctx.apply([{ layer: "notes", index: ctx.cursor, value: 0 }]);
    else setDigit(ctx, EMPTY);
  };
  return {
    pointerDown(ctx, pointer) {
      const cell = ctx.problem.grid.cellAt(pointer.x, pointer.y);
      ctx.setCursor(cell >= 0 ? cell : null);
      const step = { cycle: 1, cycleBack: -1 }[pointer.action as string];
      if (cell < 0 || step === undefined || ctx.notes) return;
      const { size } = ctx.problem;
      setDigit({ ...ctx, cursor: cell }, (ctx.state.cells[cell] + step + size + 1) % (size + 1));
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
        clear(ctx);
        return true;
      }
      const digit = DIGIT_KEYS.indexOf(key.toLowerCase()) + 1;
      if (digit >= 1 && digit <= size) {
        if (ctx.notes) toggleNote(ctx, digit);
        else setDigit(ctx, digit);
        return true;
      }
      return false;
    },
    panel(problem) {
      const keys = Array.from({ length: problem.size }, (_, i) => ({ label: String(i + 1), key: DIGIT_KEYS[i], value: i + 1 }));
      return [...keys, { label: "消", key: "Delete" }];
    },
    cycles: true,
    takesNotes: true,
  };
}

export const sudoku: PuzzleDefinition<SudokuProblem> = {
  id: "sudoku",
  name: "数独",
  pzprIds: ["sudoku"],
  rules: ["空いているマスに数字を入れます。", "どのタテ列・ヨコ列・太線で囲まれたブロックにも、同じ数字は 1 つずつしか入りません。"],
  inputHelp: [
    "「パネル」では、マスをタップ（クリック）すると、そのそばに数字のパネルが開きます。数字を選ぶと入り、パネルは閉じます。",
    "「順繰り」では、マスをタップ（クリック）するたびに 1→2→…→9→空白 の順に数字が変わります。右クリックでは逆順です。",
    "マスを選んで、キーボードの数字でも入力できます。矢印キーで移動、Delete / Backspace で消去します。",
    "盤面の下かパネルの「メモ」をオンにすると、入る数字の候補を小さく書き込めます。パネルは開いたままになり、数字を押すたびに付け外しします。外を押すと閉じます。Shift を押しながら数字を押しても書き込めます。",
    "数字を入れると、同じタテ列・ヨコ列・ブロックのメモからその数字が消えます。",
  ],

  decode(url) {
    const size = Math.max(url.cols, url.rows);
    const grid = new Grid(size, size);
    return createSudokuProblem(grid, decodeNumber16(url.body, grid.cellCount));
  },
  createState(problem) {
    return { cells: problem.clues.map((v) => (v > 0 ? v : EMPTY)), edges: [], notes: problem.clues.map(() => 0) };
  },
  isEditable(problem, layer, index) {
    return layer !== "edges" && !(problem.clues[index] > 0);
  },
  impliedChanges,
  describeValue(_layer, value) {
    return value === EMPTY ? "空欄" : String(value);
  },

  techniques: sudokuTechniques,
  findContradiction,
  check,
  assumptionCandidates,
  describeAssumption,
  solveAnswer: solveSudoku,
  completeSolution(_problem, state) {
    return cloneState(state);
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
    svg.group("notes", () => {
      const columns = Math.ceil(Math.sqrt(size));
      const rows = Math.ceil(size / columns);
      for (let cell = 0; cell < grid.cellCount; cell++) {
        if (state.cells[cell] !== EMPTY || !state.notes[cell]) continue;
        const { r, c } = grid.cellPosition(cell);
        const noteClass = answerClass(`note size-${columns}`, view, "notes", cell);
        for (let digit = 1; digit <= size; digit++) {
          if (!(state.notes[cell] & (1 << digit))) continue;
          const i = digit - 1;
          svg.text(c + ((i % columns) + 0.5) / columns, r + (Math.floor(i / columns) + 0.5) / rows, String(digit), { class: noteClass });
        }
      }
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
