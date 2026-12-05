import { describe, expect, it } from "vitest";
import { puzzles } from "../src/puzzles/registry.ts";

describe.each(puzzles)("$name", (def) => {
  const withExamples = def.techniques.filter((t) => t.example);
  it.each(withExamples.map((t) => [t.name, t] as const))("%s has an example that shows it", (_, technique) => {
    const { problem, state } = technique.example!();
    expect([...technique.find(problem, state)].length).toBeGreaterThan(0);
  });

  it("has an example for every pattern", () => {
    expect(def.techniques.filter((t) => t.kind === "pattern" && !t.example).map((t) => t.id)).toEqual([]);
  });
});
