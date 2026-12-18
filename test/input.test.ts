import { describe, expect, it } from "vitest";
import { Grid } from "../src/core/grid.ts";
import type { Change, InputAction } from "../src/core/types.ts";
import { createEdgeInput, nextMarkValue } from "../src/puzzles/common.ts";

const A = 1;
const B = 2;

describe("nextMarkValue", () => {
  it("toggles a single mark", () => {
    expect([0, A, B].map((v) => nextMarkValue("primary", v, A, B))).toEqual([A, 0, A]);
    expect([0, A, B].map((v) => nextMarkValue("secondary", v, A, B))).toEqual([B, B, 0]);
  });

  it("cycles through none, primary and secondary", () => {
    expect([0, A, B].map((v) => nextMarkValue("cycle", v, A, B))).toEqual([A, B, 0]);
    expect([0, A, B].map((v) => nextMarkValue("cycleBack", v, A, B))).toEqual([B, 0, A]);
  });
});

describe("createEdgeInput across cells", () => {
  const grid = new Grid(3, 2);
  const problem = { grid };
  const drag = (points: [number, number][], action: InputAction, edges = new Array(grid.edgeCount).fill(0)) => {
    const input = createEdgeInput<typeof problem>({ primary: "線", secondary: "×" }, { acrossCells: true });
    const state = { cells: [], edges, notes: [] };
    const ctx = {
      problem,
      state,
      cursor: null,
      notes: false,
      setCursor() {},
      apply(changes: Change[]) {
        for (const ch of changes) state.edges[ch.index] = ch.value;
      },
    };
    input.pointerDown(ctx, { x: points[0][0], y: points[0][1], action });
    for (const [x, y] of points.slice(1)) input.pointerMove!(ctx, { x, y, action });
    input.pointerUp!(ctx);
    return state.edges.flatMap((v, e) => (v ? [`${grid.edgeCells[e].join("-")}:${v}`] : []));
  };

  it("draws lines across the sides of the cells a drag passes", () => {
    expect(drag([[0.5, 0.5], [1.5, 0.5], [1.5, 1.5]], "primary")).toEqual(["1-4:1", "0-1:1"]);
  });

  it("marks the sides it passes with a secondary drag", () => {
    expect(drag([[0.5, 0.5], [1.5, 0.5]], "secondary")).toEqual(["0-1:2"]);
  });
});
