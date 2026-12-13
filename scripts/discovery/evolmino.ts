import type { ConstraintModel, GlobalRule, LinearConstraint, LocalConstraint } from "./engine.ts";
import type { Grid } from "../../src/core/grid.ts";

const EMPTY = 1;
const SQUARE = 2;
/** The largest block, and the most partial blocks, the completions of a block are tried up to. */
const MOST_TRIED_SIZE = 7;
const MOST_TRIED = 400;

export interface EvolminoProblem {
  grid: Grid;
  /** Per cell: shaded (no square may go there). */
  shaded: boolean[];
  /** Per cell: a square given. */
  given: boolean[];
  /** The cells of each arrow, from its start to its end. */
  arrows: number[][];
}

/** pzprjs evolmino: cells in threes (1 shaded, 2 a square), then the arrow borders pointing up or left, then down or right. */
export function decodeEvolmino(grid: Grid, body: string): EvolminoProblem {
  const { rows, cols, cellCount } = grid;
  const shaded = new Array<boolean>(cellCount).fill(false);
  const given = new Array<boolean>(cellCount).fill(false);
  let i = 0;
  for (let c = 0; c < cellCount; c += 3, i++) {
    const v = parseInt(body[i], 27);
    [Math.floor(v / 9), Math.floor(v / 3) % 3, v % 3].forEach((value, k) => {
      if (c + k >= cellCount) return;
      if (value === 1) shaded[c + k] = true;
      if (value === 2) given[c + k] = true;
    });
  }
  const vertical = (cols - 1) * rows;
  const inside = vertical + cols * (rows - 1);
  const next = new Array<number>(cellCount).fill(-1);
  const prev = new Array<number>(cellCount).fill(-1);
  const sidesOf = (id: number) =>
    id < vertical
      ? [grid.cell(Math.floor(id / (cols - 1)), id % (cols - 1)), grid.cell(Math.floor(id / (cols - 1)), (id % (cols - 1)) + 1)]
      : [grid.cell(Math.floor((id - vertical) / cols), (id - vertical) % cols), grid.cell(Math.floor((id - vertical) / cols) + 1, (id - vertical) % cols)];
  for (const towardsFirst of [true, false]) {
    let id = 0;
    for (; i < body.length; i++) {
      const ch = body[i];
      if (ch === "z") id += 35;
      else {
        id += parseInt(ch, 36);
        if (id < inside) {
          const [a, b] = sidesOf(id);
          const [from, to] = towardsFirst ? [b, a] : [a, b];
          next[from] = to;
          prev[to] = from;
        }
        id++;
      }
      if (id >= inside) {
        i++;
        break;
      }
    }
  }
  const arrows: number[][] = [];
  for (let c = 0; c < cellCount; c++) {
    if (prev[c] >= 0 || next[c] < 0) continue;
    const cells = [c];
    while (next[cells[cells.length - 1]] >= 0) cells.push(next[cells[cells.length - 1]]);
    arrows.push(cells);
  }
  return { grid, shaded, given, arrows };
}

/**
 * シンカミノ for the analysis: an element per cell, empty or a square; a constraint per arrow
 * (at least two squares on it, one per block it passes) and per two arrow cells side by side (not
 * both squares, as a block has only one square on an arrow); the blocks, each on an arrow once
 * and each one square more than the one before on its arrow in the same shape, as the global rule.
 */
export function evolminoModel(problem: EvolminoProblem): ConstraintModel {
  const { grid, shaded, given, arrows } = problem;
  const at = (cell: number) => {
    const { r, c } = grid.cellPosition(cell);
    return `(${r},${c})`;
  };
  const arrowOf = new Array<number>(grid.cellCount).fill(-1);
  arrows.forEach((cells, a) => cells.forEach((c) => (arrowOf[c] = a)));
  const constraints: LocalConstraint[] = [];
  const linear: LinearConstraint[] = [];
  arrows.forEach((cells) => {
    const name = `arrow ${at(cells[0])}`;
    const label = `arrow of ${cells.length}`;
    constraints.push({
      kind: "arrow",
      scope: cells,
      name,
      label,
      holds: (values) => values.filter((v) => v === 1).length >= 2,
      possible: (values) => values.filter((v) => v !== 0).length >= 2,
    });
    linear.push({ kind: "arrow", terms: cells.map((element) => ({ element, weights: [0, 1] })), least: 2, most: cells.length, name, label });
  });
  for (let c = 0; c < grid.cellCount; c++) {
    if (arrowOf[c] < 0) continue;
    for (const n of grid.cellNeighbors[c]) {
      if (n < c || arrowOf[n] < 0) continue;
      constraints.push({
        kind: "touching",
        scope: [c, n],
        name: `touching ${at(c)}-${at(n)}`,
        label: arrowOf[n] === arrowOf[c] ? "touching on one arrow" : "touching arrows",
        holds: (values) => !(values[0] === 1 && values[1] === 1),
      });
    }
  }
  // The rules of the blocks are all global, so without these the cells off the arrows would only
  // be tried one at a time against them; a player tries a few cells side by side together.
  for (let c = 0; c < grid.cellCount; c++) {
    if (shaded[c]) continue;
    for (const n of grid.cellNeighbors[c]) {
      if (n < c || shaded[n]) continue;
      constraints.push({ kind: "near", scope: [c, n], name: `near ${at(c)}-${at(n)}`, label: "near", holds: () => true });
    }
  }
  return {
    elementCount: grid.cellCount,
    values: [0, 1],
    initial: Uint8Array.from({ length: grid.cellCount }, (_, c) => (shaded[c] ? EMPTY : given[c] ? SQUARE : EMPTY | SQUARE)),
    constraints,
    globals: [blocksEvolve(problem, arrowOf)],
    linear,
    elementName: at,
    notations: {
      "square only": (mask) => (mask === SQUARE ? mask : EMPTY | SQUARE),
      "square and dot": (mask) => mask,
    },
  };
}

/**
 * Whether the board surely breaks the rules of the blocks, from the squares known: each block of
 * them grows at most over the cells that may be squares, and is closed when none is left around.
 * Along each arrow, the blocks on it have to grow by one, which bounds the sizes of those known,
 * and next to a closed block the one before or after has to be its shape with a square added or
 * taken away, somewhere it fits.
 */
function blocksEvolve({ grid, arrows }: EvolminoProblem, arrowOf: number[]): GlobalRule {
  const n = grid.cellCount;
  const blockOf = new Int32Array(n);
  const mark = new Int32Array(n);
  let stamp = 0;
  const stack: number[] = [];
  return {
    kind: "evolution",
    broken(masks) {
      const square = (c: number) => masks[c] === SQUARE;
      const may = (c: number) => (masks[c] & SQUARE) !== 0;
      blockOf.fill(-1);
      const blocks: { cells: number[]; arrow: number; closed: boolean }[] = [];
      for (let s = 0; s < n; s++) {
        if (!square(s) || blockOf[s] >= 0) continue;
        const id = blocks.length;
        const cells = [s];
        blockOf[s] = id;
        let closed = true;
        let arrow = -1;
        for (let k = 0; k < cells.length; k++) {
          const c = cells[k];
          if (arrowOf[c] >= 0) {
            if (arrow >= 0) return true;
            arrow = c;
          }
          for (const m of grid.cellNeighbors[c]) {
            if (square(m)) {
              if (blockOf[m] < 0) {
                blockOf[m] = id;
                cells.push(m);
              }
            } else if (may(m)) closed = false;
          }
        }
        if (arrow < 0 && (closed || !reachesArrow(cells))) return true;
        blocks.push({ cells, arrow, closed });
      }
      const largest = (b: number) => {
        // The cells the block may spread over without taking in another arrow cell.
        const { cells, arrow } = blocks[b];
        stamp++;
        for (const c of cells) mark[c] = stamp;
        stack.push(...cells);
        let size = cells.length;
        while (stack.length > 0) {
          const c = stack.pop()!;
          for (const m of grid.cellNeighbors[c]) {
            if (mark[m] === stamp || !may(m) || (arrowOf[m] >= 0 && m !== arrow)) continue;
            if (square(m) && blockOf[m] >= 0 && blocks[blockOf[m]].arrow >= 0 && blocks[blockOf[m]].arrow !== arrow) continue;
            mark[m] = stamp;
            size++;
            stack.push(m);
          }
        }
        return size;
      };
      for (const cells of arrows) {
        const on = cells.flatMap((c, i) => (square(c) ? [{ i, block: blockOf[c] }] : []));
        if (on.length === 0) continue;
        const low = on.map(({ block }) => blocks[block].cells.length);
        const high = on.map(({ block }) => (blocks[block].closed ? blocks[block].cells.length : largest(block)));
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
        if (on.some((_, k) => low[k] > high[k])) return true;
        const ways = on.map(({ block }, k) => completions(blocks[block], low[k], high[k]));
        if (ways.some((w) => w !== null && w.length === 0)) return true;
        for (let k = 1; k < on.length; k++) {
          if (!tight[k]) continue;
          const before = blocks[on[k - 1].block];
          const after = blocks[on[k].block];
          if (before.closed && !fits(grown(before.cells), after)) return true;
          if (after.closed && !fits(shrunk(after.cells), before)) return true;
          const [first, second] = [ways[k - 1], ways[k]];
          if (first && second && !evolves(first, second)) return true;
        }
      }
      return false;

      /**
       * The ways the block may be completed with its size between the bounds, each a set of cells
       * holding no other arrow cell, with no square left around it; null when there are too many
       * to try, as a player would not either.
       */
      function completions(block: { cells: number[]; arrow: number }, least: number, most: number): number[][] | null {
        if (most > MOST_TRIED_SIZE) return null;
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
            if (!may(m) || (arrowOf[m] >= 0 && m !== block.arrow)) continue;
            const added = [m];
            // A square next to the cell joins the block with all of its own.
            if (square(m)) continue;
            for (const x of grid.cellNeighbors[m]) {
              if (inside.has(x) || !square(x) || added.includes(x)) continue;
              const other = blocks[blockOf[x]];
              if (other.arrow >= 0 && other.arrow !== block.arrow) {
                added.length = 0;
                break;
              }
              for (const y of other.cells) if (!added.includes(y)) added.push(y);
            }
            if (added.length === 0 || cells.length + added.length > most) continue;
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
          const key = shapeKey(cells);
          byShape.set(key, [...(byShape.get(key) ?? []), cells]);
        }
        for (const cells of second) {
          for (const y of cells) {
            const rest = cells.filter((c) => c !== y);
            const candidates = byShape.get(shapeKey(rest));
            if (!candidates) continue;
            const near = new Set(cells.flatMap((c) => [c, ...grid.cellNeighbors[c]]));
            if (candidates.some((other) => other.every((c) => !near.has(c)))) return true;
          }
        }
        return false;
      }

      function reachesArrow(cells: number[]): boolean {
        stamp++;
        for (const c of cells) mark[c] = stamp;
        const todo = [...cells];
        while (todo.length > 0) {
          const c = todo.pop()!;
          for (const m of grid.cellNeighbors[c]) {
            if (mark[m] === stamp || !may(m)) continue;
            if (arrowOf[m] >= 0) return true;
            mark[m] = stamp;
            todo.push(m);
          }
        }
        return false;
      }

      /** Whether some placement of one of the shapes holds the known block and could be a whole block there. */
      function fits(shapes: [number, number][][], block: { cells: number[]; arrow: number }): boolean {
        const anchor = grid.cellPosition(block.arrow);
        for (const shape of shapes) {
          for (const [dr, dc] of shape) {
            const r0 = anchor.r - dr;
            const c0 = anchor.c - dc;
            const placed: number[] = [];
            let ok = true;
            for (const [r, c] of shape) {
              const cell = grid.cell(r0 + r, c0 + c);
              if (cell < 0 || !may(cell) || (arrowOf[cell] >= 0 && cell !== block.arrow)) {
                ok = false;
                break;
              }
              placed.push(cell);
            }
            if (!ok) continue;
            const inside = new Set(placed);
            if (!block.cells.every((c) => inside.has(c))) continue;
            if (placed.some((c) => grid.cellNeighbors[c].some((m) => !inside.has(m) && square(m)))) continue;
            return true;
          }
        }
        return false;
      }
    },
  };

  /** The shape of the cells wherever they lie, as a key. */
  function shapeKey(cells: number[]): string {
    if (cells.length === 0) return "";
    const shape = shapeOf(cells);
    const top = Math.min(...shape.map(([r]) => r));
    const left = Math.min(...shape.map(([, c]) => c));
    return shape
      .map(([r, c]) => (r - top) * 64 + (c - left))
      .sort((a, b) => a - b)
      .join(",");
  }

  function shapeOf(cells: number[]): [number, number][] {
    return cells.map((c) => {
      const { r, c: col } = grid.cellPosition(c);
      return [r, col];
    });
  }

  /** The shapes of the block with a square added. */
  function grown(cells: number[]): [number, number][][] {
    const shape = shapeOf(cells);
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
  function shrunk(cells: number[]): [number, number][][] {
    const shape = shapeOf(cells);
    if (shape.length < 2) return [];
    return shape.flatMap((_, i) => {
      const rest = shape.filter((_, k) => k !== i);
      return connected(rest) ? [rest] : [];
    });
  }

  function connected(shape: [number, number][]): boolean {
    const key = (r: number, c: number) => `${r},${c}`;
    const inside = new Set(shape.map(([r, c]) => key(r, c)));
    const seen = new Set([key(...shape[0])]);
    const todo = [shape[0]];
    while (todo.length > 0) {
      const [r, c] = todo.pop()!;
      for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
        const k = key(r + dr, c + dc);
        if (!inside.has(k) || seen.has(k)) continue;
        seen.add(k);
        todo.push([r + dr, c + dc]);
      }
    }
    return seen.size === shape.length;
  }
}
