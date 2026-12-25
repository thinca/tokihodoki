import { describe, expect, it } from "vitest";
import { withEvidentMarks } from "../src/core/evident-marks.ts";
import { masyu } from "../src/puzzles/masyu/index.ts";
import { BLACK, LINE, WHITE, decodeCircles, encodeCircles } from "../src/puzzles/masyu/model.ts";
import { solveMasyu } from "../src/puzzles/masyu/solver.ts";
import { masyuExample, masyuTechniques } from "../src/puzzles/masyu/techniques.ts";

type Pair = [[number, number], [number, number]];

/** What the technique decides, as "line" or "cross" per pair of cells the link joins. */
function deduce(id: string, rows: string[], lines: Pair[] = [], crosses: Pair[] = []): string[] {
  const { problem, state } = masyuExample(rows, lines, [], crosses);
  const technique = masyuTechniques.find((t) => t.id === id)!;
  const { grid } = problem;
  return [...technique.find(problem, state)]
    .flatMap((d) => d.changes)
    .map((ch) => {
      const [a, b] = grid.edgeCells[ch.index].map((c) => grid.cellPosition(c));
      return `${a.r},${a.c}-${b.r},${b.c} ${ch.value === LINE ? "line" : "cross"}`;
    })
    .sort();
}

/** The links of a loop around the rectangle of cells from (r1, c1) to (r2, c2). */
function loop(r1: number, c1: number, r2: number, c2: number): Pair[] {
  const pairs: Pair[] = [];
  for (let c = c1; c < c2; c++) pairs.push([[r1, c], [r1, c + 1]], [[r2, c], [r2, c + 1]]);
  for (let r = r1; r < r2; r++) pairs.push([[r, c1], [r + 1, c1]], [[r, c2], [r + 1, c2]]);
  return pairs;
}

describe("masyu decoding", () => {
  it("round-trips the pearls three cells to a character", () => {
    const pearls = [WHITE, 0, BLACK, 0, 0, WHITE, BLACK, BLACK, 0, WHITE];
    expect(decodeCircles(encodeCircles(pearls), pearls.length)).toEqual(pearls);
  });
});

describe("masyu rules", () => {
  it("takes a loop keeping the rules of its pearls as solved", () => {
    const { problem, state } = masyuExample(["*.*.", "o...", "*.*."], loop(0, 0, 2, 2), []);
    expect(masyu.check(problem, state)).toEqual({ solved: true, errors: [] });
  });

  it("tells a white pearl the line turns on", () => {
    const { problem, state } = masyuExample(["o..", "...", "..."], loop(0, 0, 2, 2), []);
    expect(masyu.check(problem, state).errors.map((e) => e.message)).toEqual(["白丸で線が曲がっています。"]);
  });

  it("finds a loop closed while a pearl is left outside it", () => {
    const { problem, state } = masyuExample(["...", "...", "..*"], loop(0, 0, 1, 1), []);
    expect(masyu.findContradiction(problem, state)?.message).toBe("輪っかが閉じていますが、ほかにも線や丸が残っています。");
  });

  it("finds a black pearl next to the border on two sides, where no leg goes two cells", () => {
    const { problem, state } = masyuExample(["...", ".*.", "..."], [], []);
    expect(masyu.findContradiction(problem, state)?.message).toBe("黒丸で曲がり、その先 2 マスまっすぐ進むことができません。");
  });
});

describe("masyu solver", () => {
  it("solves a board of four black pearls in the corners of a square", () => {
    const { problem } = masyuExample(["*.*", "...", "*.*"], [], []);
    const result = solveMasyu(problem, masyu.createState(problem), 10000);
    expect(result.status).toBe("solved");
    expect(masyu.check(problem, result.state).solved).toBe(true);
  });

  it("tells a board without a solution", () => {
    const { problem } = masyuExample(["...", ".*.", "..."], [], []);
    expect(solveMasyu(problem, masyu.createState(problem), 10000).status).toBe("contradiction");
  });
});

describe("masyu techniques", () => {
  it("crosses the other sides of a cell two lines pass", () => {
    expect(deduce("masyu.full-cell", ["...", "...", "..."], [[[1, 0], [1, 1]], [[1, 1], [1, 2]]])).toEqual(["0,1-1,1 cross", "1,1-2,1 cross"]);
  });

  it("draws the line on from an end with one way left", () => {
    expect(deduce("masyu.dead-end", ["...", "...", "..."], [[[0, 1], [0, 2]]])).toContain("0,2-1,2 line");
  });

  it("passes a white pearl on the border along it", () => {
    expect(deduce("masyu.white", [".o.", "...", "..."])).toEqual(["0,0-0,1 line", "0,1-0,2 line", "0,1-1,1 cross"]);
  });

  it("tells of a white pearl that one side of it takes no line, whether a cross is drawn there or not", () => {
    const { problem, state } = masyuExample([".....", ".....", "..o..", ".....", "....."], [[[1, 1], [1, 2]], [[1, 2], [1, 3]]], []);
    const [{ message }] = masyuTechniques.find((t) => t.id === "masyu.white")!.find(problem, withEvidentMarks(masyu, problem, state));
    expect(message).toBe("A の白丸は線がまっすぐ通り抜けます。上下の片側には線を引けないので、左右に通ります");
  });

  it("tells of a black pearl how its line goes on where one has come out, not that it could not go the other way", () => {
    const { problem, state } = masyuExample([".......", ".......", ".......", "...*...", ".......", ".......", "......."], [[[3, 3], [4, 3]]], []);
    const [{ message }] = masyuTechniques.find((t) => t.id === "masyu.black")!.find(problem, withEvidentMarks(masyu, problem, state));
    expect(message).toBe("A の黒丸では線が曲がり、出た線は 2 マスまっすぐ進みます");
  });

  it("turns the line after a white pearl it goes on straight before", () => {
    expect(deduce("masyu.white-turn", [".....", "..o..", ".....", "....."], [[[1, 0], [1, 1]], [[1, 1], [1, 2]], [[1, 2], [1, 3]]])).toEqual(["1,3-1,4 cross"]);
  });

  it("sends the legs of a black pearl away from the border", () => {
    expect(deduce("masyu.black", ["....", ".*..", "....", "...."])).toEqual(["1,1-1,2 line", "1,1-2,1 line", "1,2-1,3 line", "2,1-3,1 line", "0,1-1,1 cross", "1,0-1,1 cross"].sort());
  });

  it("does not close a loop while pearls are left", () => {
    expect(deduce("masyu.no-small-loop", ["...", "...", "..o"], [[[0, 0], [0, 1]], [[0, 1], [1, 1]], [[1, 1], [1, 0]]])).toEqual(["0,0-1,0 cross"]);
  });

  it("passes three white pearls in a row across it", () => {
    expect(deduce("masyu.three-whites", [".....", ".....", ".ooo.", ".....", "....."])).toEqual(
      [
        "1,1-2,1 line",
        "2,1-3,1 line",
        "1,2-2,2 line",
        "2,2-3,2 line",
        "1,3-2,3 line",
        "2,3-3,3 line",
        "2,0-2,1 cross",
        "2,1-2,2 cross",
        "2,2-2,3 cross",
        "2,3-2,4 cross",
      ].sort(),
    );
  });

  it("sends two black pearls side by side away from each other", () => {
    expect(deduce("masyu.two-blacks", ["......", "..**..", "......"])).toEqual(["1,0-1,1 line", "1,1-1,2 line", "1,3-1,4 line", "1,4-1,5 line", "1,2-1,3 cross"].sort());
  });
});

it("draws what the ways through a pearl that break no rule share, showing the ways that do", () => {
  const rows = [".....", "..o..", "..*..", ".o.o.", "....."];
  expect(deduce("masyu.pearl-ways", rows)).toEqual(expect.arrayContaining(["0,2-1,2 line", "1,2-2,2 line", "2,2-3,2 cross"]));
  const { problem, state } = masyuExample(rows, [], []);
  const deduction = [...masyuTechniques.find((t) => t.id === "masyu.pearl-ways")!.find(problem, state)].find((d) => d.message.includes("黒丸"))!;
  expect(deduction.message).toBe("A の黒丸を通る線の通り方は 4 通りですが、2 通りはルールに反します。残る 2 通りでは、どちらでも ? は同じになります");
  expect(deduction.cases).toHaveLength(2);
  for (const { changes, highlights } of deduction.cases!) {
    expect(changes.filter((ch) => ch.value === LINE)).toHaveLength(4);
    expect(highlights.every((h) => h.role === "error")).toBe(true);
  }
});
