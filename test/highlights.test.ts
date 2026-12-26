import { describe, expect, it } from "vitest";
import { Grid } from "../src/core/grid.ts";
import { boundary, cellGroups, drawHighlights, labelPlace, letteredGroups } from "../src/ui/highlights.ts";
import type { SvgBuilder } from "../src/ui/svg.ts";
import type { Highlight } from "../src/core/types.ts";
import { FOLLOWING_TIMEOUT, boards, hintViews } from "./hint-views.ts";

const cell = (index: number, label?: string): Highlight => ({ kind: "cell", index, role: "reason", label });

describe("a shape compared with a room", () => {
  it("is filled over the room and over a way joining it, none of them framed", () => {
    const drawn: string[] = [];
    const svg = {
      group: (_name: string, draw: () => void) => draw(),
      rect: (x: number, y: number, _w: number, _h: number, attrs: { class: string }) => drawn.push(`${attrs.class} ${y},${x}`),
      line: (..._: unknown[]) => drawn.push("line"),
      circle: () => drawn.push("circle"),
      text: () => drawn.push("text"),
    } as unknown as SvgBuilder;
    const grid = new Grid(3, 2);
    const fill = (index: number, role: "shape" | "room" | "way"): Highlight => ({ kind: "cell", index, role });
    drawHighlights(svg, { grid, edgeSegment: (e) => grid.edgeSegment(e) }, [fill(0, "shape"), fill(3, "way"), fill(1, "room"), fill(4, "room")]);
    expect(drawn).toEqual(["hl-fill hl-room 0,1", "hl-fill hl-room 1,1", "hl-fill hl-way 1,0", "hl-fill hl-shape 0,0"]);
  });
});

describe("the frame around the cells to look at", () => {
  const framed = (grid: Grid, highlights: Highlight[]) => {
    const frames: [number, number][][] = [];
    const svg = { group: (_name: string, draw: () => void) => draw(), polygon: (points: [number, number][]) => frames.push(points) } as unknown as SvgBuilder;
    drawHighlights(svg, { grid, edgeSegment: (e) => grid.edgeSegment(e) }, highlights);
    const holds = (points: [number, number][], x: number, y: number) =>
      points.reduce((odd, [x1, y1], i) => {
        const [x2, y2] = points[(i + 1) % points.length];
        return y1 > y !== y2 > y && x < x1 + ((y - y1) * (x2 - x1)) / (y2 - y1) ? !odd : odd;
      }, false);
    const held = Array.from({ length: grid.rows * grid.cols }, (_, i) => i).filter((i) => {
      const { r, c } = grid.cellPosition(i);
      return frames.filter((points) => holds(points, c + 0.5, r + 0.5)).length % 2 === 1;
    });
    return { frames: frames.length, held };
  };

  it.each([
    ["two cells apart", [2, 12], 2],
    ["two cells touching at a corner", [0, 6], 2],
    ["a bent room", [0, 5, 10, 11], 1],
    ["a ring, framed around its hole too", [0, 1, 2, 5, 7, 10, 11, 12], 2],
    ["cells touching at a corner within a room", [1, 2, 5, 7, 10, 11, 12], 1],
  ])("holds those cells and no others: %s", (_, cells, count) => {
    expect(framed(new Grid(5, 4), cells.map((index) => ({ kind: "cell", index, role: "focus" })))).toEqual({ frames: count, held: cells });
  });

  it("keeps clear of the cells by its margin", () => {
    expect(boundary(new Grid(3, 3), [4], 0.5)).toEqual([[[2.5, 0.5], [2.5, 2.5], [0.5, 2.5], [0.5, 0.5]]]);
  });
});

describe("a letter over cells lying apart", () => {
  const grid = new Grid(5, 1);
  const carried = (highlights: Highlight[]) => [...letteredGroups(cellGroups(grid, highlights))].map((group) => group.map((h) => h.index));

  it("is drawn on each of the places sharing it", () => {
    expect(carried([cell(0, "A"), cell(2, "A"), cell(3, "A")])).toEqual([[0], [2, 3]]);
  });

  it("is drawn once, on the largest part, for one place lying in parts", () => {
    const part = (index: number): Highlight => ({ ...cell(index, "A"), whole: true });
    expect(carried([part(0), part(2), part(3), cell(4, "B")])).toEqual([[2, 3], [4]]);
    expect(carried([part(0), part(2)])).toEqual([[0]]);
  });

  it.each(boards().filter((board) => board.def.id === "evolmino").map((board) => [board.name, board] as const))("names the cells a block may spread over once in the hints of %s", { timeout: FOLLOWING_TIMEOUT }, (_, board) => {
    const twice: string[] = [];
    for (const { hint, level, step, view } of hintViews(board)) {
      const text = view.paragraphs.map((p) => (typeof p === "string" ? p : p.filter((part) => typeof part === "string").join(""))).join("");
      const lettered = [...letteredGroups(cellGroups(board.problem.grid, view.highlights.filter((h) => h.role === "reason" || h.role === "target")))];
      for (const [, label] of text.matchAll(/広がれるマス ([A-Z])(?![A-Za-z])/g)) {
        const count = lettered.filter((group) => group[0].label === label).length;
        if (count !== 1) twice.push(`hint ${hint}, level ${level}, step ${step}: ${label} drawn ${count} times`);
      }
    }
    expect([...new Set(twice)]).toEqual([]);
  });
});

describe("the label of a group of cells", () => {
  it("goes by the first cell no other label names", () => {
    const room = [0, 1, 2, 3].map((i) => cell(i, "A"));
    expect(labelPlace(room, [...room, cell(0, "B"), cell(1, "?")]).index).toBe(2);
  });

  it("goes by the first cell when every cell has another label", () => {
    const room = [0, 1].map((i) => cell(i, "A"));
    expect(labelPlace(room, [...room, cell(0, "B"), cell(1, "C")]).index).toBe(0);
  });

  it.each(boards().map((board) => [board.name, board] as const))("never shares a cell with another label in the hints of %s", { timeout: FOLLOWING_TIMEOUT }, (_, board) => {
    const shared: string[] = [];
    for (const { hint, level, step, view } of hintViews(board)) {
      const marks = view.highlights.filter((h) => h.kind === "cell" && h.label && h.role !== "error" && h.role !== "focus");
      for (const label of new Set(marks.map((h) => h.label))) {
        const group = marks.filter((h) => h.label === label).sort((a, b) => a.index - b.index);
        if (group.length < 2) continue;
        const at = labelPlace(group, view.highlights).index;
        const others = marks.filter((h) => h.index === at && h.label !== label && marks.filter((m) => m.label === h.label).length === 1);
        if (others.length > 0) shared.push(`hint ${hint}, level ${level}, step ${step}: ${label} with ${others.map((h) => h.label).join("")}`);
      }
    }
    expect(shared).toEqual([]);
  });
});
