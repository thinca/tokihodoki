import { describe, expect, it } from "vitest";
import { labelPlace } from "../src/ui/highlights.ts";
import type { Highlight } from "../src/core/types.ts";
import { boards, hintViews } from "./hint-views.ts";

const cell = (index: number, label?: string): Highlight => ({ kind: "cell", index, role: "reason", label });

describe("the label of a group of cells", () => {
  it("goes by the first cell no other label names", () => {
    const room = [0, 1, 2, 3].map((i) => cell(i, "A"));
    expect(labelPlace(room, [...room, cell(0, "B"), cell(1, "?")]).index).toBe(2);
  });

  it("goes by the first cell when every cell has another label", () => {
    const room = [0, 1].map((i) => cell(i, "A"));
    expect(labelPlace(room, [...room, cell(0, "B"), cell(1, "C")]).index).toBe(0);
  });

  it("never shares a cell with another label in the hints of the samples", () => {
    const shared: string[] = [];
    for (const board of boards()) {
      for (const { board: name, hint, level, step, view } of hintViews(board)) {
        const marks = view.highlights.filter((h) => h.kind === "cell" && h.label && h.role !== "error" && h.role !== "focus");
        for (const label of new Set(marks.map((h) => h.label))) {
          const group = marks.filter((h) => h.label === label).sort((a, b) => a.index - b.index);
          if (group.length < 2) continue;
          const at = labelPlace(group, view.highlights).index;
          const others = marks.filter((h) => h.index === at && h.label !== label && marks.filter((m) => m.label === h.label).length === 1);
          if (others.length > 0) shared.push(`${name} hint ${hint}, level ${level}, step ${step}: ${label} with ${others.map((h) => h.label).join("")}`);
        }
      }
    }
    expect(shared).toEqual([]);
  });
});
