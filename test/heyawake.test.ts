import { describe, expect, it } from "vitest";
import { Grid } from "../src/core/grid.ts";
import { decodeHeyawake, encodeHeyawake } from "../src/puzzles/heyawake/model.ts";

describe("heyawake decoding", () => {
  const body = "lll155007rs12222j";
  const problem = decodeHeyawake(new Grid(6, 6), body);

  it("splits rooms like pzprjs", () => {
    // Room ids taken from the pzprjs test data of the same puzzle.
    const expected = [
      [0, 1, 1, 2, 2, 3],
      [0, 1, 1, 2, 2, 3],
      [0, 1, 1, 2, 2, 3],
      [4, 4, 4, 4, 4, 3],
      [5, 5, 5, 6, 6, 3],
      [5, 5, 5, 6, 6, 7],
    ].flat();
    expect(problem.roomOf).toEqual(expected);
    expect(problem.rooms.map((r) => r.clue)).toEqual([2, 2, 2, 2, -1, -1, -1, -1]);
  });

  it("round-trips", () => {
    expect(encodeHeyawake(problem)).toBe(body);
  });
});
