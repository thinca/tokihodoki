import { expect, it } from "vitest";
import { Grid } from "../src/core/grid.ts";
import { loopAmong, slitherModel } from "../scripts/discovery/slither.ts";
import { smallReason, type ReasonOptions } from "../scripts/discovery/small-reasons.ts";

const options: ReasonOptions = { tries: 4, maxReach: 5, loop: false, random: () => 0.5 };

function board(clued: [cell: number, clue: number][]) {
  const grid = new Grid(4, 4);
  const clues = new Array<number>(grid.cellCount).fill(-1);
  for (const [cell, clue] of clued) clues[cell] = clue;
  return { grid, model: slitherModel({ grid, clues }), masks: new Uint8Array(grid.edgeCount).fill(3) };
}

it("finds that a line coming to a corner of a 3 leaves the other way out crossed, from the 3 and the point alone", () => {
  const { grid, model, masks } = board([[5, 3], [15, 2]]);
  const [enters, other] = [grid.hEdge(1, 0), grid.vEdge(0, 1)];
  masks[enters] = 2;
  const reason = smallReason(model, masks, other, 0, options)!;
  expect(reason.constraints.map((c) => model.constraints[c].name).sort()).toEqual(["clue (1,1)=3", "point (1,1)"]);
  expect(reason.facts).toEqual([enters]);
});

it("needs the loop rule where a line would close a loop apart from another line", () => {
  const { grid, model, masks } = board([]);
  const [top, bottom, left, right] = grid.cellEdges[grid.cell(1, 1)];
  for (const e of [top, bottom, left, grid.hEdge(4, 3)]) masks[e] = 2;
  expect(smallReason(model, masks, right, 0, options)).toBeNull();
  const reason = smallReason(model, masks, right, 0, { ...options, loop: true })!;
  expect(reason).toMatchObject({ constraints: [], loop: true });
  expect(reason.facts).toHaveLength(4);
});

it("finds the loop that lines close, leaving out the lines beside it", () => {
  const grid = new Grid(3, 3);
  const loop = [...grid.cellEdges[grid.cell(1, 1)]];
  expect(loopAmong(grid.edgeVertices, [grid.hEdge(0, 0), ...loop])!.sort()).toEqual(loop.sort());
  expect(loopAmong(grid.edgeVertices, loop.slice(1))).toBeNull();
});
