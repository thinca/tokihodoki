import { describe, expect, it } from "vitest";
import { numberlink } from "../src/puzzles/numberlink/index.ts";
import { brokenRule } from "../src/puzzles/numberlink/rules.ts";
import { solveNumberlink } from "../src/puzzles/numberlink/solver.ts";
import { numberlinkExample, numberlinkTechniques } from "../src/puzzles/numberlink/techniques.ts";

type Pair = [[number, number], [number, number]];
const row = (s: string) => s.split(" ");

/** What the technique decides, as "r,c-r,c line|cross" per link. */
function deduce(id: string, rows: string[][], lines: Pair[] = []): string[] {
  const { problem, state } = numberlinkExample(rows, [], lines);
  const { grid } = problem;
  const technique = numberlinkTechniques.find((t) => t.id === id)!;
  return [...technique.find(problem, state)]
    .flatMap((d) => d.changes)
    .map((ch) => {
      const [a, b] = grid.edgeCells[ch.index].map((c) => grid.cellPosition(c));
      return `${a.r},${a.c}-${b.r},${b.c} ${ch.value === 1 ? "line" : "cross"}`;
    })
    .sort();
}

describe("numberlink rules", () => {
  it("takes the numbers joined in pairs as solved", () => {
    const { problem, state } = numberlinkExample([row("1 . 1"), row(". . ."), row("2 . 2")], [], [
      [[0, 0], [0, 1]],
      [[0, 1], [0, 2]],
      [[2, 0], [2, 1]],
      [[2, 1], [2, 2]],
    ]);
    expect(numberlink.check(problem, state)).toEqual({ solved: true, errors: [] });
  });

  it("finds two different numbers joined", () => {
    const { problem, state } = numberlinkExample([row("1 2 ."), row(". . ."), row("1 . 2")], [], [[[0, 0], [0, 1]]]);
    expect(brokenRule(problem, state)?.message).toBe("違う数字が線でつながっています。");
  });

  it("finds a number cut off from its pair", () => {
    const { problem, state } = numberlinkExample([row("1 2 ."), row("2 . ."), row(". . 1")], []);
    expect(brokenRule(problem, state)?.message).toBe("同じ数字まで線を延ばせません。");
  });
});

describe("numberlink solver", () => {
  it("solves a board and tells one without a solution", () => {
    const { problem } = numberlinkExample([row("1 . 1"), row("2 . 2")], []);
    const result = solveNumberlink(problem, numberlink.createState(problem), 10000);
    expect(result.status).toBe("solved");
    expect(numberlink.check(problem, result.state).solved).toBe(true);
    const crossed = numberlinkExample([row("1 2 ."), row("2 1 ."), row(". . .")], []);
    expect(solveNumberlink(crossed.problem, numberlink.createState(crossed.problem), 10000).status).toBe("contradiction");
  });
});

describe("numberlink techniques", () => {
  it("crosses the other links of a number with its line", () => {
    expect(deduce("numberlink.full-cell", [row(". 1 ."), row(". . ."), row(". 1 .")], [[[0, 1], [1, 1]]])).toEqual(["0,0-0,1 cross", "0,1-0,2 cross"]);
  });

  it("draws the line from a number with one way out", () => {
    expect(deduce("numberlink.one-way", [row("1 . ."), row(". . ."), row(". . 1")], [[[0, 1], [0, 2]], [[0, 1], [1, 1]]])).toContain("0,0-1,0 line");
  });

  it("crosses the links of a cell a line could not go in and out of", () => {
    expect(deduce("numberlink.unused", [row(". 1 ."), row(". . ."), row(". . 1")], [[[0, 1], [1, 1]]])).toEqual(["0,0-0,1 cross", "0,0-1,0 cross", "0,1-0,2 cross", "0,2-1,2 cross"]);
  });

  it("keeps the ends of lines from different numbers apart", () => {
    expect(deduce("numberlink.different-numbers", [row("1 2 ."), row(". . ."), row("1 . 2")])).toEqual(["0,0-0,1 cross"]);
  });

  it("does not close a line on itself", () => {
    expect(deduce("numberlink.no-loop", [row(". . 1"), row(". . ."), row("1 . .")], [[[0, 0], [0, 1]], [[0, 1], [1, 1]], [[1, 1], [1, 0]]])).toEqual(["0,0-1,0 cross"]);
  });
});
