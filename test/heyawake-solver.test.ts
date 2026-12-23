import { describe, expect, it } from "vitest";
import { Grid } from "../src/core/grid.ts";
import { parsePzprUrl } from "../src/core/pzpr-url.ts";
import { heyawake } from "../src/puzzles/heyawake/index.ts";
import { BLACK, UNKNOWN, WHITE, createHeyawakeProblem } from "../src/puzzles/heyawake/model.ts";
import { solveHeyawake } from "../src/puzzles/heyawake/solver.ts";

describe("heyawake solver", () => {
  it("solves a puzzle larger than the samples", () => {
    const problem = heyawake.decode(parsePzprUrl("heyawake/10/10/amldat8qtlrau5sbojuc01vu0u00fuv0f0fs0i10g0l0k1j0g")!);
    const result = solveHeyawake(problem, heyawake.createState(problem), 10000);
    expect(result.status).toBe("solved");
    expect(heyawake.check(problem, result.state).solved).toBe(true);
  });

  it("tells a puzzle with another solution", () => {
    // Shading the bottom right cell, in a room without a number, solves it as well.
    const problem = heyawake.decode(parsePzprUrl("heyawake/6/6/ii8ccc0fps1g0g0g20g0")!);
    expect(solveHeyawake(problem, heyawake.createState(problem), 10000).status).toBe("multiple");
  });

  it("keeps white cells from running across two borders inside one room", () => {
    const grid = new Grid(4, 2);
    const problem = createHeyawakeProblem(grid, new Set([grid.vEdge(0, 1), grid.vEdge(0, 2)]), [1]);
    expect(problem.rooms).toHaveLength(1);
    const cells = new Array<number>(grid.cellCount).fill(WHITE);
    cells[grid.cell(0, 1)] = UNKNOWN;
    cells[grid.cell(0, 3)] = UNKNOWN;
    const result = solveHeyawake(problem, { cells, edges: [], notes: [] }, 10000);
    expect(result.status).toBe("solved");
    expect(result.state.cells[grid.cell(0, 1)]).toBe(BLACK);
  });
});
