import type { BoardState, Technique } from "../../core/types.ts";
import { cellHighlights } from "../common.ts";
import { EMPTY, candidates, houseLabel, type HouseKind, type SudokuProblem } from "./model.ts";

type SudokuTechnique = Technique<SudokuProblem>;

/** Placed cells with `digit` that see some of the given cells. */
function blockers(problem: SudokuProblem, state: BoardState, cells: number[], digit: number): number[] {
  const result = new Set<number>();
  for (const cell of cells) {
    for (const p of problem.peers[cell]) if (state.cells[p] === digit) result.add(p);
  }
  return [...result];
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
            reasons: [...cellHighlights(house.cells, "focus"), ...cellHighlights(blockers(problem, state, others, digit), "reason")],
            changes: [{ layer: "cells", index: places[0], value: digit }],
            message: `この${houseLabel(house)}で ${digit} を置けるのはこのマスだけ`,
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
      const seen = problem.peers[cell].filter((p) => state.cells[p] !== EMPTY);
      yield {
        techniqueId: this.id,
        reasons: cellHighlights(seen, "reason"),
        changes: [{ layer: "cells", index: cell, value: cands[0] }],
        message: `このマスの行・列・ブロックには ${cands[0]} 以外の数字がすべてあります`,
      };
    }
  },
};

export const sudokuTechniques: SudokuTechnique[] = [hiddenSingleBox, hiddenSingleLine, nakedSingle];
