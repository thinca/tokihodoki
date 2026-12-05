import type { Grid } from "../core/grid.ts";
import type { Highlight } from "../core/types.ts";
import type { SvgBuilder } from "./svg.ts";

export function drawHighlights(svg: SvgBuilder, grid: Grid, highlights: Highlight[]): void {
  svg.group("highlight-cells", () => {
    for (const h of highlights) {
      if (h.kind !== "cell") continue;
      const { r, c } = grid.cellPosition(h.index);
      svg.rect(c, r, 1, 1, { class: `hl hl-${h.role}` });
    }
  });
  svg.group("highlight-edges", () => {
    for (const h of highlights) {
      if (h.kind === "edge") {
        const { r, c, horizontal } = grid.edgePosition(h.index);
        if (horizontal) svg.line(c, r, c + 1, r, { class: `hl-edge hl-${h.role}` });
        else svg.line(c, r, c, r + 1, { class: `hl-edge hl-${h.role}` });
      } else if (h.kind === "vertex") {
        const { r, c } = grid.vertexPosition(h.index);
        svg.circle(c, r, 0.16, { class: `hl-vertex hl-${h.role}` });
      }
    }
  });
  svg.group("highlight-labels", () => {
    const drawn = new Set<string>();
    for (const h of highlights) {
      if (!h.label) continue;
      const [x, y] = labelPosition(grid, h);
      const key = `${x},${y}`;
      if (drawn.has(key)) continue;
      drawn.add(key);
      svg.circle(x, y, 0.2, { class: "hl-label" });
      svg.text(x, y, h.label, { class: "hl-label-text" });
    }
  });
}

/** Beside the element rather than on it, so that the mark on the element stays visible. */
function labelPosition(grid: Grid, h: Highlight): [number, number] {
  if (h.kind === "cell") {
    const { r, c } = grid.cellPosition(h.index);
    return [c + 0.22, r + 0.22];
  }
  if (h.kind === "edge") {
    const { r, c, horizontal } = grid.edgePosition(h.index);
    return horizontal ? [c + 0.5, r - 0.25] : [c - 0.25, r + 0.5];
  }
  const { r, c } = grid.vertexPosition(h.index);
  return [c + 0.25, r - 0.25];
}
