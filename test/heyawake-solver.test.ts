import { describe, expect, it } from "vitest";
import { solve } from "../src/core/engine.ts";
import { parsePzprUrl } from "../src/core/pzpr-url.ts";
import { statesEqual } from "../src/core/types.ts";
import { heyawake } from "../src/puzzles/heyawake/index.ts";
import { solveHeyawake } from "../src/puzzles/heyawake/solver.ts";
import { samples } from "../src/samples.ts";

describe("heyawake solver", () => {
  it.each(samples.filter((s) => s.url.startsWith("heyawake/")).map((s) => s.url))("finds the solution the hints lead to: %s", (url) => {
    const problem = heyawake.decode(parsePzprUrl(url)!);
    const quick = solveHeyawake(problem, heyawake.createState(problem), 10000);
    const slow = solve(heyawake, problem, heyawake.createState(problem));
    expect(quick.status).toBe("solved");
    expect(statesEqual(heyawake.completeSolution(problem, quick.state), slow.state)).toBe(true);
  });

  it("tells a puzzle with another solution", () => {
    // Shading the bottom right cell, in a room without a number, solves it as well.
    const problem = heyawake.decode(parsePzprUrl("heyawake/6/6/ii8ccc0fps1g0g0g20g0")!);
    expect(solveHeyawake(problem, heyawake.createState(problem), 10000).status).toBe("multiple");
  });
});
