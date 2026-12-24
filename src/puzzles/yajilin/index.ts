import { Grid } from "../../core/grid.ts";
import { boardOf, nativeSearch } from "../../core/native.ts";
import type { BoardState, Change, CheckResult, Contradiction, Highlight, InputAction, InputContext, InputHandler, PuzzleDefinition } from "../../core/types.ts";
import type { SvgBuilder } from "../../ui/svg.ts";
import { CROSS, LINE, UNKNOWN as OPEN, crossesAroundPassed, isLink, linkSegment, pathsOf } from "../center-lines.ts";
import { answerClass, cellHighlights, createEdgeInput, drawGridLines, nextMarkValue } from "../common.ts";
import { BLACK, UNKNOWN, WHITE, cellsSeen, decodeArrowNumbers, engineOf, type YajilinProblem } from "./model.ts";
import { finishedErrors } from "./rules.ts";
import { solveYajilin } from "./solver.ts";
import { yajilinTechniques } from "./techniques.ts";

const CONTRADICTION_MESSAGES = [
  "黒マスが隣り合っています。",
  "矢印の先の黒マスが数字より多くなっています。",
  "矢印の先に、数字の数だけ黒マスを置けません。",
  "線が枝分かれしています。",
  "線が通るはずのマスで、線が行き止まりになっています。",
  "線も通らず、黒マスにもできないマスがあります。",
  "輪っかが閉じていますが、ほかにも線の通るマスが残っています。",
];

/** The rule closing the loop too early, which tells the links of the loop rather than cells. */
const CLOSED_EARLY = 6;

function findContradiction(problem: YajilinProblem, state: BoardState): Contradiction | null {
  const [rule, ...at] = engineOf(problem).brokenBy(...boardOf(state));
  if (rule === undefined) return null;
  const highlights = rule === CLOSED_EARLY ? at.map((index): Highlight => ({ kind: "edge", index, role: "error" })) : cellHighlights(at, "error");
  return { message: CONTRADICTION_MESSAGES[rule], highlights };
}

function check(problem: YajilinProblem, state: BoardState): CheckResult {
  const errors = finishedErrors(problem, state);
  return { solved: errors.length === 0, errors };
}

const search = nativeSearch<YajilinProblem>(engineOf, (_problem, _state, _index, layer) => (layer === "cells" ? [BLACK, WHITE] : [LINE, CROSS]));

/** In cell units, how near a side of a cell a tap is on the side, but for its ends. As in puzz.link. */
const SIDE_REACH = 0.22;

/** The link through the side of a cell the point is on, or -1. */
function linkOn({ grid, clues }: YajilinProblem, x: number, y: number): number {
  const { edge } = grid.nearestEdge(x, y);
  const [across, along] = [x, y].map((v) => Math.abs(v - Math.round(v))).sort((a, b) => a - b);
  if (across >= SIDE_REACH || along < SIDE_REACH) return -1;
  return edge >= 0 && isLink(grid, edge) && grid.edgeCells[edge].every((c) => clues[c] === null) ? edge : -1;
}

function hasLine({ grid }: YajilinProblem, { edges }: BoardState, cell: number): boolean {
  return grid.cellEdges[cell].some((e) => isLink(grid, e) && edges[e] === LINE);
}

/**
 * Tapping a cell shades it or marks it white, and tapping a clue marks it as finished; dragging
 * from cell to cell draws lines. The secondary action crosses out the link pressed between two
 * cells, and otherwise marks the cells dragged through. As in puzz.link, lines and black cells
 * keep off each other.
 */
function createYajilinInput(): InputHandler<YajilinProblem> {
  type Context = InputContext<YajilinProblem>;
  const modes = { primary: "黒マス・線", secondary: "白マス・×" };
  const lines = createEdgeInput<YajilinProblem>(modes, { acrossCells: true });
  let press: { cell: number; moved: boolean; action: InputAction } | null = null;
  let paint: { value: number; last: number; overBlack: boolean } | null = null;

  const keepingOffBlack = (ctx: Context): Context => ({
    ...ctx,
    apply: (changes) => ctx.apply(changes.filter((ch) => ch.value !== LINE || ctx.problem.grid.edgeCells[ch.index].every((c) => ctx.state.cells[c] !== BLACK))),
  });
  const nextValue = ({ problem, state }: Context, cell: number, action: InputAction) => {
    const current = state.cells[cell];
    return hasLine(problem, state, cell) && current !== UNKNOWN ? UNKNOWN : nextMarkValue(action, current, BLACK, WHITE);
  };
  const enter = (ctx: Context, cell: number, value: number) => {
    if (value === UNKNOWN || !hasLine(ctx.problem, ctx.state, cell)) ctx.apply([{ layer: "cells", index: cell, value }]);
  };
  const paintOn = (ctx: Context, cell: number) => {
    if (!paint || cell < 0 || cell === paint.last) return;
    paint.last = cell;
    if (ctx.problem.clues[cell] !== null || (ctx.state.cells[cell] === BLACK && !paint.overBlack)) return;
    enter(ctx, cell, paint.value);
  };

  return {
    modes,
    pointerDown(ctx, pointer) {
      const { problem, state } = ctx;
      const { action } = pointer;
      press = null;
      paint = null;
      const cell = problem.grid.cellAt(pointer.x, pointer.y);
      const secondary = action === "secondary" || action === "cycleBack";
      const link = secondary ? linkOn(problem, pointer.x, pointer.y) : -1;
      if (link >= 0) {
        ctx.apply([{ layer: "edges", index: link, value: nextMarkValue("secondary", state.edges[link], LINE, CROSS) }]);
        return;
      }
      press = { cell, moved: false, action };
      if (!secondary) lines.pointerDown(ctx, pointer);
      else if (cell >= 0) {
        paint = { value: problem.clues[cell] !== null ? WHITE : nextValue(ctx, cell, action), last: -1, overBlack: state.cells[cell] === BLACK };
        paintOn(ctx, cell);
      }
    },
    pointerMove(ctx, pointer) {
      if (!press) return;
      const cell = ctx.problem.grid.cellAt(pointer.x, pointer.y);
      if (cell !== press.cell) press.moved = true;
      // Black cells side by side break the rules, so only the first one is shaded.
      if (paint && paint.value !== BLACK) paintOn(ctx, cell);
      else if (!paint) lines.pointerMove!(keepingOffBlack(ctx), pointer);
    },
    pointerUp(ctx) {
      if (press && !press.moved && press.cell >= 0) {
        const { cell, action } = press;
        if (ctx.problem.clues[cell] !== null) ctx.apply([{ layer: "notes", index: cell, value: ctx.state.notes[cell] ? 0 : 1 }]);
        else if (!paint) enter(ctx, cell, nextValue(ctx, cell, action));
      }
      press = null;
      paint = null;
    },
  };
}

/** The links to black cells not crossed out yet, as the board shows that no line passes them. */
function crossesAroundBlack({ grid }: YajilinProblem, { cells, edges }: BoardState): Change[] {
  return edges.flatMap((v, index): Change[] => (v === OPEN && isLink(grid, index) && grid.edgeCells[index].some((c) => cells[c] === BLACK) ? [{ layer: "edges", index, value: CROSS }] : []));
}

/** Whether the clue has its black cells, with no cell left before it that could still be black. */
function isSatisfied(problem: YajilinProblem, state: BoardState, cell: number): boolean {
  const { grid, clues } = problem;
  const { cells } = state;
  const { direction, count } = clues[cell]!;
  if (direction < 0 || count < 0) return false;
  const seen = cellsSeen(grid, cell, direction);
  const cannotBeBlack = (c: number) =>
    clues[c] !== null || cells[c] !== UNKNOWN || hasLine(problem, state, c) || grid.cellNeighbors[c].some((n) => cells[n] === BLACK);
  return seen.every(cannotBeBlack) && seen.filter((c) => cells[c] === BLACK).length === count;
}

const DIRECTIONS = [[0, -1], [0, 1], [-1, 0], [1, 0]];

/** The number with its arrow above it, or to its right where the arrow points up or down. */
function drawClue(svg: SvgBuilder, col: number, row: number, count: string, direction: number, className: string): void {
  const [dx, dy] = DIRECTIONS[direction] ?? [0, 0];
  svg.text(col + 0.5 - Math.abs(dy) * 0.1, row + 0.5 + Math.abs(dx) * 0.1, count, { class: className });
  if (dx === 0 && dy === 0) return;
  const x = col + 0.5 + (dy === 0 ? 0 : count.length > 1 ? 0.36 : 0.3);
  const y = row + 0.5 - (dx === 0 ? 0 : 0.3);
  const at = (along: number, across: number): [number, number] => [x + dx * along + dy * across, y + dy * along + dx * across];
  svg.polygon([at(0.4, 0), at(0.16, 0.12), at(0.16, 0.03), at(-0.4, 0.03), at(-0.4, -0.03), at(0.16, -0.03), at(0.16, -0.12)], { class: className });
}

export const yajilin: PuzzleDefinition<YajilinProblem> = {
  id: "yajilin",
  name: "ヤジリン",
  pzprIds: ["yajilin", "yajirin"],
  displayFlags: "b",
  rulesUrl: "https://www.nikoli.co.jp/ja/puzzles/yajilin/",
  inputHelp: [
    "マスをタップ（クリック）すると、黒マスや、黒マスにしない印の白マスを置きます。",
    "マスからマスへドラッグすると線を引きます。右ドラッグでは、通ったマスに白マスの印を付けます。",
    "マスの境目を右クリックすると、線を引かない印の × を付けます。",
    "数字は、矢印の先の黒マスがそろうと薄くなります。タップ（クリック）して薄くすることもできます。",
  ],

  decode(url) {
    const grid = new Grid(url.cols, url.rows);
    return { grid, clues: decodeArrowNumbers(url.body, grid.cellCount) };
  },
  createState({ grid, clues }) {
    return {
      cells: new Array(grid.cellCount).fill(UNKNOWN),
      edges: Array.from({ length: grid.edgeCount }, (_, e) => (isLink(grid, e) && grid.edgeCells[e].every((c) => clues[c] === null) ? OPEN : CROSS)),
      notes: new Array(grid.cellCount).fill(0),
    };
  },
  isEditable(problem, layer, index) {
    if (layer === "cells") return problem.clues[index] === null;
    if (layer === "notes") return problem.clues[index] !== null && problem.clues[index].count !== -2;
    return isLink(problem.grid, index) && problem.grid.edgeCells[index].every((c) => problem.clues[c] === null);
  },
  describeValue(layer, value) {
    if (layer === "notes") return value ? "済んだ数字" : "済んでいない数字";
    if (layer === "cells") return value === BLACK ? "黒マス" : value === WHITE ? "白マス" : "未確定";
    return value === LINE ? "線" : value === CROSS ? "×（線なし）" : "未確定";
  },

  techniques: yajilinTechniques,
  reasonsNameCells: true,
  isKeyChange: (change) => (change.layer === "edges" && change.value === LINE) || (change.layer === "cells" && change.value === BLACK),
  findContradiction,
  check,
  assumptionCandidates: search.candidates,
  native: search,
  solveAnswer: solveYajilin,
  evidentMarks: (problem, state) => [...crossesAroundPassed(problem.grid, state), ...crossesAroundBlack(problem, state)],
  completeSolution(problem, state) {
    const { degree } = pathsOf(problem.grid, state);
    return {
      cells: state.cells.map((v, c) => (problem.clues[c] !== null ? v : degree[c] === 0 ? BLACK : WHITE)),
      edges: state.edges.map((v) => (v === OPEN ? CROSS : v)),
      notes: state.notes.slice(),
    };
  },

  draw(svg, view) {
    const { problem, state } = view;
    const { grid, clues } = problem;
    svg.group("cells", () => {
      for (let c = 0; c < grid.cellCount; c++) {
        const { r, c: col } = grid.cellPosition(c);
        if (state.cells[c] === BLACK) svg.rect(col, r, 1, 1, { class: answerClass("shaded", view, "cells", c) });
        else if (state.cells[c] === WHITE) svg.circle(col + 0.5, r + 0.5, 0.06, { class: answerClass("dot answered", view, "cells", c) });
      }
    });
    drawGridLines(svg, grid);
    svg.group("clues", () => {
      for (let c = 0; c < grid.cellCount; c++) {
        const clue = clues[c];
        if (!clue) continue;
        const { r, c: col } = grid.cellPosition(c);
        if (clue.count === -2) continue;
        drawClue(svg, col, r, clue.count < 0 ? "?" : String(clue.count), clue.direction, state.notes[c] || isSatisfied(problem, state, c) ? "clue satisfied" : "clue");
      }
    });
    svg.group("edges", () => {
      for (let e = 0; e < grid.edgeCount; e++) {
        if (!isLink(grid, e) || grid.edgeCells[e].some((c) => clues[c] !== null)) continue;
        const [x1, y1, x2, y2] = linkSegment(grid, e);
        if (state.edges[e] === LINE) svg.line(x1, y1, x2, y2, { class: answerClass("line", view, "edges", e) });
        else if (state.edges[e] === CROSS) svg.cross((x1 + x2) / 2, (y1 + y2) / 2, 0.1, { class: answerClass("cross", view, "edges", e) });
      }
    });
  },
  edgeSegment: (problem, index) => linkSegment(problem.grid, index),
  input: createYajilinInput(),
};
