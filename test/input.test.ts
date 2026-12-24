import { describe, expect, it } from "vitest";
import { Grid } from "../src/core/grid.ts";
import { parsePzprUrl } from "../src/core/pzpr-url.ts";
import type { Change, InputAction } from "../src/core/types.ts";
import { createEdgeInput, nextMarkValue } from "../src/puzzles/common.ts";
import { findPuzzleByPzprId } from "../src/puzzles/registry.ts";
import { BoardZoom } from "../src/ui/board-zoom.ts";
import { dragPath } from "../src/ui/svg.ts";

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

describe("createEdgeInput", () => {
  const grid = new Grid(3, 2);
  const problem = { grid };
  const drag = (points: [number, number][], action: InputAction, options: Parameters<typeof createEdgeInput>[1] = { acrossCells: true }) => {
    const edges = new Array(grid.edgeCount).fill(0);
    const input = createEdgeInput<typeof problem>({ primary: "線", secondary: "×" }, options);
    const state = { cells: [], edges, notes: [] };
    const ctx = {
      problem,
      state,
      cursor: null,
      notes: false,
      setCursor() {},
      apply(changes: Change[]) {
        for (const ch of changes) state.edges[ch.index] = ch.value;
      },
    };
    input.pointerDown(ctx, { x: points[0][0], y: points[0][1], action });
    for (const [x, y] of points.slice(1)) input.pointerMove!(ctx, { x, y, action });
    input.pointerUp!(ctx);
    return state.edges.flatMap((v, e) => (v ? [`${grid.edgeCells[e].join("-")}:${v}`] : []));
  };

  it("draws lines across the sides of the cells a drag passes", () => {
    expect(drag([[0.5, 0.5], [1.5, 0.5], [1.5, 1.5]], "primary")).toEqual(["1-4:1", "0-1:1"]);
  });

  it("marks the sides it passes with a secondary drag", () => {
    expect(drag([[0.5, 0.5], [1.5, 0.5]], "secondary")).toEqual(["0-1:2"]);
  });

  it("toggles the side beside a tap, also one that slips a little", () => {
    expect(drag([[0.9, 0.5]], "primary")).toEqual(["0-1:1"]);
    expect(drag([[1, 0.6], [1.1, 0.7]], "primary", {})).toEqual(["0-1:1"]);
  });

  it("takes a press slid away without passing a side as given up", () => {
    expect(drag([[0.1, 0.5], [-0.2, 0.5]], "primary")).toEqual([]);
    expect(drag([[0.05, 0.5], [-0.6, 0.5]], "primary", {})).toEqual([]);
    expect(drag([[0.4, 0.4], [-0.3, -0.3]], "secondary", {})).toEqual([]);
  });

  it("marks every edge a secondary drag passes along them, whichever way it goes", () => {
    const corners: [number, number][] = [[0, 1], [1, 1], [2, 1], [3, 1]];
    const row = ["0-3:2", "1-4:2", "2-5:2"];
    const along = (points: [number, number][]) => drag(points.flatMap(([x, y]): [number, number][] => [[x, y], [x + 0.5, y]]).slice(0, -1), "secondary", {});
    expect(along(corners)).toEqual(row);
    expect(drag([[3, 1], [2.5, 1], [2, 1], [1.5, 1], [1, 1], [0.5, 1], [0, 1]], "secondary", {})).toEqual(row);
    expect(drag([[0.5, 1], [1.5, 1], [2.5, 1]], "secondary", {})).toEqual(row);
    expect(drag([[0.6, 0.5], [1, 0.5], [1.6, 0.5]], "secondary", {})).toEqual(["0-1:2"]);
    expect(drag([[1, 1], [0.5, 1], [0, 1]], "secondary", {})).toEqual(["0-3:2"]);
  });

  it("misses nothing on the way of a pointer seen only now and then", () => {
    const seen = [{ x: 0.5, y: 0.6 }, { x: 2.5, y: 0.5 }, { x: 2.4, y: 1.5 }];
    const path = [seen[0], ...dragPath(seen)].map(({ x, y }): [number, number] => [x, y]);
    expect(path.at(-1)).toEqual([2.4, 1.5]);
    expect(drag(path, "primary").sort()).toEqual(["0-1:1", "1-2:1", "2-5:1"]);
  });
});

describe("dragging and tapping as in puzz.link", () => {
  const drag = (url: string, points: [number, number][], action: InputAction, marked: Change[] = []) => {
    const parsed = parsePzprUrl(url)!;
    const def = findPuzzleByPzprId(parsed.pid)!;
    const problem = def.decode(parsed);
    const state = def.createState(problem);
    for (const ch of marked) state[ch.layer][ch.index] = ch.value;
    const applied: string[] = [];
    const ctx = {
      problem,
      state,
      cursor: null,
      notes: false,
      setCursor() {},
      apply(changes: Change[]) {
        for (const { layer, index, value } of changes.filter((ch) => def.isEditable(problem, ch.layer, ch.index))) {
          state[layer][index] = value;
          applied.push(layer === "edges" ? `${problem.grid.edgeCells[index].join("-")}:${value}` : `${layer} ${index}:${value}`);
        }
      },
    };
    const [first, ...rest] = points.map(([x, y]) => ({ x, y, action }));
    def.input.pointerDown(ctx, first);
    for (const point of rest) def.input.pointerMove?.(ctx, point);
    def.input.pointerUp?.(ctx);
    return applied;
  };
  const row: [number, number][] = [[0.5, 0.5], [1.5, 0.5], [2.5, 0.5], [3.5, 0.5]];
  const cell = (index: number, value: number): Change => ({ layer: "cells", index, value });

  it.each(["slither/4/4/j", "mashu/4/4/00000", "numlin/4/4/v"])("leaves lines to drags and crosses to taps on touch screens: %s", (url) => {
    expect(drag(url, [[1, 0.5]], "cycle")).toEqual(["0-1:2"]);
    expect(drag(url, [[1, 0.5]], "primary")).toEqual(["0-1:1"]);
    expect(drag(url, [[1, 0.5]], "secondary")).toEqual(["0-1:2"]);
    const line: [number, number][] = url.startsWith("slither") ? [[1, 0], [1, 1]] : row.slice(0, 2);
    expect(drag(url, line, "cycle")).toEqual(["0-1:1"]);
  });

  it("draws the auxiliary lines of Shikaku with a primary drag from inside a cell, and borders from its sides", () => {
    expect(drag("shikaku/4/4/v", row, "primary")).toEqual(["0-1:2", "1-2:2", "2-3:2"]);
    expect(drag("shikaku/4/4/v", [[1, 0], [1, 1]], "primary")).toEqual(["0-1:1"]);
    expect(drag("shikaku/4/4/v", [[1, 0.5]], "primary")).toEqual(["0-1:1"]);
  });

  it("draws the auxiliary lines of Shikaku with a finger that starts off the middle of a cell", () => {
    const along = (from: [number, number], dx: number, dy: number) => dragPath(Array.from({ length: 21 }, (_, i) => ({ x: from[0] + (dx * i) / 20, y: from[1] + (dy * i) / 20 }))).map(({ x, y }): [number, number] => [x, y]);
    const url = "shikaku/4/4/v";
    for (const from of [[1.15, 1.5], [1.5, 1.5], [1.85, 1.55]] as [number, number][]) expect(drag(url, [from, ...along(from, 1, 0)], "cycle")).toEqual(["5-6:2"]);
    for (const from of [[1.5, 1.1], [1.45, 1.9]] as [number, number][]) expect(drag(url, [from, ...along(from, 0, 1)], "cycle")).toEqual(["5-9:2"]);
    for (const from of [[1, 1], [1.2, 1.2], [0.9, 0.8]] as [number, number][]) expect(drag(url, [from, ...along(from, 1, 0)], "cycle")).toEqual(["1-5:1"]);
  });

  it("shades every other cell of a drag in Heyawake, and marks white around the shaded ones", () => {
    const url = "heyawake/4/4/000000";
    expect(drag(url, row, "primary")).toEqual(["cells 0:1", "cells 2:1"]);
    expect(drag(url, row, "secondary", [cell(1, 1)])).toEqual(["cells 0:2", "cells 2:2", "cells 3:2"]);
    expect(drag(url, row, "primary", [cell(0, 1), cell(2, 1)])).toEqual(["cells 0:0", "cells 1:0", "cells 2:0", "cells 3:0"]);
  });

  it("puts one bulb of Light Up with a drag, and fades a number tapped", () => {
    const url = "akari/4/4/1v";
    expect(drag(url, row.slice(1), "primary")).toEqual(["cells 1:1"]);
    expect(drag(url, row, "primary")).toEqual([]);
    expect(drag(url, row, "secondary")).toEqual(["cells 1:2", "cells 2:2", "cells 3:2"]);
    expect(drag(url, [[0.5, 0.5]], "primary")).toEqual(["notes 0:1"]);
    expect(drag(url, [[0.5, 0.5]], "secondary", [{ layer: "notes", index: 0, value: 1 }])).toEqual(["notes 0:0"]);
  });

  it("goes on from a cell that cannot be changed as from an empty one", () => {
    const url = "nurikabe/4/4/3u";
    expect(drag(url, row, "primary")).toEqual(["cells 1:1", "cells 2:1", "cells 3:1"]);
    expect(drag(url, row, "secondary")).toEqual(["cells 1:2", "cells 2:2", "cells 3:2"]);
    expect(drag(url, row, "cycle")).toEqual(["cells 1:2", "cells 2:2", "cells 3:2"]);
    expect(drag(url, [[0.5, 0.5]], "primary")).toEqual([]);
  });
});

describe("BoardZoom", () => {
  it("keeps the size of the container while the board is enlarged, however slowly the fingers part", () => {
    const board = {
      style: { width: "" },
      getBoundingClientRect: () => ({ left: 0, top: 0, width: parseFloat(board.style.width || "400"), height: parseFloat(board.style.width || "400") }),
    };
    const container = {
      style: { width: "", height: "" },
      classList: { toggle() {} },
      scrollLeft: 0,
      scrollTop: 0,
      getBoundingClientRect: () => {
        const { width, height } = board.getBoundingClientRect();
        return { width: parseFloat(container.style.width) || width, height: parseFloat(container.style.height) || height };
      },
    };
    const zoom = new BoardZoom(container as unknown as HTMLElement, board as unknown as SVGSVGElement);
    const pinch = (apart: number) => zoom.move({ x: 200 - apart / 2, y: 200 }, { x: 200 + apart / 2, y: 200 });
    zoom.begin({ x: 150, y: 200 }, { x: 250, y: 200 });
    for (let apart = 101; apart <= 200; apart++) pinch(apart);
    expect(board.getBoundingClientRect().width).toBe(800);
    expect(container.getBoundingClientRect()).toEqual({ width: 400, height: 400 });
    for (let apart = 200; apart >= 100; apart--) pinch(apart);
    expect([board.style.width, container.style.width, container.style.height]).toEqual(["", "", ""]);
  });
});
