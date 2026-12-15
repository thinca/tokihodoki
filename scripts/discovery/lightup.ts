import type { ConstraintModel, LocalConstraint } from "./engine.ts";
import type { LightUpProblem } from "../../src/puzzles/lightup/model.ts";

/**
 * 美術館 for the analysis: an element per white cell, without (0) or with (1) a light; a
 * constraint per numbered cell on the lights around it, per run of white cells along a row or a
 * column, which takes one light at most, and per white cell, which a light on it or seen from it
 * lights. Nothing reaches across the board, so there is no global rule.
 */
export function lightUpModel(problem: LightUpProblem): ConstraintModel & { cells: number[]; elementOf: Map<number, number> } {
  const { grid, clues, sight } = problem;
  const cells = clues.flatMap((clue, cell) => (clue === -1 ? [cell] : []));
  const elementOf = new Map(cells.map((cell, e) => [cell, e]));
  const at = (cell: number) => {
    const { r, c } = grid.cellPosition(cell);
    return `(${r},${c})`;
  };
  const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
  const constraints: LocalConstraint[] = [];
  clues.forEach((clue, cell) => {
    if (clue < 0) return;
    const scope = grid.cellNeighbors[cell].filter((n) => clues[n] === -1).map((n) => elementOf.get(n)!);
    constraints.push({
      kind: "number",
      scope,
      name: `number ${at(cell)}=${clue}`,
      label: `number ${clue}/${scope.length}`,
      holds: (values) => sum(values) === clue,
      possible: (values) => {
        const lights = values.filter((v) => v === 1).length;
        return lights <= clue && lights + values.filter((v) => v === -1).length >= clue;
      },
    });
  });
  for (const horizontal of [true, false]) {
    for (let line = 0; line < (horizontal ? grid.rows : grid.cols); line++) {
      let run: number[] = [];
      const close = () => {
        if (run.length > 1) {
          const scope = run;
          constraints.push({ kind: "line", scope, name: `line ${at(cells[scope[0]])}-${at(cells[scope.at(-1)!])}`, label: `line of ${scope.length}`, holds: (values) => sum(values) <= 1, possible: (values) => values.filter((v) => v === 1).length <= 1 });
        }
        run = [];
      };
      for (let k = 0; k < (horizontal ? grid.cols : grid.rows); k++) {
        const cell = horizontal ? grid.cell(line, k) : grid.cell(k, line);
        if (clues[cell] === -1) run.push(elementOf.get(cell)!);
        else close();
      }
      close();
    }
  }
  for (const cell of cells) {
    const scope = [cell, ...sight[cell]].map((c) => elementOf.get(c)!);
    constraints.push({ kind: "lit", scope, name: `lit ${at(cell)}`, label: `lit by ${scope.length}`, holds: (values) => values.some((v) => v === 1), possible: (values) => values.some((v) => v !== 0) });
  }
  return {
    elementCount: cells.length,
    values: [0, 1],
    constraints,
    globals: [],
    elementName: (e) => at(cells[e]),
    cells,
    elementOf,
  };
}
