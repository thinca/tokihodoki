import { Grid } from "../../core/grid.ts";
import type { BoardState, Change, Side, Technique, TechniqueExample, TechniqueSource } from "../../core/types.ts";
import { cellHighlights, labeled, pointTo } from "../common.ts";
import { CROSS, LINE, UNKNOWN, type SlitherProblem } from "./model.ts";

/**
 * A pattern given by an arrangement of clues. What it decides is not written by hand: it is
 * derived by trying every way to draw the edges around the clues, so it is sound by construction.
 */
export interface ShapeSpec {
  id: string;
  name: string;
  lookFor: string;
  description: string;
  source?: TechniqueSource;
  difficulty: number;
  /** Rows of clues, "." for a cell without a requirement. */
  clues: string[];
  /** Sides of the arrangement lying on the border of the board. */
  border?: Side[];
}

/**
 * Positions use doubled coordinates relative to the top-left corner of the arrangement:
 * vertices at (even, even), horizontal edges at (even, odd), vertical edges at (odd, even)
 * and cells at (odd, odd).
 */
type Point = readonly [number, number];

interface Variant {
  /** Size in doubled coordinates. */
  height: number;
  width: number;
  clues: [Point, number][];
  border: Side[];
  decided: [Point, number][];
}

const pointKey = ([y, x]: Point) => `${y},${x}`;

function parse(spec: ShapeSpec): Variant {
  const clues: [Point, number][] = [];
  spec.clues.forEach((row, r) =>
    [...row].forEach((ch, c) => {
      if (ch !== ".") clues.push([[2 * r + 1, 2 * c + 1], Number(ch)]);
    }),
  );
  const height = 2 * spec.clues.length;
  const width = 2 * spec.clues[0].length;
  const border = spec.border ?? [];
  return { height, width, clues, border, decided: decide(height, width, clues, border) };
}

/** Edges taking the same value in every local drawing around the clues. */
function decide(height: number, width: number, clues: [Point, number][], border: Side[]): [Point, number][] {
  const exists = ([y, x]: Point) =>
    !(border.includes("top") && y < 0) &&
    !(border.includes("bottom") && y > height) &&
    !(border.includes("left") && x < 0) &&
    !(border.includes("right") && x > width);
  const edges = new Map<string, Point>();
  const vertices: Point[][] = [];
  for (let y = 0; y <= height; y += 2) {
    for (let x = 0; x <= width; x += 2) {
      const around = ([[y - 1, x], [y + 1, x], [y, x - 1], [y, x + 1]] as Point[]).filter(exists);
      for (const e of around) edges.set(pointKey(e), e);
      vertices.push(around);
    }
  }
  const keys = [...edges.keys()];
  const indexOf = new Map(keys.map((k, i) => [k, i]));
  const constraints = [
    ...vertices.map((around) => ({ edges: around.map((e) => indexOf.get(pointKey(e))!), allowed: [0, 2] })),
    ...clues.map(([[y, x], clue]) => ({
      edges: ([[y - 1, x], [y + 1, x], [y, x - 1], [y, x + 1]] as Point[]).map((e) => indexOf.get(pointKey(e))!),
      allowed: [clue],
    })),
  ];
  const value = new Array<number>(keys.length).fill(-1);
  const seen = keys.map(() => [false, false]);
  const consistent = () =>
    constraints.every(({ edges: es, allowed }) => {
      let lines = 0;
      let open = 0;
      for (const e of es) {
        if (value[e] === 1) lines++;
        else if (value[e] < 0) open++;
      }
      return allowed.some((a) => lines <= a && a <= lines + open);
    });
  const walk = (i: number) => {
    if (!consistent()) return;
    if (i === keys.length) {
      value.forEach((v, e) => (seen[e][v] = true));
      return;
    }
    for (const v of [0, 1]) {
      value[i] = v;
      walk(i + 1);
    }
    value[i] = -1;
  };
  walk(0);
  const decided: [Point, number][] = [];
  keys.forEach((k, i) => {
    if (seen[i][0] !== seen[i][1]) decided.push([edges.get(k)!, seen[i][1] ? LINE : CROSS]);
  });
  return decided;
}

const SIDES: Side[] = ["top", "bottom", "left", "right"];

/** The eight rotations and reflections of a variant. */
function variants(base: Variant): Variant[] {
  const result = new Map<string, Variant>();
  for (const transpose of [false, true]) {
    for (const flipY of [false, true]) {
      for (const flipX of [false, true]) {
        const height = transpose ? base.width : base.height;
        const width = transpose ? base.height : base.width;
        const map = ([y, x]: Point): Point => {
          const [ty, tx] = transpose ? [x, y] : [y, x];
          return [flipY ? height - ty : ty, flipX ? width - tx : tx];
        };
        const sideOf = (side: Side): Side => {
          const outside: Record<Side, Point> = {
            top: [-1, base.width / 2],
            bottom: [base.height + 1, base.width / 2],
            left: [base.height / 2, -1],
            right: [base.height / 2, base.width + 1],
          };
          const [y, x] = map(outside[side]);
          return y < 0 ? "top" : y > height ? "bottom" : x < 0 ? "left" : "right";
        };
        const variant: Variant = {
          height,
          width,
          clues: base.clues.map(([p, v]) => [map(p), v]),
          border: base.border.map(sideOf),
          decided: base.decided.map(([p, v]) => [map(p), v]),
        };
        const key = JSON.stringify([height, width, variant.clues.map(([p, v]) => pointKey(p) + v).sort(), [...variant.border].sort()]);
        result.set(key, variant);
      }
    }
  }
  return [...result.values()];
}

function edgeAt(grid: Grid, r0: number, c0: number, [y, x]: Point): number {
  if (y % 2 === 0) {
    const r = r0 + y / 2;
    const c = c0 + (x - 1) / 2;
    return r < 0 || r > grid.rows || c < 0 || c >= grid.cols ? -1 : grid.hEdge(r, c);
  }
  const r = r0 + (y - 1) / 2;
  const c = c0 + x / 2;
  return r < 0 || r >= grid.rows || c < 0 || c > grid.cols ? -1 : grid.vEdge(r, c);
}

function matches(grid: Grid, clues: number[], variant: Variant, r0: number, c0: number): boolean {
  const rows = variant.height / 2;
  const cols = variant.width / 2;
  if (r0 + rows > grid.rows || c0 + cols > grid.cols) return false;
  const onBorder: Record<Side, boolean> = { top: r0 === 0, bottom: r0 + rows === grid.rows, left: c0 === 0, right: c0 + cols === grid.cols };
  if (!variant.border.every((side) => onBorder[side])) return false;
  return variant.clues.every(([[y, x], v]) => clues[grid.cell(r0 + (y - 1) / 2, c0 + (x - 1) / 2)] === v);
}

function example(spec: ShapeSpec, base: Variant): TechniqueExample<SlitherProblem> {
  const open = SIDES.filter((side) => !base.border.includes(side));
  const top = open.includes("top") ? 1 : 0;
  const left = open.includes("left") ? 1 : 0;
  const rows = base.height / 2 + top + (open.includes("bottom") ? 1 : 0);
  const cols = base.width / 2 + left + (open.includes("right") ? 1 : 0);
  const grid = new Grid(cols, rows);
  const clues = new Array<number>(grid.cellCount).fill(-1);
  spec.clues.forEach((row, r) =>
    [...row].forEach((ch, c) => {
      if (ch !== ".") clues[grid.cell(r + top, c + left)] = Number(ch);
    }),
  );
  const state: BoardState = { cells: new Array(grid.cellCount).fill(0), edges: new Array(grid.edgeCount).fill(UNKNOWN), notes: [] };
  return { problem: { grid, clues }, state, open };
}

export function shapeTechnique(spec: ShapeSpec): Technique<SlitherProblem> {
  const base = parse(spec);
  if (base.decided.length === 0) throw new Error(`The pattern "${spec.id}" decides nothing`);
  const all = variants(base);
  return {
    id: spec.id,
    name: spec.name,
    kind: "pattern",
    lookFor: spec.lookFor,
    description: spec.description,
    source: spec.source,
    difficulty: spec.difficulty,
    example: () => example(spec, base),
    *find({ grid, clues }, state) {
      for (const variant of all) {
        for (let r0 = 0; r0 < grid.rows; r0++) {
          for (let c0 = 0; c0 < grid.cols; c0++) {
            if (!matches(grid, clues, variant, r0, c0)) continue;
            const changes: Change[] = [];
            for (const [p, value] of variant.decided) {
              const edge = edgeAt(grid, r0, c0, p);
              if (edge >= 0 && state.edges[edge] === UNKNOWN) changes.push({ layer: "edges", index: edge, value });
            }
            if (changes.length === 0) continue;
            const clueCells = variant.clues.map(([[y, x]]) => grid.cell(r0 + (y - 1) / 2, c0 + (x - 1) / 2));
            yield {
              techniqueId: spec.id,
              pointers: pointTo(spec.lookFor, cellHighlights(clueCells, "focus"), "枠で囲んだ数字の並びを見てみましょう。"),
              reasons: labeled(
                "A",
                cellHighlights(clueCells, "reason"),
              ),
              changes,
              guide: "A の数字に線を引く方法を並べて、どの引き方でも同じになるまわりの辺 ? を探してみましょう",
              message: `A は定石「${spec.name}」の並びで、どの線の引き方でもまわりの辺 ? は同じになります`,
            };
          }
        }
      }
    },
  };
}
