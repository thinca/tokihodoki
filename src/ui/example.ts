import { explainDeduction } from "../core/hint-presenter.ts";
import { cloneState, geometryOf, type BoardGeometry, type Highlight, type Problem, type PuzzleDefinition, type Technique } from "../core/types.ts";
import { drawHighlights } from "./highlights.ts";
import { SvgBuilder } from "./svg.ts";

const MARGIN = 0.35;
/** Room around the elements shown, for the labels drawn beside them. */
const VIEW_MARGIN = 0.6;
/** Pixels per cell, smaller than the board. */
const CELL_SIZE = 44;

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

function extentOf({ grid, edgeSegment }: BoardGeometry, h: Highlight): Box {
  if (h.kind === "cell") {
    const { r, c } = grid.cellPosition(h.index);
    return { left: c, top: r, right: c + 1, bottom: r + 1 };
  }
  if (h.kind === "edge") {
    const [x1, y1, x2, y2] = edgeSegment(h.index);
    return { left: Math.min(x1, x2), top: Math.min(y1, y2), right: Math.max(x1, x2), bottom: Math.max(y1, y2) };
  }
  const { r, c } = grid.vertexPosition(h.index);
  return { left: c, top: r, right: c, bottom: r };
}

/**
 * Draws the example of a technique with the deduction applied, and explains it below in the words
 * of the last hint, or returns null if it has none.
 */
export function renderExample(def: PuzzleDefinition<Problem>, technique: Technique<Problem>): HTMLElement | null {
  const example = technique.example?.();
  if (!example) return null;
  const { problem, state, open = [] } = example;
  const [deduction] = technique.find(problem, state);
  if (!deduction) return null;
  const after = cloneState(state);
  for (const ch of deduction.changes) after[ch.layer][ch.index] = ch.value;
  const { grid } = problem;
  const svg = new SvgBuilder(grid.cols, grid.rows, 48, MARGIN);
  def.draw(svg, { problem, state: after, cursor: null, hypothetical: false, isTrial: () => false });
  const { paragraphs, highlights } = explainDeduction(def, deduction);
  const geometry = geometryOf(def, problem);
  drawHighlights(svg, geometry, highlights);

  // A frame on a side cut out of a larger board would read as the border of the board.
  svg.root.querySelector(".grid-frame")?.remove();
  svg.group("example-frame", () => {
    const attrs = { class: "grid-frame" };
    if (!open.includes("top")) svg.line(0, 0, grid.cols, 0, attrs);
    if (!open.includes("bottom")) svg.line(0, grid.rows, grid.cols, grid.rows, attrs);
    if (!open.includes("left")) svg.line(0, 0, 0, grid.rows, attrs);
    if (!open.includes("right")) svg.line(grid.cols, 0, grid.cols, grid.rows, attrs);
  });

  const needed = highlights.map((h) => extentOf(geometry, h));
  const view: Box = {
    left: (open.includes("left") ? Math.min(...needed.map((b) => b.left)) : 0) - VIEW_MARGIN,
    top: (open.includes("top") ? Math.min(...needed.map((b) => b.top)) : 0) - VIEW_MARGIN,
    right: (open.includes("right") ? Math.max(...needed.map((b) => b.right)) : grid.cols) + VIEW_MARGIN,
    bottom: (open.includes("bottom") ? Math.max(...needed.map((b) => b.bottom)) : grid.rows) + VIEW_MARGIN,
  };
  const u = svg.unit;
  const width = view.right - view.left;
  const height = view.bottom - view.top;
  svg.root.setAttribute("viewBox", `${(view.left + MARGIN) * u} ${(view.top + MARGIN) * u} ${width * u} ${height * u}`);
  svg.root.setAttribute("width", String(width * CELL_SIZE));
  svg.root.setAttribute("height", String(height * CELL_SIZE));
  svg.root.classList.add("technique-example");
  const figure = document.createElement("figure");
  figure.className = "technique-example";
  const caption = document.createElement("figcaption");
  caption.append(...paragraphs.map((text) => Object.assign(document.createElement("p"), { textContent: text })));
  figure.append(svg.root, caption);
  return figure;
}
