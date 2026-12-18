import type { ConstraintModel, GlobalRule, LinearConstraint, LocalConstraint } from "./engine.ts";
import { MAY_EMPTY as EMPTY, MAY_SQUARE as SQUARE, type EvolminoProblem } from "../../src/puzzles/evolmino/model.ts";
import { brokenRule } from "../../src/puzzles/evolmino/rules.ts";

export { decodeEvolmino, type EvolminoProblem } from "../../src/puzzles/evolmino/model.ts";

/**
 * シンカミノ for the analysis: an element per cell, empty or a square; a constraint per arrow
 * (at least two squares on it, one per block it passes) and per two arrow cells side by side (not
 * both squares, as a block has only one square on an arrow); the blocks, each on an arrow once
 * and each one square more than the one before on its arrow in the same shape, as the global rule.
 */
export function evolminoModel(problem: EvolminoProblem): ConstraintModel {
  const { grid, shaded, given, arrows } = problem;
  const at = (cell: number) => {
    const { r, c } = grid.cellPosition(cell);
    return `(${r},${c})`;
  };
  const { arrowOf } = problem;
  const constraints: LocalConstraint[] = [];
  const linear: LinearConstraint[] = [];
  arrows.forEach((cells) => {
    const name = `arrow ${at(cells[0])}`;
    const label = `arrow of ${cells.length}`;
    constraints.push({
      kind: "arrow",
      scope: cells,
      name,
      label,
      holds: (values) => values.filter((v) => v === 1).length >= 2,
      possible: (values) => values.filter((v) => v !== 0).length >= 2,
    });
    linear.push({ kind: "arrow", terms: cells.map((element) => ({ element, weights: [0, 1] })), least: 2, most: cells.length, name, label });
  });
  for (let c = 0; c < grid.cellCount; c++) {
    if (arrowOf[c] < 0) continue;
    for (const n of grid.cellNeighbors[c]) {
      if (n < c || arrowOf[n] < 0) continue;
      constraints.push({
        kind: "touching",
        scope: [c, n],
        name: `touching ${at(c)}-${at(n)}`,
        label: arrowOf[n] === arrowOf[c] ? "touching on one arrow" : "touching arrows",
        holds: (values) => !(values[0] === 1 && values[1] === 1),
      });
    }
  }
  // The rules of the blocks are all global, so without these the cells off the arrows would only
  // be tried one at a time against them; a player tries a few cells side by side together.
  for (let c = 0; c < grid.cellCount; c++) {
    if (shaded[c]) continue;
    for (const n of grid.cellNeighbors[c]) {
      if (n < c || shaded[n]) continue;
      constraints.push({ kind: "near", scope: [c, n], name: `near ${at(c)}-${at(n)}`, label: "near", holds: () => true });
    }
  }
  return {
    elementCount: grid.cellCount,
    values: [0, 1],
    initial: Uint8Array.from({ length: grid.cellCount }, (_, c) => (shaded[c] ? EMPTY : given[c] ? SQUARE : EMPTY | SQUARE)),
    constraints,
    globals: [blocksEvolve(problem)],
    linear,
    elementName: at,
    notations: {
      "square only": (mask) => (mask === SQUARE ? mask : EMPTY | SQUARE),
      "square and dot": (mask) => mask,
    },
  };
}

/** The rules of the blocks, as the app checks a board against them while it is being solved. */
function blocksEvolve(problem: EvolminoProblem): GlobalRule {
  return { kind: "evolution", broken: (masks) => brokenRule(problem, masks) !== null };
}
