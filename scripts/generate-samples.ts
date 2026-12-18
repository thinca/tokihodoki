/**
 * Generates sample puzzles that the engine can solve with sound deductions only, leaving nothing
 * that could take another value (see `hasOtherSolution`), which guarantees a unique solution.
 * Candidates without a unique solution are told first by the SAT solver (`solveAnswer`), far
 * faster than following the hints.
 *
 * Clues are put as a setter would: a solution is made at random, the puzzle is solved with the
 * techniques, and where they get stuck, a clue is put, read from that solution, until they solve
 * it all; clues the tier does without are removed at the end. In Nurikabe, where each island has
 * its one clue, clues are put or changed so that some solution is left, which may be another.
 *
 *   node scripts/generate-samples.ts <slither|nurikabe|sudoku|heyawake|hashikake|masyu|yajilin|numberlink|evolmino> <cols> <rows> <intro|standard|hard> [seed]
 *
 * As is customary, clue positions in slither and sudoku are symmetric under a half turn.
 * The tier is judged by the path the hints lead along (see scripts/grade-puzzles.ts):
 * intro and standard need no assumption, standard also needs harder techniques, and hard needs
 * a few short assumptions.
 *
 * Environment variables (heyawake): ROOM (typical room area), SHADE (ratio of cells shaded at random).
 */
import { propagate } from "../src/core/engine.ts";
import { Grid } from "../src/core/grid.ts";
import { encode4Cell, encodeNumber16 } from "../src/core/pzpr-url.ts";
import { statesEqual, type BoardState, type Problem, type PuzzleDefinition } from "../src/core/types.ts";
import { evolmino } from "../src/puzzles/evolmino/index.ts";
import { EMPTY as EVOLMINO_EMPTY, SQUARE as EVOLMINO_SQUARE, UNKNOWN as EVOLMINO_UNKNOWN, createEvolminoProblem, encodeEvolmino } from "../src/puzzles/evolmino/model.ts";
import { hashi } from "../src/puzzles/hashi/index.ts";
import { BRIDGE as HASHI_BRIDGE, createHashiProblem } from "../src/puzzles/hashi/model.ts";
import { heyawake } from "../src/puzzles/heyawake/index.ts";
import { BLACK, WHITE, createHeyawakeProblem, encodeHeyawake, whiteRun, whitesConnected } from "../src/puzzles/heyawake/model.ts";
import { masyu } from "../src/puzzles/masyu/index.ts";
import { BLACK as PEARL_BLACK, DOWN, LEFT, LINE as MASYU_LINE, CROSS as MASYU_CROSS, RIGHT, UNKNOWN as MASYU_UNKNOWN, UP, WHITE as PEARL_WHITE, encodeCircles, isLink, linkAt, stepFrom } from "../src/puzzles/masyu/model.ts";
import { numberlink } from "../src/puzzles/numberlink/index.ts";
import { nurikabe } from "../src/puzzles/nurikabe/index.ts";
import { yajilin } from "../src/puzzles/yajilin/index.ts";
import { BLACK as YAJILIN_BLACK, cellsSeen, encodeArrowNumbers, type Clue } from "../src/puzzles/yajilin/model.ts";
import { WHITE as ISLAND } from "../src/puzzles/nurikabe/model.ts";
import { slither } from "../src/puzzles/slither/index.ts";
import { CROSS, LINE, UNKNOWN as UNKNOWN_EDGE } from "../src/puzzles/slither/model.ts";
import { createSudokuProblem } from "../src/puzzles/sudoku/model.ts";
import { sudoku } from "../src/puzzles/sudoku/index.ts";
import { grade, type Grade } from "./grade-puzzles.ts";

type Tier = "intro" | "standard" | "hard";

const MAX_HYPOTHESES = 4;
/** Longer chains are hard to follow by hand. */
const MAX_HYPOTHESIS_STEPS = 8;

/** Whether the puzzle stays within the tier; removing more clues only makes it harder. */
function withinTier(g: Grade, tier: Tier): boolean {
  if (!g.solved) return false;
  if (tier !== "hard") return g.hypotheses.length === 0;
  return g.hypotheses.length <= MAX_HYPOTHESES && g.hypotheses.every((n) => n <= MAX_HYPOTHESIS_STEPS);
}

function unique<P extends Problem>(def: PuzzleDefinition<P>, problem: P): boolean {
  return def.solveAnswer(problem, def.createState(problem), 10000).status === "solved";
}

function gradeForTier<P extends Problem>(def: PuzzleDefinition<P>, problem: P): Grade {
  return tier === "hard"
    ? grade(def, problem, { timeLimitMs: 10000, maxHypotheses: MAX_HYPOTHESES, maxHypothesisSteps: MAX_HYPOTHESIS_STEPS })
    : grade(def, problem, { maxHypotheses: 0 });
}

function meetsTier<P extends Problem>(def: PuzzleDefinition<P>, g: Grade, tier: Tier): boolean {
  if (!withinTier(g, tier)) return false;
  if (tier === "hard") return g.hypotheses.length > 0;
  if (tier === "standard") {
    const hard = [...g.techniques].filter(([id]) => def.techniques.find((t) => t.id === id)!.difficulty >= 4);
    return hard.reduce((sum, [, n]) => sum + n, 0) >= 3;
  }
  return true;
}

const tier = process.argv[5] as Tier;
let seed = Number(process.argv[6] ?? Date.now()) >>> 0;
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

/** Whether the cells reach every side of the board, so that the loop runs along every side. */
function touchesAllSides(grid: Grid, cells: Iterable<number>): boolean {
  const positions = [...cells].map((c) => grid.cellPosition(c));
  return (
    positions.some((p) => p.r === 0) &&
    positions.some((p) => p.r === grid.rows - 1) &&
    positions.some((p) => p.c === 0) &&
    positions.some((p) => p.c === grid.cols - 1)
  );
}

/** Whether the loop runs along every side, leaving no more than 3 cells in a row untouched. */
function loopAlongSides(grid: Grid, clues: number[]): boolean {
  const { rows, cols } = grid;
  const sides = [
    [...Array(cols).keys()].map((c) => grid.cell(0, c)),
    [...Array(cols).keys()].map((c) => grid.cell(rows - 1, c)),
    [...Array(rows).keys()].map((r) => grid.cell(r, 0)),
    [...Array(rows).keys()].map((r) => grid.cell(r, cols - 1)),
  ];
  return sides.every((side) => {
    let run = 0;
    for (const c of side) {
      run = clues[c] > 0 ? 0 : run + 1;
      if (run > 3) return false;
    }
    return true;
  });
}

/** Whether the loop passes near every cell, so that no area, such as a strip along a side, is left unused. */
function loopNearEveryCell(grid: Grid, clues: number[]): boolean {
  for (let r = 0; r < grid.rows; r++) {
    for (let c = 0; c < grid.cols; c++) {
      let near = false;
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          const [nr, nc] = [r + dr, c + dc];
          if (nr >= 0 && nr < grid.rows && nc >= 0 && nc < grid.cols && clues[grid.cell(nr, nc)] > 0) near = true;
        }
      }
      if (!near) return false;
    }
  }
  return true;
}

/** Each cell with the cell a half turn away, which is the same cell at the center. */
function symmetricPairs(count: number): number[][] {
  const pairs: number[][] = [];
  for (let c = 0; c < count; c++) {
    const m = count - 1 - c;
    if (c < m) pairs.push([c, m]);
    else if (c === m) pairs.push([c]);
  }
  return pairs;
}

/** How a puzzle takes its clues from a solution, for `setClues`. */
interface ClueSetting<P extends Problem> {
  make: (clues: number[]) => P;
  /** The clue of a place in a solution. */
  read: (solution: BoardState, place: number) => number;
  /** Whether the place has elements left undecided on the board. */
  undecidedAt: (board: BoardState, place: number) => boolean;
  /** Places put together, such as cells a half turn apart. */
  groups: number[][];
}

/**
 * Puts clues as a setter would, read from the intended solution so that they never contradict.
 * The puzzle is solved with the techniques, and where they get stuck, preferably where another
 * solution reads differently, a group of clues is put, until the techniques solve it all, or, in
 * the hard tier, the solution is unique.
 */
function setClues<P extends Problem>(def: PuzzleDefinition<P>, setting: ClueSetting<P>, intended: BoardState, count: number): number[] | null {
  const { make, read, undecidedAt, groups } = setting;
  const clues = new Array<number>(count).fill(-1);
  for (;;) {
    const problem = make(clues.slice());
    const answer = def.solveAnswer(problem, def.createState(problem), 10000);
    if (answer.status === "contradiction" || answer.status === "stuck") return null;
    const others = [answer.state, ...(answer.other ? [answer.other] : [])].filter((s) => answer.status === "multiple" || !statesEqual(s, intended));
    if (others.length === 0 && tier === "hard") return clues;
    const stuck = propagate(def, problem, def.createState(problem)).state;
    if (others.length === 0 && def.check(problem, stuck).solved) return clues;
    const free = groups.filter((group) => group.some((p) => clues[p] < 0));
    const differing = free.filter((group) => group.some((p) => others.some((other) => read(other, p) !== read(intended, p))));
    const near = (list: number[][]) => list.filter((group) => group.some((p) => undecidedAt(stuck, p)));
    const choices = [near(differing), differing, near(free)].find((list) => list.length > 0);
    if (!choices) return null;
    for (const p of choices[Math.floor(random() * choices.length)]) clues[p] = read(intended, p);
  }
}

/** Puts clues with `setClues`, then removes those the tier does without. */
function setAndMinimize<P extends Problem>(def: PuzzleDefinition<P>, setting: ClueSetting<P>, intended: BoardState, count: number): { clues: number[]; grade: Grade } | null {
  const clues = setClues(def, setting, intended, count);
  if (!clues) {
    console.error("no clue to put where the techniques get stuck");
    return null;
  }
  const result = minimize(def, setting.make, clues, setting.groups);
  if (!result) return null;
  if (!meetsTier(def, result.grade, tier)) {
    console.error(`not in the tier after minimizing: hypotheses [${result.grade.hypotheses}]`);
    return null;
  }
  return result;
}

/** Removes clues, a group at a time, while the puzzle stays within the tier. */
function minimize<P extends Problem>(def: PuzzleDefinition<P>, make: (clues: number[]) => P, clues: number[], groups: number[][]): { clues: number[]; grade: Grade } | null {
  let current = clues.slice();
  if (!unique(def, make(current))) {
    console.error("not unique with all clues");
    return null;
  }
  let currentGrade = gradeForTier(def, make(current));
  if (!withinTier(currentGrade, tier)) {
    console.error(`not within the tier with all clues: ${currentGrade.solved ? `hypotheses [${currentGrade.hypotheses}]` : "unsolved"}`);
    return null;
  }
  // Zeros go first: many of them make a puzzle plain, and they are what is kept otherwise.
  const ordered = shuffle(groups.slice()).sort((a, b) => Number(b.some((c) => clues[c] === 0)) - Number(a.some((c) => clues[c] === 0)));
  for (const group of ordered) {
    if (group.every((c) => current[c] < 0)) continue;
    const trial = current.slice();
    for (const c of group) trial[c] = -1;
    if (!unique(def, make(trial))) continue;
    const g = gradeForTier(def, make(trial));
    if (withinTier(g, tier)) {
      current = trial;
      currentGrade = g;
    }
  }
  return { clues: current, grade: currentGrade };
}

function generateSlither(cols: number, rows: number): string | null {
  const grid = new Grid(cols, rows);
  const inside = new Set<number>([Math.floor(random() * grid.cellCount)]);
  const target = Math.floor(grid.cellCount * 0.5);
  const limit = Math.floor(grid.cellCount * 0.7);
  for (let tries = 0; (inside.size < target || (inside.size < limit && !touchesAllSides(grid, inside))) && tries < grid.cellCount * 50; tries++) {
    const frontier = [...inside].flatMap((c) => grid.cellNeighbors[c].filter((n) => !inside.has(n)));
    const cell = frontier[Math.floor(random() * frontier.length)];
    inside.add(cell);
    const outside = new Set<number>();
    for (let c = 0; c < grid.cellCount; c++) if (!inside.has(c)) outside.add(c);
    if (!connected(grid, outside, true)) inside.delete(cell);
  }
  if (!touchesAllSides(grid, inside)) {
    console.error("loop not along every side");
    return null;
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
  if (!loopAlongSides(grid, clues)) {
    console.error("loop away from a side");
    return null;
  }
  if (!loopNearEveryCell(grid, clues)) {
    console.error("loop not near every cell");
    return null;
  }
  const intended: BoardState = {
    cells: new Array(grid.cellCount).fill(0),
    edges: grid.edgeCells.map(([a, b]) => (inside.has(a) !== (b !== undefined && inside.has(b)) ? LINE : CROSS)),
    notes: [],
  };
  const result = setAndMinimize(
    slither,
    {
      make: (cl) => ({ grid, clues: cl }),
      read: (solution, c) => grid.cellEdges[c].filter((e) => solution.edges[e] === LINE).length,
      undecidedAt: (board, c) => grid.cellEdges[c].some((e) => board.edges[e] === UNKNOWN_EDGE),
      groups: symmetricPairs(grid.cellCount),
    },
    intended,
    grid.cellCount,
  );
  if (!result) return null;
  console.error(`hypotheses: [${result.grade.hypotheses}], clues: ${result.clues.filter((v) => v >= 0).length}`);
  return `slither/${cols}/${rows}/${encode4Cell(result.clues)}`;
}

/** Places clue cells, then grows an island from each until no 2×2 of shaded cells is left. */
function generateNurikabe(cols: number, rows: number, maxIsland: number): string | null {
  const grid = new Grid(cols, rows);
  const owner = new Array<number>(grid.cellCount).fill(-1);
  const islands: number[][] = [];
  const blacks = () => new Set([...Array(grid.cellCount).keys()].filter((c) => owner[c] < 0));
  const touching = (c: number) => new Set(grid.cellNeighbors[c].map((n) => owner[n]).filter((o) => o >= 0));
  const addSeed = (c: number): boolean => {
    if (owner[c] >= 0 || touching(c).size > 0) return false;
    owner[c] = islands.push([c]) - 1;
    if (connected(grid, blacks(), false)) return true;
    owner[c] = -1;
    islands.pop();
    return false;
  };
  const grow = (c: number): boolean => {
    const near = touching(c);
    if (owner[c] >= 0 || near.size !== 1) return false;
    const island = [...near][0];
    if (islands[island].length >= maxIsland) return false;
    owner[c] = island;
    if (connected(grid, blacks(), false)) {
      islands[island].push(c);
      return true;
    }
    owner[c] = -1;
    return false;
  };
  const poolCells = () => {
    const cells: number[] = [];
    for (let r = 0; r + 1 < rows; r++) {
      for (let c = 0; c + 1 < cols; c++) {
        const block = [grid.cell(r, c), grid.cell(r, c + 1), grid.cell(r + 1, c), grid.cell(r + 1, c + 1)];
        if (block.every((x) => owner[x] < 0)) cells.push(...block);
      }
    }
    return cells;
  };
  for (let tries = 0; tries < 3000; tries++) {
    const pools = poolCells();
    if (pools.length === 0) break;
    const cell = pools[Math.floor(random() * pools.length)];
    // Growing keeps islands few and large; new clues are added only now and then.
    if (!grow(cell) && random() < 0.05) addSeed(cell);
  }
  // Otherwise the layout is no solution, and the clues describe another one.
  if (poolCells().length > 0) {
    console.error("a 2×2 of shaded cells left");
    return null;
  }
  // A row or column left all shaded, typically along a side, leaves that part of the board unused.
  const emptyLines = () => {
    const cells: number[][] = [];
    for (let r = 0; r < rows; r++) {
      const line = [...Array(cols).keys()].map((c) => grid.cell(r, c));
      if (line.every((x) => owner[x] < 0)) cells.push(line);
    }
    for (let c = 0; c < cols; c++) {
      const line = [...Array(rows).keys()].map((r) => grid.cell(r, c));
      if (line.every((x) => owner[x] < 0)) cells.push(line);
    }
    return cells;
  };
  for (let tries = 0; tries < 500; tries++) {
    const lines = emptyLines();
    if (lines.length === 0) break;
    const line = lines[Math.floor(random() * lines.length)];
    const cell = line[Math.floor(random() * line.length)];
    if (!grow(cell)) addSeed(cell);
  }
  if (emptyLines().length > 0) {
    console.error("a line left all shaded");
    return null;
  }
  const average = islands.reduce((sum, island) => sum + island.length, 0) / islands.length;
  if (average < 3) {
    console.error("islands too small");
    return null;
  }
  const layout = new Array<number>(grid.cellCount).fill(-1);
  for (const island of islands) layout[island[0]] = island.length;
  const clues = setNurikabeClues(grid, layout, maxIsland);
  if (!clues) {
    console.error("no clue to put where the techniques get stuck");
    return null;
  }
  const problem = { grid, clues };
  const answer = nurikabe.solveAnswer(problem, nurikabe.createState(problem), 10000).state;
  if (!everyLineUnshaded(grid, answer.cells)) {
    console.error("a line left all shaded");
    return null;
  }
  const g = gradeForTier(nurikabe, problem);
  if (!meetsTier(nurikabe, g, tier)) {
    console.error(`not in the tier: ${g.solved ? `hypotheses [${g.hypotheses}]` : "unsolved"}`);
    return null;
  }
  console.error(`hypotheses: [${g.hypotheses}], clues: ${clues.filter((v) => v >= 0).length}`);
  return `nurikabe/${cols}/${rows}/${encodeNumber16(clues)}`;
}

/** Whether every row and column has an unshaded cell, so that no part of the board is left plain. */
function everyLineUnshaded(grid: Grid, cells: number[]): boolean {
  for (let r = 0; r < grid.rows; r++) if ([...Array(grid.cols).keys()].every((c) => cells[grid.cell(r, c)] !== ISLAND)) return false;
  for (let c = 0; c < grid.cols; c++) if ([...Array(grid.rows).keys()].every((r) => cells[grid.cell(r, c)] !== ISLAND)) return false;
  return true;
}

/**
 * Puts clues as a setter would. A rough layout comes first: the clues of a random solution, one
 * at a time, until they leave some solution. Then the puzzle is solved with the techniques, and
 * where they get stuck, preferably where two solutions differ, a clue is put, or one next to it
 * changed, that leaves some solution, until the techniques solve it all, or, in the hard tier, the
 * solution is unique.
 */
function setNurikabeClues(grid: Grid, layout: number[], maxIsland: number): number[] | null {
  const clues = new Array<number>(grid.cellCount).fill(-1);
  const answer = (cl: number[]) => {
    const problem = { grid, clues: cl };
    return nurikabe.solveAnswer(problem, nurikabe.createState(problem), 10000);
  };
  for (const c of shuffle(layout.flatMap((v, i) => (v >= 0 ? [i] : [])))) {
    clues[c] = layout[c];
    if (answer(clues).status !== "contradiction") break;
  }
  for (let added = 0; added < grid.cellCount; added++) {
    const problem = { grid, clues: clues.slice() };
    const result = answer(clues);
    const stuck = propagate(nurikabe, problem, nurikabe.createState(problem));
    if (result.status === "solved" && (tier === "hard" || nurikabe.check(problem, stuck.state).solved)) return clues;
    const undecided = stuck.state.cells.flatMap((v, i) => (v === 0 ? [i] : []));
    const other = result.other;
    const differing = other ? undecided.filter((c) => result.state.cells[c] !== other.cells[c]) : [];
    // A clue on an unshaded cell of the solution found would join two clues, so shaded ones go first.
    const shadedFirst = shuffle(undecided.filter((c) => !differing.includes(c))).sort(
      (a, b) => Number(result.state.cells[b] === BLACK) - Number(result.state.cells[a] === BLACK),
    );
    // Changing a clue next to where the techniques get stuck is what a setter does when adding fails.
    const nearStuck = shuffle(clues.flatMap((v, c) => (v >= 0 && grid.cellNeighbors[c].some((n) => undecided.includes(n)) ? [c] : [])));
    const placed = [...shuffle(differing), ...shadedFirst, ...nearStuck].some((c) =>
      shuffle(Array.from({ length: maxIsland }, (_, i) => i + 1)).some((size) => {
        if (size === clues[c]) return false;
        const trial = clues.slice();
        trial[c] = size;
        if (answer(trial).status === "contradiction") return false;
        clues[c] = size;
        return true;
      }),
    );
    if (!placed) return null;
  }
  return null;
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
  const result = setAndMinimize(
    sudoku,
    {
      make: (cl) => createSudokuProblem(grid, cl),
      read: (solution, c) => solution.cells[c],
      undecidedAt: (board, c) => board.cells[c] === 0,
      groups: symmetricPairs(grid.cellCount),
    },
    { cells, edges: [], notes: new Array(grid.cellCount).fill(0) },
    grid.cellCount,
  );
  if (!result) return null;
  console.error(`hypotheses: [${result.grade.hypotheses}], clues: ${result.clues.filter((v) => v > 0).length}`);
  return `sudoku/${size}/${size}/${encodeNumber16(result.clues)}`;
}


/** Whether every row and column has a shaded cell, so that no part of the board is left plain. */
function everyLineShaded(grid: Grid, cells: number[]): boolean {
  const shaded = [...cells.keys()].filter((c) => cells[c] === BLACK).map((c) => grid.cellPosition(c));
  for (let r = 0; r < grid.rows; r++) if (!shaded.some((p) => p.r === r)) return false;
  for (let c = 0; c < grid.cols; c++) if (!shaded.some((p) => p.c === c)) return false;
  return true;
}

function generateHeyawake(cols: number, rows: number): string | null {
  const grid = new Grid(cols, rows);
  const borderEdges = new Set<number>();
  const split = (r0: number, c0: number, r1: number, c1: number) => {
    const h = r1 - r0;
    const w = c1 - c0;
    const small = Number(process.env.ROOM ?? 9);
    if (h * w <= small || (h * w <= small * 2 && random() < 0.5)) return;
    const vertical = w > h || (w === h && random() < 0.5);
    if (vertical) {
      const c = c0 + 1 + Math.floor(random() * (w - 1));
      for (let r = r0; r < r1; r++) borderEdges.add(grid.vEdge(r, c));
      split(r0, c0, r1, c);
      split(r0, c, r1, c1);
    } else {
      const r = r0 + 1 + Math.floor(random() * (h - 1));
      for (let c = c0; c < c1; c++) borderEdges.add(grid.hEdge(r, c));
      split(r0, c0, r, c1);
      split(r, c0, r1, c1);
    }
  };
  split(0, 0, rows, cols);
  const base = createHeyawakeProblem(grid, borderEdges, null);

  const state = { cells: new Array<number>(grid.cellCount).fill(WHITE), edges: [] as number[], notes: [] as number[] };
  const canShade = (c: number) =>
    state.cells[c] === WHITE &&
    grid.cellNeighbors[c].every((n) => state.cells[n] !== BLACK) &&
    whitesConnected(base, state, c);
  const fixViolations = (): boolean => {
    for (;;) {
      let violation: number[] | null = null;
      for (let c = 0; c < grid.cellCount && !violation; c++) {
        if (state.cells[c] !== WHITE) continue;
        for (const horizontal of [true, false]) {
          const run = whiteRun(base, state, c, horizontal);
          if (run.borders >= 2) violation = run.cells;
        }
      }
      if (!violation) return true;
      const ordered = violation.slice().sort((a, b) => a - b);
      const ends = [base.roomOf[ordered[0]], base.roomOf[ordered[ordered.length - 1]]];
      const middle = ordered.filter((c) => !ends.includes(base.roomOf[c]));
      // Shading in a middle room ends the violation at once; elsewhere it at least shortens the run.
      const choice = shuffle(middle.filter(canShade))[0] ?? shuffle(ordered.filter(canShade))[0];
      if (choice === undefined) return false;
      state.cells[choice] = BLACK;
    }
  };
  const buildSolution = (): boolean => {
    for (let tries = 0; tries < 100; tries++) {
      state.cells.fill(WHITE);
      if (fixViolations()) return true;
    }
    return false;
  };
  if (!buildSolution()) {
    console.error("no fix for 3-room violation");
    return null;
  }
  for (const c of shuffle([...Array(grid.cellCount).keys()])) {
    if (random() < Number(process.env.SHADE ?? 0.15) && canShade(c)) state.cells[c] = BLACK;
  }
  if (!fixViolations()) {
    console.error("no fix for 3-room violation");
    return null;
  }
  if (!everyLineShaded(grid, state.cells)) return null;
  const make = (cl: number[]) => createHeyawakeProblem(grid, borderEdges, cl);
  const cluesOf = () => base.rooms.map((room) => room.cells.filter((c) => state.cells[c] === BLACK).length);
  // Random solutions are rarely unique even with every clue, which leaves clues nowhere to go.
  // Where another solution differs, or, below the hard tier, where the techniques get stuck, shade
  // one more cell, or, where every such cell is shaded or next to a shaded one, move a shaded
  // cell, and retry.
  for (let repair = 0; ; repair++) {
    const problem = make(cluesOf());
    const answer = heyawake.solveAnswer(problem, heyawake.createState(problem), 10000);
    let undecided: number[];
    if (answer.status === "multiple") {
      undecided = answer.state.cells.flatMap((v, i) => (v === answer.other!.cells[i] ? [] : [i]));
    } else if (answer.status !== "solved") {
      console.error(`no solution to repair: ${answer.status}`);
      return null;
    } else if (tier === "hard") {
      break;
    } else {
      const result = propagate(heyawake, problem, heyawake.createState(problem));
      if (heyawake.check(problem, result.state).solved) break;
      undecided = result.state.cells.flatMap((v, i) => (v === 0 ? [i] : []));
    }
    shuffle(undecided);
    if (repair >= 40 || undecided.length === 0) {
      console.error(`could not make the solution unique (repair ${repair}, undecided ${undecided.length})`);
      return null;
    }
    const cell = undecided.find(canShade);
    if (cell !== undefined) {
      state.cells[cell] = BLACK;
      continue;
    }
    const shaded = undecided.find((c) => state.cells[c] === BLACK)!;
    state.cells[shaded] = WHITE;
    if (!fixViolations()) {
      console.error("no fix for 3-room violation while repairing");
      return null;
    }
  }
  const result = setAndMinimize(
    heyawake,
    {
      make,
      read: (solution, room) => base.rooms[room].cells.filter((c) => solution.cells[c] === BLACK).length,
      undecidedAt: (board, room) => base.rooms[room].cells.some((c) => board.cells[c] === 0),
      groups: base.rooms.map((_, i) => [i]),
    },
    state,
    base.rooms.length,
  );
  if (!result) return null;
  console.error(`hypotheses: [${result.grade.hypotheses}], clues: ${result.clues.filter((v) => v >= 0).length}`);
  return `heyawake/${cols}/${rows}/${encodeHeyawake(make(result.clues))}`;
}

/**
 * Grows islands one by one, each joined to an earlier one by bridges, then joins some islands
 * that see each other besides. Every island has its number, as is customary.
 */
function generateHashi(cols: number, rows: number): string | null {
  const grid = new Grid(cols, rows);
  const island = new Set<number>();
  const bridged = new Set<number>();
  const bridges: [number, number, number][] = [];
  const free = (c: number) => c >= 0 && !island.has(c) && !bridged.has(c);
  const lineTo = (from: number, dr: number, dc: number, length: number) => {
    const { r, c } = grid.cellPosition(from);
    return Array.from({ length }, (_, k) => grid.cell(r + dr * (k + 1), c + dc * (k + 1)));
  };
  island.add(Math.floor(random() * grid.cellCount));
  const target = Math.round(grid.cellCount / 4.5);
  for (let tries = 0; island.size < target && tries < 5000; tries++) {
    const from = [...island][Math.floor(random() * island.size)];
    const [dr, dc] = [[-1, 0], [1, 0], [0, -1], [0, 1]][Math.floor(random() * 4)];
    const cells = lineTo(from, dr, dc, 2 + Math.floor(random() * 3));
    const to = cells.at(-1)!;
    if (!cells.every(free) || grid.cellNeighbors[to].some((n) => island.has(n))) continue;
    island.add(to);
    for (const c of cells.slice(0, -1)) bridged.add(c);
    bridges.push([from, to, random() < 0.4 ? 2 : 1]);
  }
  const clues = Array.from({ length: grid.cellCount }, (_, c): number => (island.has(c) ? 0 : -1));
  const base = createHashiProblem(grid, clues);
  const linkBetween = (a: number, b: number) => base.links.findIndex((link) => [base.islands[link.from], base.islands[link.to]].sort().join() === [a, b].sort().join());
  const intended: BoardState = hashi.createState(base);
  const put = (link: number, count: number) => {
    intended.edges[2 * link] = HASHI_BRIDGE;
    if (count === 2) intended.edges[2 * link + 1] = HASHI_BRIDGE;
  };
  for (const [a, b, count] of bridges) put(linkBetween(a, b), count);
  for (const l of shuffle(base.links.map((_, l) => l))) {
    if (intended.edges[2 * l] === HASHI_BRIDGE || random() > 0.3) continue;
    if (base.crossingsOf[l].some((x) => intended.edges[2 * x] === HASHI_BRIDGE)) continue;
    put(l, random() < 0.4 ? 2 : 1);
  }
  base.islands.forEach((cell, i) => {
    clues[cell] = base.linksOf[i].reduce((sum, l) => sum + (intended.edges[2 * l] === HASHI_BRIDGE ? 1 : 0) + (intended.edges[2 * l + 1] === HASHI_BRIDGE ? 1 : 0), 0);
  });
  const problem = createHashiProblem(grid, clues);
  if (!unique(hashi, problem)) {
    console.error("not unique");
    return null;
  }
  const g = gradeForTier(hashi, problem);
  if (!meetsTier(hashi, g, tier)) {
    console.error(`not in the tier: ${g.solved ? `hypotheses [${g.hypotheses}]` : "unsolved"}`);
    return null;
  }
  console.error(`hypotheses: [${g.hypotheses}], islands: ${problem.islands.length}`);
  return `hashikake/${cols}/${rows}/${encodeNumber16(clues)}`;
}

/**
 * ましゅ: the loop is the border of a region grown at random over the corners of the cells, as in
 * Slitherlink over the cells, kept from touching itself at a cell. Pearls are put where the loop
 * keeps the rule of one, where the techniques get stuck.
 */
function generateMasyu(cols: number, rows: number): string | null {
  const grid = new Grid(cols, rows);
  const corners = new Grid(cols - 1, rows - 1);
  const inside = new Set<number>([Math.floor(random() * corners.cellCount)]);
  const target = Math.floor(corners.cellCount * 0.45);
  const cornerOf = (v: number) => {
    const { r, c } = grid.vertexPosition(v);
    return corners.cell(r - 1, c - 1);
  };
  const lineAt = (set: Set<number>, e: number) => {
    const [a, b] = grid.edgeVertices[e].map(cornerOf);
    return (a >= 0 && set.has(a)) !== (b >= 0 && set.has(b));
  };
  const crossesItself = (set: Set<number>) =>
    Array.from({ length: grid.cellCount }, (_, c) => c).some((c) => grid.cellEdges[c].every((e) => isLink(grid, e) && lineAt(set, e)));
  for (let tries = 0; inside.size < target && tries < corners.cellCount * 50; tries++) {
    const frontier = [...inside].flatMap((k) => corners.cellNeighbors[k].filter((n) => !inside.has(n)));
    const k = frontier[Math.floor(random() * frontier.length)];
    inside.add(k);
    const outside = new Set<number>();
    for (let x = 0; x < corners.cellCount; x++) if (!inside.has(x)) outside.add(x);
    if (!connected(corners, outside, true) || crossesItself(inside)) inside.delete(k);
  }
  const intended: BoardState = { cells: new Array(grid.cellCount).fill(0), edges: grid.edgeCells.map((_, e) => (isLink(grid, e) && lineAt(inside, e) ? MASYU_LINE : MASYU_CROSS)), notes: [] };
  const on = (c: number, side: number) => c >= 0 && linkAt(grid, c, side) >= 0 && intended.edges[linkAt(grid, c, side)] === MASYU_LINE;
  const pearlOf = (c: number) => {
    const straight = [[UP, DOWN], [LEFT, RIGHT]].find(([a, b]) => on(c, a) && on(c, b));
    if (straight) {
      const [a, b] = straight;
      return !on(stepFrom(grid, c, a), a) || !on(stepFrom(grid, c, b), b) ? PEARL_WHITE : 0;
    }
    const sides = [UP, DOWN, LEFT, RIGHT].filter((s) => on(c, s));
    return sides.length === 2 && sides.every((s) => on(stepFrom(grid, c, s), s)) ? PEARL_BLACK : 0;
  };
  const places = Array.from({ length: grid.cellCount }, (_, c) => c).filter((c) => pearlOf(c) !== 0);
  const result = setAndMinimize(
    masyu,
    {
      make: (clues) => ({ grid, pearls: clues.map((v) => Math.max(v, 0)) }),
      read: (_solution, c) => pearlOf(c),
      undecidedAt: (board, c) => grid.cellEdges[c].some((e) => board.edges[e] === MASYU_UNKNOWN),
      groups: places.map((c) => [c]),
    },
    intended,
    grid.cellCount,
  );
  if (!result) return null;
  console.error(`hypotheses: [${result.grade.hypotheses}], pearls: ${result.clues.filter((v) => v > 0).length}`);
  return `mashu/${cols}/${rows}/${encodeCircles(result.clues.map((v) => Math.max(v, 0)))}`;
}

/**
 * ヤジリン: the loop is grown as in Masyu, the cells it leaves out shaded where they touch no
 * shaded cell and given clues elsewhere, each arrow pointing a random way. While another solution
 * remains, a shaded cell it differs on becomes a clue.
 */
function generateYajilin(cols: number, rows: number): string | null {
  const grid = new Grid(cols, rows);
  const corners = new Grid(cols - 1, rows - 1);
  const inside = new Set<number>([Math.floor(random() * corners.cellCount)]);
  const target = Math.floor(corners.cellCount * 0.5);
  const cornerOf = (v: number) => {
    const { r, c } = grid.vertexPosition(v);
    return corners.cell(r - 1, c - 1);
  };
  const lineAt = (set: Set<number>, e: number) => {
    const [a, b] = grid.edgeVertices[e].map(cornerOf);
    return (a >= 0 && set.has(a)) !== (b >= 0 && set.has(b));
  };
  const linesOf = (set: Set<number>, c: number) => grid.cellEdges[c].filter((e) => isLink(grid, e) && lineAt(set, e)).length;
  for (let tries = 0; inside.size < target && tries < corners.cellCount * 50; tries++) {
    const frontier = [...inside].flatMap((k) => corners.cellNeighbors[k].filter((n) => !inside.has(n)));
    const k = frontier[Math.floor(random() * frontier.length)];
    inside.add(k);
    const outside = new Set<number>();
    for (let x = 0; x < corners.cellCount; x++) if (!inside.has(x)) outside.add(x);
    if (!connected(corners, outside, true) || Array.from({ length: grid.cellCount }, (_, c) => linesOf(inside, c)).some((n) => n === 4)) inside.delete(k);
  }
  const off = shuffle(Array.from({ length: grid.cellCount }, (_, c) => c).filter((c) => linesOf(inside, c) === 0));
  const black = new Set<number>();
  for (const c of off) if (grid.cellNeighbors[c].every((n) => !black.has(n))) black.add(c);
  const directions = new Map<number, number>();
  const pickDirection = (c: number) => shuffle([UP, DOWN, LEFT, RIGHT]).find((d) => cellsSeen(grid, c, d).length > 0)!;
  for (const c of off) if (!black.has(c)) directions.set(c, pickDirection(c));
  const make = () => {
    const clues = Array.from({ length: grid.cellCount }, (_, c): Clue | null =>
      directions.has(c) ? { direction: directions.get(c)!, count: cellsSeen(grid, c, directions.get(c)!).filter((x) => black.has(x)).length } : null,
    );
    return { grid, clues };
  };
  for (let round = 0; round < grid.cellCount; round++) {
    const problem = make();
    const answer = yajilin.solveAnswer(problem, yajilin.createState(problem), 10000);
    if (answer.status === "solved") {
      const g = gradeForTier(yajilin, problem);
      if (!meetsTier(yajilin, g, tier)) {
        console.error(`not in the tier: ${g.solved ? `hypotheses [${g.hypotheses}]` : "unsolved"}`);
        const shaded = [...black];
        if (shaded.length === 0) return null;
        const c = shaded[Math.floor(random() * shaded.length)];
        black.delete(c);
        directions.set(c, pickDirection(c));
        continue;
      }
      console.error(`hypotheses: [${g.hypotheses}], clues: ${directions.size}, black: ${black.size}`);
      return `yajilin/${cols}/${rows}/${encodeArrowNumbers(problem.clues)}`;
    }
    if (answer.status !== "multiple" || !answer.other) return null;
    const other = answer.other;
    const differing = [...black].filter((c) => other.cells[c] !== YAJILIN_BLACK);
    const choices = differing.length > 0 ? differing : [...black];
    if (choices.length === 0) return null;
    const c = choices[Math.floor(random() * choices.length)];
    black.delete(c);
    directions.set(c, pickDirection(c));
  }
  return null;
}

/**
 * ナンバーリンク: lines are laid as random walks over free cells, each kept from running beside
 * itself, as such a bend could be cut short, until most cells are taken; their ends get numbers.
 * Boards with another solution are thrown away.
 */
function generateNumberlink(cols: number, rows: number): string | null {
  const grid = new Grid(cols, rows);
  const taken = new Int32Array(grid.cellCount).fill(-1);
  const walks: number[][] = [];
  const target = Math.floor(grid.cellCount * 0.85);
  let count = 0;
  for (let tries = 0; count < target && tries < 500; tries++) {
    const free = Array.from({ length: grid.cellCount }, (_, c) => c).filter((c) => taken[c] < 0);
    const start = free[Math.floor(random() * free.length)];
    const walk = [start];
    const length = 3 + Math.floor(random() * (cols + rows));
    while (walk.length < length) {
      const last = walk.at(-1)!;
      const next = shuffle(grid.cellNeighbors[last].filter((m) => taken[m] < 0 && !walk.includes(m) && grid.cellNeighbors[m].every((x) => x === last || !walk.includes(x))));
      if (next.length === 0) break;
      walk.push(next[0]);
    }
    if (walk.length < 3) continue;
    for (const c of walk) taken[c] = walks.length;
    walks.push(walk);
    count += walk.length;
  }
  const numbers = new Array<number>(grid.cellCount).fill(-1);
  walks.forEach((walk, i) => {
    numbers[walk[0]] = i + 1;
    numbers[walk.at(-1)!] = i + 1;
  });
  const problem = { grid, numbers };
  if (!unique(numberlink, problem)) {
    console.error("not unique");
    return null;
  }
  const g = gradeForTier(numberlink, problem);
  if (!meetsTier(numberlink, g, tier)) {
    console.error(`not in the tier: ${g.solved ? `hypotheses [${g.hypotheses}]` : "unsolved"}`);
    return null;
  }
  console.error(`hypotheses: [${g.hypotheses}], pairs: ${walks.length}`);
  return `numlin/${cols}/${rows}/${encodeNumber16(numbers)}`;
}

/**
 * シンカミノ: arrows are drawn as random walks, each with blocks at every second or third cell
 * along it, each the one before with a square added, placed at random where it touches nothing
 * else. The clues are squares given and shaded cells off the arrows.
 */
function generateEvolmino(cols: number, rows: number): string | null {
  const grid = new Grid(cols, rows);
  const square = new Uint8Array(grid.cellCount);
  const onArrow = new Uint8Array(grid.cellCount);
  const arrows: number[][] = [];
  const pick = <T,>(items: readonly T[]) => items[Math.floor(random() * items.length)];
  const target = Math.max(2, Math.round(grid.cellCount / 18));
  for (let tries = 0; arrows.length < target && tries < 2000; tries++) {
    const length = 4 + Math.floor(random() * 5);
    const cells = [Math.floor(random() * grid.cellCount)];
    if (onArrow[cells[0]] || square[cells[0]]) continue;
    while (cells.length < length) {
      const next = grid.cellNeighbors[cells.at(-1)!].filter((m) => !onArrow[m] && !square[m] && !cells.includes(m));
      if (next.length === 0) break;
      cells.push(pick(next));
    }
    if (cells.length < 4) continue;
    const anchors: number[] = [];
    for (let i = Math.floor(random() * 2); i < cells.length; i += 2 + Math.floor(random() * 2)) anchors.push(cells[i]);
    if (anchors.length < 2) continue;
    let shape: [number, number][] = [[0, 0]];
    for (let s = 1 + Math.floor(random() * 2); s > 1; s--) shape = grownShape(shape);
    const placed: number[][] = [];
    for (const anchor of anchors) {
      if (placed.length > 0) shape = grownShape(shape);
      const block = placeBlock(shape, anchor, cells, placed.flat());
      if (!block) break;
      placed.push(block);
    }
    if (placed.length < anchors.length) continue;
    for (const c of cells) onArrow[c] = 1;
    for (const c of placed.flat()) square[c] = 1;
    arrows.push(cells);
  }
  if (arrows.length < 2) return null;
  const intended: BoardState = { cells: Array.from(square, (on) => (on ? EVOLMINO_SQUARE : EVOLMINO_EMPTY)), edges: [], notes: [] };
  const make = (clues: number[]) => createEvolminoProblem(grid, clues.map((v) => v === 1), clues.map((v) => v === 2), arrows);
  const places = Array.from({ length: grid.cellCount }, (_, c) => c).filter((c) => square[c] || !onArrow[c]);
  const result = setAndMinimize(
    evolmino,
    {
      make,
      read: (solution, c) => (solution.cells[c] === EVOLMINO_SQUARE ? 2 : 1),
      undecidedAt: (board, c) => board.cells[c] === EVOLMINO_UNKNOWN,
      groups: places.map((c) => [c]),
    },
    intended,
    grid.cellCount,
  );
  if (!result) return null;
  console.error(`hypotheses: [${result.grade.hypotheses}], arrows: ${arrows.length}, clues: ${result.clues.filter((v) => v > 0).length}`);
  return `evolmino/${cols}/${rows}/${encodeEvolmino(make(result.clues))}`;

  function grownShape(shape: [number, number][]): [number, number][] {
    const inside = new Set(shape.map(([r, c]) => `${r},${c}`));
    const options = shape.flatMap(([r, c]) =>
      [[r - 1, c], [r + 1, c], [r, c - 1], [r, c + 1]].filter(([y, x]) => !inside.has(`${y},${x}`)) as [number, number][],
    );
    return [...shape, pick(options)];
  }

  /** The cells of the shape put over the arrow cell, clear of the other arrows, the other blocks and the cells around them. */
  function placeBlock(shape: [number, number][], anchor: number, line: number[], others: number[]): number[] | null {
    const at = grid.cellPosition(anchor);
    const taken = new Set(others);
    for (const [dr, dc] of shuffle(shape.slice())) {
      const cells = shape.map(([r, c]) => grid.cell(at.r - dr + r, at.c - dc + c));
      const clear = cells.every(
        (c) =>
          c >= 0 &&
          !square[c] &&
          (c === anchor || (!onArrow[c] && !line.includes(c))) &&
          !taken.has(c) &&
          grid.cellNeighbors[c].every((m) => !square[m] && !taken.has(m)),
      );
      if (clear) return cells;
    }
    return null;
  }
}

const [kind, cols, rows] = [process.argv[2], Number(process.argv[3]), Number(process.argv[4])];
for (;;) {
  const url =
    kind === "slither"
      ? generateSlither(cols, rows)
      : kind === "heyawake"
        ? generateHeyawake(cols, rows)
        : kind === "hashikake"
          ? generateHashi(cols, rows)
        : kind === "masyu"
          ? generateMasyu(cols, rows)
        : kind === "yajilin"
          ? generateYajilin(cols, rows)
        : kind === "numberlink"
          ? generateNumberlink(cols, rows)
        : kind === "evolmino"
          ? generateEvolmino(cols, rows)
        : kind === "nurikabe" ? generateNurikabe(cols, rows, 7) : generateSudoku(cols);
  if (url) {
    console.log(url);
    break;
  }
}
