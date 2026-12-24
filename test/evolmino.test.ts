import { describe, expect, it } from "vitest";
import { assessAssumption, findHint, followAssessment, hintFromHypothesis } from "../src/core/engine.ts";
import { hintLevels, hintSteps, presentHint } from "../src/core/hint-presenter.ts";
import { Grid } from "../src/core/grid.ts";
import { evolmino } from "../src/puzzles/evolmino/index.ts";
import { boardOf } from "../src/core/native.ts";
import { EMPTY, SQUARE, createEvolminoProblem, decodeEvolmino, encodeEvolmino, engineOf, type EvolminoProblem } from "../src/puzzles/evolmino/model.ts";
import { solveEvolmino } from "../src/puzzles/evolmino/solver.ts";
import { evolminoExample, evolminoTechniques, tellArrow, tellNoFit } from "../src/puzzles/evolmino/techniques.ts";
import { FOLLOWING_TIMEOUT, hintViews, loadBoard, plainText, stackedLabels } from "./hint-views.ts";
import { cellGroups, letteredGroups } from "../src/ui/highlights.ts";

/** The arrow along the middle row of a 5×5 board, from left to right. */
const ROW: [number, number][][] = [[[2, 0], [2, 1], [2, 2], [2, 3], [2, 4]]];

/** A block in the third column that reaches the arrow down the first: joined to either of its first two cells, it is wider than the block of the last may be. */
const SPANNED = ["......", "..x...", "..o.o.", "..x..o", "..x.o.", "..#..."];

/**
 * The cells the block of an arrow cell may spread over beside a block made of the cells given:
 * those it reaches without passing an arrow, a cell marked empty, or a cell of that block or next to one.
 */
function roomBeside(problem: ReturnType<typeof evolminoExample>["problem"], state: ReturnType<typeof evolminoExample>["state"], cell: number, made: number[]): number[] {
  const { grid } = problem;
  const beside = (c: number) => {
    const { r, c: k } = grid.cellPosition(c);
    return [[r - 1, k], [r + 1, k], [r, k - 1], [r, k + 1]].filter(([y, x]) => y >= 0 && y < grid.rows && x >= 0 && x < grid.cols).map(([y, x]) => grid.cell(y, x));
  };
  const kept = new Set([...made, ...made.flatMap(beside)]);
  const room = [cell];
  for (const at of room) {
    for (const next of beside(at)) {
      if (room.includes(next) || kept.has(next) || state.cells[next] === EMPTY || problem.arrowOf[next] >= 0) continue;
      room.push(next);
    }
  }
  return room;
}

/** The board with what the technique decides: "o" a square, "x" empty. */
function deduce(id: string, rows: string[], arrows: [number, number][][]): string[] {
  const { problem, state } = evolminoExample(rows, arrows, []);
  const technique = evolminoTechniques.find((t) => t.id === id)!;
  const board = rows.map((row) => [...row]);
  for (const d of technique.find(problem, state)) {
    for (const ch of d.changes) {
      const { r, c } = problem.grid.cellPosition(ch.index);
      board[r][c] = ch.value === SQUARE ? "o" : "x";
    }
  }
  return board.map((row) => row.join(""));
}

describe("evolmino decoding", () => {
  it("round-trips arrows going every way and the cells given", () => {
    const grid = new Grid(5, 4);
    const at = (r: number, c: number) => grid.cell(r, c);
    const shaded = Array.from({ length: grid.cellCount }, (_, c) => c === at(3, 4));
    const given = Array.from({ length: grid.cellCount }, (_, c) => c === at(0, 0) || c === at(2, 2));
    const arrows = [
      [at(0, 4), at(0, 3), at(1, 3), at(1, 2)],
      [at(3, 0), at(2, 0), at(2, 1), at(3, 1), at(3, 2)],
    ];
    const problem = createEvolminoProblem(grid, shaded, given, arrows);
    const decoded = decodeEvolmino(grid, encodeEvolmino(problem));
    expect(decoded.shaded).toEqual(shaded);
    expect(decoded.given).toEqual(given);
    expect(new Set(decoded.arrows.map((cells) => cells.join(",")))).toEqual(new Set(arrows.map((cells) => cells.join(","))));
  });
});

describe("evolmino rules", () => {
  it("takes blocks growing by one square along the arrow as solved", () => {
    const { problem, state } = evolminoExample(["....o", "..o.o", "o.o.o", ".....", "....."], ROW, []);
    expect(evolmino.check(problem, state)).toEqual({ solved: true, errors: [] });
  });

  it("tells a block that is not the one before with a square added", () => {
    const { problem, state } = evolminoExample(["...oo", "..o.o", "o.o.o", ".....", "....."], ROW, []);
    expect(evolmino.check(problem, state).errors.map((e) => e.message)).toEqual(["矢印の上で、前のブロックに □ を 1 つ加えた形になっていないブロックがあります。"]);
  });

  it("finds a block holding two arrow cells while the board is being solved", () => {
    const { problem, state } = evolminoExample([".....", ".....", "oo...", ".....", "....."], ROW, []);
    expect(evolmino.findContradiction(problem, state)?.message).toBe("1 つのブロックが矢印のマスを 2 つ以上含んでいます。");
  });

  it("finds a closed block too small to come after the one before", () => {
    const { problem, state } = evolminoExample(["x.x..", "oxox.", "oxoxx", "x.x..", "....."], ROW, []);
    expect(evolmino.findContradiction(problem, state)?.message).toBe("A は 2 マス以上あるので、矢印でそれより後にあるブロック B は、3 マス以上になるはずです。しかし、B は 2 マスで、これ以上広がれません。");
  });

  it("finds a block on an arrow with no cell left for a block one square larger or smaller beside it", () => {
    const { problem, state } = evolminoExample(["..o.o", "xxoxo", "ox.x.", "x.x.x", "....."], ROW, []);
    const { message, highlights } = evolmino.findContradiction(problem, state)!;
    expect(message).toBe(
      "矢印の上にはブロックが 2 つ以上あり、続くブロックは 1 マスずつ大きくなるので、どのブロックにも、すぐ前に 1 マス小さいブロックか、すぐ後に 1 マス大きいブロックが必要です。" +
        "ブロック A は 1 マスです。しかし、矢印のマス B に □ を置いても、その大きさのブロックにはなりません。",
    );
    expect(highlights.flatMap((h) => (h.label ? [`${h.label}${h.index}`] : [])).join(" ")).toBe("A10 B12 B14");
  });

  it("finds an arrow no two cells of which hold blocks growing by one square", () => {
    const { problem, state } = evolminoExample([".....", "x.x.x", ".x.x.", "x.x.x", "....."], ROW, []);
    const { message, highlights } = evolmino.findContradiction(problem, state)!;
    expect(message).toBe("矢印 A の上には、大きさと形の合うブロックを 2 つ置けません。");
    expect(highlights.filter((h) => h.label === "A").map((h) => h.index)).toEqual([10, 11, 12, 13, 14]);
  });

  it("finds an arrow whose cells cannot hold blocks in step with the one placed", () => {
    const { problem, state } = evolminoExample([".....", "x.x.x", "ox.x.", "x.x.x", "....."], ROW, []);
    expect(evolmino.findContradiction(problem, state)?.message).toContain("ブロック A は 1 マスです。しかし、矢印のマス B に □ を置いても、その大きさのブロックにはなりません。");
  });

  const told = (rows: string[], arrows = ROW) => {
    const { problem, state } = evolminoExample(rows, arrows, []);
    const { message, highlights } = evolmino.findContradiction(problem, state)!;
    const at = (role: string) => highlights.filter((h) => h.role === role && !h.label).map((h) => h.index).sort((a, b) => a - b);
    return { message, labels: highlights.flatMap((h) => (h.label ? [`${h.label}${h.index}`] : [])).join(" "), shape: at("shape"), room: at("room") };
  };
  const LONG: [number, number][][] = [[[2, 0], [2, 1], [2, 2], [2, 3], [2, 4], [2, 5], [2, 6]]];

  it("tells a later block too large for the blocks that may lie between it and an earlier one", () => {
    expect(told(["x..xo", "x..xo", "ox.xo", "x..xo", "x..xo"])).toMatchObject({
      message:
        "ブロック A は 1 マスで、これ以上広がれません。A とブロック B の間で □ を置ける矢印のマスは C の 1 マスだけなので、間に置けるブロックは多くても 1 つです。" +
        "続くブロックは 1 マスずつ大きくなるので、B は 3 マス以下になるはずです。しかし、B はすでに 5 マスあります。",
      labels: "A10 B4 C12",
    });
  });

  it("counts the blocks that may lie between two by the arrow cells that hold blocks of their own", () => {
    // The arrow turns up the third column and along the top row; the square beside it lies next to two of its cells that are not side by side.
    const bent: [number, number][][] = [[[2, 0], [2, 1], [2, 2], [1, 2], [0, 2], [0, 3], [0, 4], [0, 5]]];
    const rows = ["xx..xo", "xx.oxo", "oxxxxo", "xxxxxo"];
    expect(told(rows, bent)).toMatchObject({
      message:
        "ブロック A は 1 マスで、これ以上広がれません。A とブロック B の間で □ を置ける矢印のマスは C だけで、隣り合うマスや、同じ □ に接するマスは 1 つのブロックになるので、間に置けるブロックは多くても 1 つです。" +
        "続くブロックは 1 マスずつ大きくなるので、B は 3 マス以下になるはずです。しかし、B はすでに 4 マスあります。",
      labels: "A12 B5 C8 C2 C3",
    });
    // Counted on the board: the three cells open between the two lie in a row of two and one below its left end, and the square is right of that one and below the right end.
    expect([rows[1][2], rows[0][2], rows[0][3], rows[1][3]].join("")).toBe("...o");
    expect(rows.filter((row) => row[5] === "o").length).toBe(4);
  });

  it("leaves out of the blocks that may lie between two the arrow cells a square would join to a block made", () => {
    const six: [number, number][][] = [[[2, 0], [2, 1], [2, 2], [2, 3], [2, 4], [2, 5]]];
    const rows = ["xxxxxo", "xx.xxo", "....xo", "xxxxxo", "xxxxxx"];
    const { problem, state } = evolminoExample(rows, six, []);
    const [found] = [...evolminoTechniques.find((t) => t.id === "evolmino.no-fit")!.find(problem, state)];
    expect(found.changes).toEqual([{ layer: "cells", index: problem.grid.cell(1, 2), value: EMPTY }]);
    expect(found.message).toBe(
      "? に □ を置くと、そのブロックは矢印のマスを含むまで広がるので、矢印のマス A とつながります。A とつないだブロックは広がっても 2 マスまでです。" +
        "そのブロックとブロック B の間で、□ を置いてもそのブロックとつながらない矢印のマスはないので、間にブロックは置けません。" +
        "続くブロックは 1 マスずつ大きくなるので、B は 3 マス以下になるはずです。しかし、B はすでに 4 マスあります",
    );
    // Counted on the board: the one cell open between the cell joined and the later block lies right beside that cell.
    expect(rows[2].slice(3, 5)).toBe(".x");
    expect(rows.filter((row) => row[5] === "o").length).toBe(4);
  });

  it("tells a block that another makes too large for its shape to go with the block right after it", () => {
    expect(told(["xxxxxxxx", "ox..xx.x", "oxxoxxox", "oxx.xx..", "xxxxxxx."], LONG)).toMatchObject({
      message: "ブロック A は 3 マス以上あるので、矢印でそれより後にあるブロック B は、4 マス以上になります。しかし、B のすぐ次のブロック C を、B に □ を 1 つ加えた形にできるのは、B が 3 マス以下のときだけです。",
      labels: "B19 C22 A8",
    });
  });

  it("tells a block with none to go right beside it on the side where a block is placed", () => {
    expect(told(["xxxxxxox", "xxoxxxox", "oxox.xox", "xxxxxxox", "xxxxxxxx"], LONG)).toMatchObject({
      message:
        "矢印でブロック A より後にブロック B があるので、A のすぐ後に、A に □ を 1 つ加えた形のブロックが必要です。A は 2 マスなので、すぐ後のブロックは 3 マスです。" +
        "しかし、ブロック B は 4 マスで、その大きさになりません。矢印のマス C に □ を置いても、その大きさのブロックにはなりません。",
      labels: "A10 B6 C20",
    });
  });

  it("tells the one cell whose block would go beside a block but for its shape by a measure, both filled", () => {
    expect(told(["xxxxx", "oxxxx", "ox.xx", "ox...", "xxxxx"])).toEqual({
      message:
        "矢印の上にはブロックが 2 つ以上あり、続くブロックは 1 マスずつ大きくなるので、どのブロックにも、すぐ前に 1 マス小さいブロックか、すぐ後に 1 マス大きいブロックが必要です。ブロック A は 3 マスです。" +
        "しかし、矢印のマス B に □ を置いてできるブロックは、大きさが合っても、形が合いません。矢印で後にあるブロックは、前にあるブロックの形をそのまま含みます。" +
        "前にあるブロック A は少なくとも縦に 3 マス分の高さがありますが、後にある B に □ を置いてできるブロックが広がれるマス C の高さは 2 マス分しかありません。" +
        "盤面では、A の □ を黄色、B に □ を置いてできるブロックが広がれるマス C を水色で塗っています。",
      labels: "A5 B12 C17 C18 C19",
      shape: [5, 10, 15],
      room: [12, 17, 18, 19],
    });
  });

  it("names the two blocks between which no blocks lead from the one to the other", () => {
    const bent: [number, number][][] = [[[2, 0], [2, 1], [2, 2], [3, 2], [4, 2], [4, 3], [4, 4]]];
    expect(told(["xxxxx", ".xxxx", "ox...", "xxxxx", "oooxx", "oxxxx"], bent)).toMatchObject({
      message:
        "矢印の上で続くブロックは、前のブロックに □ を 1 つ加えた形になります。ブロック A は 1〜2 マス、ブロック B は 4 マスです。B は A より 2 マス以上大きいので、間に少なくとも 1 つのブロックが必要です。" +
        "しかし、A と B の間の矢印のマス C に □ をどう置いても、A から B までそのように続くようにはできません。",
      labels: "A10 B20 C12",
    });
  });

  it("names the blocks of an arrow that no reason is told of", () => {
    const { problem } = evolminoExample(["o.o.o", ".....", ".....", ".....", "....."], ROW, []);
    expect(tellArrow(problem, [[5, 0], [0], [2], [4]])).toEqual({
      message: "矢印の上のブロック A、B、C の間やその前後に □ をどう置いても、前のブロックに □ を 1 つ加えた形で続くように並べられません。",
      highlights: [0, 2, 4].map((index, i) => ({ kind: "cell", index, role: "error", label: "ABC"[i] })),
    });
  });

  it("tells two blocks one right after the other by the sizes each may have, where none of the one is a square more than one of the other", () => {
    expect(told(["xxxxx", "xxxxx", "oxoxx", "xx.xx", "xxoxx"])).toMatchObject({
      message: "B は A のすぐ次のブロックなので、A よりちょうど 1 マスだけ大きくなるはずです。しかし、A は 1 マス、B は 1 マス、または 3 マスにしかなりません。",
      labels: "A10 B12",
    });
  });

  it("tells squares off the arrows by the block they make with an arrow cell, which has none to go beside it", () => {
    expect(told(["oxxxx", ".xxxx", ".x.x.", "xx.xx", "xxxxx"])).toMatchObject({
      message:
        "! のブロックは、矢印のマスを含むまで広がるので、矢印のマス A とつながります。" +
        "矢印の上にはブロックが 2 つ以上あり、続くブロックは 1 マスずつ大きくなるので、どのブロックにも、すぐ前に 1 マス小さいブロックか、すぐ後に 1 マス大きいブロックが必要です。" +
        "A とつないだブロックは 3 マスです。しかし、矢印のマス B に □ を置いても、その大きさのブロックにはなりません。",
      labels: "!0 A10 B12 B14",
    });
  });

  it("names the arrow cells that squares off the arrows reach, where they are too many to tell one by one", () => {
    const { problem, state } = evolminoExample([".....", ".....", "..o..", ".....", "....."], [[[0, 0], [0, 1]], [[4, 3], [4, 4]]], []);
    const untold = [6, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    expect(tellNoFit(problem, state, [12], [[4], [0, 0], [0, 1], [0, 23], [0, 24], untold, untold, untold, untold])).toEqual({
      message:
        "! のブロックは、矢印のマスを含むまで広がるので、矢印のマス A のどれかとつながります。" +
        "しかし、どれとどうつないでも、できるブロックは同じ矢印でほかに □ を置けるマスすべてに接するので、前後に続くブロックを置けません。",
      highlights: [{ kind: "cell", index: 12, role: "error", label: "!" }, ...[0, 1, 23, 24].map((index) => ({ kind: "cell", index, role: "reason", label: "A" }))],
    });
  });

  it("letters the arrow cells too many to tell one by one by how each is told: far to join, or with no way told", () => {
    const { problem, state } = evolminoExample(["...x...", ".......", ".......", "...o...", ".......", ".......", "...x..."], [[[0, 0], [0, 1], [0, 2]], [[6, 4], [6, 5], [6, 6]]], []);
    const untold = [6, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    const told = tellNoFit(problem, state, [24], [[4], [0, 0], [0, 2], [0, 46], [0, 48], untold, untold, untold, untold])!;
    expect(told.message).toBe(
      "! のブロックは、矢印のマスを含むまで広がるので、矢印のマス A と B のどれかとつながります。" +
        "しかし、A は、! のブロックとつなぐと、いちばん近いものでも、薄い黄色で示したように、少なくとも 5 マス増えます。" +
        "A のどちらとつないでも、同じ矢印の上で前後に並ぶブロックにも、それに合わせた大きさと形が要りますが、合うものはありません。" +
        "B のどちらとつないでも、できるブロックの大きさや形が、同じ矢印の上のほかのブロックと合わなくなります。",
    );
    expect(told.highlights.flatMap((h) => (h.label ? [`${h.label}${h.index}`] : [])).join(" ")).toBe("!24 A0 A48 B2 B46");
    expect(told.highlights.filter((h) => h.role === "way")).toHaveLength(5);
  });

  it("speaks only of the cells up to a block on the arrow, where one lies among those that might go beside the block made", () => {
    const arrows: [number, number][][] = [[[0, 0], [0, 1], [0, 2], [0, 3], [0, 4]], [[3, 0], [3, 1], [3, 2]]];
    const { problem, state } = evolminoExample([".x.xoxx", ".xxxoxx", "oxxooox", "...xxxx", "......."], arrows, []);
    const untold = [6, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    const told = tellNoFit(problem, state, [14], [[4], [0, 0], [0, 21], [0, 22], [0, 23], untold, untold, untold, untold])!;
    // The block made is of 3 cells: the cell two along the arrow holds 1, and the block after it has 5.
    expect(told.message).toContain("しかし、A とどうつないでも、同じ矢印でそのすぐ前やすぐ後に来るブロックや □ を置けるマスは、1 マス違いの大きさのブロックにならないので、前後に続くブロックを置けません。");
  });

  it("finds squares off the arrows that no arrow cell can take in step with its arrow", () => {
    const { problem, state } = evolminoExample(["....o", "x....", "ox.xx", "x.x.x", "....."], ROW, []);
    expect(evolmino.findContradiction(problem, state)?.message).toBe(
      "! のブロックは、矢印のマスを含むまで広がるので、矢印のマス A とつながります。" +
        "A とつないだブロックは B のすぐ次のブロックになり、B よりちょうど 1 マスだけ大きくなるはずです。しかし、A とつないだブロックは 5〜10 マス、B は 1 マスです。",
    );
  });
});

describe("evolmino room for a shape", () => {
  const contradiction = (rows: string[]) => {
    const { problem, state } = evolminoExample(rows, [rows[2].split("").map((_, c): [number, number] => [2, c])], []);
    return evolmino.findContradiction(problem, state)?.message;
  };

  it("is told by the rows a block spans against the height of a later block's room", () => {
    expect(contradiction(["oxxxx", ".xxxx", "oxoxx", "x....", "xxxxx"])).toContain("A とつないだブロックは少なくとも縦に 3 マス分の高さがありますが、後にあるブロック B が広がれるマス C の高さは 2 マス分しかありません。");
  });

  it("is told by the columns a block spans against the width of a later block's room", () => {
    expect(contradiction(["xxxx.xx", "..ox.xx", "oxxxoxx", "xxxx..x", "xxxx.xx"])).toContain("A とつないだブロックは少なくとも横に 3 マス分の幅がありますが、後にあるブロック B が広がれるマス C の幅は 2 マス分しかありません。");
  });
});

describe("evolmino solver", () => {
  it("solves a board with the blocks given but their last squares", () => {
    const { problem } = evolminoExample(["####.", "##S#.", "S#S#S", "#####", "#####"], ROW, []);
    const result = solveEvolmino(problem, evolmino.createState(problem), 10000);
    expect(result.status).toBe("solved");
    expect(result.state.cells[problem.grid.cell(0, 4)]).toBe(SQUARE);
    expect(result.state.cells[problem.grid.cell(1, 4)]).toBe(SQUARE);
  });

  it("tells a board without solution", () => {
    const { problem } = evolminoExample(["#####", "#####", "S#S##", "#####", "#####"], ROW, []);
    expect(solveEvolmino(problem, evolmino.createState(problem), 10000).status).toBe("contradiction");
  });
});

describe("evolmino techniques", () => {
  it("leaves empty an arrow cell beside a block on another arrow cell", () => {
    expect(deduce("evolmino.one-anchor", [".....", ".....", "o....", ".....", "....."], ROW)).toEqual([".....", ".....", "ox...", ".....", "....."]);
  });

  it("leaves empty a cell between two blocks on arrow cells", () => {
    expect(deduce("evolmino.one-anchor", [".....", "o.o..", "o.o..", ".....", "....."], [[[2, 0], [3, 0]], [[2, 2], [3, 2]]])).toEqual([
      ".....",
      "oxo..",
      "oxo..",
      "x.x..",
      ".....",
    ]);
  });

  it("leaves empty the cells no arrow cell reaches", () => {
    expect(deduce("evolmino.unreachable", ["..#..", ".##..", "##...", ".....", "....."], [[[4, 2], [4, 3], [4, 4]]])).toEqual([
      "xx#..",
      "x##..",
      "##...",
      ".....",
      ".....",
    ]);
  });

  it("puts squares where an arrow keeps its two blocks apart", () => {
    expect(deduce("evolmino.two-on-arrow", [".....", ".....", "...#.", ".....", "....."], [[[2, 0], [2, 1], [2, 2]]])).toEqual([".....", ".....", "oxo#.", ".....", "....."]);
  });

  it("takes arrow cells touching the same squares as one block when keeping two blocks apart", () => {
    expect(deduce("evolmino.two-on-arrow", [".....", ".ooo.", ".....", ".....", "....."], [[[2, 0], [2, 1], [2, 2], [2, 3]]])).toEqual([".....", ".ooo.", "ox...", ".....", "....."]);
  });

  it("grows a block off the arrows through its only way out", () => {
    expect(deduce("evolmino.only-exit", ["o#...", "..#..", ".....", ".....", "....."], ROW)).toEqual(["o#...", "o.#..", ".....", ".....", "....."]);
  });

  it("joins a block off the arrows to the only arrow cell it reaches, through the cells it has to pass", () => {
    expect(deduce("evolmino.only-anchor", ["o..##", "#.###", "#.###", "#...#", "#####"], [[[3, 1], [3, 2], [3, 3]]])).toEqual([
      "oo.##",
      "#o###",
      "#o###",
      "#o..#",
      "#####",
    ]);
  });

  it("stops the block before one with no room to grow more than by one, and fills that room", () => {
    expect(deduce("evolmino.sizes", ["..x..", ".x.x.", "oxo..", "..x..", "....."], ROW)).toEqual(["..x..", "xxox.", "oxo..", "x.x..", "....."]);
  });

  it("grows the later block through the cells it cannot do without to outgrow the earlier one", () => {
    expect(deduce("evolmino.sizes", [".....", "o....", "oxxox", "...x.", "....."], ROW)).toEqual([".....", "o..o.", "oxxox", "...x.", "....."]);
  });

  it("keeps the earlier block off a cell joining squares that would outgrow the later block's room", () => {
    expect(deduce("evolmino.sizes", ["oo.x.", ".x.x.", "oxoxx", "o.x..", "....."], ROW)).toEqual(["ooox.", "xxox.", "oxoxx", "o.x..", "....."]);
  });

  it("holds two blocks with no cell between them on the arrow to sizes one apart", () => {
    expect(deduce("evolmino.sizes", ["x..o.", ".x.o.", "oxxox", "x....", "....."], ROW)).toEqual(["x.xox", "oxxox", "oxxox", "x..x.", "....."]);
  });

  it("leaves empty the cells a block cannot reach without outgrowing the room of a later block", () => {
    expect(deduce("evolmino.out-of-reach", ["..xxx", ".x.xx", "oxoxx", ".x.xx", "..xxx"], ROW)).toEqual(["xxxxx", ".x.xx", "oxoxx", ".x.xx", "xxxxx"]);
  });

  it("leaves empty an arrow cell before a block that could not outgrow its block", () => {
    expect(deduce("evolmino.size-misfit", [".....", "..x..", ".xox.", "..x..", "....."], ROW)).toEqual([".....", "..x..", "xxox.", "..x..", "....."]);
  });

  it("leaves empty an arrow cell after a block that its block could not outgrow", () => {
    expect(deduce("evolmino.size-misfit", ["o...x", "o..x.", "ox.x.", "....x", "....."], ROW)).toEqual(["o...x", "o..x.", "ox.xx", "....x", "....."]);
  });

  it("leaves empty an arrow cell right after a block when its block cannot be one square larger", () => {
    expect(deduce("evolmino.size-misfit", ["..o..", "x....", "ox.x.", "x.x..", "....."], ROW)).toEqual(["..o..", "x....", "oxxx.", "x.x..", "....."]);
  });

  it("leaves empty an arrow cell whose block no other cell of the arrow matches in size", () => {
    expect(deduce("evolmino.size-misfit", ["..o..", "x.o..", ".x.x.", "x...x", "....."], ROW)).toEqual(["..o..", "x.o..", ".xxx.", "x...x", "....."]);
  });

  it("leaves empty an arrow cell whose block has none going right beside it on the side where a block is placed", () => {
    const rows = ["xxxxxxox", "xx.xxxox", "ox.x.xox", "xxxxxxox", "xxxxxxxx"];
    const arrows: [number, number][][] = [[[2, 0], [2, 1], [2, 2], [2, 3], [2, 4], [2, 5], [2, 6]]];
    // The cell two columns on is left to the reason of the block before it.
    expect(deduce("evolmino.size-misfit", rows, arrows)[2]).toBe("oxxxxxox");
    const { problem, state } = evolminoExample(rows, arrows, []);
    const told = [...evolminoTechniques.find((t) => t.id === "evolmino.size-misfit")!.find(problem, state)].find((d) => d.changes[0].index === problem.grid.cell(2, 2))!;
    expect(told.message).toBe(
      "? に □ を置くと、1〜2 マスのブロックになります。矢印でそれより後にブロック A があるので、そのすぐ後に 1 マス大きいブロックが必要です。" +
        "しかし、ブロック A は 4 マスで、その大きさになりません。A との間のマス B に □ を置いても、その大きさのブロックにはなりません",
    );
    expect(told.reasons.map((h) => `${h.label}${h.index}`).join(" ")).toBe("A6 A14 A22 A30 B20");
    // Counted on the board: the cell and the one above it, the four squares of the later block, and the one cell between that no cell beside it is open to.
    const open = (r: number, c: number) => rows[r][c] === ".";
    expect([open(2, 2), open(1, 2), open(3, 2), open(0, 2)]).toEqual([true, true, false, false]);
    expect(rows.filter((row) => row[6] === "o").length).toBe(4);
    expect([open(1, 4), open(3, 4)]).toEqual([false, false]);
  });

  it("leaves empty an arrow cell whose block is too far in size from a block placed for the blocks that may lie between them", () => {
    const technique = evolminoTechniques.find((t) => t.id === "evolmino.size-misfit")!;
    const earlier = ["x..xo", "x..xo", ".x.xo", "x..xo", "x..xo"];
    expect(deduce("evolmino.size-misfit", earlier, ROW)).toEqual(["x..xo", "x..xo", "xx.xo", "x..xo", "x..xo"]);
    const first = evolminoExample(earlier, ROW, []);
    const [small] = [...technique.find(first.problem, first.state)];
    expect(small.message).toBe(
      "? に □ を置いてできるブロックは 1 マスで、これ以上広がれません。そのブロックとブロック A の間で □ を置ける矢印のマスは B の 1 マスだけなので、間に置けるブロックは多くても 1 つです。" +
        "続くブロックは 1 マスずつ大きくなるので、A は 3 マス以下になるはずです。しかし、A はすでに 5 マスあります",
    );
    expect(small.reasons.map((h) => `${h.label}${h.index}`).join(" ")).toBe("A4 A9 A14 A19 A24 B12");
    // Counted on the board: no cell beside the arrow cell is open, one arrow cell between the two is, and the later block has five squares.
    expect([earlier[1][0], earlier[3][0], earlier[2][1]].join("")).toBe("xxx");
    expect([...earlier[2].slice(1, 4)].filter((ch) => ch === ".").length).toBe(1);
    expect(earlier.filter((row) => row[4] === "o").length).toBe(5);
    // The squares above and below the last arrow cell make its block five squares or more, after a block of one.
    const later = evolminoExample(["x..xo", "x..xo", "ox.x.", "x..xo", "x..xo"], ROW, []);
    const [large] = [...technique.find(later.problem, later.state)];
    expect(large.changes).toEqual([{ layer: "cells", index: 14, value: EMPTY }]);
    expect(large.message).toBe(
      "? に □ を置いてできるブロックの隣を避けると、ブロック A は 1 マスで、これ以上広がれません。A とそのブロックの間で □ を置ける矢印のマスは B の 1 マスだけなので、間に置けるブロックは多くても 1 つです。" +
        "続くブロックは 1 マスずつ大きくなるので、そのブロックは 3 マス以下になるはずです。しかし、そのブロックは 5 マス以上になります",
    );
  });

  it("counts no block between an arrow cell and a block on the cells a square would join to that cell", () => {
    const technique = evolminoTechniques.find((t) => t.id === "evolmino.size-misfit")!;
    const six: [number, number][][] = [[[2, 0], [2, 1], [2, 2], [2, 3], [2, 4], [2, 5]]];
    const told = (rows: string[], arrows: [number, number][][], r: number, c: number) => {
      const { problem, state } = evolminoExample(rows, arrows, []);
      const found = [...technique.find(problem, state)].find((d) => d.changes[0].index === problem.grid.cell(r, c))!;
      return { message: found.message, guide: found.guide, labels: found.reasons.map((h) => `${h.label}${h.index}`).join(" ") };
    };
    const far = (between: string, most: number, limit: number) =>
      `? に □ を置いてできるブロックは${most === 1 ? " 1 マスで、これ以上広がれません" : `広がっても ${most} マスまでです`}。そのブロックとブロック A の間で、□ を置いてもそのブロックとつながらない矢印のマスは${between}。` +
      `続くブロックは 1 マスずつ大きくなるので、A は ${limit} マス以下になるはずです。しかし、A はすでに ${limit + 1} マスあります`;
    // Of the three cells open after the first, the one beside it is left out, and the two others lie side by side.
    const three = ["xxxxxo", "xx..xo", "....xo", "xxxxxo", "xxxxxx"];
    expect(told(three, six, 2, 0)).toMatchObject({ message: far(" B だけで、隣り合うマスは 1 つのブロックになるので、間に置けるブロックは多くても 1 つです", 1, 3), labels: "A5 A11 A17 A23 B14 B15" });
    expect(three[2].slice(0, 5)).toBe("....x");
    // The cell on each side of the third lies beside it.
    const none = ["xxxxxo", "xx.xxo", "....xo", "xxxxxo", "xxxxxx"];
    expect(told(none, six, 2, 2)).toMatchObject({
      message: far("ないので、間にブロックは置けません", 2, 3),
      guide: "? に □ を置いてできるブロックと、矢印でそれより後にあるブロック A の大きさの差を、間の矢印のマスに置けるブロックの数と比べてみましょう",
      labels: "A5 A11 A17 A23",
    });
    // Of the two cells open after the third, the one beside it is left out.
    const seven: [number, number][][] = [[[2, 0], [2, 1], [2, 2], [2, 3], [2, 4], [2, 5], [2, 6]]];
    const one = ["xxxxxxo", "xx.x.xo", "xx...xo", "xxxxxxo", "xxxxxxo"];
    expect(told(one, seven, 2, 2)).toMatchObject({ message: far(" B の 1 マスだけなので、間に置けるブロックは多くても 1 つです", 2, 4), labels: "A6 A13 A20 A27 A34 B18" });
    expect(one[2]).toBe("xx...xo");
  });

  it("counts the blocks that may lie between two on an arrow running beside itself in many lanes", () => {
    const lanes = Array.from({ length: 6 }, (_, r) => Array.from({ length: 14 }, (_, k): [number, number] => [r, r % 2 ? k : 13 - k]));
    const rows = [...Array.from({ length: 5 }, () => ".".repeat(16)), `${".".repeat(13)}o..`];
    expect(deduce("evolmino.size-misfit", rows, [lanes.flat()])).toEqual(rows);
  });

  it("slides the cells of a block made over the room of a later block that holds them nowhere", () => {
    // The arrow runs right along the second row from the third column and down the last; the later block spreads over one cell more, at the bottom right.
    const arrows: [number, number][][] = [[[1, 2], [1, 3], [1, 4], [1, 5], [2, 5], [3, 5]]];
    const rows = ["xo.xxx", "xooxx.", "xxxxxx", "xxxxoo", "xxxxox", "xxxoo."];
    const { problem, state } = evolminoExample(rows, arrows, []);
    const { grid } = problem;
    const technique = evolminoTechniques.find((t) => t.id === "evolmino.no-fit")!;
    const deduction = [...technique.find(problem, state)].find((d) => d.changes[0].index === grid.cell(0, 2))!;
    expect(deduction.message).toBe(
      "? に □ を置くと、矢印のマスを含むブロック A とつながります。そうしてできるブロックの形は、どうずらしても、矢印で後にあるブロック B が広がれるマス C に収まりません。" +
        "盤面では、比べるブロックの □ を黄色、広がれるマスを水色で塗っています",
    );
    // Told so, it still counts as leaving a shape unchecked, where it is read without its slide.
    expect(deduction.unchecked).toBe(1);
    const [slide] = deduction.slides!;
    expect(deduction.slides).toHaveLength(1);
    expect(slide.message).toBe("黄色は、? に □ を置くとブロックに必ず入る形で、後にあるブロック B もこの形を含みます。B が広がれる水色の範囲でどうずらしても、× がはみ出します（4 通り）。");
    // Counted on the board: the square of two by two that the three squares make with the cell, and the squares of the later block with the one cell it may take.
    const at = (cells: [number, number][]) => cells.map(([r, c]) => grid.cell(r, c)).sort((a, b) => a - b);
    const shape = at([[0, 1], [0, 2], [1, 1], [1, 2]]);
    const room = at([[3, 4], [3, 5], [4, 4], [5, 3], [5, 4], [5, 5]]);
    expect([...slide.shape].sort((a, b) => a - b)).toEqual(shape);
    expect([...slide.room].sort((a, b) => a - b)).toEqual(room);
    expect(shape.map((c) => rows[grid.cellPosition(c).r][grid.cellPosition(c).c]).join("")).toBe("o.oo");
    expect(room.map((c) => rows[grid.cellPosition(c).r][grid.cellPosition(c).c]).join("")).toBe("ooooo.");
    // The room spans three rows and three columns, so the square lies within them at two rows by two columns, and each time off the room by the cells counted here.
    const laid = [3, 4].flatMap((dr) => [2, 3].map((dc) => ({ dr, dc, off: shape.filter((c) => !room.includes(grid.cell(grid.cellPosition(c).r + dr, grid.cellPosition(c).c + dc))) })));
    expect(slide.stops.map((stop) => ({ ...stop, off: [...stop.off].sort((a, b) => a - b) }))).toEqual(laid);
    expect(laid.map(({ off }) => off.length)).toEqual([2, 1, 1, 1]);

    const hint = { type: "deduction" as const, deduction, technique: technique as never, followsLastMove: false };
    expect(hintLevels(hint)).toBe(5);
    expect([1, 2, 3, 4, 5].map((level) => hintSteps(hint, level))).toEqual([0, 0, 0, 4, 0]);
    const shown = (step?: number) => presentHint(evolmino, problem, state, hint, 4, step);
    const labels = (view: ReturnType<typeof shown>) => [...new Set(view.highlights.flatMap((h) => (h.label ? [h.label] : [])))].sort().join("");
    const filled = (view: ReturnType<typeof shown>, role: string) => view.highlights.filter((h) => h.role === role).map((h) => h.index).sort((a, b) => a - b);
    const opening = shown(0);
    expect(opening).toMatchObject({ title: "ずらして重ねる", paragraphs: [slide.message], steps: { current: 0, total: 4, caption: "重ね方 4 通り" }, stepLabel: "次の重ね方", slide: { shape: slide.shape, opens: 0, ends: 4 } });
    expect(opening.slide!.stop).toBeUndefined();
    expect(opening.hypotheticalState).toBeUndefined();
    expect([labels(opening), filled(opening, "shape"), filled(opening, "room")]).toEqual(["?B", shape, room]);
    expect(shown(2)).toMatchObject({ paragraphs: [slide.message], steps: { current: 2, total: 4, caption: "重ね方 2 / 4" }, stepLabel: "次の重ね方", slide: { stop: slide.stops[1], opens: 0, ends: 4 } });
    // Shown with no step given, as when stepping back from the answer, it stands at the last stop.
    expect(shown()).toMatchObject({ steps: { current: 4, total: 4, caption: "重ね方 4 / 4" }, stepLabel: "次へ", slide: { stop: slide.stops[3] } });
    expect(presentHint(evolmino, problem, state, hint, 5).paragraphs).toEqual([`${deduction.message}。`, "? は「・（□ なし）」に決まります。"]);

    // A slide of one stop is a picture of the shape laid there, with nothing to open or to play through.
    const still = { ...hint, deduction: { ...deduction, slides: [{ ...slide, stops: [slide.stops[0]] }] } };
    expect([hintLevels(still), hintSteps(still, 4)]).toEqual([5, 0]);
    expect(presentHint(evolmino, problem, state, still, 4)).toMatchObject({ title: "重ねて確かめる", steps: { current: 0, total: 0, caption: "重ね方 1 通り" }, slide: { stop: slide.stops[0], opens: 0, ends: 0 } });
  });

  it("leaves empty an arrow cell whose block would not fit in the room of a later block", () => {
    expect(deduce("evolmino.shape-misfit", ["oo.x.", "o..x.", "...xo", "...x.", "...x."], ROW)).toEqual(["oo.x.", "o..x.", "x..xo", "...x.", "...x."]);
  });

  it("leaves empty an arrow cell whose block has no room for the shape of an earlier block", () => {
    expect(deduce("evolmino.shape-misfit", ["...x.", "oo.x.", "ox.x.", "...x.", "...x."], ROW)).toEqual(["...x.", "oo.x.", "ox.xx", "...x.", "...x."]);
  });

  it("leaves empty an arrow cell whose block no other cell of the arrow matches in size and shape", () => {
    expect(deduce("evolmino.shape-misfit", ["o.x.x", "o.x..", ".x.x.", "..xxx", "....."], ROW)).toEqual(["o.x.x", "o.x..", "xx.x.", "..xxx", "....."]);
  });

  it("places the block after a closed one where every way holds the same cells", () => {
    expect(deduce("evolmino.closed-next", ["x....", "ox.x.", "oxxo.", "x....", "....."], ROW)).toEqual(["x....", "ox.x.", "oxxo.", "x..o.", "....."]);
  });

  it("puts a square on the only arrow cell holding a block that goes with one placed", () => {
    expect(deduce("evolmino.partner", [".....", "x.x..", "ox.x.", "x.x..", "....."], ROW)).toEqual([".....", "x.x..", "ox.xo", "x.x..", "....."]);
  });

  it("puts squares on the only two cells of an arrow holding blocks that go together", () => {
    expect(deduce("evolmino.partner", [".xox.", "xxox.", ".x.x.", "x.x.x", "....."], ROW)).toEqual([".xox.", "xxox.", "ox.xo", "x.x.x", "....."]);
  });

  it("joins a block off the arrows to the only arrow cell whose block stays in step with its arrow", () => {
    expect(deduce("evolmino.fitting-anchor", ["....o", "x....", "ox.x.", "x.x.x", "....."], ROW)).toEqual(["....o", "x...o", "ox.xo", "x.x.x", "....."]);
  });

  it("leaves empty an arrow cell whose block would not go with the block that squares off the arrows have to join", () => {
    expect(deduce("evolmino.fitting-anchor", ["oxxx.", ".xxx.", "ox.x.", "xx.x.", "xxxx."], ROW)).toEqual(["oxxx.", ".xxx.", "oxxx.", "xx.x.", "xxxx."]);
  });

  it("leaves empty a cell beside squares off the arrows that would outgrow the block they have to join", () => {
    expect(deduce("evolmino.fitting-anchor", ["o.xx.", ".xxx.", "oxxx.", "xxxx.", "xxxxx"], ROW)).toEqual(["oxxx.", ".xxx.", "oxxx.", "xxxx.", "xxxxx"]);
  });

  it("copies the squares of two blocks one after the other onto each other where only one move lays them together", () => {
    expect(deduce("evolmino.overlay", ["####.##", "oo.#..#", ".o.#.o#", ".oxxxo."], [[[3, 1], [3, 2], [3, 3], [3, 4], [3, 5]]])).toEqual(["####.##", "oox#oo#", ".ox#.o#", "xoxxxo."]);
  });

  describe("tells where two blocks one after the other lie over each other", () => {
    const overlay = evolminoTechniques.find((t) => t.id === "evolmino.overlay")!;
    const told = (rows: string[], arrow: number) => {
      const { problem, state } = evolminoExample(rows, [rows[0].split("").map((_, c): [number, number] => [arrow, c])], []);
      const [deduction] = overlay.find(problem, state);
      const filled = (highlights: { role: string; index: number }[], role: string) => highlights.filter((h) => h.role === role).map((h) => h.index).sort((a, b) => a - b);
      return { problem, deduction, filled };
    };

    it("by the one place the room of the later has for the squares of the earlier on end, both filled", () => {
      const { problem, deduction, filled } = told([".x##x.", "o...ox", "oxxxxo", ".o..oo"], 2);
      const at = (r: number, c: number) => problem.grid.cell(r, c);
      expect(deduction.message).toContain("A は縦に 2 マス並んでいます。B の □ と B が広がれるマス（水色）で縦に 2 マス並ぶところは、黄色で塗った 1 か所だけです。A を右に 5 マス・下に 1 マスずらして重ねるので、重なるマスどうしは、");
      expect(deduction.message).not.toMatch(/通り/);
      expect(filled(deduction.fills!, "shape")).toEqual([at(2, 5), at(3, 5)]);
      expect(filled(deduction.fills!, "room")).toEqual([at(2, 5), at(3, 1), at(3, 2), at(3, 3), at(3, 4), at(3, 5)]);
      // The reasons a hint is chosen by are the blocks alone.
      expect(deduction.reasons.some((h) => h.role === "room" || h.role === "shape")).toBe(false);
      expect(deduction.reasonCases).toBeUndefined();
    });

    it("by going through the few other places the squares of the earlier lie within the room of the later", () => {
      const { problem, deduction, filled } = told(["..xo.o", "oxxxxo", "o.xx.o", "o...o."], 1);
      const at = (r: number, c: number) => problem.grid.cell(r, c);
      expect(deduction.reasonCasesIntro).toBe(
        "矢印で A のすぐ次のブロック B は、A をそのままずらして □ を 1 つ足した形です。A の □ をそのままずらして、B の □ と B が広がれるマスにすべて収められる場所は 2 か所あります。そのうち、重ねられない 1 か所を、盤面に置いて確かめます",
      );
      expect(deduction.reasonCases!.map((c) => c.message)).toEqual([
        "A を右に 5 マス・上に 1 マスずらす場合です。盤面では、A の □ をずらした先を黄色、B の □ と B が広がれるマスを水色で塗っています。A が広がれるマスをずらした先には B も広がれるマスがないので、ずらした A は黄色のマスから広がれません。B の □ はすべて黄色のマスにありますが、そこから A と B をどう広げても、1 マス違いの同じ形にできません",
      ]);
      expect(filled(deduction.reasonCases![0].highlights, "shape")).toEqual([at(0, 5), at(1, 5), at(2, 5)]);
      expect(deduction.afterCases).toBe("ケース 1 の重ね方はできないので、残るのは、A の □ を黄色で塗った場所に重ねる右に 5 マスだけです。そのとき重なるマスどうしは、B に足した □ を除いて、□ があるかないかが同じになります");
      expect(filled(deduction.fills!, "shape")).toEqual([at(1, 5), at(2, 5), at(3, 5)]);
    });

    it("by the one place the squares of the later, less one, lie within the room of the earlier, laid back over it", () => {
      const { problem, deduction, filled } = told(["oxxxxo", ".xo.oo", "..#o.o", "...x.."], 0);
      const at = (r: number, c: number) => problem.grid.cell(r, c);
      expect(deduction.message).toContain(
        "B の □ は、足した 1 つを除いて、ずらした A に含まれます。そこで、B の □ をそのまま逆にずらして A に重ねると、1 つを除いて、A の □ と A が広がれるマス（水色）に収まるはずです。" +
          "A の □ が B の □ と B が広がれるマスに重なるずらし方のうち、そうなるのは、B の □ を黄色で塗った場所に重ねるときだけです。A を右に 5 マスずらして重ねるので、重なるマスどうしは、",
      );
      expect(filled(deduction.fills!, "shape")).toEqual([at(0, 0), at(1, 0), at(2, 0)]);
      expect(filled(deduction.fills!, "room")).toEqual([at(0, 0), at(1, 0), at(2, 0), at(2, 1), at(3, 0), at(3, 1), at(3, 2)]);
    });

    it("by the one place the room of the later has for the longest run of squares of the earlier", () => {
      const { problem, deduction, filled } = told(["oox...", "o.xx..", "oxxxox", "xxxxxx"], 2);
      const at = (r: number, c: number) => problem.grid.cell(r, c);
      expect(deduction.message).toContain(
        "A の □ には縦に 3 マス並ぶところがあります。B の □ と B が広がれるマス（水色）で縦に 3 マス並ぶところは、黄色で塗ったところにある 1 か所だけです。A を右に 4 マスずらして重ねるので、",
      );
      expect(filled(deduction.fills!, "shape")).toEqual([at(0, 4), at(0, 5), at(1, 4), at(2, 4)]);
    });

    it("by going through the few other places the squares of each lie within the room of the other, less one of the later", () => {
      const { problem, deduction, filled } = told(["xoxx..", "x.xoox", "oxxxox", "...xxx"], 2);
      const at = (r: number, c: number) => problem.grid.cell(r, c);
      expect(deduction.reasonCasesIntro).toBe(
        "矢印で A のすぐ次のブロック B は、A をそのままずらして □ を 1 つ足した形です。" +
          "A の □ がすべて B の □ と B が広がれるマスに重なり、B の □ も、足した 1 つを除いて、A の □ か A が広がれるマスをずらした先に重なる場所は 2 か所あります。そのうち、重ねられない 1 か所を、盤面に置いて確かめます",
      );
      // The case tells how far the earlier block spreads once moved, and frames the squares of the later that lie beyond.
      expect(deduction.reasonCases!.map((c) => c.message)).toEqual([
        "A を右に 3 マス・上に 1 マスずらす場合です。盤面では、A の □ をずらした先を黄色、B の □ と B が広がれるマスを水色で塗っています。" +
          "A が広がれるマスをずらした先には B も広がれるマスがないので、ずらした A は黄色のマスから広がれません。点線で囲んだ B の □ は、どちらも黄色のマスにありません。足した □ は 1 つだけなので、この重ね方はできません",
      ]);
      expect(filled(deduction.reasonCases![0].highlights, "shape")).toEqual([at(1, 3)]);
      expect(filled(deduction.reasonCases![0].highlights, "focus")).toEqual([at(1, 4), at(2, 4)]);
      expect(deduction.afterCases).toBe(
        "ケース 1 の重ね方はできないので、残るのは、A の □ を黄色で塗った場所に重ねる右に 4 マス・上に 1 マスだけです。そのとき重なるマスどうしは、B に足した □ を除いて、□ があるかないかが同じになります",
      );
      expect(deduction.message).toContain("場所は 2 か所あります。しかし、黄色で塗った 1 か所のほかでは、A と B をどう広げても、1 マス違いの同じ形にできません。A を右に 4 マス・上に 1 マスずらして重ねるので、");
    });

    it("by the two cells side by side that another place would make squares of the two blocks", () => {
      const arrow: [number, number][] = [[1, 4], [1, 3], [0, 3], [0, 2], [0, 1], [0, 0], [1, 0], [2, 0]];
      const { problem, state } = evolminoExample(["xxxxxx", "x..xo.", "oo..o.", "...xo."], [arrow], []);
      const [deduction] = overlay.find(problem, state);
      const [ruledOut] = deduction.reasonCases!;
      expect(ruledOut.message).toContain(
        "A の □ をずらした先は B の □ に、B の □ を逆にずらした先は、足した 1 つを除いて A の □ になります。そうすると、点線で囲んだ 2 マスの片方が A の □ に、もう片方が B の □ になります。隣り合う □ は同じブロックになるので、この重ね方はできません",
      );
      expect(ruledOut.highlights.filter((h) => h.role === "focus").map((h) => h.index).sort((a, b) => a - b)).toEqual([problem.grid.cell(2, 2), problem.grid.cell(2, 3)]);
      expect(ruledOut.highlights.some((h) => h.role === "way")).toBe(false);
    });

    it("framing the cells the earlier may spread over where it reaches a square of the later from no other place", () => {
      const { problem, deduction } = told([".oxxo..", "oox..x.", "..x.xxo", "ooo...."], 0);
      const at = (r: number, c: number) => problem.grid.cell(r, c);
      expect(deduction.message).toContain("ほかの場所では、A が広がれるマス C をいっしょにずらし、水色に重なるところだけを通って A をどう広げても、B の □ に重なりも接しもしません。");
      const framed = deduction.fills!.filter((h) => h.label === "C").map((h) => h.index);
      expect(framed).toContain(at(1, 3));
      expect(framed).not.toContain(at(0, 1));
      // The frame is no reason the hint is chosen by, and the guide before the message names no place it does not draw.
      expect(deduction.reasons.some((h) => h.label === "C")).toBe(false);
      expect(deduction.guide).not.toMatch(/C/);
    });

    it("by how far the earlier spreads in the other places, where the cells it may spread over come onto or beside the square past cells the later may not take", () => {
      const { deduction } = told(["..x..xx", "xoxxxox", "xox.x..", "xxx.xx."], 1);
      expect(deduction.message).toContain("ほかの場所では、A が広がれるマス C をいっしょにずらし、水色に重なるところだけを通って A をどう広げても、B の □ に重なりも接しもしません。");
      // Where several places are left the room is not filled before the cases, so it is told by name.
      const several = told(["x.xx.x", "xoxxox", ".o.x..", ".x..x."], 1).deduction;
      expect(several.reasonCasesIntro).toContain("ほかの場所では、A が広がれるマス C をいっしょにずらし、B の □ と B が広がれるマスに重なるところだけを通って A をどう広げても、B の □ に重なりも接しもしません。");
    });

    it("by laying each of several moves on the board, the fills left to those cases", () => {
      const board = loadBoard("", "evolmino/7/7/0022002620i3i0000m4z06666001z6165g#1Hyuxg6m8KZ3R7");
      const hint = findHint(evolmino, board.problem, board.state, { lastMove: board.lastMove });
      if (hint.type !== "deduction") throw new Error(hint.type);
      const { deduction } = hint;
      expect(deduction.techniqueId).toBe("evolmino.overlay");
      expect(deduction.fills!.filter((h) => h.role !== "reason")).toEqual([]);
      expect(deduction.reasonCasesIntro).toContain("そうなるのは、A を右に 1 マス・下に 3 マスと、右に 2 マス・下に 2 マスずらす 2 通りだけです。");
      expect(deduction.reasonCasesIntro).not.toMatch(/水色|黄色/);
      expect(deduction.reasonCases!.map((c) => c.message.split("。")[0])).toEqual(["A を右に 1 マス・下に 3 マスずらす場合です", "A を右に 2 マス・下に 2 マスずらす場合です"]);
      expect(deduction.reasonCases!.every((c) => c.highlights.some((h) => h.role === "shape") && c.highlights.some((h) => h.role === "room"))).toBe(true);
      expect(deduction.afterCases).toBe("できる重ね方は、ケース 1〜2 の 2 通りです。重なるマスどうしは、B に足した □ を除いて、□ があるかないかが同じになるので、? はどちらのずらし方でも同じに決まります");
    });
  });

  it("leaves empty a cell whose square could only join a block that would no longer go with the next one", () => {
    expect(deduce("evolmino.no-fit", ["xx..x", "xx.xx", "oxoxx", "..xxx", "..xxx"], ROW)).toEqual(["xx..x", "xx.xx", "oxoxx", ".xxxx", "..xxx"]);
  });

  it("leaves empty a cell beside a block on an arrow that would no longer go with the next one", () => {
    const arrow: [number, number][][] = [[[2, 0], [2, 1], [2, 2], [2, 3], [2, 4], [2, 5], [2, 6]]];
    expect(deduce("evolmino.no-fit", ["xxxx..x", "xxxx.xx", "ox.xoxx", "o.xxxxx", "..xxxxx"], arrow)).toEqual(["xxxx..x", "xxxx.xx", "ox.xoxx", "oxxxxxx", "..xxxxx"]);
  });
});

describe("evolmino hints", () => {
  it("go through the cases of a step of an assumption before what they lead to", () => {
    const { def, problem, state } = loadBoard("", "evolmino/7/7/660060066000600i0b20z4r0000z2460326661");
    const at = (r: number, c: number) => problem.grid.cell(r, c);
    const candidate = def.assumptionCandidates(problem, state).find((c) => c.index === at(2, 4))!;
    const hint = hintFromHypothesis(def, problem, state, followAssessment(def, problem, state, assessAssumption(def, problem, state, candidate, 8, false)!));
    const views = Array.from({ length: hintSteps(hint, 3) }, (_, i) => presentHint(def, problem, state, hint, 3, i + 1));
    const texts = views.map((view) => view.paragraphs.map((t) => plainText(def, t)));
    const labels = (view: number) => views[view].highlights.flatMap((h) => (h.label ? [h.label] : [])).sort().join("");
    const filled = (view: number, role: string) => views[view].highlights.filter((h) => h.role === role).map((h) => h.index).sort((a, b) => a - b);
    expect(views.map((view) => [view.steps!.caption, view.steps!.within?.caption])).toEqual([
      ["1 / 2 手", undefined],
      ["2 / 2 手", undefined],
      ...[1, 2, 3].map((i) => ["2 / 2 手", `ケース ${i} / 3`]),
      ["2 / 2 手", undefined],
    ]);
    expect(plainText(def, views[2].steps!.within!.lead)).toBe("2 手目（定石「前後のブロックを重ねる」）: A をどうずらせば B に重なるか、3 つのケースに分けて確かめます。");
    expect(views[2].lead).toBe(1);
    expect(texts[1][1]).toContain("そうなるのは、A を下に 2 マスと、下に 3 マスと、左に 1 マス・下に 3 マスずらす 3 通りだけです。3 つのケースに分けて、順に盤面に置いて確かめます。");
    expect(labels(1)).toBe("ABB仮");
    // The fills are told where they first show.
    expect(texts[2][1]).toBe(
      "A を下に 2 マスずらす場合です。盤面では、B の □ を逆にずらした先を黄色、A の □ と A が広がれるマスを水色で塗っています。黄色のマスは、1 つを除いて水色のマスに収まるので、この重ね方はできます。",
    );
    expect(texts[3][1]).toBe("A を下に 3 マスずらす場合です。黄色のマスは、1 つを除いて水色のマスに収まるので、この重ね方はできます。");
    expect(filled(2, "shape")).toEqual([at(0, 4), at(1, 4)]);
    expect(filled(2, "room")).toEqual([at(0, 4), at(0, 5)]);
    // After its cases the step tells only what they lead to, by the letter of what it decides.
    expect(texts[5][1]).toBe(
      "2 手目（定石「前後のブロックを重ねる」）: できる重ね方は、ケース 1〜3 の 3 通りです。重なるマスどうしは、B に足した □ を除いて、□ があるかないかが同じになるので、C はどのずらし方でも同じに決まります。C は「・（□ なし）」に決まります。",
    );
    expect(filled(5, "shape")).toEqual([]);
    expect(texts[5].at(-1)).toBe("したがって、仮 は「・（□ なし）」に決まります。");
  });

  /** The hint of a board deciding by cases, and those cases as shown one by one. */
  function casesOf(url: string) {
    const { def, problem, state, lastMove } = loadBoard("", url);
    const hint = findHint(def, problem, state, { lastMove });
    if (hint.type !== "deduction") throw new Error(hint.type);
    const level = hintLevels(hint) - 1;
    const views = Array.from({ length: hintSteps(hint, level) }, (_, i) => presentHint(def, problem, state, hint, level, i + 1));
    return {
      problem,
      deduction: hint.deduction,
      views,
      texts: views.map((view) => plainText(def, view.paragraphs.at(-1)!)),
      at: (r: number, c: number) => problem.grid.cell(r, c),
      filled: (view: number, role: string) => views[view].highlights.filter((h) => h.role === role).map((h) => h.index).sort((a, b) => a - b),
    };
  }

  it("tell which block a block joined to an arrow cell misfits, by its size or by the room for its shape", () => {
    const { problem, deduction, views, texts, at, filled } = casesOf("evolmino/7/6/i22i00i2006000gn6n0023t246h#1PTVLWqR");
    expect(deduction.techniqueId).toBe("evolmino.fitting-anchor");
    expect(deduction.reasonCasesIntro).toBe(
      "A はまだ矢印のマスを含まないので、矢印のマスまで広げます。矢印で後にあるブロックは、前にあるブロックの形をそのまま含みます。" +
        "つなぎ方を 4 つのケースに分けて、順に確かめます。ケース 1〜2 は A を B につなぐとき、ケース 3〜4 は A を C につなぐときです",
    );
    expect(texts[0]).toContain(
      "そうしてできるブロックは少なくとも横に 3 マス分の幅があり、水色のマスの幅もちょうど 3 マス分なので、左右にずらして重ねることはできません。" +
        "そのまま重ねると、いちばん左の列に □ が 2 つ以上入りますが、水色のマスのいちばん左の列には 1 マスしかありません。",
    );
    expect(filled(0, "focus")).toEqual([at(4, 2)]);
    expect(views[0].hypotheticalState!.cells[at(4, 2)]).toBe(SQUARE);
    expect(views[1].hypotheticalState!.cells[at(4, 2)]).toBe(EMPTY);
    expect(texts[1]).toBe(
      "ケース 2/4: A を B につなぐとき、点線で囲んだマスを通らない場合を考えます。" +
        "その場合、ひとつながりのブロックにするには、盤面に □ を置いたマスをすべて通るしかありません。" +
        "そうしてできるブロックは、黄色の 8 マスをつなぐのに、薄い黄色で示したように最短でもあと 2 マスが必要なので、10 マス以上になります。" +
        "すると、矢印でそれより後にあるブロック C は 11 マス以上になるはずですが、C は、そうしてできるブロックの □ の隣のマスを通れないので、広がれるのは D のうち水色で塗ったマスだけで、広がっても 9 マスまでです。",
    );
    expect(filled(1, "shape")).toHaveLength(8);
    expect(filled(1, "way")).toEqual([at(4, 1), at(4, 4)]);
    // The block of the case takes cells of the room, which leaves the later one those past them alone.
    expect(filled(1, "room")).toHaveLength(9);
    expect(texts[2]).toContain(
      "そうしてできるブロックは少なくとも縦に 5 マス分の高さがあり、□ を 1 つ除いてもその高さは変わりません。" +
        "B はそのすぐ前のブロックで、それから □ を 1 つ除いた形ですが、B が広がれるマスの高さは 2 マス分しかありません。",
    );
    expect(filled(2, "room")).toEqual([at(2, 4), at(3, 4)]);
    // A reason told without cases is told after them, before what they add to it.
    expect(deduction.afterCases).toBe(
      "A を E につないだブロックは F のすぐ次のブロックになり、F よりちょうど 1 マスだけ大きくなるはずです。しかし、A を E につないだブロックは 4〜25 マス、F は 1 マスです。" +
        "ケース 1〜4 のつなぎ方も、どれもできません。ほかに届く矢印のマスは ? だけです",
    );
    // Each letter is drawn once, though the room lettered lies around cells it cannot take.
    const carried = [...letteredGroups(cellGroups(problem.grid, views[0].highlights.filter((h) => h.label && /^[A-Z]$/.test(h.label))))];
    expect(carried.map((group) => group[0].label).sort().join("")).toBe("ABCD");
  });

  it("name the two cells a measure speaks of, the one no reason names by the next letter", () => {
    const { deduction, views, texts, at } = casesOf("evolmino/6/7/00k0020ii02009gjb6d110250g5y#157L2aPWRpcbZlI_");
    expect(texts[1]).toBe(
      "ケース 2/3: A を B につなぐとき、点線で囲んだマスを通らない場合を考えます。" +
        "その場合、ひとつながりのブロックにするには、盤面に □ を置いたマスをすべて通るしかありません。" +
        "そうしてできるブロックは A と F を含みます。A は F から下に 2 マス・右に 2 マスずれたマスです。" +
        "しかし、後にあるブロック C が広がれるマス E には、同じ向きにそれだけずれた 2 マスがありません。",
    );
    expect(views[1].highlights.filter((h) => h.label === "A" || h.label === "F").map((h) => [h.label, h.index])).toEqual([["A", at(5, 2)], ["F", at(3, 0)]]);
    expect(texts[2]).toContain("A を C につなぐとき、ひとつながりのブロックにするには、盤面に □ を置いたマスをすべて通るしかありません。そうしてできるブロックは少なくとも横に 4 マス分の幅があり、□ を 1 つ除いても 3 マス分の幅が残ります。");
    expect(deduction.afterCases).toBe("ケース 1〜3 のつなぎ方はどれもできません。ほかに届く矢印のマスは ? だけです");
  });

  it("tell a contradiction of two blocks by a measure, the shape and the room filled", () => {
    const { def, problem, state } = loadBoard("", "evolmino/7/7/600282000060100004070x1471ii6qbj#11MKRSYv7USuEquypH");
    const hint = findHint(def, problem, state);
    const view = presentHint(def, problem, state, hint, 3, hintSteps(hint, 3));
    expect(plainText(def, view.paragraphs.at(-2)!)).toContain(
      "C とつないだブロックは少なくとも縦に 3 マス分の高さがありますが、後にあるブロック D が広がれるマス E の高さは 2 マス分しかありません。盤面では、比べるブロックの □ を黄色、広がれるマスを水色で塗っています。",
    );
    const height = (role: string) => {
      const rows = view.highlights.filter((h) => h.role === role).map((h) => problem.grid.cellPosition(h.index).r);
      return Math.max(...rows) - Math.min(...rows) + 1;
    };
    expect([height("shape"), height("room")]).toEqual([3, 2]);
  });

  it("tell a case by the room the block it supposes leaves the later block, too small to outgrow it", () => {
    const { problem, state } = evolminoExample(["......", ".#....", "o#oxo#", "######"], [[[2, 2], [2, 3], [2, 4]]], []);
    const at = (r: number, c: number) => problem.grid.cell(r, c);
    const contradiction = evolmino.findContradiction(problem, state)!;
    // Read without its cases, the contradiction is told whole and names none of them.
    expect(contradiction.message).toContain("A とつないだブロックは、どうつないでも、後にあるブロック B が必要な大きさまで広がれません。");
    expect(contradiction.afterCases).toBe("ケース 1〜2 のつなぎ方はどちらもできないので、! のブロックは A と B のどちらともつなげません。");
    expect(contradiction.reasonCasesIntro).toBe(
      "! のブロックは、矢印のマスを含むまで広がるので、矢印のマスを含むブロック A と B のどちらかとつながります。" +
        "矢印で後にあるブロックは、前にあるブロックの形をそのまま含みます。つなぎ方を 2 つのケースに分けて、順に確かめます。ケース 1 は ! のブロックを A とつなぐとき、ケース 2 は ! のブロックを B とつなぐときです",
    );
    const [first] = contradiction.reasonCases!;
    // The block has to go around by the top row, which cuts the later block off from the cells left of it.
    expect(first.message).toBe(
      "! のブロックを A とつなぐとき、ひとつながりのブロックにするには、盤面に □ を置いたマスをすべて通るしかありません。" +
        "盤面では、比べるブロックの □ を黄色、広がれるマスを水色で塗っています。" +
        "そうしてできるブロックは黄色の 7 マスを含むので、矢印でそれより後にあるブロック B は 8 マス以上になるはずですが、" +
        "B は、そうしてできるブロックの □ の隣のマスを通れないので、広がれるのは水色で塗ったマスだけで、広がっても 5 マスまでです",
    );
    const filled = (role: string) => first.highlights.filter((h) => h.role === role).map((h) => h.index).sort((a, b) => a - b);
    expect(filled("room")).toEqual([at(0, 4), at(0, 5), at(1, 4), at(1, 5), at(2, 4)]);
    expect(filled("shape")).toEqual([at(0, 0), at(0, 1), at(0, 2), at(1, 0), at(1, 2), at(2, 0), at(2, 2)]);
  });

  it("tell a case by a measure of the room the block it supposes leaves the later block, where that is large enough", () => {
    const { problem, state } = evolminoExample(["........", ".#......", "o#oxo###", "########"], [[[2, 2], [2, 3], [2, 4]]], []);
    const at = (r: number, c: number) => problem.grid.cell(r, c);
    const technique = evolminoTechniques.find((t) => t.id === "evolmino.fitting-anchor")!;
    const [deduction] = technique.find(problem, state);
    expect(deduction.message).toContain("A を B につないだブロックの形は、どうつないでも、後にあるブロック C が広がれるマス D に収まりません。");
    expect(deduction.reasonCasesIntro).toBe(
      "A はまだ矢印のマスを含まないので、矢印のマスまで広げます。矢印で後にあるブロックは、前にあるブロックの形をそのまま含みます。A を B につなぐときにどうなるかを、盤面に置いて確かめます",
    );
    const [only] = deduction.reasonCases!;
    expect(only.message).toContain(
      "後にあるブロック C は、そうしてできるブロックの □ の隣のマスを通れないので、広がれるのは D のうち水色で塗ったマスだけです。" +
        "そうしてできるブロックは少なくとも縦に 3 マス分の高さがあり、水色のマスの高さもちょうど 3 マス分なので、上下にずらして重ねることはできません。" +
        "そのまま重ねると、いちばん下の行に □ が 2 つ以上入りますが、水色のマスのいちばん下の行には 1 マスしかありません",
    );
    const room = only.highlights.filter((h) => h.role === "room").map((h) => h.index).sort((a, b) => a - b);
    expect(room).toEqual([at(0, 4), at(0, 5), at(0, 6), at(0, 7), at(1, 4), at(1, 5), at(1, 6), at(1, 7), at(2, 4)]);
    // The level after the case tells what it leads to, with the places that names.
    const hint = { type: "deduction" as const, deduction, technique, followsLastMove: false };
    const last = presentHint(evolmino, problem, state, hint, hintLevels(hint));
    expect(last.paragraphs).toEqual(["ケース 1 のつなぎ方はできません。ほかに届く矢印のマスは C のブロックのものだけで、A を C につなぐには ? を通るしかありません。", "? は「□」に決まります。"]);
    expect(last.highlights.flatMap((h) => (h.label ? [h.label] : [])).sort().join("")).toBe("??????AC");
  });

  it("tell two blocks on an arrow that do not go together by their sizes", () => {
    const told = (rows: string[]) => {
      const { problem, state } = evolminoExample(rows, ROW, []);
      const { message, highlights } = evolmino.findContradiction(problem, state)!;
      return [message, highlights.flatMap((h) => (h.label ? [`${h.label}${h.index}`] : [])).join(" ")];
    };
    expect(told(["oxoxo", "oxoxo", "oxoxo", "xxxxx", "xxxxx"])).toEqual(["A は 3 マス以上あるので、矢印でそれより後にあるブロック B は、4 マス以上になるはずです。しかし、B は 3 マスで、これ以上広がれません。", "A0 B2"]);
    expect(told(["oxoxx", "oxoxx", "oxoxx", "ox.xx", "xxxxx"])[0]).toBe("A は 4 マス以上あるので、矢印でそれより後にあるブロック B は、5 マス以上になるはずです。しかし、B は広がっても 4 マスまでです。");
    expect(told(["xxoxx", "xxoxx", "oxoxx", "xxxxx", "xxxxx"])).toEqual(["A は 1 マスで、これ以上広がれないので、矢印でそのすぐ次のブロック B は、ちょうど 2 マスになるはずです。しかし、B はすでに 3 マスあります。", "A10 B2"]);
  });

  it("tell two blocks on an arrow that do not go together by a measure of the shape of one and the room of the other", () => {
    const told = (rows: string[]) => {
      const { problem, state } = evolminoExample(rows, ROW, []);
      const { message, highlights } = evolmino.findContradiction(problem, state)!;
      const at = (role: string) => highlights.filter((h) => h.role === role).map((h) => h.index).sort((a, b) => a - b);
      return { message, shape: at("shape"), room: at("room"), labels: highlights.flatMap((h) => (h.label ? [`${h.label}${h.index}`] : [])).join(" ") };
    };
    // The later block holds the shape of the earlier, which its room is not high enough for.
    expect(told(["oxxxx", "oxxxx", "oxo..", "xx...", "xxxxx"])).toEqual({
      message:
        "矢印で後にあるブロックは、前にあるブロックの形をそのまま含みます。前にあるブロック A は少なくとも縦に 3 マス分の高さがありますが、後にあるブロック B が広がれるマス C の高さは 2 マス分しかありません。" +
        "盤面では、A の □ を黄色、B が広がれるマス C を水色で塗っています。",
      shape: [0, 5, 10],
      room: [12, 17, 18, 19],
      labels: "C17 C18 C19 A0 B12",
    });
    // A later block that cannot grow is the room itself, with no letter of its own.
    expect(told(["oxxxx", "oxxxx", "oxoxx", "xxooo", "xxxxx"])).toEqual({
      message:
        "矢印で後にあるブロックは、前にあるブロックの形をそのまま含みます。前にあるブロック A は少なくとも縦に 3 マス分の高さがありますが、これ以上広がれないブロック B の高さは 2 マス分しかありません。" +
        "盤面では、A の □ を黄色、B の □ を水色で塗っています。",
      shape: [0, 5, 10],
      room: [12, 17, 18, 19],
      labels: "A0 B12",
    });
    // The earlier block is the later one less a square, which its room is not high enough for.
    expect(told(["xxxxo", "xxxxo", "oxxxo", "..xxo", "xxxxx"])).toEqual({
      message:
        "B は少なくとも縦に 4 マス分の高さがあり、□ を 1 つ除いても 3 マス分の高さが残ります。A はそのすぐ前のブロックで、それから □ を 1 つ除いた形ですが、A が広がれるマス C の高さは 2 マス分しかありません。" +
        "盤面では、B の □ を黄色、A が広がれるマス C を水色で塗っています。",
      shape: [4, 9, 14, 19],
      room: [10, 15, 16],
      labels: "C15 C16 A10 B4",
    });
  });

  it("tell two blocks on an arrow that no measure tells apart by the shape that lies nowhere in the room", () => {
    const { problem, state } = evolminoExample(["x.xoo", "..xoo", "oxxxo", "xxxxx", "xxxxx"], ROW, []);
    const { message, highlights } = evolmino.findContradiction(problem, state)!;
    expect(message).toBe(
      "B は A のすぐ次のブロックなので、B の □ は、1 つを除いて、A をそのままずらした形に含まれます。しかし、A が広がれるマス C には、B の □ からどの 1 つを除いても、残りをそのままずらして収める場所がありません。" +
        "盤面では、B の □ を黄色、A が広がれるマス C を水色で塗っています。",
    );
    expect(highlights.filter((h) => h.role === "room").map((h) => h.index).sort((a, b) => a - b)).toEqual([1, 5, 6, 10]);
  });

  it("letter the two cells a measure of two blocks on an arrow speaks of, leaving the block a cell for its own letter", () => {
    const { problem, state } = evolminoExample(["xoxxx", "ooxox", "oxxox", "xxxoo", "xxxxo"], ROW, []);
    const { message, highlights } = evolmino.findContradiction(problem, state)!;
    expect(message).toBe(
      "矢印で後にあるブロックは、前にあるブロックの形をそのまま含みます。前にあるブロック A は C と D を含みます。D は C から上に 1 マス・右に 1 マスずれたマスです。" +
        "しかし、これ以上広がれないブロック B には、同じ向きにそれだけずれた 2 マスがありません。盤面では、A の □ を黄色、B の □ を水色で塗っています。",
    );
    expect(highlights.flatMap((h) => (h.label ? [`${h.label}${h.index}`] : [])).join(" ")).toBe("A6 B8 C5 D1");
  });

  it("name an arrow cell a block reaches by what the hint decides of it, not by a letter too", () => {
    const arrow: [number, number][][] = [[[5, 1], [4, 1], [3, 1], [2, 1], [2, 2]]];
    const { problem, state } = evolminoExample(["xxxxxx", "x...xx", "x...xx", "x.o.xx", "xxxxxx", "xoxxxx"], arrow, []);
    const hint = findHint(evolmino, problem, state);
    if (hint.type !== "deduction") throw new Error(hint.type);
    expect(hint.deduction.changes).toEqual([{ layer: "cells", index: problem.grid.cell(2, 1), value: EMPTY }]);
    const views = [3, 4].map((level) => presentHint(evolmino, problem, state, hint, level));
    expect(views.flatMap(stackedLabels)).toEqual([]);
    // The block may hold no arrow cell but ?, so that it goes around the others.
    expect(views[1].paragraphs[0]).toBe(
      "A はまだ矢印のマスを含まないので、矢印のマスまで広げます。? は、A とつなぐと、薄い黄色で示したように、少なくとも 5 マス増えます。" +
        "A を ? までつなぐと、同じ矢印の上で前後に並ぶブロックにも、それに合わせた大きさと形が要りますが、合うものはありません。" +
        "ほかに届く矢印のマスは B と C だけです。? に □ を置くと、B と C には □ を置けなくなります。",
    );
    const at = (r: number, c: number) => problem.grid.cell(r, c);
    const way = (view: number) => views[view].highlights.filter((h) => h.role === "way").map((h) => h.index).sort((a, b) => a - b);
    expect(way(1)).toEqual([at(1, 1), at(1, 2), at(1, 3), at(2, 3), at(3, 3)]);
    expect(way(0)).toEqual([]);
  });

  it("tell an arrow cell whose block would be one with the block joined by that, not by sizes or shapes, which blocks on two arrows need not share", () => {
    const board = loadBoard("", "evolmino/4/5/610970if332020dg#1Ovwo6NL");
    const hint = findHint(evolmino, board.problem as never, board.state);
    if (hint.type !== "deduction") throw new Error(hint.type);
    expect(hint.deduction.message).toBe(
      "A はまだ矢印のマスを含まないので、矢印のマスまで広げます。届く矢印のマスは B と C だけです。" +
        "? に □ を置くと、B には □ を置けなくなり、A を C にどうつないでも、できるブロックは ? のブロックとつながってしまいます",
    );
  });

  /** What the first hint on the board tells of its deduction, or of how the board breaks a rule. */
  function toldOn(url: string): string {
    const { def, problem, state, lastMove } = loadBoard("", url);
    const hint = findHint(def, problem, state, { lastMove });
    if (hint.type === "deduction") return hint.deduction.message;
    if (hint.type === "contradiction") return hint.contradiction.message;
    throw new Error(hint.type);
  }

  it.each([
    ["evolmino/4/5/0o0160090033b00a002353#1u-dKP_rHb", "しかし、ブロック A は、? のブロックの隣を避けると 1 マスで、その大きさになりません"],
    ["evolmino/6/6/i1i96i0109e3kk05ba0000za#1NgisIuslj", "しかし、? のブロックは 1 マスになり、その隣を避けると、A は 1 マス、または 4〜10 マスなので、そうなりません"],
    ["evolmino/7/5/169061123f0i4103nmp0000423g#11OEbJVWOgXpf", "しかし、A とつないだブロックは 3 マスで、その隣を避けると、B は 3 マス、または 5〜7 マスです"],
    ["evolmino/6/4/00031390i002e02010d355#1iNCOX_Kib", "A とつないだブロックは 3〜4 マスです。しかし、ブロック B は、そのブロックの隣を避けると 1 マスで、その大きさになりません"],
    ["evolmino/4/5/bc32i40g3a14o", "矢印でそれより後にあるブロック D は、4 マス以上になるはずです。しかし、そうしてできるブロックの隣を避けると、D は広がっても 2 マスまでです"],
    ["evolmino/4/4/200100o000l#1RADtF5", "矢印でそれより後にあるブロック B は、5 マス以上になるはずです。しかし、そうしてできるブロックの隣を避けると、B は広がっても 1 マスまでです"],
  ])("tell the sizes a block may have by the other keeping it off where it might have more without that (%s)", (url, told) => {
    expect(toldOn(url)).toContain(told);
  });

  it("tell that neither square may go with the other where each alone might be of a size that goes", () => {
    const { problem, state } = loadBoard("", "evolmino/6/4/00000000101a7859b22313#1vAXLaJj");
    const deductions = [...evolminoTechniques.find((t) => t.id === "evolmino.size-misfit")!.find(problem as never, state)];
    const at = (r: number, c: number) => deductions.find((d) => d.changes.some((ch) => ch.index === problem.grid.cell(r, c)))!.message;
    expect(at(3, 5)).toMatch(/しかし、ほかのマス A に □ を置いても、互いの隣を避けると、その大きさのブロックにはなりません$/);
    expect(at(1, 5)).toMatch(/しかし、ほかのマス A に □ を置いても、その大きさのブロックにはなりません$/);
  });

  it("letter the arrow cells a block may reach though all of them lie past the one decided", () => {
    expect(toldOn("evolmino/5/4/7c22a03d0743v")).toContain("届く矢印のマスは B だけです。矢印で後にあるブロックは、前にあるブロックの形をそのまま含みます。? を通らずに A を B までつないだブロックの形は");
  });

  it("call a cell the only arrow cell left to a block only where it is one", () => {
    const { problem, state } = loadBoard("", "evolmino/6/4/0l0609b950l9beb");
    const deductions = [...evolminoTechniques.find((t) => t.id === "evolmino.fitting-anchor")!.find(problem as never, state)];
    const { arrowOf } = problem as EvolminoProblem;
    const drawn = deductions.filter((d) => d.message.endsWith("ほかに届く矢印のマスは ? だけです")).flatMap((d) => d.changes);
    expect(drawn.length).toBeGreaterThan(0);
    expect(drawn.filter((ch) => arrowOf[ch.index] < 0)).toEqual([]);
  });

  /** On this board A lies far from the blocks B and C, and near to others told by their shapes alone. */
  const FAR = "evolmino/7/7/00620403c39i10i0iz750o62036p00332r5#1VrBvMqgD";

  it("tell the blocks far to join together, by the cells the nearest takes at least, and the others by the block each goes with", () => {
    const board = loadBoard("", FAR);
    const technique = evolminoTechniques.find((t) => t.id === "evolmino.fitting-anchor")!;
    const deduction = [...technique.find(board.problem as never, board.state)].find((d) => d.message.includes("C でも"))!;
    const hint = { type: "deduction" as const, deduction, technique: technique as never, followsLastMove: false };
    const views = [3, 4].map((level) => presentHint(evolmino, board.problem, board.state, hint, level));
    expect(views[1].paragraphs[0]).toBe(
      "A はまだ矢印のマスを含まないので、矢印のマスまで広げます。" +
        "B と C は、A とつなぐと、いちばん近い C でも、薄い黄色で示したように、すでにある □ も含めて少なくとも 5 マス増えます。" +
        "どちらにつないでも、同じ矢印の上で前後に並ぶブロックにも、それに合わせた大きさと形が要りますが、合うものはありません。" +
        "A を D までどうつないでも、同じ矢印でほかに □ を置けるマスは、できるブロックに接するか、□ を置いても 1 マス違いの大きさのブロックにならないので、前後に続くブロックを置けません。" +
        "A を E までつないだブロックは F のすぐ次のブロックになり、F よりちょうど 1 マスだけ大きくなるはずです。しかし、A を E までつないだブロックは 5〜17 マス、F は 1 マスです。" +
        "A を G までつないだブロックの大きさや形が、同じ矢印の上のほかのブロックと合わなくなります。ほかに届く矢印のマスは ? だけです。",
    );
    // The way to C takes the cells and the square off the arrows it touches. It shows with the message alone.
    const way = (view: number) => views[view].highlights.filter((h) => h.role === "way").map((h) => h.index);
    expect(way(1)).toHaveLength(5);
    expect(way(0)).toEqual([]);
    // Found again on another board, it is the same deduction by what it tells with none told apart.
    expect(hint.deduction.alike).toContain("A を D、E、F、G のどれにつないでも、できるブロックの大きさや形が、同じ矢印の上のほかのブロックと合わなくなります。");
  });

  it("give a deduction that leaves blocks near to join told by their shapes alone only after those told in full", () => {
    const board = loadBoard("", FAR);
    const technique = evolminoTechniques.find((t) => t.id === "evolmino.fitting-anchor")!;
    const found = [...technique.find(board.problem as never, board.state)];
    // G is told only as not going with the blocks beside it; the two far to join are told by their count.
    expect(found.find((d) => d.message.includes("C でも"))!.unchecked).toBe(1);
    // Another deduction, though of a harder technique, is given before it.
    const given = findHint(evolmino, board.problem, board.state, { lastMove: board.lastMove });
    expect(given.type === "deduction" && [given.deduction.techniqueId, given.deduction.unchecked]).toEqual(["evolmino.size-misfit", undefined]);
    // Told by a count, a block near to join leaves nothing unchecked.
    const { problem, state } = evolminoExample(SPANNED, [[[0, 0], [1, 0], [2, 0], [3, 0]]], []);
    expect([...technique.find(problem, state)][0].unchecked).toBeUndefined();
  });

  it("count once a block off the arrows that the shortest way to join two blocks touches, however often", () => {
    const { problem, state } = evolminoExample(["o....", ".....", ".o...", ".o...", "ox..."], [[[0, 0], [0, 1]]], []);
    const at = (r: number, c: number) => problem.grid.cell(r, c);
    expect([...engineOf(problem).joinedWay(...boardOf(state), at(0, 0), Uint32Array.from([at(4, 0)]))]).toEqual([1, at(1, 0), at(2, 0), at(2, 1), at(3, 0), at(3, 1)]);
  });

  it("tell a block that would be one with any block beside it on its arrow, and one that goes with the others by no size, by that", () => {
    const { problem, state } = evolminoExample([".x.x.", ".....", "xxxxo"], [[[0, 0], [0, 1], [0, 2], [0, 3], [0, 4]]], []);
    const [deduction] = [...evolminoTechniques.find((t) => t.id === "evolmino.fitting-anchor")!.find(problem, state)];
    expect(deduction.message).toBe(
      "A はまだ矢印のマスを含まないので、矢印のマスまで広げます。" +
        "A を B までどうつないでも、できるブロックは同じ矢印でほかに □ を置けるマスすべてに接するので、前後に続くブロックを置けません。" +
        "A を C までどうつないでも、同じ矢印でほかに □ を置けるマスは、できるブロックに接するか、□ を置いても 1 マス違いの大きさのブロックにならないので、前後に続くブロックを置けません。" +
        "ほかに届く矢印のマスは ? の中の 1 マスだけで、A をそのマスまでつなぐには ? をすべて通るしかありません",
    );
    expect(deduction.reasons.flatMap((h) => (h.label ? [`${h.label}${h.index}`] : [])).join(" ")).toBe("A14 B0 C2");
    expect(deduction.fills).toBeUndefined();
  });

  it("tell the few blocks that go with the blocks beside them by no size one by one, with the sizes, naming those blocks without making them reasons", () => {
    const { problem, state } = evolminoExample([".x.x.x.", ".......", "xxxxxox"], [[[0, 0], [0, 1], [0, 2], [0, 3], [0, 4], [0, 5], [0, 6]]], []);
    const [deduction] = [...evolminoTechniques.find((t) => t.id === "evolmino.fitting-anchor")!.find(problem, state)];
    expect(deduction.message).toBe(
      "A はまだ矢印のマスを含まないので、矢印のマスまで広げます。B は、A とつなぐと、薄い黄色で示したように、少なくとも 6 マス増えます。" +
        "A を B までつなぐと、同じ矢印の上で前後に並ぶブロックにも、それに合わせた大きさと形が要りますが、合うものはありません。" +
        "A を C までつないだブロックは 6〜9 マスですが、□ を置くとそのブロックとつながるマスには、別のブロックを置けず、矢印のマス B と D に □ を置いても、1 マス違いの大きさのブロックにはなりません。" +
        "ほかに届く矢印のマスは D と E だけで、どちらにつなぐにも ? を通るしかありません",
    );
    expect(deduction.reasons.flatMap((h) => (h.label ? [`${h.label}${h.index}`] : [])).join(" ")).toBe("A19 E4 D6 B0 C2");
    expect(deduction.fills!.map((h) => `${h.role}${h.label ?? ""}${h.index}`).join(" ")).toBe("way7 way8 way9 way10 way11 way12");
    // That a block has one right beside it, a cell smaller or larger, is told where the technique is described.
    expect(evolminoTechniques.find((t) => t.id === "evolmino.fitting-anchor")!.description).toContain("どのブロックにも、すぐ前に 1 マス小さいブロックか、すぐ後に 1 マス大きいブロックが必要です。");
  });

  it("tell blocks near to join by the columns they span, against those the one cell that might hold the block after them spreads over", () => {
    const { problem, state } = evolminoExample(SPANNED, [[[0, 0], [1, 0], [2, 0], [3, 0]]], []);
    const [deduction] = [...evolminoTechniques.find((t) => t.id === "evolmino.fitting-anchor")!.find(problem, state)];
    expect(deduction.message).toBe(
      "A はまだ矢印のマスを含まないので、矢印のマスまで広げます。" +
        "A を B と C のどちらにつないでも、できるブロックは少なくとも横に 3 マス分の幅があります。" +
        "前後に続くブロックを置ける矢印のマスは、それより後にある D だけですが、そこに置いても横に 2 マス分までしか広がれません。" +
        "ほかに届く矢印のマスは D と E だけで、どちらにつなぐにも ? を通るしかありません",
    );
    expect(deduction.reasonCases).toBeUndefined();
    expect(deduction.reasons.some((h) => h.role === "room" || h.role === "shape")).toBe(false);
    // Counted on the board: A in the third column with B or C in the first spans three, and joined to either it leaves the block of D the first two columns below it.
    const at = (r: number, c: number) => problem.grid.cell(r, c);
    const columns = (cells: number[]) => new Set(cells.map((cell) => problem.grid.cellPosition(cell).c)).size;
    for (const joined of [at(0, 0), at(1, 0)]) {
      const made = [at(2, 2), joined];
      expect(columns([...made, at(joined === at(0, 0) ? 0 : 1, 1)])).toBe(3);
      expect(columns(roomBeside(problem, state, at(3, 0), made))).toBe(2);
    }
  });

  it("tell a block near to join by the columns it spans less a square, against those the cell that might hold the block before it spreads over", () => {
    const { problem, state } = evolminoExample(["..x...", ".....o", "...o#o", "..x...", "...x..", "....xo"], [[[3, 5], [3, 4], [3, 3], [3, 2], [3, 1], [3, 0]], [[1, 1], [1, 2], [1, 3]]], []);
    const deduction = [...evolminoTechniques.find((t) => t.id === "evolmino.fitting-anchor")!.find(problem, state)].find((d) => d.message.includes("□ を 1 つ除いても"))!;
    expect(deduction.message).toBe(
      "A はまだ矢印のマスを含まないので、矢印のマスまで広げます。" +
        "A を B までつなぐと、できるブロックは、□ を 1 つ除いても横に 3 マス分の幅があります。" +
        "前後に続くブロックを置ける矢印のマスは、それより前にある C だけですが、そこに置いても横に 2 マス分までしか広がれません。" +
        "ほかに届く矢印のマスは ? だけです",
    );
    // The cell before is named with the message alone, as a reason more would change which hint follows a move.
    expect(deduction.reasons.flatMap((h) => (h.label ? [`${h.label}${h.index}`] : [])).join(" ")).toBe("A11 A17 B9");
    expect(deduction.fills!.map((h) => `${h.role}${h.label ?? ""}${h.index}`).join(" ")).toBe("reasonC7");
    // Counted on the board: A in the last column joined to B in the fourth passes the fifth, so that it spans three whichever square is taken away.
    const at = (r: number, c: number) => problem.grid.cell(r, c);
    const columns = (cells: number[]) => new Set(cells.map((cell) => problem.grid.cellPosition(cell).c)).size;
    expect(columns(roomBeside(problem, state, at(1, 1), [at(1, 5), at(2, 5), at(1, 3), at(2, 3)]))).toBe(2);
  });

  it("tell a block near to join by the rows it spans less a square, against those the block right before it spreads over", () => {
    const { problem, state } = evolminoExample([".xoo..", ".....x", "..x..x", ".o.o..", ".x....", ".oo.o."], [[[5, 2], [4, 2], [3, 2], [2, 2], [1, 2]]], []);
    const deduction = [...evolminoTechniques.find((t) => t.id === "evolmino.fitting-anchor")!.find(problem, state)].find((d) => d.message.includes("すぐ前のブロック"))!;
    expect(deduction.message).toBe(
      "A はまだ矢印のマスを含まないので、矢印のマスまで広げます。" +
        "A を B にどうつないでも、できるブロックは同じ矢印でほかに □ を置けるマスすべてに接するので、前後に続くブロックを置けません。" +
        "A を C までつないだブロックは、□ を 1 つ除いても縦に 4 マス分の高さがありますが、矢印ですぐ前のブロック B は縦に 3 マス分までしか広がれません。" +
        "ほかに届く矢印のマスは ? だけです",
    );
  });

  it("tell the blocks whose reasons are alike but for a count together, by the count that holds of all", () => {
    const { problem, state } = evolminoExample([".x..#.", ".x.o..", ".o....", "......", "xx...x", "..ox.."], [[[0, 2], [1, 2], [2, 2], [3, 2], [4, 2], [5, 2]]], []);
    const deduction = [...evolminoTechniques.find((t) => t.id === "evolmino.fitting-anchor")!.find(problem, state)].find((d) => d.message.includes("どれにつないでも"))!;
    expect(deduction.message).toBe(
      "A はまだ矢印のマスを含まないので、矢印のマスまで広げます。" +
        "A を B、C、D のどれにつないでも、できるブロックは 3 マス以上になるので、矢印でそれより後にあるブロック E は、4 マス以上になるはずです。しかし、そうしてできるブロックの隣を避けると、E は広がっても 3 マスまでです。" +
        "ほかに届く矢印のマスは ? だけです",
    );
  });

  it("tell the blocks far from a block breaking the board together, by the cells the nearest takes at least", { timeout: FOLLOWING_TIMEOUT }, () => {
    const { def, problem, state } = loadBoard("", "evolmino/7/7/60i020123c3600600gt3236665t6z46#17ABxfFnt6IY9cLL");
    const hint = findHint(def, problem, state);
    const view = presentHint(def, problem, state, hint, 3, hintSteps(hint, 3));
    expect(plainText(def, view.paragraphs.at(-2)!)).toContain(
      "C は、! のブロックとつなぐと、いちばん近いものでも、薄い黄色で示したように、すでにある □ も含めて少なくとも 7 マス増えます。" +
        "C のどちらとつないでも、同じ矢印の上で前後に並ぶブロックにも、それに合わせた大きさと形が要りますが、合うものはありません。",
    );
    expect(view.highlights.filter((h) => h.role === "way")).toHaveLength(7);
  });

  it("tell every contradiction of a board by the blocks or cells it lies in", { timeout: FOLLOWING_TIMEOUT }, () => {
    const board = loadBoard("", "evolmino/7/7/0i220000i2000020iw8b3672411d00l0z9");
    const texts = [...hintViews(board)].flatMap(({ view }) => view.paragraphs.map((text) => plainText(board.def, text)));
    const unnamed = /矢印に沿って、ブロックを|矢印の上で、前のブロックに|矢印の上のブロックのすぐ前にも|! の矢印の上に|合わなくなるブロックがあります/;
    expect(texts.filter((text) => text.startsWith("矛盾")).length).toBeGreaterThan(5);
    expect(texts.filter((text) => unnamed.test(text) || (text.startsWith("矛盾") && text.includes("大きさや形が")))).toEqual([]);
  });

  describe("of an assumption", () => {
    /** An arrow along the middle row of a 7×5 board, with blocks on its first and fourth cells. */
    const LONG: [number, number][][] = [[[2, 0], [2, 1], [2, 2], [2, 3], [2, 4], [2, 5], [2, 6]]];
    const { problem, state } = evolminoExample([".......", ".......", "o..o...", ".......", "......."], LONG, []);
    const at = (r: number, c: number) => problem.grid.cell(r, c);
    const after = (r: number, c: number, value: number) => {
      const lastMove = [{ layer: "cells" as const, index: at(r, c), value }];
      return { lastMove, board: { ...state, cells: state.cells.map((v, cell) => (cell === at(r, c) ? value : v)) } };
    };
    const told = (board: typeof state, r: number, c: number, lastMove: { layer: "cells"; index: number; value: number }[] = []) =>
      evolmino.describeAssumption!(problem, board, { layer: "cells", index: at(r, c), value: SQUARE }, lastMove);

    it("tell the block that may spread to the cell assumed, or the blocks of the arrow it lies between or beside", () => {
      expect(told(state, 1, 3)).toEqual({
        message: "仮 は、ブロック A が広がれるマスです。A がどこまで広がるかを調べます。",
        highlights: [{ kind: "cell", index: at(2, 3), role: "reason", label: "A" }],
      });
      expect(told(state, 2, 6)?.message).toBe("仮 は、矢印でブロック A より後にあるマスです。A の後にブロックを置けるかを調べます。");
      const between = evolminoExample([".......", ".......", "o.....o", ".......", "......."], LONG, []);
      expect(evolmino.describeAssumption!(between.problem, between.state, { layer: "cells", index: at(2, 3), value: SQUARE })).toEqual({
        message: "仮 は、矢印でブロック A とブロック B の間にあるマスです。A と B の間にブロックをどう置けるかを調べます。",
        highlights: [
          { kind: "cell", index: at(2, 0), role: "reason", label: "A" },
          { kind: "cell", index: at(2, 6), role: "reason", label: "B" },
        ],
      });
    });

    it("tell nothing of an arrow cell beside a block, which holds no block of its own", () => {
      expect(told(state, 2, 1)).toBeNull();
    });

    it("tell that the hints go on where the last move was made, and only there", () => {
      const emptied = after(2, 5, EMPTY);
      expect(told(emptied.board, 2, 6, emptied.lastMove)?.message).toBe("仮 は、矢印でブロック A より後にあるマスです。引き続き、A の後にブロックを置けるかを調べます。");
      expect(told(emptied.board, 1, 3, emptied.lastMove)?.message).toBe("仮 は、ブロック A が広がれるマスです。A がどこまで広がるかを調べます。");
      const grown = after(1, 3, SQUARE);
      expect(told(grown.board, 3, 3, grown.lastMove)?.message).toBe("仮 は、ブロック A が広がれるマスです。引き続き、A がどこまで広がるかを調べます。");
      expect(told(grown.board, 2, 6, grown.lastMove)?.message).not.toContain("引き続き");
    });

    it("tell no going on after a move that cleared a cell", () => {
      const cleared = [{ layer: "cells" as const, index: at(2, 5), value: 0 }];
      expect(told(state, 2, 6, cleared)?.message).not.toContain("引き続き");
    });

    it("mark the candidates at the place of the last move as the nearest, and those beside the block it added to as the next", () => {
      const near = (board: typeof state, lastMove: { layer: "cells"; index: number; value: number }[]) =>
        new Map(evolmino.assumptionCandidates(problem, board, lastMove).flatMap((c) => (c.near === undefined ? [] : [[c.index, c.near] as const])));
      expect(near(state, []).size).toBe(0);
      const emptied = after(2, 5, EMPTY);
      expect([...near(emptied.board, emptied.lastMove)]).toEqual([[at(2, 6), 0]]);
      const grown = after(1, 3, SQUARE);
      const marked = near(grown.board, grown.lastMove);
      expect(marked.get(at(3, 3))).toBe(0);
      expect(marked.get(at(2, 6))).toBe(1);
      expect(marked.has(at(1, 0))).toBe(false);
    });

    it("show the place at the first level of the hint, with its blocks lettered", { timeout: FOLLOWING_TIMEOUT }, () => {
      const { def, problem, state, lastMove } = loadBoard("", "evolmino/6/6/0660000f02000000080o756zp#1uJJud3VrGH7");
      const hint = findHint(def, problem, state, { lastMove });
      const view = presentHint(def, problem, state, hint, 1, undefined, lastMove);
      expect(view.paragraphs.at(-1)).toBe("仮 は、ブロック A が広がれるマスです。引き続き、A がどこまで広がるかを調べます。");
      expect(view.highlights.map((h) => h.label)).toEqual(["A", "仮"]);
    });
  });

  it("tell a board that takes an assumption by one alone, each of its steps by a technique", { timeout: FOLLOWING_TIMEOUT }, () => {
    const { def, problem, state, lastMove } = loadBoard("", "evolmino/6/6/0660000f02000000080o756zp#1uJJud3VrGH7");
    const hint = findHint(def, problem, state, { lastMove });
    const steps = hint.type === "hypothesis" ? hint.hypothesis.steps : [];
    expect(steps.map((step) => step.techniqueId)).toContain("evolmino.no-fit");
    expect(steps.filter((step) => step.assumed)).toEqual([]);
  });
});
