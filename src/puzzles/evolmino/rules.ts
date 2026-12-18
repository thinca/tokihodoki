import type { Grid } from "../../core/grid.ts";
import { analyzeMasks } from "./analysis.ts";
import { MAY_SQUARE, blocksOf, connected, evolvesTo, shapeKey, type Block, type EvolminoProblem } from "./model.ts";

/** The block sizes and placements tried when the ways a block can be completed are counted. */
const MOST_TRIED_SIZE = 7;
const MOST_TRIED = 400;

export type BrokenRule =
  | { rule: "two-anchors"; cells: number[] }
  | { rule: "no-anchor"; cells: number[] }
  | { rule: "few-blocks"; cells: number[] }
  | { rule: "sizes"; cells: number[] }
  | { rule: "shapes"; cells: number[] }
  | { rule: "alone"; cells: number[] }
  | { rule: "no-pair"; cells: number[] }
  | { rule: "chain"; cells: number[] }
  | { rule: "no-fit"; cells: number[] };

/**
 * A rule the board surely breaks, from what each cell may still be: a block of the squares known
 * holding two arrow cells, or none and unable to reach one; an arrow unable to hold two blocks
 * apart; and along an arrow, blocks unable to grow by one, by their sizes, or, next to a closed
 * block or among few ways of completing them, by their shapes.
 */
export function brokenRule(problem: EvolminoProblem, masks: Uint8Array): BrokenRule | null {
  const { grid, arrows, arrowOf } = problem;
  const square = (c: number) => masks[c] === MAY_SQUARE;
  const may = (c: number) => (masks[c] & MAY_SQUARE) !== 0;
  const { blocks, blockOf } = blocksOf(problem, masks);
  for (const block of blocks) {
    if (block.anchors.length > 1) return { rule: "two-anchors", cells: block.cells };
    if (block.anchors.length === 0 && (block.closed || !reachesArrow(block.cells))) return { rule: "no-anchor", cells: block.cells };
  }
  for (const cells of arrows) {
    if (mostApart(cells.map(may)) < 2) return { rule: "few-blocks", cells };
  }
  const anchorOf = (b: number) => blocks[b].anchors[0];
  for (const cells of arrows) {
    const on = cells.flatMap((c, i) => (square(c) ? [{ i, block: blockOf[c] }] : []));
    if (on.length === 0) continue;
    const low = on.map(({ block }) => blocks[block].cells.length);
    const high = on.map(({ block }) => (blocks[block].closed ? blocks[block].cells.length : largest(blocks[block], anchorOf(block))));
    const tight = on.map((x, k) => k > 0 && cells.slice(on[k - 1].i + 1, x.i).every((c) => !may(c)));
    for (let round = 0; round < 2; round++) {
      for (let k = 1; k < on.length; k++) {
        low[k] = Math.max(low[k], low[k - 1] + 1);
        if (tight[k]) high[k] = Math.min(high[k], high[k - 1] + 1);
      }
      for (let k = on.length - 2; k >= 0; k--) {
        high[k] = Math.min(high[k], high[k + 1] - 1);
        if (tight[k + 1]) low[k] = Math.max(low[k], low[k + 1] - 1);
      }
    }
    const blockCells = () => on.flatMap(({ block }) => blocks[block].cells);
    if (on.some((_, k) => low[k] > high[k])) return { rule: "sizes", cells: blockCells() };
    const ways = on.map(({ block }, k) => completions(blocks[block], low[k], high[k]));
    for (let k = 0; k < on.length; k++) {
      if (ways[k]?.length === 0) return { rule: "sizes", cells: blocks[on[k].block].cells };
    }
    for (let k = 1; k < on.length; k++) {
      if (!tight[k]) continue;
      const before = blocks[on[k - 1].block];
      const after = blocks[on[k].block];
      const pair = [...before.cells, ...after.cells];
      if (before.closed && !fits(grown(grid, before.cells), after, anchorOf(on[k].block))) return { rule: "shapes", cells: pair };
      if (after.closed && !fits(shrunk(grid, after.cells), before, anchorOf(on[k - 1].block))) return { rule: "shapes", cells: pair };
      const [first, second] = [ways[k - 1], ways[k]];
      if (first && second && !evolves(first, second)) return { rule: "shapes", cells: pair };
    }
  }
  return null;

  function reachesArrow(cells: number[]): boolean {
    const seen = new Set(cells);
    const todo = [...cells];
    while (todo.length > 0) {
      for (const m of grid.cellNeighbors[todo.pop()!]) {
        if (seen.has(m) || !may(m)) continue;
        if (arrowOf[m] >= 0) return true;
        seen.add(m);
        todo.push(m);
      }
    }
    return false;
  }

  /** How many cells the block may spread over without taking in another arrow cell or a block on one. */
  function largest(block: Block, anchor: number): number {
    const seen = new Set(block.cells);
    const todo = [...block.cells];
    while (todo.length > 0) {
      for (const m of grid.cellNeighbors[todo.pop()!]) {
        if (seen.has(m) || !may(m) || (arrowOf[m] >= 0 && m !== anchor)) continue;
        if (square(m) && blocks[blockOf[m]].anchors.some((a) => a !== anchor)) continue;
        seen.add(m);
        todo.push(m);
      }
    }
    return seen.size;
  }

  /**
   * The ways the block may be completed with its size between the bounds, each holding no other
   * arrow cell and leaving no square around it; null when there are too many to try, as a player
   * would not either.
   */
  function completions(block: Block, least: number, most: number): number[][] | null {
    if (most > MOST_TRIED_SIZE) return null;
    const anchor = block.anchors[0];
    const found = new Map<string, number[]>();
    const seen = new Set<string>();
    let tried = 0;
    const grow = (cells: number[]): boolean => {
      const key = cells.slice().sort((a, b) => a - b).join(",");
      if (seen.has(key)) return true;
      seen.add(key);
      if (++tried > MOST_TRIED) return false;
      const inside = new Set(cells);
      const around = new Set<number>();
      for (const c of cells) for (const m of grid.cellNeighbors[c]) if (!inside.has(m)) around.add(m);
      if (cells.length >= least && [...around].every((m) => !square(m))) found.set(key, cells);
      if (cells.length >= most) return true;
      for (const m of around) {
        if (!may(m) || square(m) || (arrowOf[m] >= 0 && m !== anchor)) continue;
        // A square next to the cell joins the block with all of its own.
        const added = [m];
        let joinsOther = false;
        for (const x of grid.cellNeighbors[m]) {
          if (inside.has(x) || !square(x) || added.includes(x)) continue;
          const other = blocks[blockOf[x]];
          if (other.anchors.some((a) => a !== anchor)) joinsOther = true;
          for (const y of other.cells) if (!added.includes(y)) added.push(y);
        }
        if (joinsOther || cells.length + added.length > most) continue;
        if (!grow([...cells, ...added])) return false;
      }
      return true;
    };
    return grow(block.cells) ? [...found.values()] : null;
  }

  /** Whether some way of the second block is some way of the first moved, with a square added, apart from it. */
  function evolves(first: number[][], second: number[][]): boolean {
    const byShape = new Map<string, number[][]>();
    for (const cells of first) {
      const key = shapeKey(grid, cells);
      byShape.set(key, [...(byShape.get(key) ?? []), cells]);
    }
    for (const cells of second) {
      for (const y of cells) {
        const candidates = byShape.get(shapeKey(grid, cells.filter((c) => c !== y)));
        if (!candidates) continue;
        const near = new Set(cells.flatMap((c) => [c, ...grid.cellNeighbors[c]]));
        if (candidates.some((other) => other.every((c) => !near.has(c)))) return true;
      }
    }
    return false;
  }

  /** Whether some placement of one of the shapes holds the known block and could be a whole block there. */
  function fits(shapes: [number, number][][], block: Block, anchor: number): boolean {
    const at = grid.cellPosition(anchor);
    for (const shape of shapes) {
      for (const [dr, dc] of shape) {
        const placed: number[] = [];
        for (const [r, c] of shape) {
          const cell = grid.cell(at.r - dr + r, at.c - dc + c);
          if (cell < 0 || !may(cell) || (arrowOf[cell] >= 0 && cell !== anchor)) break;
          placed.push(cell);
        }
        if (placed.length < shape.length) continue;
        const inside = new Set(placed);
        if (!block.cells.every((c) => inside.has(c))) continue;
        if (placed.some((c) => grid.cellNeighbors[c].some((m) => !inside.has(m) && square(m)))) continue;
        return true;
      }
    }
    return false;
  }
}

/**
 * A rule the board surely breaks by the blocks an arrow may hold, each two of them compared: a
 * block placed on it that fits no other, by its size or its shape, no two cells of it holding
 * blocks one right after the other, or squares on no arrow that no block of an arrow can take.
 */
export function brokenArrow(problem: EvolminoProblem, masks: Uint8Array): BrokenRule | null {
  const analysis = analyzeMasks(problem, masks);
  for (const arrow of analysis.arrows) {
    if (arrow.possible) continue;
    const cells = problem.arrows[arrow.arrow];
    const placed = arrow.chain.filter((c) => c.placed);
    for (const block of placed) {
      const why = arrow.unfit(block);
      if (why?.kind === "order") return { rule: why.reason === "size" ? "sizes" : "shapes", cells: [...block.core, ...why.placed.core] };
      if (why) return { rule: "alone", cells: block.core };
    }
    return placed.length > 0 ? { rule: "chain", cells: [...new Set([...cells, ...placed.flatMap((c) => c.core)])] } : { rule: "no-pair", cells };
  }
  for (const piece of analysis.pieces) {
    if (!analysis.joins(piece)) return { rule: "no-fit", cells: piece.cells };
  }
  return null;
}

/** The most cells that may be chosen of a row with none side by side, choosing only those allowed. */
function mostApart(allowed: boolean[]): number {
  let count = 0;
  for (let i = 0; i < allowed.length; i++) {
    if (!allowed[i]) continue;
    count++;
    i++;
  }
  return count;
}

function shapeOf(grid: Grid, cells: readonly number[]): [number, number][] {
  return cells.map((c) => {
    const { r, c: col } = grid.cellPosition(c);
    return [r, col];
  });
}

/** The shapes of the block with a square added. */
function grown(grid: Grid, cells: readonly number[]): [number, number][][] {
  const shape = shapeOf(grid, cells);
  const key = (r: number, c: number) => `${r},${c}`;
  const inside = new Set(shape.map(([r, c]) => key(r, c)));
  const seen = new Set<string>();
  const shapes: [number, number][][] = [];
  for (const [r, c] of shape) {
    for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      const k = key(r + dr, c + dc);
      if (inside.has(k) || seen.has(k)) continue;
      seen.add(k);
      shapes.push([...shape, [r + dr, c + dc]]);
    }
  }
  return shapes;
}

/** The shapes of the block with a square taken away, still in one piece. */
function shrunk(grid: Grid, cells: readonly number[]): [number, number][][] {
  if (cells.length < 2) return [];
  return cells.flatMap((c) => {
    const rest = cells.filter((x) => x !== c);
    return connected(grid, rest) ? [shapeOf(grid, rest)] : [];
  });
}

export interface RuleError {
  message: string;
  cells: number[];
}

/** What the finished board breaks, taking the cells left undecided as empty. */
export function finishedErrors(problem: EvolminoProblem, squares: boolean[]): RuleError[] {
  const { grid, arrows } = problem;
  const masks = Uint8Array.from(squares, (on) => (on ? MAY_SQUARE : 1));
  const { blocks, blockOf } = blocksOf(problem, masks);
  const errors: RuleError[] = [];
  for (const block of blocks) {
    if (block.anchors.length === 0) errors.push({ message: "矢印の上にないブロックがあります。", cells: block.cells });
    if (block.anchors.length > 1) errors.push({ message: "矢印のマスを 2 つ以上含むブロックがあります。", cells: block.cells });
  }
  for (const cells of arrows) {
    const on = cells.filter((c) => squares[c] && blocks[blockOf[c]].anchors.length === 1);
    if (on.length < 2) {
      errors.push({ message: "ブロックが 2 つ未満の矢印があります。", cells });
      continue;
    }
    for (let k = 1; k < on.length; k++) {
      const before = blocks[blockOf[on[k - 1]]].cells;
      const after = blocks[blockOf[on[k]]].cells;
      if (!evolvesTo(grid, before, after)) {
        errors.push({ message: "矢印の上で、前のブロックに ■ を 1 つ加えた形になっていないブロックがあります。", cells: [...before, ...after] });
      }
    }
  }
  return errors;
}
