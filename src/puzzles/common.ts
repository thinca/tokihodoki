import type { SolveResult } from "../core/engine.ts";
import type { Grid } from "../core/grid.ts";
import { negate, type Literal, type UniqueSolveResult } from "../core/sat.ts";
import type { BoardState, Highlight, HintPointer, InputAction, InputContext, InputHandler, Layer, Problem, SlideStop, ViewContext } from "../core/types.ts";
import type { SvgBuilder } from "../ui/svg.ts";

export function drawGridLines(svg: SvgBuilder, grid: Grid, { dashed = false } = {}): void {
  const line = { class: dashed ? "grid-line dashed" : "grid-line" };
  svg.group("grid", () => {
    for (let r = 1; r < grid.rows; r++) svg.line(0, r, grid.cols, r, line);
    for (let c = 1; c < grid.cols; c++) svg.line(c, 0, c, grid.rows, line);
    svg.rect(0, 0, grid.cols, grid.rows, { class: "grid-frame" });
  });
}

/** CSS class for an answer element, marking values entered in trial mode. */
export function answerClass(base: string, view: ViewContext<Problem>, layer: Layer, index: number): string {
  return view.isTrial(layer, index) ? `${base} trial` : base;
}

/** Hints that tell what to look for, then frame where to look without showing what gets decided. */
export function pointTo(lookFor: string, focus: Highlight[], message: string): HintPointer[] {
  return [
    { message: lookFor, highlights: [] },
    { message, highlights: focus.map(({ kind, index }) => ({ kind, index, role: "focus" })) },
  ];
}

export function cellHighlights(cells: Iterable<number>, role: Highlight["role"]): Highlight[] {
  return [...cells].map((index) => ({ kind: "cell", index, role }));
}

/**
 * The names in a row, as 「A と B」 and 「A、B、C」. と before the last of three or more alone
 * would set it apart from the others, as 「A、B と C」 reads as A and B on one side and C on the other.
 */
export function listed(names: string[], separator = "、"): string {
  return names.length === 2 ? names.join(" と ") : names.join(separator);
}

/**
 * The shifts at which a shape is worth laying over a room, each with the cells of the shape it
 * lays outside the room: those that keep the shape within the rows and the columns the room
 * spans, as any other lays some of it outside. From the top row to the bottom, each from left to
 * right, so that a copy moved along them sweeps the room.
 */
export function slideStops(grid: Grid, shape: readonly number[], room: readonly number[]): SlideStop[] {
  const inside = new Set(room);
  const at = room.map((c) => grid.cellPosition(c));
  const [top, bottom] = [Math.min(...at.map(({ r }) => r)), Math.max(...at.map(({ r }) => r))];
  const [left, right] = [Math.min(...at.map(({ c }) => c)), Math.max(...at.map(({ c }) => c))];
  const cells = shape.map((cell) => ({ cell, ...grid.cellPosition(cell) }));
  const stops: SlideStop[] = [];
  for (let dr = -grid.rows; dr <= grid.rows; dr++) {
    for (let dc = -grid.cols; dc <= grid.cols; dc++) {
      if (cells.some(({ r, c }) => r + dr < top || r + dr > bottom || c + dc < left || c + dc > right)) continue;
      stops.push({ dr, dc, off: cells.filter(({ r, c }) => !inside.has(grid.cell(r + dr, c + dc))).map(({ cell }) => cell) });
    }
  }
  return stops;
}

/** Names the highlights on the board, so that the message can refer to them. */
export function labeled(label: string, highlights: Highlight[]): Highlight[] {
  return highlights.map((h) => ({ ...h, label }));
}

/** The name of the i-th place a hint tells of. */
export function letter(i: number): string {
  return i < 26 ? String.fromCharCode(65 + i) : `Z${i - 25}`;
}

const EDGE_LINE = 1;
const EDGE_CROSS = 2;
/** In cell units, how far a finger may slip and still tap. */
const TAP_REACH = 0.5;
/** In cell units, how near the middle of an edge a drag marking edges passes it. */
const PASS_REACH = 0.3;
/** In cell units, how far from the center of a cell along each axis a point is still inside it, rather than on its sides. */
const INSIDE_REACH = 0.25;
/** In cell units, how near a grid point a drag along the edges has to come to reach it. */
const VERTEX_REACH = 0.35;

/** For puzzles of lines on touch screens, where a drag draws one well and a tap is left for crosses. */
export const LINE_MODES = {
  primary: "線",
  secondary: "×",
  cycle: { label: "線・×", title: "ドラッグで線を引き、タップで × を付けます" },
};

interface EdgeDrag {
  x: number;
  y: number;
  vertex: number;
  cell: number;
  mode: "line" | "erase" | null;
  action: InputAction;
  /** Whether it marks edges rather than drawing lines. */
  marks: boolean;
  /** Whether it goes from cell to cell, across the edges, rather than along them. */
  across: boolean;
  moved: boolean;
  startEdge: number;
  /** Edges a drag marking them has passed but not marked, the first until a second one tells that it is no tap. */
  passed: number[];
}

/**
 * Input for puzzles drawing lines along the edges of cells (1) or marking them as having none (2):
 * dragging from point to point draws lines, a secondary drag marks, and tapping an edge toggles it,
 * unless the pointer went elsewhere before it was released.
 * With `secondaryAcrossCells`, a secondary drag goes from cell to cell, marking the edges it crosses;
 * with `acrossCells`, a primary drag does too, drawing lines across them, for lines joining the
 * centers of cells. With `marksFromInside`, a primary drag starting inside a cell marks as a
 * secondary one, as in puzz.link, and so does one that goes through the middle of a cell before it
 * reaches a point, as a finger seldom starts just where it aims. With `cycleMarks`, a tap of the
 * cycle action marks, leaving lines to drags.
 */
export function createEdgeInput<P extends Problem>(
  modes: NonNullable<InputHandler<P>["modes"]>,
  options: { secondaryAcrossCells?: boolean; acrossCells?: boolean; marksFromInside?: boolean; cycleMarks?: boolean } = {},
): InputHandler<P> {
  let drag: EdgeDrag | null = null;
  const isSecondary = (action: InputAction) => action === "secondary" || action === "cycleBack";
  const isInside = ({ x, y }: { x: number; y: number }, reach: number) => [x, y].every((v) => Math.abs(v - Math.floor(v) - 0.5) < reach);

  return {
    modes,
    pointerDown(ctx, pointer) {
      const { grid } = ctx.problem;
      const { edge, distance } = grid.nearestEdge(pointer.x, pointer.y);
      const marks = isSecondary(pointer.action) || (options.marksFromInside === true && isInside(pointer, INSIDE_REACH));
      const across = options.acrossCells === true || (marks && options.secondaryAcrossCells === true);
      drag = {
        x: pointer.x,
        y: pointer.y,
        vertex: grid.nearestVertex(pointer.x, pointer.y).vertex,
        cell: grid.cellAt(pointer.x, pointer.y),
        mode: null,
        action: pointer.action,
        marks,
        across,
        moved: false,
        startEdge: edge,
        passed: marks && !across && distance <= PASS_REACH ? [edge] : [],
      };
    },
    pointerMove(ctx, pointer) {
      if (!drag) return;
      const { grid } = ctx.problem;
      if (options.marksFromInside && !drag.marks && drag.mode === null && isInside(pointer, 0.5 - VERTEX_REACH)) {
        drag.marks = true;
        drag.across = options.secondaryAcrossCells === true;
      }
      if (drag.across) {
        // Marks go from cell to cell across the edge between them, as auxiliary lines in puzz.link.
        const cell = grid.cellAt(pointer.x, pointer.y);
        if (cell === drag.cell) return;
        drag.moved = true;
        if (cell < 0) return;
        const edge = drag.cell < 0 ? -1 : grid.cellEdges[cell].find((e) => grid.edgeCells[e].includes(drag!.cell));
        drag.cell = cell;
        if (edge === undefined || edge < 0) return;
        const mark = drag.marks ? EDGE_CROSS : EDGE_LINE;
        drag.mode ??= ctx.state.edges[edge] === mark ? "erase" : "line";
        ctx.apply([{ layer: "edges", index: edge, value: drag.mode === "erase" ? 0 : mark }]);
        return;
      }
      drag.moved ||= Math.hypot(pointer.x - drag.x, pointer.y - drag.y) > TAP_REACH;
      if (drag.marks) {
        const { edge, distance } = grid.nearestEdge(pointer.x, pointer.y);
        if (edge < 0 || distance > PASS_REACH) return;
        if (!drag.passed.includes(edge)) drag.passed.push(edge);
        if (edge === drag.startEdge) return;
        drag.mode ??= ctx.state.edges[drag.passed[0]] === EDGE_CROSS ? "erase" : "line";
        const value = drag.mode === "erase" ? 0 : EDGE_CROSS;
        ctx.apply(drag.passed.map((index) => ({ layer: "edges", index, value })));
        drag.passed = [];
        drag.startEdge = edge;
        return;
      }
      const { vertex, distance } = grid.nearestVertex(pointer.x, pointer.y);
      if (vertex < 0 || vertex === drag.vertex || distance > VERTEX_REACH) return;
      const edge = grid.vertexEdges[vertex].find((e) => grid.edgeVertices[e].includes(drag!.vertex));
      drag.vertex = vertex;
      if (edge === undefined) return;
      drag.moved = true;
      drag.mode ??= ctx.state.edges[edge] === EDGE_LINE ? "erase" : "line";
      ctx.apply([{ layer: "edges", index: edge, value: drag.mode === "erase" ? 0 : EDGE_LINE }]);
    },
    pointerUp(ctx) {
      if (drag && drag.startEdge >= 0 && drag.mode === null && (!drag.moved || drag.passed.length > 0)) {
        const current = ctx.state.edges[drag.startEdge];
        const action = options.cycleMarks && drag.action === "cycle" ? "secondary" : drag.action;
        ctx.apply([{ layer: "edges", index: drag.startEdge, value: nextMarkValue(action, current, EDGE_LINE, EDGE_CROSS) }]);
      }
      drag = null;
    },
  };
}

/** The value an action turns `current` into, for elements taking one of two marks (0 means none). */
export function nextMarkValue(action: InputAction, current: number, primaryValue: number, secondaryValue: number): number {
  switch (action) {
    case "primary":
      return current === primaryValue ? 0 : primaryValue;
    case "secondary":
      return current === secondaryValue ? 0 : secondaryValue;
    case "cycle":
      return current === 0 ? primaryValue : current === primaryValue ? secondaryValue : 0;
    case "cycleBack":
      return current === 0 ? secondaryValue : current === secondaryValue ? primaryValue : 0;
  }
}

interface CellToggleOptions<P extends Problem> {
  /** Whether cells of the primary mark never touch: a drag then leaves out those that would, and keeps those there. */
  apart?: boolean;
  /** Whether a drag puts the primary mark only on its first cell. */
  single?: boolean;
  /** What the cycle action drags from a cell that cannot be changed. */
  cycleFromFixed?: "primary" | "secondary";
  /** Called when a cell that cannot be changed is tapped. */
  tapFixed?(ctx: InputContext<P>, cell: number): void;
}

/**
 * Input for puzzles where each cell takes one of two marks.
 * Dragging paints the value decided at the first cell, as if it were empty when it cannot be changed.
 */
export function createCellToggleInput<P extends Problem>(
  primaryValue: number,
  secondaryValue: number,
  isEditable: (problem: P, cell: number) => boolean,
  modes: InputHandler<P>["modes"],
  options: CellToggleOptions<P> = {},
): InputHandler<P> {
  let paint: { value: number; first: number; last: number; fromPrimary: boolean; moved: boolean } | null = null;

  const parity = ({ grid }: P, cell: number) => {
    const { r, c } = grid.cellPosition(cell);
    return (r + c) % 2;
  };
  const leavesOut = ({ problem, state }: InputContext<P>, cell: number) => {
    const { value, first, fromPrimary } = paint!;
    if (!isEditable(problem, cell)) return true;
    if (value === primaryValue) return (options.single === true && cell !== first) || (options.apart === true && parity(problem, cell) !== parity(problem, first));
    return options.apart === true && !fromPrimary && state.cells[cell] === primaryValue;
  };
  const paintAt = (ctx: InputContext<P>, x: number, y: number) => {
    if (!paint) return;
    const cell = ctx.problem.grid.cellAt(x, y);
    if (cell < 0 || cell === paint.last) return;
    paint.last = cell;
    if (!leavesOut(ctx, cell)) ctx.apply([{ layer: "cells", index: cell, value: paint.value }]);
  };

  return {
    modes,
    pointerDown(ctx, pointer) {
      paint = null;
      const cell = ctx.problem.grid.cellAt(pointer.x, pointer.y);
      if (cell < 0) return;
      const fixed = !isEditable(ctx.problem, cell);
      const current = fixed ? 0 : ctx.state.cells[cell];
      const action = fixed && pointer.action === "cycle" ? (options.cycleFromFixed ?? "primary") : pointer.action;
      paint = { value: nextMarkValue(action, current, primaryValue, secondaryValue), first: cell, last: -1, fromPrimary: current === primaryValue, moved: false };
      paintAt(ctx, pointer.x, pointer.y);
    },
    pointerMove(ctx, pointer) {
      if (paint && ctx.problem.grid.cellAt(pointer.x, pointer.y) !== paint.first) paint.moved = true;
      paintAt(ctx, pointer.x, pointer.y);
    },
    pointerUp(ctx) {
      if (paint && !paint.moved && !isEditable(ctx.problem, paint.first)) options.tapFixed?.(ctx, paint.first);
      paint = null;
    },
  };
}

/** Most ways something can go that a hint calls few, as a player can try them one by one. */
export const FEW_WAYS = 3;

/** Groups of the cells for which `member` holds, joined through their sides. */
export function cellGroups(grid: Grid, member: (cell: number) => boolean): number[][] {
  const seen = new Uint8Array(grid.cellCount);
  const groups: number[][] = [];
  for (let start = 0; start < grid.cellCount; start++) {
    if (seen[start] || !member(start)) continue;
    const cells = [start];
    seen[start] = 1;
    for (let i = 0; i < cells.length; i++) {
      for (const n of grid.cellNeighbors[cells[i]]) {
        if (seen[n] || !member(n)) continue;
        seen[n] = 1;
        cells.push(n);
      }
    }
    groups.push(cells);
  }
  return groups;
}

/**
 * Clauses for the SAT solver ruling out the cells for which `member` holds falling apart as they
 * do: a group cut off by the cells around it must lose a cell, or one of those cells must join
 * the group, by `join`, or the group it is cut off from must lose a cell. A group with a cell for
 * which `rooted` holds is joined already, to what is always there, such as the outside of the
 * board; without `rooted`, the largest group is the one the others are cut off from.
 */
export function apartCuts(grid: Grid, member: (cell: number) => boolean, join: (cell: number) => Literal, rooted?: (cell: number) => boolean): Literal[][] {
  return apartConflicts(grid, (cell) => (member(cell) ? 1 : -1), join, rooted);
}

/**
 * The clauses of `apartCuts` while the search has decided only some cells: `member` is 1 for a
 * member, -1 for a cell that is not, and 0 for an undecided one, through which members may still
 * join. Each clause is broken by the cells decided so far.
 */
export function apartConflicts(grid: Grid, member: (cell: number) => number, join: (cell: number) => Literal, rooted?: (cell: number) => boolean): Literal[][] {
  const groups = cellGroups(grid, (cell) => member(cell) >= 0)
    .map((cells) => ({ cells, members: cells.filter((c) => member(c) > 0) }))
    .filter((g) => g.members.length > 0);
  const largest = groups.reduce<(typeof groups)[number] | null>((a, b) => (a && a.cells.length >= b.cells.length ? a : b), null);
  const leave = (cell: number) => negate(join(cell));
  return groups
    .filter((g) => (rooted ? !g.cells.some(rooted) : g !== largest))
    .map((g) => [
      ...g.members.map(leave),
      ...[...new Set(g.cells.flatMap((c) => grid.cellNeighbors[c].filter((n) => member(n) < 0)))].map(join),
      ...(rooted ? [] : [leave(largest!.members[0])]),
    ]);
}

/** The result of a puzzle solved by the SAT solver, with its values put back on the board. */
export function satSolveResult(result: UniqueSolveResult, initial: BoardState, board: (values: boolean[]) => BoardState): SolveResult {
  const solved = result.values && result.status !== "stuck";
  return {
    status: result.status,
    state: solved ? board(result.values!) : initial,
    ...(result.other ? { other: board(result.other) } : {}),
    hypotheses: 0,
  };
}
