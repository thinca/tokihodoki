/**
 * Reasoning about シンカミノ in shapes, as a player does: what is known of each block on an arrow
 * is the cells it surely holds (its core) and those it may spread over (its hull), and between two
 * blocks one after the other on an arrow, where the first lies within the second (its copy, moved
 * by an offset). Each rule below is a kind of step a player takes:
 *
 * - "pair": for two blocks one after the other, each placement of the copy that the cores and
 *   hulls allow is tried, with the first block grown from its core and the copy over the cells
 *   both hulls allow; the cells every way holds are squares and the cells no way reaches are not.
 * - "arrow": which cells of an arrow carry blocks: not two side by side, at least two, and each
 *   two one after the other able to be such a pair, in sizes that grow by one along the arrow.
 * - "unreachable": a cell no block may spread over is empty; squares only one block may reach
 *   are of that block.
 *
 * Steps of these rules alone are level 0. Level 1 assumes one cell and follows level 0 to a
 * contradiction, as a player would when the rules alone do not tell more.
 *
 *   node scripts/discovery/evolmino-shapes.ts [--level=1] [--bounds] url... | @file...
 */
import { readFileSync } from "node:fs";
import { Grid } from "../../src/core/grid.ts";
import { parsePzprUrl } from "../../src/core/pzpr-url.ts";
import { initialMasks } from "./engine.ts";
import { decodeEvolmino, evolminoModel, type EvolminoProblem } from "./evolmino.ts";

const EMPTY = 1;
const SQUARE = 2;
const OPEN = 3;
/** The most ways of a pair tried, and the largest first block, before the pair is left unknown. */
const MOST_WAYS = 4000;
const MOST_SIZE = 12;

export interface ShapeStep {
  rule: "pair" | "arrow" | "unreachable" | "trial";
  /** The cells decided, each as a square (true) or empty. */
  decided: { cell: number; square: boolean }[];
  /** The arrow cells of the blocks it looks at. */
  anchors: number[];
}

export interface ShapeTrace {
  steps: ShapeStep[];
  masks: Uint8Array;
  solved: boolean;
  broken: boolean;
}

interface Ways {
  /** Whether every way was tried. */
  exact: boolean;
  /** Sizes of the first block in the ways found. */
  sizes: Set<number>;
  /** Cells every way holds, and cells some way holds, of the first and of the second block. */
  core: [Set<number>, Set<number>];
  reach: [Set<number>, Set<number>];
  /** With bounds, per placement of the copy: the sizes the first block may take, and what it tells of the cells. */
  options?: Placement[];
}

interface Placement {
  least: number;
  most: number;
  core: [Set<number>, Set<number>];
  reach: [Set<number>, Set<number>];
}

export function shapeTrace(problem: EvolminoProblem, initial: Uint8Array, level: number, bounds = false): ShapeTrace {
  const solver = new ShapeReasoner(problem, bounds);
  return solver.run(initial, level);
}

class ShapeReasoner {
  readonly grid: Grid;
  readonly arrows: number[][];
  readonly arrowOf: number[];
  readonly position: number[];
  masks = new Uint8Array(0);
  /** Per round: the known squares in pieces, and per piece its arrow cells. */
  pieceOf = new Int32Array(0);
  pieces: { cells: number[]; arrows: number[] }[] = [];
  waysCache = new Map<string, Ways | null>();

  readonly bounds: boolean;

  constructor(problem: EvolminoProblem, bounds: boolean) {
    this.bounds = bounds;
    this.grid = problem.grid;
    this.arrows = problem.arrows;
    this.arrowOf = new Array(this.grid.cellCount).fill(-1);
    this.position = new Array(this.grid.cellCount).fill(-1);
    this.arrows.forEach((cells, a) =>
      cells.forEach((c, i) => {
        this.arrowOf[c] = a;
        this.position[c] = i;
      }),
    );
  }

  run(initial: Uint8Array, level: number): ShapeTrace {
    this.masks = initial.slice();
    const steps: ShapeStep[] = [];
    for (;;) {
      const found = this.levelZero(steps);
      if (found === "broken") return { steps, masks: this.masks, solved: false, broken: true };
      if (this.masks.every((m) => m !== OPEN)) {
        const ok = this.complete();
        return { steps, masks: this.masks, solved: ok, broken: !ok };
      }
      if (level < 1) break;
      const trial = this.trial();
      if (!trial) break;
      steps.push(trial);
      this.apply(trial);
    }
    return { steps, masks: this.masks, solved: false, broken: false };
  }

  /** Takes level-0 steps until none is left; "broken" on a contradiction. */
  levelZero(steps: ShapeStep[]): "broken" | void {
    for (;;) {
      const step = this.nextStep();
      if (step === "broken") return "broken";
      if (!step) return;
      steps.push(step);
      this.apply(step);
    }
  }

  apply(step: ShapeStep) {
    for (const { cell, square } of step.decided) this.masks[cell] = square ? SQUARE : EMPTY;
    this.waysCache.clear();
  }

  /** One assumed cell that level 0 breaks, as a step deciding the other value. */
  trial(): ShapeStep | null {
    const saved = this.masks.slice();
    for (let c = 0; c < saved.length; c++) {
      if (saved[c] !== OPEN) continue;
      for (const square of [true, false]) {
        this.masks = saved.slice();
        this.masks[c] = square ? SQUARE : EMPTY;
        this.waysCache.clear();
        const broken = this.levelZero([]) === "broken";
        if (broken) {
          this.masks = saved;
          this.waysCache.clear();
          return { rule: "trial", decided: [{ cell: c, square: !square }], anchors: [] };
        }
      }
    }
    this.masks = saved;
    this.waysCache.clear();
    return null;
  }

  nextStep(): ShapeStep | null | "broken" {
    this.findPieces();
    for (const rule of [() => this.unreachable(), () => this.arrowStep(), () => this.pairStep()]) {
      const step = rule();
      if (step) return step;
    }
    return null;
  }

  square = (c: number) => this.masks[c] === SQUARE;
  may = (c: number) => (this.masks[c] & SQUARE) !== 0;

  findPieces() {
    const { grid } = this;
    this.pieceOf = new Int32Array(grid.cellCount).fill(-1);
    this.pieces = [];
    for (let s = 0; s < grid.cellCount; s++) {
      if (!this.square(s) || this.pieceOf[s] >= 0) continue;
      const cells = [s];
      this.pieceOf[s] = this.pieces.length;
      for (let k = 0; k < cells.length; k++) {
        for (const m of grid.cellNeighbors[cells[k]]) {
          if (this.square(m) && this.pieceOf[m] < 0) {
            this.pieceOf[m] = this.pieces.length;
            cells.push(m);
          }
        }
      }
      this.pieces.push({ cells, arrows: cells.filter((c) => this.arrowOf[c] >= 0) });
    }
  }

  /** The cells the block on the arrow cell surely holds, were it a square: the squares touching it. */
  core(anchor: number): Set<number> | null {
    if (!this.may(anchor)) return null;
    const cells = new Set([anchor]);
    for (const m of [anchor, ...this.grid.cellNeighbors[anchor]]) {
      if (!this.square(m)) continue;
      const piece = this.pieces[this.pieceOf[m]];
      if (piece.arrows.some((a) => a !== anchor)) return null;
      for (const c of piece.cells) cells.add(c);
    }
    return cells;
  }

  /** The cells the block on the arrow cell may spread over, not taking in another arrow cell or another block. */
  hull(anchor: number, core: Set<number>): Set<number> {
    const { grid } = this;
    const blocked = (c: number) => {
      if (!this.may(c) || (this.arrowOf[c] >= 0 && c !== anchor)) return true;
      for (const m of [c, ...grid.cellNeighbors[c]]) {
        if (!this.square(m)) continue;
        if (this.pieces[this.pieceOf[m]].arrows.some((a) => a !== anchor)) return true;
      }
      return false;
    };
    const cells = new Set(core);
    const todo = [...core];
    while (todo.length > 0) {
      const c = todo.pop()!;
      for (const m of grid.cellNeighbors[c]) {
        if (cells.has(m) || blocked(m)) continue;
        cells.add(m);
        todo.push(m);
      }
    }
    return cells;
  }

  move(cell: number, [dr, dc]: [number, number]): number {
    const { r, c } = this.grid.cellPosition(cell);
    return this.grid.cell(r + dr, c + dc);
  }

  /**
   * The ways two blocks one after the other may lie: the first some connected cells within its
   * hull holding its core, the second the first moved by an offset with a square added, holding
   * its own core; apart from each other, and with no square left around either.
   */
  ways(first: number, second: number): Ways | null {
    const key = `${first},${second}`;
    if (this.waysCache.has(key)) return this.waysCache.get(key)!;
    let result = this.findWays(first, second);
    // Bounds tell less than the ways tried in full, but they tell it whatever the hulls are.
    if (this.bounds && result && !result.exact) result = this.findBounds(first, second);
    this.waysCache.set(key, result);
    return result;
  }

  /**
   * The ways of two blocks one after the other told by bounds rather than tried one by one: for
   * each placement of the copy and each square of the second block's core left to be the one
   * added, the first block holds its own core and the rest of the second's moved back, with the
   * squares next to either that would join them; it lies within both hulls, apart from the
   * second, and joins its cells together, which takes at least as many more cells as the farthest
   * piece of them is from the nearest other.
   */
  findBounds(first: number, second: number): Ways | null {
    const { grid } = this;
    const coreA = this.core(first);
    const coreB = this.core(second);
    if (!coreA || !coreB) return null;
    const hullA = this.hull(first, coreA);
    const hullB = this.hull(second, coreB);
    const options: Placement[] = [];
    const from = grid.cellPosition(first);
    for (const target of hullB) {
      const to = grid.cellPosition(target);
      const offset: [number, number] = [to.r - from.r, to.c - from.c];
      const back = (y: number) => this.move(y, [-offset[0], -offset[1]]);
      const region = new Set<number>();
      for (const x of hullA) {
        const y = this.move(x, offset);
        if (y >= 0 && hullB.has(y)) region.add(x);
      }
      if (![...coreA].every((x) => region.has(x))) continue;
      for (const extra of [-1, ...coreB]) {
        const seed = new Set(coreA);
        const take = (x: number) => {
          if (x < 0 || !region.has(x)) return false;
          seed.add(x);
          return true;
        };
        let ok = [...coreB].every((y) => y === extra || take(back(y)));
        for (let changed = true; ok && changed; ) {
          changed = false;
          for (const x of [...seed]) {
            for (const m of grid.cellNeighbors[x]) {
              if (seed.has(m) || !this.square(m)) continue;
              if (!take(m)) ok = false;
              changed = true;
            }
            const y = this.move(x, offset);
            // Unless the square added is known, a square next to the copy may be that one.
            if (extra < 0) continue;
            for (const m of grid.cellNeighbors[y]) {
              if (m === extra || !this.square(m) || seed.has(back(m))) continue;
              if (!take(back(m))) ok = false;
              changed = true;
            }
          }
        }
        if (!ok) continue;
        const coreOfB = new Set([...seed].map((x) => this.move(x, offset)));
        for (const y of coreB) coreOfB.add(y);
        if ([...seed].some((x) => coreOfB.has(x) || grid.cellNeighbors[x].some((m) => coreOfB.has(m)))) continue;
        const spread = this.spread(seed, region);
        if (!spread) continue;
        const reachB = new Set<number>();
        for (const x of spread.cells) {
          const y = this.move(x, offset);
          reachB.add(y);
          for (const m of grid.cellNeighbors[y]) if (hullB.has(m)) reachB.add(m);
        }
        options.push({ least: spread.least, most: spread.cells.size, core: [seed, coreOfB], reach: [spread.cells, reachB] });
      }
    }
    return options.length > 0 ? this.summary(options) : null;
  }

  /**
   * The cells within the region the seed may grow over in one piece, and the fewest it grows to:
   * each piece of it reaches the nearest other through cells between; null when they cannot meet.
   */
  spread(seed: Set<number>, region: Set<number>): { cells: Set<number>; least: number } | null {
    const { grid } = this;
    const pieceOf = new Map<number, number>();
    let pieces = 0;
    for (const s of seed) {
      if (pieceOf.has(s)) continue;
      const todo = [s];
      pieceOf.set(s, pieces);
      while (todo.length > 0) {
        for (const m of grid.cellNeighbors[todo.pop()!]) {
          if (seed.has(m) && !pieceOf.has(m)) {
            pieceOf.set(m, pieces);
            todo.push(m);
          }
        }
      }
      pieces++;
    }
    let between = 0;
    for (let p = 0; p < pieces; p++) {
      const distance = new Map<number, number>();
      const queue = [...seed].filter((s) => pieceOf.get(s) === p);
      for (const s of queue) distance.set(s, 0);
      let nearest = Infinity;
      for (let k = 0; k < queue.length; k++) {
        const c = queue[k];
        const d = distance.get(c)!;
        if (pieceOf.has(c) && pieceOf.get(c) !== p) {
          nearest = Math.min(nearest, d);
          continue;
        }
        for (const m of grid.cellNeighbors[c]) {
          if (distance.has(m) || !region.has(m)) continue;
          distance.set(m, d + 1);
          queue.push(m);
        }
      }
      if (pieces > 1 && nearest === Infinity) return null;
      if (pieces > 1) between = Math.max(between, nearest - 1);
    }
    const cells = new Set(seed);
    const todo = [...seed];
    while (todo.length > 0) {
      for (const m of grid.cellNeighbors[todo.pop()!]) {
        if (cells.has(m) || !region.has(m)) continue;
        cells.add(m);
        todo.push(m);
      }
    }
    return { cells, least: seed.size + between };
  }

  summary(options: Placement[]): Ways {
    const result: Ways = { exact: true, sizes: new Set(), core: [new Set(options[0].core[0]), new Set(options[0].core[1])], reach: [new Set(), new Set()], options };
    for (const option of options) {
      for (let s = option.least; s <= option.most; s++) result.sizes.add(s);
      for (const k of [0, 1]) {
        for (const c of result.core[k]) if (!option.core[k].has(c)) result.core[k].delete(c);
        for (const c of option.reach[k]) result.reach[k].add(c);
      }
    }
    return result;
  }

  findWays(first: number, second: number): Ways | null {
    const { grid } = this;
    const coreA = this.core(first);
    const coreB = this.core(second);
    if (!coreA || !coreB) return null;
    const hullA = this.hull(first, coreA);
    const hullB = this.hull(second, coreB);
    const result: Ways = { exact: true, sizes: new Set(), core: [new Set(), new Set()], reach: [new Set(), new Set()] };
    let any = false;
    const record = (a: number[], b: number[]) => {
      result.sizes.add(a.length);
      for (const [k, cells] of [a, b].entries()) {
        if (!any) for (const c of cells) result.core[k].add(c);
        else for (const c of result.core[k]) if (!cells.includes(c)) result.core[k].delete(c);
        for (const c of cells) result.reach[k].add(c);
      }
      any = true;
    };
    const anchorPos = grid.cellPosition(first);
    let tried = 0;
    for (const target of hullB) {
      const { r, c } = grid.cellPosition(target);
      const offset: [number, number] = [r - anchorPos.r, c - anchorPos.c];
      const region = new Set<number>();
      for (const x of hullA) {
        const y = this.move(x, offset);
        if (y >= 0 && hullB.has(y)) region.add(x);
      }
      if (![...coreA].every((x) => region.has(x))) continue;
      const back = (y: number) => this.move(y, [-offset[0], -offset[1]]);
      for (const extra of [-1, ...coreB]) {
        const seed = new Set(coreA);
        let ok = true;
        for (const y of coreB) {
          if (y === extra) continue;
          const x = back(y);
          if (x < 0 || !region.has(x)) {
            ok = false;
            break;
          }
          seed.add(x);
        }
        if (!ok) continue;
        const seen = new Set<string>();
        const grow = (cells: number[]): boolean => {
          const id = cells.slice().sort((p, q) => p - q).join(",");
          if (seen.has(id)) return true;
          seen.add(id);
          if (++tried > MOST_WAYS) return false;
          const inside = new Set(cells);
          if (this.connected(cells)) this.closeWays(cells, offset, extra, coreB, hullB, second, record);
          if (cells.length >= MOST_SIZE) {
            // Larger ones are not tried, so the ways found may not be all.
            if (cells.some((x) => grid.cellNeighbors[x].some((m) => region.has(m) && !inside.has(m)))) return false;
            return true;
          }
          for (const x of cells) {
            for (const m of grid.cellNeighbors[x]) {
              if (inside.has(m) || !region.has(m)) continue;
              if (!grow([...cells, m])) return false;
            }
          }
          return true;
        };
        if (!grow([...seed])) {
          result.exact = false;
          return result;
        }
      }
    }
    return any ? result : null;
  }

  /** Records the ways of the second block for the first block `a`, if `a` may be a whole block. */
  closeWays(a: number[], offset: [number, number], extra: number, coreB: Set<number>, hullB: Set<number>, second: number, record: (a: number[], b: number[]) => void) {
    const { grid } = this;
    const inA = new Set(a);
    if (a.some((x) => grid.cellNeighbors[x].some((m) => !inA.has(m) && this.square(m)))) return;
    const moved = a.map((x) => this.move(x, offset));
    const inMoved = new Set(moved);
    const extras = extra >= 0 ? [extra] : [...new Set(moved.flatMap((y) => grid.cellNeighbors[y]))].filter((m) => !inMoved.has(m) && hullB.has(m));
    for (const x of extras) {
      if (inMoved.has(x) || !hullB.has(x) || !moved.some((y) => grid.cellNeighbors[y].includes(x))) continue;
      const b = [...moved, x];
      const inB = new Set(b);
      if (!inB.has(second) || ![...coreB].every((y) => inB.has(y))) continue;
      if (b.some((y) => inA.has(y) || grid.cellNeighbors[y].some((m) => inA.has(m)))) continue;
      if (b.some((y) => grid.cellNeighbors[y].some((m) => !inB.has(m) && this.square(m)))) continue;
      record(a, b);
    }
  }

  connected(cells: number[]): boolean {
    const inside = new Set(cells);
    const seen = new Set([cells[0]]);
    const todo = [cells[0]];
    while (todo.length > 0) {
      for (const m of this.grid.cellNeighbors[todo.pop()!]) {
        if (inside.has(m) && !seen.has(m)) {
          seen.add(m);
          todo.push(m);
        }
      }
    }
    return seen.size === cells.length;
  }

  /** Whether the arrow cells may be the blocks of an arrow, one after the other. */
  arrowStep(): ShapeStep | null | "broken" {
    for (const cells of this.arrows) {
      const open = cells.filter((c) => this.masks[c] === OPEN);
      if (open.length > 14) continue;
      const support = new Map(open.map((c) => [c, 0]));
      let any = false;
      for (let bits = 0; bits < 1 << open.length; bits++) {
        const on = cells.filter((c) => (this.masks[c] === OPEN ? (bits >> open.indexOf(c)) & 1 : this.square(c)));
        if (!this.arrowPossible(on)) continue;
        any = true;
        open.forEach((c, i) => support.set(c, support.get(c)! | (1 << ((bits >> i) & 1))));
      }
      if (!any) return "broken";
      const decided = open.filter((c) => support.get(c) !== 3).map((c) => ({ cell: c, square: support.get(c) === 2 }));
      if (decided.length > 0) return { rule: "arrow", decided, anchors: cells };
    }
    return null;
  }

  arrowPossible(on: number[]): boolean {
    if (on.length < 2) return false;
    for (const c of on) for (const m of this.grid.cellNeighbors[c]) if (this.arrowOf[m] >= 0 && (on.includes(m) || this.square(m)) && m !== c) return false;
    let sizes: Set<number> | null = null;
    for (let k = 0; k + 1 < on.length; k++) {
      const ways = this.ways(on[k], on[k + 1]);
      if (!ways) return false;
      if (!ways.exact) {
        sizes = null;
        continue;
      }
      // The first block of this pair is one larger than that of the pair before.
      const next = new Set([...ways.sizes].filter((s) => sizes === null || sizes.has(s - 1)));
      if (next.size === 0) return false;
      sizes = next;
    }
    return true;
  }

  /** The cells of the blocks of a pair surely one after the other that every way holds or none reaches. */
  pairStep(): ShapeStep | null {
    for (const cells of this.arrows) {
      const on = cells.filter((c) => this.square(c));
      for (let k = 0; k + 1 < on.length; k++) {
        const [a, b] = [on[k], on[k + 1]];
        if (!cells.slice(this.position[a] + 1, this.position[b]).every((c) => this.masks[c] === EMPTY)) continue;
        let ways = this.ways(a, b);
        if (!ways || !ways.exact) continue;
        if (ways.options) {
          const sizes = this.chainSizes(on, k, cells);
          const options = ways.options.filter((o) => sizes === null || [...sizes].some((s) => o.least <= s && s <= o.most));
          if (options.length === 0) return null;
          ways = this.summary(options);
        }
        const decided: ShapeStep["decided"] = [];
        for (const k of [0, 1]) {
          for (const c of ways.core[k]) if (this.masks[c] === OPEN) decided.push({ cell: c, square: true });
          const anchor = k === 0 ? a : b;
          for (const c of this.hull(anchor, this.core(anchor)!)) {
            if (this.masks[c] !== OPEN || ways.reach[k].has(c)) continue;
            // The cell stays open for other blocks only if another block may reach it.
            if (!this.reachedByOther(c, anchor)) decided.push({ cell: c, square: false });
          }
        }
        const unique = [...new Map(decided.map((d) => [d.cell, d])).values()];
        if (unique.length > 0) return { rule: "pair", decided: unique, anchors: [a, b] };
      }
    }
    return null;
  }

  /** The sizes the first block of the k-th pair of squares on the arrow may take, from the pairs next to it when they surely are. */
  chainSizes(on: number[], k: number, cells: number[]): Set<number> | null {
    const next = (a: number, b: number) => cells.slice(this.position[a] + 1, this.position[b]).every((c) => this.masks[c] === EMPTY);
    let sizes = this.ways(on[k], on[k + 1])?.sizes ?? null;
    if (!sizes) return null;
    if (k > 0 && next(on[k - 1], on[k])) {
      const before = this.ways(on[k - 1], on[k]);
      if (before?.exact) sizes = new Set([...sizes].filter((s) => before.sizes.has(s - 1)));
    }
    if (k + 2 < on.length && next(on[k + 1], on[k + 2])) {
      const after = this.ways(on[k + 1], on[k + 2]);
      if (after?.exact) sizes = new Set([...sizes].filter((s) => after.sizes.has(s + 1)));
    }
    return sizes;
  }

  reachedByOther(cell: number, anchor: number): boolean {
    for (const cells of this.arrows) {
      for (const other of cells) {
        if (other === anchor) continue;
        const core = this.core(other);
        if (core && this.hull(other, core).has(cell)) return true;
      }
    }
    return false;
  }

  /** Cells no block may reach are empty; a piece only one block may reach makes that arrow cell a square. */
  unreachable(): ShapeStep | null | "broken" {
    const { grid } = this;
    const reachers = new Map<number, number[]>();
    for (const cells of this.arrows) {
      for (const anchor of cells) {
        const core = this.core(anchor);
        if (!core) continue;
        for (const c of this.hull(anchor, core)) {
          if (!reachers.has(c)) reachers.set(c, []);
          reachers.get(c)!.push(anchor);
        }
      }
    }
    const decided: ShapeStep["decided"] = [];
    for (let c = 0; c < grid.cellCount; c++) {
      if (this.masks[c] === OPEN && !reachers.has(c)) decided.push({ cell: c, square: false });
    }
    if (decided.length > 0) return { rule: "unreachable", decided, anchors: [] };
    for (const piece of this.pieces) {
      if (piece.arrows.length > 1) return "broken";
      if (piece.arrows.length === 1) continue;
      const anchors = reachers.get(piece.cells[0]) ?? [];
      if (anchors.length === 0) return "broken";
      if (anchors.length === 1 && this.masks[anchors[0]] === OPEN) return { rule: "unreachable", decided: [{ cell: anchors[0], square: true }], anchors };
    }
    return null;
  }

  /** Whether the board, all decided, keeps the rules. */
  complete(): boolean {
    this.findPieces();
    if (this.pieces.some((p) => p.arrows.length !== 1)) return false;
    for (const cells of this.arrows) {
      const on = cells.filter((c) => this.square(c));
      if (!this.arrowPossible(on)) return false;
    }
    return true;
  }
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const level = Number(args.find((a) => a.startsWith("--level="))?.slice(8) ?? 1);
  const bounds = args.includes("--bounds");
  const lines = args
    .filter((a) => !a.startsWith("--"))
    .flatMap((a) => (a.startsWith("@") ? readFileSync(a.slice(1), "utf8").split("\n") : [a]))
    .filter((line) => line.trim());
  let solved = 0;
  for (const line of lines) {
    const url = line.split(/\s+/).find((w) => parsePzprUrl(w)?.pid === "evolmino");
    if (!url) continue;
    const parsed = parsePzprUrl(url)!;
    const problem = decodeEvolmino(new Grid(parsed.cols, parsed.rows), parsed.body);
    const model = evolminoModel(problem);
    const start = performance.now();
    const result = shapeTrace(problem, Uint8Array.from(initialMasks(model)), level, bounds);
    let verdict = result.broken ? "BROKEN" : result.solved ? "solved" : `stuck (${result.masks.filter((m) => m === OPEN).length} left)`;
    if (result.solved) {
      const values = Array.from(result.masks, (m) => (m === SQUARE ? 1 : 0));
      const keeps = model.constraints.every((c) => c.holds(c.scope.map((x) => values[x]))) && !model.globals.some((g) => g.broken(result.masks));
      if (keeps) solved++;
      else verdict = "WRONG";
    }
    const byRule = new Map<string, number>();
    for (const step of result.steps) byRule.set(step.rule, (byRule.get(step.rule) ?? 0) + 1);
    const rules = [...byRule].map(([rule, n]) => `${rule} ${n}`).join(", ");
    console.log(`${verdict}  ${result.steps.length} steps [${rules}]  ${Math.round(performance.now() - start)} ms  ${line.replace(url, "").trim().replace(/\s+/g, " ")}`);
  }
  console.log(`\n${solved} of ${lines.length} solved`);
}
