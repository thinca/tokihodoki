import type { ConstraintModel, GlobalRule, LinearConstraint, LocalConstraint } from "./engine.ts";
import { roomLabelOn } from "./rooms.ts";
import type { HeyawakeProblem } from "../../src/puzzles/heyawake/model.ts";

const WHITE = 0;
const BLACK = 1;
const BLACK_BIT = 1 << BLACK;

/**
 * Aqre for the analysis, from a board laid out as in へやわけ: an element per cell, white or black;
 * a constraint per room with a number (its black cells) and per four cells in a row or a column
 * (not all of one color); the connectivity of the black cells as the global rule.
 */
export function aqreModel(problem: HeyawakeProblem): ConstraintModel {
  const { grid, rooms } = problem;
  const at = (cell: number) => {
    const { r, c } = grid.cellPosition(cell);
    return `(${r},${c})`;
  };
  const constraints: LocalConstraint[] = [];
  const linear: LinearConstraint[] = [];
  const roomConstraint = (cells: number[], top: number, clue: number): LocalConstraint => {
    const rows = new Set(cells.map((c) => grid.cellPosition(c).r)).size;
    const cols = new Set(cells.map((c) => grid.cellPosition(c).c)).size;
    const shape = rows * cols === cells.length ? `${Math.min(rows, cols)}x${Math.max(rows, cols)}` : `${cells.length} cells`;
    return {
      kind: "room",
      scope: cells,
      name: `room ${at(top)}=${clue}`,
      label: `room ${clue} in ${shape}`,
      labelOn: (masks, target) => roomLabelOn(grid, cells, clue, masks, target),
      holds: (values) => values.reduce((a, b) => a + b, 0) === clue,
      possible: (values) => {
        let blacks = 0;
        let open = 0;
        for (const v of values) {
          if (v === BLACK) blacks++;
          else if (v < 0) open++;
        }
        return blacks <= clue && blacks + open >= clue;
      },
    };
  };
  const numbered = rooms.filter((room) => room.clue >= 0);
  for (const { clue, cells, top } of numbered) {
    const constraint = roomConstraint(cells, top, clue);
    linear.push({ kind: "room", terms: cells.map((element) => ({ element, weights: [0, 1] })), least: clue, most: clue, name: constraint.name, label: constraint.label });
    constraints.push(constraint);
  }
  for (let r = 0; r < grid.rows; r++) {
    for (let c = 0; c < grid.cols; c++) {
      for (const [dr, dc] of [[0, 1], [1, 0]]) {
        const scope = [0, 1, 2, 3].map((k) => grid.cell(r + dr * k, c + dc * k));
        if (scope.some((x) => x < 0)) continue;
        constraints.push({
          kind: "four",
          scope,
          name: `four ${at(scope[0])}-${at(scope[3])}`,
          label: "four",
          holds: (values) => values.some((v) => v !== values[0]),
        });
      }
    }
  }
  return {
    elementCount: grid.cellCount,
    values: [WHITE, BLACK],
    constraints,
    globals: [blacksConnected(problem)],
    linear,
    withNumber: (c, n) => (c < numbered.length ? roomConstraint(numbered[c].cells, numbered[c].top, n) : null),
    numbersOf: (c) => (c < numbered.length ? Array.from({ length: numbered[c].cells.length + 1 }, (_, n) => n) : null),
    elementName: at,
    notations: {
      "black only": (mask) => (mask === BLACK_BIT ? mask : 3),
      "black and white": (mask) => mask,
    },
  };
}

/** The black cells are connected: broken when the cells that may be black cannot join the black ones. */
function blacksConnected({ grid }: HeyawakeProblem): GlobalRule {
  const seen = new Uint8Array(grid.cellCount);
  const stack: number[] = [];
  return {
    kind: "connectivity",
    broken(masks) {
      const start = masks.findIndex((m) => m === BLACK_BIT);
      if (start < 0) return false;
      seen.fill(0);
      seen[start] = 1;
      stack.push(start);
      while (stack.length > 0) {
        const cell = stack.pop()!;
        for (const n of grid.cellNeighbors[cell]) {
          if (seen[n] || !(masks[n] & BLACK_BIT)) continue;
          seen[n] = 1;
          stack.push(n);
        }
      }
      for (let c = 0; c < grid.cellCount; c++) if (masks[c] === BLACK_BIT && !seen[c]) return true;
      return false;
    },
  };
}
