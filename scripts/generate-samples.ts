/**
 * Generates sample puzzles that the engine can solve with sound deductions only,
 * which guarantees a unique solution.
 *
 *   node scripts/generate-samples.ts <slither|nurikabe|sudoku> <cols> <rows> [seed]
 */
import { solve } from "../src/core/engine.ts";
import { Grid } from "../src/core/grid.ts";
import { encode4Cell, encodeNumber16 } from "../src/core/pzpr-url.ts";
import type { Problem, PuzzleDefinition } from "../src/core/types.ts";
import { nurikabe } from "../src/puzzles/nurikabe/index.ts";
import { slither } from "../src/puzzles/slither/index.ts";
import { createSudokuProblem } from "../src/puzzles/sudoku/model.ts";
import { sudoku } from "../src/puzzles/sudoku/index.ts";

let seed = Number(process.argv[5] ?? Date.now()) >>> 0;
function random(): number {
  seed = (seed + 0x6d2b79f5) >>> 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
function shuffle<T>(items: T[]): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

function connected(grid: Grid, cells: Set<number>, includeOutside: boolean): boolean {
  if (cells.size === 0) return true;
  const seen = new Set<number>();
  const stack: number[] = [];
  if (includeOutside) {
    for (const c of cells) {
      const { r, c: col } = grid.cellPosition(c);
      if (r === 0 || col === 0 || r === grid.rows - 1 || col === grid.cols - 1) {
        seen.add(c);
        stack.push(c);
      }
    }
    if (stack.length === 0) return false;
  } else {
    const first = cells.values().next().value!;
    seen.add(first);
    stack.push(first);
  }
  while (stack.length > 0) {
    const c = stack.pop()!;
    for (const n of grid.cellNeighbors[c]) {
      if (cells.has(n) && !seen.has(n)) {
        seen.add(n);
        stack.push(n);
      }
    }
  }
  return seen.size === cells.size;
}

/** Removes clues one by one while the puzzle stays solvable. */
function minimize<P extends Problem & { clues: number[] }>(
  def: PuzzleDefinition<P>,
  make: (clues: number[]) => P,
  clues: number[],
  keepRatio = 0,
): { clues: number[]; hypotheses: number } | null {
  let current = clues.slice();
  const first = solve(def, make(current), def.createState(make(current)), { timeLimitMs: 5000 });
  if (first.status !== "solved") return null;
  let hypotheses = first.hypotheses;
  for (const c of shuffle(current.flatMap((v, i) => (v >= 0 ? [i] : [])))) {
    if (random() < keepRatio) continue;
    const trial = current.slice();
    trial[c] = -1;
    const problem = make(trial);
    const result = solve(def, problem, def.createState(problem), { timeLimitMs: 3000 });
    if (result.status === "solved") {
      current = trial;
      hypotheses = result.hypotheses;
    }
  }
  return { clues: current, hypotheses };
}

function generateSlither(cols: number, rows: number): string | null {
  const grid = new Grid(cols, rows);
  const inside = new Set<number>([Math.floor(random() * grid.cellCount)]);
  const target = Math.floor(grid.cellCount * 0.5);
  for (let tries = 0; inside.size < target && tries < grid.cellCount * 50; tries++) {
    const frontier = [...inside].flatMap((c) => grid.cellNeighbors[c].filter((n) => !inside.has(n)));
    const cell = frontier[Math.floor(random() * frontier.length)];
    inside.add(cell);
    const outside = new Set<number>();
    for (let c = 0; c < grid.cellCount; c++) if (!inside.has(c)) outside.add(c);
    if (!connected(grid, outside, true)) inside.delete(cell);
  }
  const clues = Array.from({ length: grid.cellCount }, (_, c) => {
    const self = inside.has(c);
    let count = 0;
    for (const e of grid.cellEdges[c]) {
      const other = grid.edgeCells[e].find((x) => x !== c);
      if ((other === undefined ? false : inside.has(other)) !== self) count++;
    }
    return count;
  });
  const result = minimize(slither, (cl) => ({ grid, clues: cl }), clues, Number(process.env.KEEP ?? 0));
  if (!result) return null;
  console.error(`hypotheses: ${result.hypotheses}`);
  return `slither/${cols}/${rows}/${encode4Cell(result.clues)}`;
}

function generateNurikabe(cols: number, rows: number, maxIsland: number): string | null {
  const grid = new Grid(cols, rows);
  const white = new Set<number>();
  const blacks = () => new Set([...Array(grid.cellCount).keys()].filter((c) => !white.has(c)));
  const islandOf = (start: number) => {
    const seen = new Set([start]);
    const stack = [start];
    while (stack.length > 0) {
      for (const n of grid.cellNeighbors[stack.pop()!]) {
        if (white.has(n) && !seen.has(n)) {
          seen.add(n);
          stack.push(n);
        }
      }
    }
    return seen;
  };
  for (let tries = 0; tries < 2000; tries++) {
    const pools: number[] = [];
    for (let r = 0; r + 1 < rows; r++) {
      for (let c = 0; c + 1 < cols; c++) {
        const block = [grid.cell(r, c), grid.cell(r, c + 1), grid.cell(r + 1, c), grid.cell(r + 1, c + 1)];
        if (block.every((x) => !white.has(x))) pools.push(...block);
      }
    }
    if (pools.length === 0) break;
    const weighted = pools.flatMap((x) => (grid.cellNeighbors[x].some((n) => white.has(n)) ? [x, x, x, x, x, x] : [x]));
    const cell = weighted[Math.floor(random() * weighted.length)];
    white.add(cell);
    if (islandOf(cell).size > maxIsland || !connected(grid, blacks(), false)) white.delete(cell);
  }
  const clues = new Array<number>(grid.cellCount).fill(-1);
  const done = new Set<number>();
  for (const c of white) {
    if (done.has(c)) continue;
    const island = [...islandOf(c)];
    island.forEach((x) => done.add(x));
    clues[island[Math.floor(random() * island.length)]] = island.length;
  }
  const problem = { grid, clues };
  const result = solve(nurikabe, problem, nurikabe.createState(problem), { timeLimitMs: 5000 });
  if (result.status !== "solved") return null;
  console.error(`hypotheses: ${result.hypotheses}`);
  return `nurikabe/${cols}/${rows}/${encodeNumber16(clues)}`;
}

function generateSudoku(size: number): string | null {
  const grid = new Grid(size, size);
  const base = createSudokuProblem(grid, new Array(grid.cellCount).fill(-1));
  const cells = new Array<number>(grid.cellCount).fill(0);
  const fill = (i: number): boolean => {
    if (i === grid.cellCount) return true;
    const used = new Set(base.peers[i].map((p) => cells[p]));
    for (const d of shuffle(Array.from({ length: size }, (_, k) => k + 1))) {
      if (used.has(d)) continue;
      cells[i] = d;
      if (fill(i + 1)) return true;
    }
    cells[i] = 0;
    return false;
  };
  fill(0);
  const result = minimize(sudoku, (cl) => createSudokuProblem(grid, cl), cells.slice());
  if (!result) return null;
  console.error(`hypotheses: ${result.hypotheses}, clues: ${result.clues.filter((v) => v > 0).length}`);
  return `sudoku/${size}/${size}/${encodeNumber16(result.clues)}`;
}

const [kind, cols, rows] = [process.argv[2], Number(process.argv[3]), Number(process.argv[4])];
for (let attempt = 0; attempt < 30; attempt++) {
  const url =
    kind === "slither" ? generateSlither(cols, rows) : kind === "nurikabe" ? generateNurikabe(cols, rows, 7) : generateSudoku(cols);
  if (url) {
    console.log(url);
    break;
  }
}
