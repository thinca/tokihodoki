import { describe, expect, it } from "vitest";
import { puzzles } from "../src/puzzles/registry.ts";

describe.each(puzzles)("$name", (def) => {
  const withExamples = def.techniques.filter((t) => t.example);
  it.each(withExamples.map((t) => [t.name, t] as const))("%s has an example that shows it", (_, technique) => {
    const { problem, state } = technique.example!();
    expect([...technique.find(problem, state)].length).toBeGreaterThan(0);
  });

  it.each(withExamples.map((t) => [t.name, t] as const))("%s leads the player to the place before naming itself", (_, technique) => {
    const { problem, state } = technique.example!();
    for (const deduction of technique.find(problem, state)) {
      expect(deduction.pointers?.length).toBeGreaterThan(0);
      expect(deduction.pointers!.at(-1)!.highlights.length).toBeGreaterThan(0);
    }
  });

  it.each(withExamples.map((t) => [t.name, t] as const))("%s names its labels on the board", (_, technique) => {
    const { problem, state } = technique.example!();
    for (const deduction of technique.find(problem, state)) {
      for (const label of new Set(deduction.reasons.flatMap((h) => (h.label ? [h.label] : [])))) {
        expect(deduction.guide).toContain(label);
        expect(deduction.message).toContain(label);
      }
    }
  });

  it("has an example for every pattern", () => {
    expect(def.techniques.filter((t) => t.kind === "pattern" && !t.example).map((t) => t.id)).toEqual([]);
  });
});
