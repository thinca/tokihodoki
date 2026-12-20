import { describe, expect, it } from "vitest";
import { Grid } from "../src/core/grid.ts";
import { drawHighlights, labelPlace } from "../src/ui/highlights.ts";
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
