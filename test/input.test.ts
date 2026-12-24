import { describe, expect, it } from "vitest";
import { Grid } from "../src/core/grid.ts";
import type { Change, InputAction } from "../src/core/types.ts";
import { createEdgeInput, nextMarkValue } from "../src/puzzles/common.ts";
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
