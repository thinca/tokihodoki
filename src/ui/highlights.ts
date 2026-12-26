import type { Grid, Segment } from "../core/grid.ts";
import type { BoardGeometry, Highlight, SlideStop } from "../core/types.ts";
import type { SvgBuilder } from "./svg.ts";

/**
 * Hints mark the board with frames and labels rather than fills, so that they do not mix with
 * the colors of the board itself (shaded, decided or trial cells). Errors keep their fill, and a
 * shape compared with a room is told from it by fills of their own, as frames around both run
 * into each other.
 */
export function drawHighlights(svg: SvgBuilder, geometry: BoardGeometry, highlights: Highlight[], slide?: { shape: number[]; stop?: SlideStop }): { copy: SVGElement; marks: SVGElement } | null {
  const { grid } = geometry;
  const errors = highlights.filter((h) => h.role === "error");
  const focus = highlights.filter((h) => h.role === "focus");
  const fills = highlights.filter((h) => h.role === "shape" || h.role === "room" || h.role === "way");
  const marks = highlights.filter((h) => h.role !== "error" && h.role !== "focus" && h.role !== "derived" && h.role !== "sweep" && !fills.includes(h));
  drawFills(svg, grid, fills);
  drawSweeps(svg, grid, highlights.filter((h) => h.role === "sweep"));
  drawErrors(svg, geometry, errors);
  if (focus.length > 0) drawFocusFrame(svg, geometry, focus);
  // Under the frames and the letters, which stay readable over the copy, and under the edge of the room, which the copy would blur.
  const moved = slide?.stop ? drawSlide(svg, grid, slide.shape, slide.stop) : null;
  if (slide) {
    svg.group("slide-room", () => {
      for (const cells of cellGroups(grid, fills.filter((h) => h.role === "room"))) drawOutline(svg, grid, cells.map((h) => h.index), "hl-room-edge");
    });
  }
  const labels: [Highlight, string][] = [];
  svg.group("highlight-marks", () => {
    const groups = cellGroups(grid, marks);
    const lettered = letteredGroups(groups);
    for (const cells of groups) {
      drawOutline(svg, grid, cells.map((h) => h.index));
      const label = cells.find((h) => h.label)?.label;
      if (label && lettered.has(cells)) labels.push([labelPlace(cells, highlights), label]);
    }
    // Lines and points that are reasons are already visible on the board; unless the text names
    // them, marking them only adds clutter.
    const labeledEdges = labelOnce(geometry, marks);
    for (const h of marks) {
      if (h.kind === "cell" || (h.role === "reason" && !h.label)) continue;
      if (h.kind === "edge") {
        svg.line(...geometry.edgeSegment(h.index), { class: "hl-mark-edge" });
      } else if (h.kind === "vertex") {
        const { r, c } = grid.vertexPosition(h.index);
        svg.circle(c, r, 0.14, { class: "hl-mark-vertex" });
      }
      if (h.label && (h.kind !== "edge" || labeledEdges.has(h))) labels.push([h, h.label]);
    }
  });
  svg.group("highlight-labels", () => {
    for (const h of errors) if (h.label) labels.push([h, h.label]);
    const placed: [number, number][] = [];
    for (const [h, label] of labels) {
      const candidates = labelCandidates(geometry, h);
      const free = candidates.find(([x, y]) => placed.every(([px, py]) => Math.hypot(x - px, y - py) >= 0.42)) ?? candidates[0];
      placed.push(free);
      svg.circle(free[0], free[1], 0.2, { class: "hl-label" });
      svg.text(free[0], free[1], label, { class: "hl-label-text" });
    }
  });
  return moved;
}

/**
 * A copy of a shape laid where a stop of a slide moves it: its cells filled and framed as one
 * piece lifted off the board, with a cross on each that the stop lays outside the room. Returns
 * the copy and its crosses, for the caller to move the one from where it lay and to show the
 * others once it has come to rest.
 */
export function drawSlide(svg: SvgBuilder, grid: Grid, shape: number[], stop: SlideStop): { copy: SVGElement; marks: SVGElement } {
  let marks!: SVGElement;
  const copy = svg.group("slide-copy", () => {
    for (const cell of shape) {
      const { r, c } = grid.cellPosition(cell);
      svg.rect(c, r, 1, 1, { class: "hl-fill hl-slide" });
    }
    drawOutline(svg, grid, shape, "hl-slide-outline");
    marks = svg.group("slide-marks", () => {
      for (const cell of stop.off) {
        const { r, c } = grid.cellPosition(cell);
        svg.cross(c + 0.5, r + 0.5, 0.26, { class: "hl-slide-off" });
      }
    });
  });
  copy.setAttribute("transform", `translate(${stop.dc * svg.unit} ${stop.dr * svg.unit})`);
  return { copy, marks };
}

/** The room first, so that a shape lying in it shows over it. */
function drawFills(svg: SvgBuilder, grid: Grid, highlights: Highlight[]): void {
  svg.group("highlight-fills", () => {
    for (const role of ["room", "way", "shape"] as const) {
      for (const h of highlights) {
        if (h.role !== role || h.kind === "edge") continue;
        if (h.kind === "vertex") {
          const { r, c } = grid.vertexPosition(h.index);
          svg.circle(c, r, 0.24, { class: `hl-fill hl-${role} on-point` });
          continue;
        }
        const { r, c } = grid.cellPosition(h.index);
        svg.rect(c, r, 1, 1, { class: `hl-fill hl-${role}` });
      }
    }
  });
}

/** Bands through the centers of the cells, lighter than the frames, as they only lead the eye. */
function drawSweeps(svg: SvgBuilder, grid: Grid, highlights: Highlight[]): void {
  svg.group("highlight-sweeps", () => {
    for (const h of highlights) {
      const from = grid.cellPosition(h.index);
      const to = grid.cellPosition(h.to ?? h.index);
      svg.line(from.c + 0.5, from.r + 0.5, to.c + 0.5, to.r + 0.5, { class: "hl-sweep" });
    }
  });
}

/**
 * Of the edges sharing a role and a label, the first of each run joined end to end: one label
 * names them all, where one on each, as around a whole rectangle, would cover the board.
 */
function labelOnce(geometry: BoardGeometry, highlights: Highlight[]): Set<Highlight> {
  const edges = highlights.filter((h) => h.kind === "edge" && h.label);
  const first = new Set<Highlight>();
  const seen = new Set<Highlight>();
  for (const start of edges) {
    if (seen.has(start)) continue;
    first.add(start);
    const stack = [start];
    seen.add(start);
    while (stack.length > 0) {
      const at = stack.pop()!;
      for (const other of edges) {
        if (seen.has(other) || other.role !== at.role || other.label !== at.label) continue;
        if (!touches(geometry.edgeSegment(other.index), geometry.edgeSegment(at.index))) continue;
        seen.add(other);
        stack.push(other);
      }
    }
  }
  return first;
}

function touches([ax1, ay1, ax2, ay2]: Segment, [bx1, by1, bx2, by2]: Segment): boolean {
  return [
    [ax1, ay1],
    [ax2, ay2],
  ].some(([x, y]) => (x === bx1 && y === by1) || (x === bx2 && y === by2));
}

function drawErrors(svg: SvgBuilder, { grid, edgeSegment }: BoardGeometry, highlights: Highlight[]): void {
  svg.group("highlight-errors", () => {
    for (const h of highlights) {
      if (h.kind === "cell") {
        const { r, c } = grid.cellPosition(h.index);
        svg.rect(c, r, 1, 1, { class: "hl hl-error" });
      } else if (h.kind === "edge") {
        svg.line(...edgeSegment(h.index), { class: "hl-edge hl-error" });
      } else {
        const { r, c } = grid.vertexPosition(h.index);
        svg.circle(c, r, 0.16, { class: "hl-vertex hl-error" });
      }
    }
  });
}

/**
 * Frames in the shape of the cells to look at, one for each part lying apart, without telling
 * which part plays which role: the text calls the cells by their frame, so it must hold no
 * others. Points and lines share one frame around everything instead, as they have no area to
 * frame alone.
 */
function drawFocusFrame(svg: SvgBuilder, geometry: BoardGeometry, highlights: Highlight[]): void {
  const { grid } = geometry;
  svg.group("highlight-focus", () => {
    if (highlights.every((h) => h.kind === "cell")) {
      const groups = cellGroups(grid, highlights.map(({ kind, index, role }) => ({ kind, index, role })));
      // Outside the cells a frame stands clear of what they hold, but those of cells touching at a corner would cross.
      const margin = groups.length > 1 ? -0.06 : FRAME_MARGIN;
      for (const cells of groups) {
        for (const corners of boundary(grid, cells.map((h) => h.index), margin)) svg.polygon(corners, { class: "hl-focus-frame" });
      }
      return;
    }
    const extents = highlights.map((h) => extentOf(geometry, h));
    const left = Math.min(...extents.map((e) => e[0])) - FRAME_MARGIN;
    const top = Math.min(...extents.map((e) => e[1])) - FRAME_MARGIN;
    const right = Math.max(...extents.map((e) => e[2])) + FRAME_MARGIN;
    const bottom = Math.max(...extents.map((e) => e[3])) + FRAME_MARGIN;
    svg.rect(left, top, right - left, bottom - top, { class: "hl-focus-frame", rx: 6 });
  });
}

const FRAME_MARGIN = 0.15;

/**
 * The corners of each closed line around the cells, and around the holes in them, moved out of
 * the cells by the margin. The lines run with the cells on their right, so a line turns right
 * where cells touch only at a corner, to stay with the cell it follows.
 */
export function boundary(grid: Grid, cells: number[], margin: number): [number, number][][] {
  const inside = new Set(cells);
  const sides = new Map<string, [number, number]>();
  const key = (x: number, y: number, dx: number, dy: number) => `${x},${y},${dx},${dy}`;
  const has = (r: number, c: number) => r >= 0 && r < grid.rows && c >= 0 && c < grid.cols && inside.has(grid.cell(r, c));
  for (const cell of cells) {
    const { r, c } = grid.cellPosition(cell);
    if (!has(r - 1, c)) sides.set(key(c, r, 1, 0), [c, r]);
    if (!has(r, c + 1)) sides.set(key(c + 1, r, 0, 1), [c + 1, r]);
    if (!has(r + 1, c)) sides.set(key(c + 1, r + 1, -1, 0), [c + 1, r + 1]);
    if (!has(r, c - 1)) sides.set(key(c, r + 1, 0, -1), [c, r + 1]);
  }
  const lines: [number, number][][] = [];
  while (sides.size > 0) {
    const [start, [x0, y0]] = sides.entries().next().value!;
    let [x, y] = [x0, y0];
    let [dx, dy] = start.split(",").slice(2).map(Number);
    const corners: [number, number][] = [];
    while (sides.delete(key(x, y, dx, dy))) {
      x += dx;
      y += dy;
      const turns = [[-dy, dx], [dx, dy], [dy, -dx]];
      const [nx, ny] = turns.find(([tx, ty]) => sides.has(key(x, y, tx, ty)) || key(x, y, tx, ty) === start)!;
      if (nx !== dx || ny !== dy) corners.push([x + margin * (dy + ny), y - margin * (dx + nx)]);
      [dx, dy] = [nx, ny];
    }
    lines.push(corners);
  }
  return lines;
}

/** [left, top, right, bottom] in cell units. */
export function extentOf({ grid, edgeSegment }: BoardGeometry, h: Highlight): [number, number, number, number] {
  if (h.kind === "cell") {
    const { r, c } = grid.cellPosition(h.index);
    return [c, r, c + 1, r + 1];
  }
  if (h.kind === "edge") {
    const [x1, y1, x2, y2] = edgeSegment(h.index);
    return [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)];
  }
  // A point alone would get a frame too small to notice.
  const { r, c } = grid.vertexPosition(h.index);
  return [c - 0.3, r - 0.3, c + 0.3, r + 0.3];
}

/**
 * The cell of a group to put its label by: the first that no other label names, so that a room
 * named as a whole keeps its letter apart from the letter of a cell inside it.
 */
export function labelPlace(cells: Highlight[], highlights: Highlight[]): Highlight {
  const label = cells.find((h) => h.label)?.label;
  const others = new Set(highlights.filter((h) => h.kind === "cell" && h.label && h.label !== label).map((h) => h.index));
  return cells.find((h) => !others.has(h.index)) ?? cells[0];
}

/**
 * The groups that carry their label: of the parts of one place lying apart (`whole`), the
 * largest alone, the first of those as large, while places sharing a letter carry it each.
 */
export function letteredGroups(groups: Highlight[][]): Set<Highlight[]> {
  const largest = new Map<string, Highlight[]>();
  for (const group of groups) {
    const { role, label, whole } = group[0];
    if (!label || !whole) continue;
    const key = `${role}|${label}`;
    if ((largest.get(key)?.length ?? 0) < group.length) largest.set(key, group);
  }
  return new Set(groups.filter((group) => group[0].label && (!group[0].whole || largest.get(`${group[0].role}|${group[0].label}`) === group)));
}

/** Connected cells sharing role and label, each group sorted from the top-left. */
export function cellGroups(grid: Grid, highlights: Highlight[]): Highlight[][] {
  const byKey = new Map<string, Map<number, Highlight>>();
  for (const h of highlights) {
    if (h.kind !== "cell") continue;
    const key = `${h.role}|${h.label ?? ""}`;
    if (!byKey.has(key)) byKey.set(key, new Map());
    byKey.get(key)!.set(h.index, h);
  }
  const groups: Highlight[][] = [];
  for (const cells of byKey.values()) {
    const seen = new Set<number>();
    for (const start of [...cells.keys()].sort((a, b) => a - b)) {
      if (seen.has(start)) continue;
      const group: Highlight[] = [];
      const stack = [start];
      seen.add(start);
      while (stack.length > 0) {
        const cell = stack.pop()!;
        group.push(cells.get(cell)!);
        for (const n of grid.cellNeighbors[cell]) {
          if (cells.has(n) && !seen.has(n)) {
            seen.add(n);
            stack.push(n);
          }
        }
      }
      groups.push(group.sort((a, b) => a.index - b.index));
    }
  }
  return groups;
}

/** Draws the boundary of the cells, slightly inside so that adjacent groups stay apart. */
function drawOutline(svg: SvgBuilder, grid: Grid, cells: number[], className = "hl-outline"): void {
  const inside = new Set(cells);
  const inset = 0.08;
  const has = (r: number, c: number) => r >= 0 && r < grid.rows && c >= 0 && c < grid.cols && inside.has(grid.cell(r, c));
  for (const cell of cells) {
    const { r, c } = grid.cellPosition(cell);
    const top = !has(r - 1, c);
    const bottom = !has(r + 1, c);
    const left = !has(r, c - 1);
    const right = !has(r, c + 1);
    const x0 = c + (left ? inset : 0);
    const x1 = c + 1 - (right ? inset : 0);
    const y0 = r + (top ? inset : 0);
    const y1 = r + 1 - (bottom ? inset : 0);
    // At an inner corner, the inset lines of the two cells would otherwise leave a gap.
    const reach = (dr: number, dc: number) => (has(r, c + dc) && has(r + dr, c + dc) ? inset : 0);
    const reachV = (dr: number, dc: number) => (has(r + dr, c) && has(r + dr, c + dc) ? inset : 0);
    if (top) svg.line(x0 - reach(-1, -1), y0, x1 + reach(-1, 1), y0, { class: className });
    if (bottom) svg.line(x0 - reach(1, -1), y1, x1 + reach(1, 1), y1, { class: className });
    if (left) svg.line(x0, y0 - reachV(-1, -1), x0, y1 + reachV(1, -1), { class: className });
    if (right) svg.line(x1, y0 - reachV(-1, 1), x1, y1 + reachV(1, 1), { class: className });
  }
}

/**
 * Places beside the element rather than on it, so that the mark on the element stays visible,
 * and off the centers of cells, where clues are drawn.
 */
function labelCandidates({ grid, edgeSegment }: BoardGeometry, h: Highlight): [number, number][] {
  const d = 0.22;
  if (h.kind === "cell") {
    const { r, c } = grid.cellPosition(h.index);
    return [
      [c + d, r + d],
      [c + 1 - d, r + d],
      [c + d, r + 1 - d],
      [c + 1 - d, r + 1 - d],
    ];
  }
  if (h.kind === "edge") {
    const [x1, y1, x2, y2] = edgeSegment(h.index);
    const x = (x1 + x2) / 2;
    const y = (y1 + y2) / 2;
    const along = 0.23;
    return y1 === y2
      ? [
          [x - along, y - d],
          [x + along, y - d],
          [x - along, y + d],
          [x + along, y + d],
        ]
      : [
          [x - d, y - along],
          [x - d, y + along],
          [x + d, y - along],
          [x + d, y + along],
        ];
  }
  const { r, c } = grid.vertexPosition(h.index);
  return [
    [c + d, r - d],
    [c - d, r - d],
    [c + d, r + d],
    [c - d, r + d],
  ];
}
