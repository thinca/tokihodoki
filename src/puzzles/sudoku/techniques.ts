import { Grid } from "../../core/grid.ts";
import type { BoardState, HintPointer, Technique } from "../../core/types.ts";
import { cellHighlights, labeled } from "../common.ts";
import { EMPTY, candidates, createSudokuProblem, houseKindLabel, houseLabel, type House, type HouseKind, type SudokuProblem } from "./model.ts";

type SudokuTechnique = Technique<SudokuProblem>;

/** Placed cells with `digit` that see some of the given cells. */
function blockers(problem: SudokuProblem, state: BoardState, cells: number[], digit: number): number[] {
  const result = new Set<number>();
  for (const cell of cells) {
    for (const p of problem.peers[cell]) if (state.cells[p] === digit) result.add(p);
  }
  return [...result];
}

/** Solving sudoku starts from a digit, so the hint names it before showing where to look. */
function digitPointers(digit: number, lookFor: string, house: House, lookAt: string): HintPointer[] {
  return [
    { message: `${digit} に注目してみましょう。${lookFor}` },
    { message: `枠で囲んだ${houseLabel(house)}で、${lookAt}`, highlights: cellHighlights(house.cells, "focus") },
  ].map((p) => ({ highlights: [], ...p }));
}

function hiddenSingle(id: string, name: string, kinds: HouseKind[], difficulty: number, description: string, lookFor: string): SudokuTechnique {
  return {
    id,
    name,
    kind: "rule",
    lookFor,
    description,
    difficulty,
    *find(problem, state) {
      for (const house of problem.houses) {
        if (!kinds.includes(house.kind)) continue;
        const placed = new Set(house.cells.map((c) => state.cells[c]));
        const empties = house.cells.filter((c) => state.cells[c] === EMPTY);
        for (let digit = 1; digit <= problem.size; digit++) {
          if (placed.has(digit)) continue;
          const places = empties.filter((c) => candidates(problem, state, c).includes(digit));
          if (places.length !== 1) continue;
          const others = empties.filter((c) => c !== places[0]);
          yield {
            techniqueId: this.id,
            reasons: [
              ...labeled("A", cellHighlights(house.cells, "reason")),
              ...labeled("B", cellHighlights(blockers(problem, state, others, digit), "reason")),
            ],
            changes: [{ layer: "cells", index: places[0], value: digit }],
            message: `A の${houseLabel(house)}のほかのマスは、B の ${digit} と同じ行・列・ブロックにあるので、${digit} を置けるのは ? だけ`,
            pointers: digitPointers(
              digit,
              `${digit} がまだ入っていない${kinds.map(houseKindLabel).join("や")}で、${digit} を置ける場所を探します。`,
              house,
              `${digit} を置ける場所を探してみましょう。`,
            ),
          };
        }
      }
    },
  };
}

const hiddenSingleBox = hiddenSingle(
  "sudoku.hidden-single-box",
  "ブロック内の唯一の場所",
  ["box"],
  1,
  "ある数字に注目して、ブロックの中でその数字を置ける場所を探します。ほかの行・列の同じ数字に邪魔されて 1 マスしか残らなければ、そこに決まります。",
  "盤面に多く出ている数字に注目して、その数字がまだ入っていないブロックを探してみましょう。",
);

const hiddenSingleLine = hiddenSingle(
  "sudoku.hidden-single-line",
  "行・列内の唯一の場所",
  ["row", "column"],
  2,
  "ある数字に注目して、行（または列）の中でその数字を置ける場所が 1 マスしかなければ、そこに決まります。",
  "盤面に多く出ている数字に注目して、その数字がまだ入っていない行や列を探してみましょう。",
);

const nakedSingle: SudokuTechnique = {
  id: "sudoku.naked-single",
  name: "マスに入る数字が 1 つ",
  kind: "rule",
  lookFor: "同じ行・列・ブロックに数字がたくさん入っているマスを探してみましょう。",
  description: "あるマスに注目して、同じ行・列・ブロックにある数字を除いていき、入れられる数字が 1 つしか残らなければそれに決まります。",
  difficulty: 3,
  *find(problem, state) {
    for (let cell = 0; cell < problem.grid.cellCount; cell++) {
      const cands = candidates(problem, state, cell);
      if (state.cells[cell] !== EMPTY || cands.length !== 1) continue;
      yield {
        techniqueId: this.id,
        reasons: labeled("A", cellHighlights(oneOfEachDigit(problem, state, cell), "reason")),
        changes: [{ layer: "cells", index: cell, value: cands[0] }],
        message: `? の行・列・ブロックには A の数字があり、${cands[0]} 以外の数字がすべてそろっています`,
        pointers: [
          { message: this.lookFor, highlights: [] },
          { message: "枠で囲んだマスに入る数字を、同じ行・列・ブロックの数字から考えてみましょう。", highlights: cellHighlights([cell], "focus") },
        ],
      };
    }
  },
};

/** One placed cell for each digit seen from the cell, enough to rule out all but one digit. */
function oneOfEachDigit(problem: SudokuProblem, state: BoardState, cell: number): number[] {
  const byDigit = new Map<number, number>();
  for (const p of problem.peers[cell]) {
    const digit = state.cells[p];
    if (digit !== EMPTY && !byDigit.has(digit)) byDigit.set(digit, p);
  }
  return [...byDigit.values()];
}

/**
 * When the candidates of a digit in one house all lie where it overlaps another house, the
 * digit is removed from the rest of the other house. Yields a placement this makes possible.
 */
const lockedCandidates: SudokuTechnique = {
  id: "sudoku.locked-candidates",
  name: "重なりに閉じ込められた数字",
  kind: "pattern",
  lookFor: "ある数字が、ブロックの中で 1 つの行（または列）にしか置けなくなっているところを探してみましょう。",
  description:
    "ブロックの中で、ある数字を置ける場所が 1 つの行（または列）に並んでいれば、その数字はその行のどこかに必ず入ります。" +
    "そのため、その行のブロック外のマスにはその数字は入りません。行（または列）からブロックへの向きでも同じことが言えます。" +
    "こうして候補を減らすと、唯一の場所やマスに入る数字が 1 つの形が見つかります。",
  example: () => {
    const grid = new Grid(4, 4);
    const clues = new Array<number>(16).fill(-1);
    clues[grid.cell(1, 0)] = 2;
    clues[grid.cell(1, 1)] = 3;
    clues[grid.cell(3, 2)] = 1;
    return { problem: createSudokuProblem(grid, clues), state: { cells: clues.map((c) => (c === -1 ? EMPTY : c)), edges: [], notes: [] } };
  },
  difficulty: 4,
  *find(problem, state) {
    const { houses, size } = problem;
    const cands = Array.from({ length: problem.grid.cellCount }, (_, c) => candidates(problem, state, c));
    for (const source of houses) {
      for (const target of houses) {
        if (source === target || (source.kind === "box") === (target.kind === "box")) continue;
        const overlap = source.cells.filter((c) => target.cells.includes(c));
        if (overlap.length === 0) continue;
        for (let digit = 1; digit <= size; digit++) {
          const places = source.cells.filter((c) => cands[c].includes(digit));
          if (places.length < 2 || !places.every((c) => overlap.includes(c))) continue;
          const removed = target.cells.filter((c) => !overlap.includes(c) && cands[c].includes(digit));
          if (removed.length === 0) continue;
          const placement = placementAfterRemoval(problem, state, cands, digit, removed);
          if (!placement) continue;
          yield {
            techniqueId: this.id,
            reasons: [...labeled("A", cellHighlights(places, "reason")), ...labeled("B", cellHighlights(removed, "reason"))],
            changes: [{ layer: "cells", index: placement.cell, value: placement.digit }],
            message:
              `${houseLabel(source)}の ${digit} は A にしか置けません。A は${houseLabel(target)}にも含まれるので、` +
              `${houseLabel(target)}の B には ${digit} が入りません。${placement.message}`,
            pointers: digitPointers(
              digit,
              `${digit} を置ける場所が、ブロックと行（または列）の重なりだけに限られているところを探します。`,
              source,
              `${digit} を置ける場所がどこに限られるかを見てみましょう。`,
            ),
          };
        }
      }
    }
  },
};

function placementAfterRemoval(
  problem: SudokuProblem,
  state: BoardState,
  cands: number[][],
  digit: number,
  removed: number[],
): { cell: number; digit: number; message: string } | null {
  for (const cell of removed) {
    const rest = cands[cell].filter((d) => d !== digit);
    if (rest.length === 1) return { cell, digit: rest[0], message: `その結果、? に入る数字は ${rest[0]} だけ` };
  }
  for (const h of new Set(removed.flatMap((c) => problem.housesOf[c]))) {
    const house = problem.houses[h];
    if (house.cells.some((c) => state.cells[c] === digit)) continue;
    const places = house.cells.filter((c) => cands[c].includes(digit) && !removed.includes(c));
    if (places.length === 1) return { cell: places[0], digit, message: `その結果、? を含む${houseLabel(house)}で ${digit} を置けるのは ? だけ` };
  }
  return null;
}

export const sudokuTechniques: SudokuTechnique[] = [hiddenSingleBox, hiddenSingleLine, nakedSingle, lockedCandidates];
