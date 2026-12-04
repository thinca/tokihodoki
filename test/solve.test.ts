import { describe, expect, it } from "vitest";
import { findHint, solve } from "../src/core/engine.ts";
import { parsePzprUrl } from "../src/core/pzpr-url.ts";
import { findPuzzleByPzprId } from "../src/puzzles/registry.ts";
import { samples } from "../src/samples.ts";

function load(url: string) {
  const parsed = parsePzprUrl(url)!;
  const def = findPuzzleByPzprId(parsed.pid)!;
  const problem = def.decode(parsed);
  return { def, problem, state: def.createState(problem) };
}

describe.each(samples)("$name", ({ url }) => {
  it("is solved by sound deductions", () => {
    const { def, problem, state } = load(url);
    const result = solve(def, problem, state);
    expect(result.status).toBe("solved");
    expect(def.check(problem, result.state).solved).toBe(true);
  });

  it("can be completed by following hints", () => {
    const { def, problem, state } = load(url);
    for (let i = 0; i < 2000; i++) {
      const hint = findHint(def, problem, state);
      if (hint.type === "solved") return;
      const changes =
        hint.type === "deduction" ? hint.deduction.changes : hint.type === "hypothesis" ? hint.hypothesis.conclusion : null;
      expect(changes, `unexpected hint: ${hint.type}`).not.toBeNull();
      for (const ch of changes!) state[ch.layer][ch.index] = ch.value;
    }
    throw new Error("too many hints");
  });
});
