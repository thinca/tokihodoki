import { describe, expect, it } from "vitest";
import { decodeBoard, encodeBoard } from "../src/core/board-code.ts";
import { findHint } from "../src/core/engine.ts";
import { withEvidentMarks } from "../src/core/evident-marks.ts";
import type { Change, InputAction } from "../src/core/types.ts";
import { CROSS, LINE } from "../src/puzzles/center-lines.ts";
import { yajilin } from "../src/puzzles/yajilin/index.ts";
import { BLACK, decodeArrowNumbers, encodeArrowNumbers, type Clue } from "../src/puzzles/yajilin/model.ts";
import { solveYajilin } from "../src/puzzles/yajilin/solver.ts";
import { yajilinExample, yajilinTechniques } from "../src/puzzles/yajilin/techniques.ts";
import type { SvgBuilder } from "../src/ui/svg.ts";

type Pair = [[number, number], [number, number]];

/** What the technique decides, as "r,c black|white" for cells and "r,c-r,c line|cross" for links. */
function deduce(id: string, rows: string[][], lines: Pair[] = []): string[] {
  const { problem, state } = yajilinExample(rows, [], lines);
  const { grid } = problem;
  const technique = yajilinTechniques.find((t) => t.id === id)!;
  return [...technique.find(problem, state)]
    .flatMap((d) => d.changes)
    .map((ch) => {
      if (ch.layer === "cells") {
        const { r, c } = grid.cellPosition(ch.index);
        return `${r},${c} ${ch.value === BLACK ? "black" : "white"}`;
      }
      const [a, b] = grid.edgeCells[ch.index].map((c) => grid.cellPosition(c));
      return `${a.r},${a.c}-${b.r},${b.c} ${ch.value === 1 ? "line" : "cross"}`;
    })
    .sort();
}

const row = (s: string) => s.split(" ");

describe("yajilin decoding", () => {
  it("round-trips clues of every kind and the runs between them", () => {
    const clues: (Clue | null)[] = [{ direction: 0, count: 2 }, null, null, { direction: 3, count: -1 }, { direction: 1, count: 20 }, { direction: -1, count: -2 }, ...new Array(30).fill(null), { direction: 2, count: 0 }];
    expect(decodeArrowNumbers(encodeArrowNumbers(clues), clues.length)).toEqual(clues);
  });
});

describe("yajilin rules", () => {
  const lines: Pair[] = [
    [[0, 1], [0, 2]],
    [[0, 2], [1, 2]],
    [[1, 2], [1, 3]],
    [[1, 3], [2, 3]],
    [[2, 3], [2, 2]],
    [[2, 2], [2, 1]],
    [[2, 1], [2, 0]],
    [[2, 0], [1, 0]],
    [[1, 0], [1, 1]],
    [[1, 1], [0, 1]],
  ];

  it("takes a loop through every cell but the black ones and the clues as solved", () => {
    const { problem, state } = yajilinExample([row(">1 . . #"), row(". . . ."), row(". . . .")], [], lines);
    expect(yajilin.check(problem, state)).toEqual({ solved: true, errors: [] });
  });

  it("is not solved by the loop alone, and hints then tell the cells to shade", () => {
    for (const left of [".", "o"]) {
      const { problem, state } = yajilinExample([row(`>1 . . ${left}`), row(". . . ."), row(". . . .")], [], lines);
      const corner = problem.grid.cell(0, 3);
      const { solved, errors } = yajilin.check(problem, state);
      expect(solved).toBe(false);
      expect(errors.at(-1)?.highlights).toEqual([{ kind: "cell", index: corner, role: "error" }]);
      if (left === "o") continue;
      const hint = findHint(yajilin, problem, state);
      expect(hint.type === "deduction" && hint.deduction.changes).toEqual([{ layer: "cells", index: corner, value: BLACK }]);
    }
  });

  it("takes no black cell with a line through it", () => {
    const loop: Pair[] = [[[0, 0], [0, 1]], [[0, 1], [1, 1]], [[1, 1], [1, 0]], [[1, 0], [0, 0]]];
    const { problem, state } = yajilinExample([row(". ."), row(". .")], [], loop);
    expect(yajilin.check(problem, state).solved).toBe(true);
    state.cells[problem.grid.cell(1, 1)] = BLACK;
    expect(yajilin.check(problem, state).solved).toBe(false);
  });

  it("finds two black cells side by side", () => {
    const { problem, state } = yajilinExample([row("# # ."), row(". . ."), row(". . .")], []);
    expect(yajilin.findContradiction(problem, state)?.message).toBe("黒マスが隣り合っています。");
  });

  it("finds an arrow seeing more black cells than its number", () => {
    const { problem, state } = yajilinExample([row(">0 # ."), row(". . ."), row(". . .")], []);
    expect(yajilin.findContradiction(problem, state)?.message).toBe("矢印の先の黒マスが数字より多くなっています。");
  });
});

describe("yajilin solver", () => {
  it("solves a small board and tells a board without a solution", () => {
    const solvable = yajilinExample([row(">1 . . ."), row(". . . ."), row(". . . .")], []);
    const result = solveYajilin(solvable.problem, yajilin.createState(solvable.problem), 10000);
    expect(["solved", "multiple"]).toContain(result.status);
    expect(yajilin.check(solvable.problem, result.state).solved).toBe(true);
    const none = yajilinExample([row(">3 . . ."), row(". . . ."), row(". . . .")], []);
    expect(solveYajilin(none.problem, yajilin.createState(none.problem), 10000).status).toBe("contradiction");
  });
});

describe("yajilin techniques", () => {
  it("marks white the cells beside a black cell", () => {
    expect(deduce("yajilin.black-around", [row(". . ."), row(". # ."), row(". . .")])).toEqual(["0,1 white", "1,0 white", "1,2 white", "2,1 white"]);
  });

  it("shades a cell the loop cannot go in and out of", () => {
    expect(deduce("yajilin.no-room", [row(". >0 ."), row(">0 . ."), row(". . .")])).toEqual(["0,0 black", "0,2 black", "2,0 black"]);
  });

  it("draws the line through the only two ways a white cell has", () => {
    expect(deduce("yajilin.two-ways", [row("o . ."), row(". . ."), row(". . .")])).toEqual(["0,0-0,1 line", "0,0-1,0 line"]);
  });

  it("marks white what an arrow sees beyond its number", () => {
    expect(deduce("yajilin.arrow", [row(">1 # . ."), row(". . . ."), row(". . . .")])).toEqual(["0,3 white"]);
  });

  it("shades the cells an arrow needs to keep its black cells apart", () => {
    expect(deduce("yajilin.arrow", [row(">2 . . ."), row(". . . ."), row(". . . .")])).toEqual(["0,1 black", "0,3 black"]);
  });

  it("crosses a link closing a loop that leaves out a white cell", () => {
    expect(deduce("yajilin.no-small-loop", [row(". . ."), row(". . ."), row(". . o")], [[[0, 0], [0, 1]], [[0, 1], [1, 1]], [[1, 1], [1, 0]]])).toEqual(["0,0-1,0 cross"]);
  });

  it("keeps white a cell whose neighbor the loop could not pass if it were black", () => {
    expect(deduce("yajilin.black-blocks", [row(". . . ."), row(">0 . . ."), row(". . . .")])).toEqual(["0,1 white", "0,2 white", "1,3 white", "2,1 white", "2,2 white"]);
  });

  it("draws no line between two cells an arrow needs a black cell among", () => {
    expect(deduce("yajilin.arrow-link", [row(">2 . . . ."), row(". . . . ."), row(". . . . .")])).toEqual(["0,1-0,2 cross", "0,3-0,4 cross"]);
  });
});

it("reads the links to a black cell as having no line without marking them", () => {
  const { problem, state } = yajilinExample([row(". . ."), row(". # ."), row(". . .")], []);
  const links = problem.grid.cellEdges[4];
  expect(links.map((e) => state.edges[e])).toEqual([0, 0, 0, 0]);
  const read = withEvidentMarks(yajilin, problem, state);
  expect(links.map((e) => read.edges[e])).toEqual([2, 2, 2, 2]);
});

describe("yajilin clues", () => {
  const isFaded = (rows: string[][], lines: Pair[] = [], marked: number[] = []) => {
    const { problem, state } = yajilinExample(rows, [], lines);
    const classes: string[] = [];
    const svg = new Proxy({}, { get: (_, name) => (...args: unknown[]) => (name === "group" ? (args[1] as () => void)() : name === "text" && classes.push((args[3] as { class: string }).class)) }) as SvgBuilder;
    for (const c of marked) state.notes[c] = 1;
    yajilin.draw(svg, { problem, state, cursor: null, hypothetical: false, isTrial: () => false });
    return classes.map((name) => name === "clue satisfied");
  };

  it("fades once its black cells are there and none of the rest can be black", () => {
    expect(isFaded([row(">1 . # . o"), row(". . . . .")])).toEqual([true]);
    expect(isFaded([row(">1 . # . ."), row(". . . . .")])).toEqual([false]);
    expect(isFaded([row(">1 . # . ."), row(". . . . .")], [[[0, 4], [1, 4]]])).toEqual([true]);
    expect(isFaded([row(">2 . # . o"), row(". . . . .")])).toEqual([false]);
    expect(isFaded([row(">0 . . . ."), row(". . . . .")])).toEqual([false]);
    expect(isFaded([row("<0 . . . ."), row(". . . . .")])).toEqual([true]);
  });

  it("fades and comes back as it is tapped, leaving the cells alone", () => {
    expect(isFaded([row(">1 . . . ."), row(". . . . .")], [], [0])).toEqual([true]);
    const { problem } = yajilinExample([row(">1 . ."), row(". . .")], []);
    const state = yajilin.createState(problem);
    const tap = () => {
      const applied: Change[] = [];
      const ctx = { problem, state, cursor: null, notes: false, setCursor() {}, apply: (changes: Change[]) => void applied.push(...changes) };
      yajilin.input.pointerDown(ctx, { x: 0.5, y: 0.5, action: "primary" });
      yajilin.input.pointerUp!(ctx);
      for (const ch of applied) state[ch.layer][ch.index] = ch.value;
      return applied;
    };
    expect(tap()).toEqual([{ layer: "notes", index: 0, value: 1 }]);
    expect(tap()).toEqual([{ layer: "notes", index: 0, value: 0 }]);
  });

  it("keeps the marks of the player on a shared board", () => {
    const { problem } = yajilinExample([row(">1 . ."), row(". . .")], []);
    const state = yajilin.createState(problem);
    state.notes[0] = 1;
    expect(decodeBoard(yajilin, problem, encodeBoard(yajilin, problem, state))).toEqual(state);
  });
});

describe("yajilin taps", () => {
  const { problem } = yajilinExample([row(". . ."), row(". . >0")], []);
  const { grid } = problem;
  const between = grid.edgeBetween(0, 1);
  const drag = (points: [number, number][], action: InputAction, marked: Change[] = []) => {
    const state = yajilin.createState(problem);
    for (const ch of marked) state[ch.layer][ch.index] = ch.value;
    const applied: Change[] = [];
    const apply = (changes: Change[]) => {
      for (const ch of changes) {
        state[ch.layer][ch.index] = ch.value;
        applied.push(ch);
      }
    };
    const ctx = { problem, state, cursor: null, notes: false, setCursor() {}, apply };
    const [first, ...rest] = points.map(([x, y]) => ({ x, y, action }));
    yajilin.input.pointerDown(ctx, first);
    for (const point of rest) yajilin.input.pointerMove!(ctx, point);
    yajilin.input.pointerUp!(ctx);
    return applied;
  };
  const tap = (x: number, y: number, action: InputAction, marked: Change[] = []) => drag([[x, y]], action, marked);
  const cell = (index: number, value: number): Change => ({ layer: "cells", index, value });
  const line: Change = { layer: "edges", index: between, value: 1 };
  const cross: Change = { layer: "edges", index: between, value: 2 };

  it("crosses out the link between two cells with a secondary tap, from either side, and takes the cross back", () => {
    for (const x of [0.85, 1.15]) {
      expect(tap(x, 0.5, "secondary")).toEqual([cross]);
      expect(tap(x, 0.5, "cycleBack")).toEqual([cross]);
      expect(tap(x, 0.5, "secondary", [cross])).toEqual([{ ...cross, value: 0 }]);
    }
  });

  it("marks the cell elsewhere: inside it, at its corners, on the border and beside a clue", () => {
    expect(tap(0.7, 0.5, "secondary")).toEqual([{ layer: "cells", index: 0, value: 2 }]);
    expect(tap(0.9, 0.9, "secondary")).toEqual([{ layer: "cells", index: 0, value: 2 }]);
    expect(tap(0.1, 0.5, "secondary")).toEqual([{ layer: "cells", index: 0, value: 2 }]);
    expect(tap(1.9, 1.5, "secondary")).toEqual([{ layer: "cells", index: 4, value: 2 }]);
  });

  it("shades the cell with a primary tap even near its side", () => {
    expect(tap(0.9, 0.5, "primary")).toEqual([{ layer: "cells", index: 0, value: BLACK }]);
  });

  it("marks the cells of a secondary drag white, or takes the marks back, passing over black cells and clues", () => {
    const row: [number, number][] = [[0.5, 0.5], [1.5, 0.5], [2.5, 0.5], [2.5, 1.5], [1.5, 1.5]];
    expect(drag(row, "secondary")).toEqual([cell(0, 2), cell(1, 2), cell(2, 2), cell(4, 2)]);
    expect(drag(row, "secondary", [cell(1, BLACK)])).toEqual([cell(0, 2), cell(2, 2), cell(4, 2)]);
    expect(drag(row, "secondary", [cell(0, 2), cell(1, BLACK), cell(2, 2)])).toEqual([cell(0, 0), cell(2, 0), cell(4, 0)]);
    expect(drag(row, "cycleBack", [cell(0, 2)])).toEqual([cell(0, BLACK)]);
  });

  it("puts a single cross with a drag from between two cells", () => {
    expect(drag([[0.9, 0.5], [1.5, 0.5], [2.5, 0.5]], "secondary")).toEqual([cross]);
  });

  it("keeps lines and black cells off each other", () => {
    const across: [number, number][] = [[0.5, 0.5], [1.5, 0.5], [2.5, 0.5]];
    expect(drag(across, "primary")).toHaveLength(2);
    expect(drag(across, "primary", [cell(1, BLACK)])).toEqual([]);
    expect(tap(0.5, 0.5, "primary", [line])).toEqual([]);
    expect(tap(0.5, 0.5, "secondary", [line])).toEqual([]);
    expect(tap(0.5, 0.5, "secondary", [line, cell(0, 2)])).toEqual([cell(0, 0)]);
    expect(tap(0.5, 0.5, "cycle", [line, cell(0, BLACK)])).toEqual([cell(0, 0)]);
  });
});

it("sends a line on the only way that does not run into a dead end", () => {
  const { problem, state } = yajilinExample([row("^0 . ."), row(". . ^0"), row("^0 . .")], [], [[[0, 1], [1, 1]]]);
  const [deduction] = yajilinTechniques.find((t) => t.id === "yajilin.passing-ways")!.find(problem, state);
  const { grid } = problem;
  const down = grid.edgeBetween(grid.cell(1, 1), grid.cell(2, 1));
  const left = grid.edgeBetween(grid.cell(1, 1), grid.cell(1, 0));
  expect(deduction.changes).toEqual([
    { layer: "edges", index: down, value: LINE },
    { layer: "edges", index: left, value: CROSS },
  ]);
  expect(deduction.message).toBe("A まで来た線の進み方は 2 通りですが、1 通りはルールに反するので、残る進み方は 1 通りだけです");
  expect(deduction.waysNoun).toBe("進み方");
  expect(deduction.cases!.map((c) => c.message)).toEqual(["線が通るはずのマスで、線が行き止まりになってしまいます"]);
});
