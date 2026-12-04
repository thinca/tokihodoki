import type { Grid } from "../core/grid.ts";
import type { Highlight, InputHandler, Layer, Problem, ViewContext } from "../core/types.ts";
import type { SvgBuilder } from "../ui/svg.ts";

export function drawGridLines(svg: SvgBuilder, grid: Grid): void {
  svg.group("grid", () => {
    for (let r = 1; r < grid.rows; r++) svg.line(0, r, grid.cols, r, { class: "grid-line" });
    for (let c = 1; c < grid.cols; c++) svg.line(c, 0, c, grid.rows, { class: "grid-line" });
    svg.rect(0, 0, grid.cols, grid.rows, { class: "grid-frame" });
  });
}

/** CSS class for an answer element, marking values entered in trial mode. */
export function answerClass(base: string, view: ViewContext<Problem>, layer: Layer, index: number): string {
  return view.isTrial(layer, index) ? `${base} trial` : base;
}

export function cellHighlights(cells: Iterable<number>, role: Highlight["role"]): Highlight[] {
  return [...cells].map((index) => ({ kind: "cell", index, role }));
}

/**
 * Input for puzzles where each cell takes one of two marks.
 * The primary button toggles `primaryValue`, the secondary one toggles `secondaryValue`.
 * Dragging paints the value decided at the first cell.
 */
export function createCellToggleInput<P extends Problem>(
  primaryValue: number,
  secondaryValue: number,
  isEditable: (problem: P, cell: number) => boolean,
): InputHandler<P> {
  let paint: { value: number; last: number } | null = null;

  const paintAt = (ctx: Parameters<InputHandler<P>["pointerDown"]>[0], x: number, y: number) => {
    if (!paint) return;
    const cell = ctx.problem.grid.cellAt(x, y);
    if (cell < 0 || cell === paint.last || !isEditable(ctx.problem, cell)) return;
    paint.last = cell;
    ctx.apply([{ layer: "cells", index: cell, value: paint.value }]);
  };

  return {
    pointerDown(ctx, pointer) {
      const cell = ctx.problem.grid.cellAt(pointer.x, pointer.y);
      if (cell < 0 || !isEditable(ctx.problem, cell)) return;
      const target = pointer.button === "primary" ? primaryValue : secondaryValue;
      const value = ctx.state.cells[cell] === target ? 0 : target;
      paint = { value, last: -1 };
      paintAt(ctx, pointer.x, pointer.y);
    },
    pointerMove(ctx, pointer) {
      paintAt(ctx, pointer.x, pointer.y);
    },
    pointerUp() {
      paint = null;
    },
  };
}
