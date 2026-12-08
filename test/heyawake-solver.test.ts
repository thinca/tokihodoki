import { describe, expect, it } from "vitest";
import { parsePzprUrl } from "../src/core/pzpr-url.ts";
import { heyawake } from "../src/puzzles/heyawake/index.ts";
import { solveHeyawake } from "../src/puzzles/heyawake/solver.ts";

describe("heyawake solver", () => {
  it("tells a puzzle with another solution", () => {
    // Shading the bottom right cell, in a room without a number, solves it as well.
    const problem = heyawake.decode(parsePzprUrl("heyawake/6/6/ii8ccc0fps1g0g0g20g0")!);
    expect(solveHeyawake(problem, heyawake.createState(problem), 10000).status).toBe("multiple");
  });
});
