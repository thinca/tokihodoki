import type { ConstraintModel, LocalConstraint } from "./engine.ts";
import type { LoopRule } from "./small-reasons.ts";
import type { SlitherProblem } from "../../src/puzzles/slither/model.ts";

/**
 * スリザーリンク for the analysis: an element per edge, without (0) or with (1) a line; a
 * constraint per clue on its four edges and per point, which none or two lines meet, and over the
 * whole board that the lines form one loop.
 */
export function slitherModel(problem: SlitherProblem): ConstraintModel & { loop: LoopRule } {
  const { grid, clues } = problem;
  const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
  const at = ({ r, c }: { r: number; c: number }) => `(${r},${c})`;
  const constraints: LocalConstraint[] = [];
  clues.forEach((clue, cell) => {
    if (clue < 0) return;
    constraints.push({
      kind: "clue",
      scope: [...grid.cellEdges[cell]],
      name: `clue ${at(grid.cellPosition(cell))}=${clue}`,
      label: `clue ${clue}`,
      holds: (values) => sum(values) === clue,
    });
  });
  grid.vertexEdges.forEach((scope, v) => {
    constraints.push({
      kind: "point",
      scope: [...scope],
      name: `point (${Math.floor(v / (grid.cols + 1))},${v % (grid.cols + 1)})`,
      label: `point of ${scope.length}`,
      holds: (values) => [0, 2].includes(sum(values)),
    });
  });
  const ends = grid.edgeVertices;
  return {
    elementCount: grid.edgeCount,
    values: [0, 1],
    constraints,
    globals: [{ kind: "loop", broken: (masks) => closedApart(ends, masks) }],
    loop: { ends },
    elementName: (e) => {
      const { r, c, horizontal } = grid.edgePosition(e);
      return `${horizontal ? "-" : "|"}(${r},${c})`;
    },
  };
}

/** Whether the lines surely drawn close a loop with a line left out of it. */
function closedApart(ends: LoopRule["ends"], masks: Uint8Array): boolean {
  const lines = [...masks.keys()].filter((e) => masks[e] === 2);
  const loop = loopAmong(ends, lines);
  return loop !== null && loop.length < lines.length;
}

/** The edges of a loop that the lines close, or null when they close none. */
export function loopAmong(ends: LoopRule["ends"], lines: readonly number[]): number[] | null {
  const around = new Map<number, { edge: number; to: number }[]>();
  const wayTo = (from: number, to: number): number[] | null => {
    const back = new Map<number, { edge: number; to: number } | null>([[from, null]]);
    const queue = [from];
    for (const at of queue) {
      if (at === to) break;
      for (const { edge, to: next } of around.get(at) ?? []) {
        if (back.has(next)) continue;
        back.set(next, { edge, to: at });
        queue.push(next);
      }
    }
    if (!back.has(to)) return null;
    const way: number[] = [];
    for (let step = back.get(to); step; step = back.get(step.to)) way.push(step.edge);
    return way;
  };
  for (const edge of lines) {
    const [a, b] = ends[edge];
    const way = wayTo(a, b);
    if (way) return [...way, edge];
    around.set(a, [...(around.get(a) ?? []), { edge, to: b }]);
    around.set(b, [...(around.get(b) ?? []), { edge, to: a }]);
  }
  return null;
}
