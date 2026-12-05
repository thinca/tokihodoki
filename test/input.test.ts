import { describe, expect, it } from "vitest";
import { nextMarkValue } from "../src/puzzles/common.ts";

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
