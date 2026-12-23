import { describe, expect, it } from "vitest";
import { Grid } from "../src/core/grid.ts";
import { slideStops } from "../src/puzzles/common.ts";
import { drawHighlights, drawSlide } from "../src/ui/highlights.ts";
import type { SvgBuilder } from "../src/ui/svg.ts";

describe("the stops of a shape slid over a room", () => {
  const grid = new Grid(4, 3);
  // A room of two rows and three columns without its top right cell, in the right of the board.
  const room = [grid.cell(0, 1), grid.cell(0, 2), grid.cell(1, 1), grid.cell(1, 2), grid.cell(1, 3)];

  it("are the shifts keeping the shape within the rows and columns of the room, each with the cells it lays outside", () => {
    const domino = [grid.cell(2, 0), grid.cell(2, 1)];
    expect(slideStops(grid, domino, room)).toEqual([
      { dr: -2, dc: 1, off: [] },
      { dr: -2, dc: 2, off: [grid.cell(2, 1)] },
      { dr: -1, dc: 1, off: [] },
      { dr: -1, dc: 2, off: [] },
    ]);
    const column = [grid.cell(1, 0), grid.cell(2, 0)];
    expect(slideStops(grid, column, room)).toEqual([
      { dr: -1, dc: 1, off: [] },
      { dr: -1, dc: 2, off: [] },
      { dr: -1, dc: 3, off: [grid.cell(1, 0)] },
    ]);
  });

  it("make none for a shape taller or wider than the room", () => {
    expect(slideStops(grid, [grid.cell(0, 0), grid.cell(1, 0), grid.cell(2, 0)], room)).toEqual([]);
  });
});

describe("the copy of a shape at a stop of a slide", () => {
  it("is drawn moved to the stop, with a cross on each cell the stop lays outside the room", () => {
    const drawn: string[] = [];
    const attributes = new Map<string, string>();
    const group = (name: string, draw: () => void) => {
      drawn.push(`<${name}>`);
      draw();
      drawn.push(`</${name}>`);
      return { setAttribute: (key: string, value: string) => attributes.set(`${name} ${key}`, value) };
    };
    const svg = {
      unit: 10,
      group,
      rect: (x: number, y: number, _w: number, _h: number, attrs: { class: string }) => drawn.push(`${attrs.class} ${y},${x}`),
      line: (..._: unknown[]) => drawn.push("line"),
      cross: (x: number, y: number, _size: number, attrs: { class: string }) => drawn.push(`${attrs.class} ${y},${x}`),
    } as unknown as SvgBuilder;
    const grid = new Grid(4, 3);
    drawSlide(svg, grid, [grid.cell(2, 0), grid.cell(2, 1)], { dr: -2, dc: 2, off: [grid.cell(2, 1)] });
    expect(drawn.filter((d) => d !== "line")).toEqual(["<slide-copy>", "hl-fill hl-slide 2,0", "hl-fill hl-slide 2,1", "<slide-marks>", "hl-slide-off 2.5,1.5", "</slide-marks>", "</slide-copy>"]);
    // The frame runs once around the two cells.
    expect(drawn.filter((d) => d === "line").length).toBe(6);
    expect(attributes.get("slide-copy transform")).toBe("translate(20 -20)");
  });

  it("lies under the edge of the room and under the letters, which stay readable over it", () => {
    const groups: string[] = [];
    const svg = {
      unit: 10,
      group: (name: string, draw: () => void) => {
        groups.push(name);
        draw();
        return { setAttribute: () => {} };
      },
      rect: () => {},
      line: () => {},
      circle: () => {},
      text: () => {},
      cross: () => {},
    } as unknown as SvgBuilder;
    const grid = new Grid(4, 3);
    const highlights = [
      { kind: "cell" as const, index: grid.cell(0, 2), role: "room" as const },
      { kind: "cell" as const, index: grid.cell(2, 0), role: "shape" as const },
      { kind: "cell" as const, index: grid.cell(0, 2), role: "reason" as const, label: "B" },
    ];
    expect(drawHighlights(svg, { grid, edgeSegment: (e) => grid.edgeSegment(e) }, highlights, { shape: [grid.cell(2, 0)], stop: { dr: -2, dc: 2, off: [] } })).not.toBeNull();
    expect(groups.filter((name) => name.startsWith("slide") || name === "highlight-fills" || name === "highlight-labels")).toEqual(["highlight-fills", "slide-copy", "slide-marks", "slide-room", "highlight-labels"]);
    // Before it is moved, the room has its edge and there is no copy.
    groups.length = 0;
    expect(drawHighlights(svg, { grid, edgeSegment: (e) => grid.edgeSegment(e) }, highlights, { shape: [grid.cell(2, 0)] })).toBeNull();
    expect(groups.filter((name) => name.startsWith("slide"))).toEqual(["slide-room"]);
  });
});
