import type { ConstraintModel, GlobalRule, LinearConstraint, LocalConstraint } from "./engine.ts";
import { roomLabelOn } from "./rooms.ts";
import type { HeyawakeProblem } from "../../src/puzzles/heyawake/model.ts";

const WHITE = 0;
const BLACK = 1;
const WHITE_BIT = 1 << WHITE;

/**
 * へやわけ for the analysis: an element per cell, white or black; a constraint per room with a
 * number, per two cells side by side, and per shortest run of cells through three rooms, which
 * needs a black cell; the connectivity of the white cells as the global rule.
 */
export function heyawakeModel(problem: HeyawakeProblem): ConstraintModel {
  const { grid, rooms, borderEdges } = problem;
  const at = (cell: number) => {
    const { r, c } = grid.cellPosition(cell);
    return `(${r},${c})`;
  };
  const constraints: LocalConstraint[] = [];
  const linear: LinearConstraint[] = [];
  const roomConstraint = (cells: number[], top: number, clue: number): LocalConstraint => {
    const rows = new Set(cells.map((c) => grid.cellPosition(c).r)).size;
    const cols = new Set(cells.map((c) => grid.cellPosition(c).c)).size;
    // Black cells apart within the room belong to placing them there, as a player places them.
    const inside: [number, number][] = [];
    cells.forEach((cell, i) => grid.cellNeighbors[cell].forEach((n) => {
      const j = cells.indexOf(n);
      if (j > i) inside.push([i, j]);
    }));
    const shape = rows * cols === cells.length ? `${Math.min(rows, cols)}x${Math.max(rows, cols)}` : `${cells.length} cells`;
    return {
      kind: "room",
      scope: cells,
      name: `room ${at(top)}=${clue}`,
      label: `room ${clue} in ${shape}`,
      labelOn: (masks, target) => roomLabelOn(grid, cells, clue, masks, target),
      holds: (values) => values.reduce((a, b) => a + b, 0) === clue && inside.every(([i, j]) => values[i] + values[j] < 2),
      possible: (values) => {
        let blacks = 0;
        let open = 0;
        for (const v of values) {
          if (v === BLACK) blacks++;
          else if (v < 0) open++;
        }
        return blacks <= clue && blacks + open >= clue && inside.every(([i, j]) => values[i] + values[j] < 2 || values[i] < 0 || values[j] < 0);
      },
    };
  };
  const numbered = rooms.filter((room) => room.clue >= 0);
  for (const { clue, cells, top } of numbered) {
    const constraint = roomConstraint(cells, top, clue);
    linear.push({ kind: "room", terms: cells.map((element) => ({ element, weights: [0, 1] })), least: clue, most: clue, name: constraint.name, label: constraint.label });
    constraints.push(constraint);
  }
  for (let cell = 0; cell < grid.cellCount; cell++) {
    for (const n of grid.cellNeighbors[cell]) {
      if (n < cell) continue;
      constraints.push({ kind: "apart", scope: [cell, n], name: `apart ${at(cell)} ${at(n)}`, label: "apart", holds: ([a, b]) => a + b < 2 });
    }
  }
  const lines: number[][] = [];
  for (let r = 0; r < grid.rows; r++) lines.push(Array.from({ length: grid.cols }, (_, c) => grid.cell(r, c)));
  for (let c = 0; c < grid.cols; c++) lines.push(Array.from({ length: grid.rows }, (_, r) => grid.cell(r, c)));
  for (const line of lines) {
    const borders: number[] = [];
    for (let i = 0; i + 1 < line.length; i++) if (borderEdges.has(grid.edgeBetween(line[i], line[i + 1]))) borders.push(i);
    for (let k = 0; k + 1 < borders.length; k++) {
      const scope = line.slice(borders[k], borders[k + 1] + 2);
      constraints.push({
        kind: "span",
        scope,
        name: `span ${at(scope[0])}-${at(scope[scope.length - 1])}`,
        label: `span of ${scope.length}`,
        holds: (values) => values.some((v) => v === BLACK),
        possible: (values) => values.some((v) => v !== WHITE),
      });
    }
  }
  return {
    elementCount: grid.cellCount,
    values: [WHITE, BLACK],
    constraints,
    globals: [whitesConnected(problem)],
    linear,
    withNumber: (c, n) => (c < numbered.length ? roomConstraint(numbered[c].cells, numbered[c].top, n) : null),
    numbersOf: (c) => (c < numbered.length ? Array.from({ length: Math.ceil(numbered[c].cells.length / 2) + 1 }, (_, n) => n) : null),
    elementName: at,
    notations: {
      "black only": (mask) => (mask === 1 << BLACK ? mask : 3),
      "black and white": (mask) => (mask === 3 ? 3 : mask),
    },
  };
}

/** The white cells are connected: broken when the cells that may be white cannot join the white ones. */
function whitesConnected({ grid }: HeyawakeProblem): GlobalRule {
  const seen = new Uint8Array(grid.cellCount);
  const stack: number[] = [];
  return {
    kind: "connectivity",
    broken(masks) {
      const start = masks.findIndex((m) => m === WHITE_BIT);
      if (start < 0) return false;
      seen.fill(0);
      seen[start] = 1;
      stack.push(start);
      while (stack.length > 0) {
        const cell = stack.pop()!;
        for (const n of grid.cellNeighbors[cell]) {
          if (seen[n] || !(masks[n] & WHITE_BIT)) continue;
          seen[n] = 1;
          stack.push(n);
        }
      }
      for (let c = 0; c < grid.cellCount; c++) if (masks[c] === WHITE_BIT && !seen[c]) return true;
      return false;
    },
  };
}
