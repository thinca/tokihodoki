import type { BoardState } from "../../core/types.ts";
import { MAY_SQUARE, blocksOf, masksOf, type Block, type EvolminoProblem } from "./model.ts";

/**
 * What is known of the block an arrow cell holds, or would hold were it a square: the cells it
 * surely takes (its core: itself and the squares it touches), the cells it may spread over (its
 * hull) and the sizes it may have.
 */
export interface Candidate {
  /** The arrow cell, or a number past the cells for the candidate supposed to take more squares. */
  id: number;
  cell: number;
  arrow: number;
  position: number;
  /** Whether the square is on the board. */
  placed: boolean;
  core: number[];
  hull: Set<number>;
  /** Per size, whether the block may have that many cells. */
  sizes: Uint8Array;
  /** Whether its core holds squares the board does not join to it yet. */
  supposed: boolean;
  /** A number telling all of the above: candidates of the same number are the same on any board. */
  content: number;
}

/** A way the second of two blocks, one right after the other, lies over the first moved. */
export interface Overlay {
  dr: number;
  dc: number;
  /** The square added to the first block moved, when it is known; -1 otherwise. */
  extra: number;
  /** The cells each block surely holds this way, and those it may hold. */
  firstLeast: Set<number>;
  firstMost: Set<number>;
  secondLeast: Set<number>;
  secondMost: Set<number>;
}

/** Why two candidates cannot be blocks one right after the other. */
export type Mismatch = "touch" | "size" | "shape";

export interface Partner {
  candidate: Candidate;
  /** Whether it comes after the candidate it is told of. */
  after: boolean;
  reason: Mismatch;
}

/**
 * Why a candidate cannot be a block of its arrow, where one of these alone tells it: a block
 * placed on the arrow that it cannot come before or after, by its size or its shape (`next` when
 * no cell between them may hold a block, so that the two are one right after the other); or no
 * other cell of the arrow holding a block right before or after it.
 */
export type Unfit =
  | { kind: "order"; placed: Candidate; after: boolean; reason: "size" | "shape"; between: number; next: boolean }
  | { kind: "alone"; others: Partner[] };

/** The most ways two blocks may lie over each other that are looked into. */
const MOST_OFFSETS = 12;

const KEPT_BOARDS = 32;
const KEPT_PER_ARROW = 24;
const KEPT_SHARED = 20000;
const boards = new WeakMap<EvolminoProblem, Map<string, Analysis>>();
const arrowsKept = new WeakMap<EvolminoProblem, ArrowAnalysis[][]>();

/** What is kept of each two candidates, by the content of the first, then of the second. */
class Pairs<T> {
  private readonly kept = new Map<number, Map<number, T>>();
  private size = 0;

  get(x: Candidate, y: Candidate): T | undefined {
    return this.kept.get(x.content)?.get(y.content);
  }

  set(x: Candidate, y: Candidate, value: T): void {
    if (this.size >= KEPT_SHARED) {
      this.kept.clear();
      this.size = 0;
    }
    let of = this.kept.get(x.content);
    if (!of) this.kept.set(x.content, (of = new Map()));
    of.set(y.content, value);
    this.size++;
  }
}

/**
 * What two candidates tell of each other, kept by what they are rather than by the board: while a
 * player tries things out, most blocks stay as they are from one board to the next.
 */
interface Shared {
  contents: Map<string, number>;
  nextContent: number;
  links: Pairs<Uint8Array | null>;
  conditional: Pairs<Candidate | null>;
}
const sharedOf = new WeakMap<EvolminoProblem, Shared>();

/** The analysis of the board, kept for the boards looked at lately, as several techniques ask for it. */
export function analyze(problem: EvolminoProblem, state: BoardState): Analysis {
  return analyzeMasks(problem, masksOf(problem, state));
}

export function analyzeMasks(problem: EvolminoProblem, masks: Uint8Array): Analysis {
  let known = boards.get(problem);
  if (!known) boards.set(problem, (known = new Map()));
  const key = masks.join("");
  const found = known.get(key);
  if (found) return found;
  if (known.size >= KEPT_BOARDS) known.delete(known.keys().next().value!);
  const analysis = new Analysis(problem, masks);
  known.set(key, analysis);
  return analysis;
}

export function minOf(sizes: Uint8Array): number {
  for (let s = 0; s < sizes.length; s++) if (sizes[s]) return s;
  return Infinity;
}

export function maxOf(sizes: Uint8Array): number {
  for (let s = sizes.length - 1; s >= 0; s--) if (sizes[s]) return s;
  return -Infinity;
}

const any = (sizes: Uint8Array) => sizes.includes(1);

/** The squares of the board in blocks, as the analyses of its arrows read them. */
interface Board {
  problem: EvolminoProblem;
  masks: Uint8Array;
  blocks: Block[];
  blockOf: Int32Array;
}

interface ChainSizes {
  /** Per candidate, the sizes it may have beside the blocks placed on the arrow. */
  own: Uint8Array[];
  /** As the first block so far, or after others; as the last block from there on, or before others. */
  first: Uint8Array[];
  after: Uint8Array[];
  last: Uint8Array[];
  before: Uint8Array[];
  feasible: Uint8Array[];
}

export class Analysis {
  readonly problem: EvolminoProblem;
  readonly masks: Uint8Array;
  readonly blocks: Block[];
  readonly blockOf: Int32Array;
  /** The blocks of squares on no arrow yet. */
  readonly pieces: Block[];
  /** Whether a block holds two arrow cells, which leaves nothing to tell. */
  readonly broken: boolean;
  /** Per arrow, what is known of the blocks on it; none when the board is broken. */
  readonly arrows: ArrowAnalysis[];

  constructor(problem: EvolminoProblem, masks: Uint8Array) {
    this.problem = problem;
    this.masks = masks;
    const { blocks, blockOf } = blocksOf(problem, masks);
    this.blocks = blocks;
    this.blockOf = blockOf;
    this.pieces = blocks.filter((b) => b.anchors.length === 0);
    this.broken = blocks.some((b) => b.anchors.length > 1);
    if (this.broken) {
      this.arrows = [];
      return;
    }
    let kept = arrowsKept.get(problem);
    if (!kept) arrowsKept.set(problem, (kept = problem.arrows.map(() => [])));
    const board: Board = { problem, masks, blocks, blockOf };
    this.arrows = problem.arrows.map((_, arrow) => {
      const known = kept[arrow];
      const at = known.findIndex((a) => a.holdsFor(masks));
      const analysis = at >= 0 ? known.splice(at, 1)[0] : new ArrowAnalysis(board, arrow);
      known.unshift(analysis);
      if (known.length > KEPT_PER_ARROW) known.pop();
      return analysis;
    });
  }

  /** Per arrow, its candidates from the start. */
  get chains(): Candidate[][] {
    return this.arrows.map((a) => a.chain);
  }

  of(candidate: Candidate): ArrowAnalysis {
    return this.arrows[candidate.arrow];
  }

  /** Whether the block of some candidate may take the piece. */
  joins(piece: Block): boolean {
    return this.arrows.some((a) => a.chain.some((x) => a.takes(x, piece.cells)));
  }

  /** The candidates within whose hull the piece lies. */
  reaching(piece: Block): Candidate[] {
    return this.arrows.flatMap((a) => a.chain.filter((x) => x.hull.has(piece.cells[0])));
  }
}

/**
 * What is known of the blocks on one arrow. It reads the board only around the cells its blocks
 * may spread over, so it holds for every board that is the same there.
 */
export class ArrowAnalysis {
  readonly arrow: number;
  /** The candidates of the arrow from its start. */
  readonly chain: Candidate[];
  private readonly board: Board;
  private readonly length: number;
  private readonly readCells: Int32Array;
  private readonly readMasks: Uint8Array;
  private readonly shared: Shared;
  private readonly overlaysOf = new Map<number, Overlay[] | null>();
  private readonly costsOf = new Map<number, Map<number, number>>();
  private readonly taking = new Map<number, boolean>();
  private readonly supposed = new Map<string, Candidate>();
  private readonly owns = new Map<number, Uint8Array>();
  private solved: ChainSizes | null = null;
  private nextId: number;

  constructor(board: Board, arrow: number) {
    this.arrow = arrow;
    this.board = board;
    this.length = board.masks.length + 2;
    this.nextId = board.masks.length;
    const { problem } = board;
    let shared = sharedOf.get(problem);
    if (!shared) sharedOf.set(problem, (shared = { contents: new Map(), nextContent: 0, links: new Pairs(), conditional: new Pairs() }));
    this.shared = shared;
    this.chain = problem.arrows[arrow].flatMap((cell, position) => {
      const core = this.coreOf(cell);
      if (!core) return [];
      const hull = this.hullOf(cell);
      return [{ id: cell, cell, arrow, position, placed: this.square(cell), core, hull, sizes: this.sizesOf(core, hull), supposed: false, content: this.contentOf(cell, hull, "") }];
    });
    this.readCells = this.cellsRead(problem.arrows[arrow]);
    this.readMasks = Uint8Array.from(this.readCells, (c) => board.masks[c]);
  }

  /**
   * The cells whose state the analysis depends on: those its blocks may spread over, the cells
   * within two steps of them, and the blocks reaching there with the cells around them.
   */
  private cellsRead(arrowCells: readonly number[]): Int32Array {
    const { grid } = this.board.problem;
    const read = new Set<number>(arrowCells);
    for (const c of this.chain) for (const h of c.hull) read.add(h);
    for (let ring = 0; ring < 2; ring++) for (const c of [...read]) for (const n of grid.cellNeighbors[c]) read.add(n);
    for (const c of [...read]) {
      const b = this.board.blockOf[c];
      if (b < 0) continue;
      for (const x of this.board.blocks[b].cells) {
        read.add(x);
        for (const n of grid.cellNeighbors[x]) read.add(n);
      }
    }
    return Int32Array.from(read);
  }

  /**
   * The number of a candidate as it is: its arrow cell, the cells of its hull and which of them
   * are squares tell its core and its sizes too; `more` tells what it is supposed to hold besides.
   */
  private contentOf(cell: number, hull: Set<number>, more: string): number {
    const { masks } = this.board;
    let key = `${cell}${more}`;
    for (let c = 0; c < masks.length; c++) if (hull.has(c)) key += masks[c] === MAY_SQUARE ? `#${c}` : `,${c}`;
    const { shared } = this;
    let content = shared.contents.get(key);
    if (content === undefined) {
      if (shared.contents.size >= KEPT_SHARED) shared.contents.clear();
      shared.contents.set(key, (content = shared.nextContent++));
    }
    return content;
  }

  /** Whether the analysis holds for the board of the masks too. */
  holdsFor(masks: Uint8Array): boolean {
    const { readCells, readMasks } = this;
    for (let i = 0; i < readCells.length; i++) if (masks[readCells[i]] !== readMasks[i]) return false;
    return true;
  }

  private square(c: number): boolean {
    return this.board.masks[c] === MAY_SQUARE;
  }

  private may(c: number): boolean {
    return (this.board.masks[c] & MAY_SQUARE) !== 0;
  }

  private undecided(c: number): boolean {
    return this.may(c) && !this.square(c);
  }

  /** The cells the block of the arrow cell surely holds, or null when it may not be a square. */
  private coreOf(cell: number): number[] | null {
    const { blocks, blockOf, problem } = this.board;
    if (!this.may(cell)) return null;
    if (this.square(cell)) return blocks[blockOf[cell]].cells;
    const core = [cell];
    const joined: number[] = [];
    for (const n of problem.grid.cellNeighbors[cell]) {
      const b = blockOf[n];
      if (b < 0 || joined.includes(b)) continue;
      if (blocks[b].anchors.length > 0) return null;
      joined.push(b);
      core.push(...blocks[b].cells);
    }
    return core;
  }

  /**
   * The cells the block of an arrow cell may spread over: through cells that may be squares, taking
   * in the squares on no arrow it meets, but not another arrow cell, nor a block on one, nor a cell
   * beside such a block, which would join the two.
   */
  private hullOf(anchor: number): Set<number> {
    const { blocks, blockOf, problem } = this.board;
    const { grid, arrowOf } = problem;
    const hull = new Set([anchor]);
    const todo = [anchor];
    const others = (c: number) => blockOf[c] >= 0 && blocks[blockOf[c]].anchors.some((a) => a !== anchor);
    while (todo.length > 0) {
      for (const m of grid.cellNeighbors[todo.pop()!]) {
        if (hull.has(m) || !this.may(m) || arrowOf[m] >= 0) continue;
        if (this.square(m) ? others(m) : grid.cellNeighbors[m].some(others)) continue;
        hull.add(m);
        todo.push(m);
      }
    }
    return hull;
  }

  /** The squares on no arrow a cell would join to the block taking it, beyond those it holds. */
  private joinedBy(cell: number, inside: Set<number>): number {
    const { blocks, blockOf, problem } = this.board;
    let weight = 0;
    const seen: number[] = [];
    for (const n of problem.grid.cellNeighbors[cell]) {
      const b = blockOf[n];
      if (b < 0 || inside.has(n) || seen.includes(b)) continue;
      seen.push(b);
      weight += blocks[b].cells.length;
    }
    return weight;
  }

  /**
   * The sizes a block may have: its core grown cell by cell over the cells that join no other
   * squares, or, past the first cell that does, anything up to its hull.
   */
  private sizesOf(core: readonly number[], hull: Set<number>): Uint8Array {
    const { grid } = this.board.problem;
    const sizes = new Uint8Array(this.length);
    const inside = new Set(core);
    const distance = new Map<number, number>(core.map((c) => [c, 0]));
    const queue = [...core];
    let light = 0;
    let jump = Infinity;
    for (let k = 0; k < queue.length; k++) {
      const d = distance.get(queue[k])!;
      for (const m of grid.cellNeighbors[queue[k]]) {
        if (distance.has(m) || !hull.has(m) || this.square(m)) continue;
        const weight = this.joinedBy(m, inside);
        if (weight > 0) {
          jump = Math.min(jump, d + 1 + weight);
          continue;
        }
        distance.set(m, d + 1);
        queue.push(m);
        light++;
      }
    }
    for (let s = core.length; s <= core.length + light; s++) sizes[s] = 1;
    for (let s = core.length + jump; s <= hull.size; s++) sizes[s] = 1;
    return sizes;
  }

  /** The first candidate as it is when the second is a square too, or null when they cannot both be. */
  given(x: Candidate, y: Candidate): Candidate | null {
    if (y.placed && !y.supposed) return x;
    const { conditional } = this.shared;
    const known = conditional.get(x, y);
    if (known !== undefined) return known;
    const { grid } = this.board.problem;
    const blocked = new Set(y.core);
    for (const c of y.core) for (const n of grid.cellNeighbors[c]) blocked.add(n);
    let result: Candidate | null = x;
    if (x.core.some((c) => blocked.has(c))) result = null;
    else if ([...blocked].some((c) => x.hull.has(c))) {
      // What is left of the hull, in one piece with the arrow cell.
      const hull = new Set([x.cell]);
      const todo = [x.cell];
      while (todo.length > 0) {
        for (const m of grid.cellNeighbors[todo.pop()!]) {
          if (hull.has(m) || !x.hull.has(m) || blocked.has(m)) continue;
          hull.add(m);
          todo.push(m);
        }
      }
      if (x.core.every((c) => hull.has(c))) {
        const sizes = this.sizesOf(x.core, hull);
        for (let s = 0; s < sizes.length; s++) if (!x.sizes[s]) sizes[s] = 0;
        result = { ...x, hull, sizes };
      } else result = null;
    }
    conditional.set(x, y, result);
    return result;
  }

  private moved(cell: number, dr: number, dc: number): number {
    const { cols, rows } = this.board.problem.grid;
    const c = (cell % cols) + dc;
    const r = Math.floor(cell / cols) + dr;
    return c < 0 || c >= cols || r < 0 || r >= rows ? -1 : r * cols + c;
  }

  /** The move taking the first cell to the second, as rows and columns. */
  private move(from: number, to: number): [number, number] {
    const { cols } = this.board.problem.grid;
    return [Math.floor(to / cols) - Math.floor(from / cols), (to % cols) - (from % cols)];
  }

  /** Whether the cells, moved together, may all lie within the hull, but for `spare` of them. */
  fits(cells: readonly number[], hull: Set<number>, spare = 0): boolean {
    if (cells.length <= spare) return true;
    // One of the first cells is not spared, and lands on a cell of the hull.
    for (const reference of cells.slice(0, spare + 1)) {
      for (const target of hull) {
        const [dr, dc] = this.move(reference, target);
        let off = 0;
        for (const c of cells) if (!hull.has(this.moved(c, dr, dc)) && ++off > spare) break;
        if (off <= spare) return true;
      }
    }
    return false;
  }

  /**
   * The moves that lay the first block's core within the second's hull, for the block right
   * after: at most one cell of the second's core lies off the first's hull, as the square added,
   * beside a cell the first may hold.
   */
  private offsets(first: Candidate, second: Candidate): [number, number][] {
    const { grid } = this.board.problem;
    const found: [number, number][] = [];
    for (const target of second.hull) {
      const [dr, dc] = this.move(first.cell, target);
      if (!first.core.every((c) => second.hull.has(this.moved(c, dr, dc)))) continue;
      const off = second.core.filter((b) => !first.hull.has(this.moved(b, -dr, -dc)));
      if (off.length > 1) continue;
      if (off.length === 1 && !grid.cellNeighbors[off[0]].some((n) => second.hull.has(n) && first.hull.has(this.moved(n, -dr, -dc)))) continue;
      found.push([dr, dc]);
    }
    return found;
  }

  /**
   * The sizes the first candidate may have with the second as the block right after it on the
   * arrow, or null when they cannot be such blocks.
   */
  private link(x: Candidate, y: Candidate): Uint8Array | null {
    const { links } = this.shared;
    const known = links.get(x, y);
    if (known !== undefined) return known;
    let result: Uint8Array | null = null;
    const xs = this.given(x, y);
    const ys = this.given(y, x);
    if (xs && ys) {
      const sizes = new Uint8Array(this.length);
      for (let s = 0; s + 1 < sizes.length; s++) if (xs.sizes[s] && ys.sizes[s + 1]) sizes[s] = 1;
      if (any(sizes)) {
        const ways = this.findOverlays(xs, ys);
        if (ways) {
          for (let s = 0; s < sizes.length; s++) {
            if (sizes[s] && !ways.some((w) => w.firstLeast.size <= s && s <= w.firstMost.size && w.secondLeast.size <= s + 1 && s + 1 <= w.secondMost.size)) sizes[s] = 0;
          }
        }
        if (any(sizes)) result = sizes;
      }
    }
    links.set(x, y, result);
    return result;
  }

  private index(x: Candidate): number {
    return this.chain.findIndex((c) => c.cell === x.cell);
  }

  /** How many blocks are placed on the arrow strictly between the two places of the chain. */
  private placedBetween(i: number, j: number): number {
    let count = 0;
    for (let k = Math.min(i, j) + 1; k < Math.max(i, j); k++) if (this.chain[k].placed) count++;
    return count;
  }

  /**
   * The sizes a candidate may have beside the squares placed on its arrow: each block before it is
   * smaller by at least the blocks between them and one, and lies, moved, within each block after.
   */
  private own(x: Candidate): Uint8Array {
    const known = this.owns.get(x.id);
    if (known) return known;
    const sizes = x.sizes.slice();
    const index = this.index(x);
    this.chain.forEach((p, i) => {
      if (!p.placed || i === index) return;
      const xs = this.given(x, p);
      const ps = this.given(p, x);
      const between = this.placedBetween(i, index);
      let [least, most] = [0, Infinity];
      if (!xs || !ps) most = -1;
      else if (i > index) most = this.fits(xs.core, ps.hull) ? maxOf(ps.sizes) - 1 - between : -1;
      else least = this.fits(ps.core, xs.hull) ? minOf(ps.sizes) + 1 + between : Infinity;
      for (let s = 0; s < sizes.length; s++) if (s < least || s > most) sizes[s] = 0;
    });
    this.owns.set(x.id, sizes);
    return sizes;
  }

  /**
   * Per candidate of the chain, the sizes it may have as one of the blocks of the arrow: at least
   * two of them, each one cell larger than the one before, with every placed square among them.
   */
  private solve(): ChainSizes {
    const { chain, length } = this;
    const n = chain.length;
    const empty = () => new Uint8Array(length);
    const own = chain.map((c) => this.own(c));
    const placedBefore = chain.map((_, i) => chain.slice(0, i).some((c) => c.placed));
    const placedAfter = chain.map((_, i) => chain.slice(i + 1).some((c) => c.placed));
    const first = chain.map((_, i) => (placedBefore[i] ? empty() : own[i].slice()));
    const after = chain.map(empty);
    const last = chain.map((_, i) => (placedAfter[i] ? empty() : own[i].slice()));
    const before = chain.map(empty);
    const linked = (i: number, j: number) => (any(own[i]) && any(own[j]) && this.placedBetween(i, j) === 0 ? this.link(chain[i], chain[j]) : null);
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < j; i++) {
        const sizes = linked(i, j);
        if (!sizes) continue;
        for (let s = 0; s + 1 < length; s++) if (sizes[s] && (first[i][s] || after[i][s]) && own[j][s + 1]) after[j][s + 1] = 1;
      }
    }
    for (let i = n - 1; i >= 0; i--) {
      for (let j = i + 1; j < n; j++) {
        const sizes = linked(i, j);
        if (!sizes) continue;
        for (let s = 0; s + 1 < length; s++) if (sizes[s] && own[i][s] && (last[j][s + 1] || before[j][s + 1])) before[i][s] = 1;
      }
    }
    const feasible = chain.map((_, i) => {
      const sizes = empty();
      for (let s = 0; s < length; s++) if ((after[i][s] && (last[i][s] || before[i][s])) || (first[i][s] && before[i][s])) sizes[s] = 1;
      return sizes;
    });
    return { own, first, after, last, before, feasible };
  }

  private get sizes(): ChainSizes {
    return (this.solved ??= this.solve());
  }

  /** The sizes the candidate may have as one of the blocks of its arrow. */
  private feasible(candidate: Candidate): Uint8Array {
    return this.sizes.feasible[this.index(candidate)];
  }

  /** Whether the arrow may hold its blocks at all, as far as the sizes and shapes of two blocks tell. */
  get possible(): boolean {
    const { feasible } = this.sizes;
    return feasible.some(any) && this.chain.every((c, i) => !c.placed || any(feasible[i]));
  }

  /**
   * Per cell of the hull, the fewest cells the block has once it holds the cell: taking a cell
   * costs one, and squares on no arrow all their cells.
   */
  costs(candidate: Candidate): Map<number, number> {
    const known = this.costsOf.get(candidate.id);
    if (known) return known;
    const { blocks, blockOf, problem } = this.board;
    const cost = new Map<number, number>(candidate.core.map((c) => [c, candidate.core.length]));
    const queue = [...candidate.core];
    for (let k = 0; k < queue.length; k++) {
      const c = queue[k];
      const here = cost.get(c)!;
      for (const m of problem.grid.cellNeighbors[c]) {
        if (!candidate.hull.has(m)) continue;
        const sameBlock = this.square(m) && this.square(c) && blockOf[m] === blockOf[c];
        const step = sameBlock ? 0 : this.square(m) ? blocks[blockOf[m]].cells.length : 1;
        if (here + step >= (cost.get(m) ?? Infinity)) continue;
        cost.set(m, here + step);
        queue.push(m);
      }
    }
    this.costsOf.set(candidate.id, cost);
    return cost;
  }

  /** How many cells the block has once it takes the cell beside it, with the squares the cell joins to it. */
  grown(candidate: Candidate, cell: number): number {
    return candidate.core.length + 1 + this.joinedBy(cell, new Set(candidate.core));
  }

  /** The undecided cells a block cannot do without to hold the target cells, or to have `least` cells, within `room`. */
  needed(candidate: Candidate, room: Set<number>, least: number, targets: readonly number[] = []): number[] {
    const reached = new Reached(this.board.problem.grid.cellNeighbors, room, candidate.core[0]);
    return [...room].filter((c) => this.undecided(c) && reached.has(c) && (reached.sizeWithout(c) < least || targets.some((t) => reached.cutsOff(c, t))));
  }

  /** The candidate supposed to take the cells too, which lie within its hull. */
  private supposing(x: Candidate, cells: readonly number[]): Candidate {
    const key = `${x.id}:${cells.join(",")}`;
    const known = this.supposed.get(key);
    if (known) return known;
    const costs = this.costs(x);
    const core = [...new Set([...x.core, ...cells])];
    const least = Math.max(core.length, ...cells.map((c) => costs.get(c) ?? Infinity));
    const sizes = x.sizes.slice();
    for (let s = 0; s < sizes.length && s < least; s++) sizes[s] = 0;
    const supposed: Candidate = { ...x, id: this.nextId++, core, sizes, supposed: true, content: this.contentOf(x.cell, x.hull, `+${cells.join("+")}`) };
    this.supposed.set(key, supposed);
    return supposed;
  }

  /**
   * Whether the candidate may be one of the blocks of its arrow when its block takes the squares
   * of the piece too.
   */
  private fitsSupposed(x: Candidate, supposed: Candidate): boolean {
    const { chain, length } = this;
    const { first, after, last, before } = this.sizes;
    const index = this.index(x);
    const own = this.own(supposed);
    if (!any(own)) return false;
    const [isFirst, isLast] = [any(first[index]), any(last[index])];
    // The sizes it may have right after some block before it, and those with some block right after it.
    const follows = new Uint8Array(length);
    const leads = new Uint8Array(length);
    for (let i = 0; i < chain.length; i++) {
      if (i === index || this.placedBetween(i, index) > 0) continue;
      const c = chain[i];
      if (i < index) {
        let wanted = false;
        for (let s = 0; s + 1 < length && !wanted; s++) wanted = (first[i][s] || after[i][s]) === 1 && own[s + 1] === 1;
        const link = wanted ? this.link(c, supposed) : null;
        if (!link) continue;
        for (let s = 0; s + 1 < length; s++) {
          if (!link[s] || !(first[i][s] || after[i][s]) || !own[s + 1]) continue;
          if (isLast || leads[s + 1]) return true;
          follows[s + 1] = 1;
        }
      } else {
        let wanted = false;
        for (let s = 0; s + 1 < length && !wanted; s++) wanted = own[s] === 1 && (last[i][s + 1] || before[i][s + 1]) === 1;
        const link = wanted ? this.link(supposed, c) : null;
        if (!link) continue;
        for (let s = 0; s + 1 < length; s++) {
          if (!link[s] || !own[s] || !(last[i][s + 1] || before[i][s + 1])) continue;
          if (isFirst || follows[s]) return true;
          leads[s] = 1;
        }
      }
    }
    return false;
  }

  /**
   * Whether the candidate's block may take the cells, as the squares of a piece and the cells
   * joining others to it: they lie within its hull, and with them its arrow can still hold its
   * blocks.
   */
  takes(x: Candidate, cells: readonly number[]): boolean {
    if (!any(this.feasible(x)) || !cells.every((c) => x.hull.has(c))) return false;
    if (cells.every((c) => x.core.includes(c))) return true;
    const supposed = this.supposing(x, cells);
    const known = this.taking.get(supposed.id);
    if (known !== undefined) return known;
    const result = any(supposed.sizes) && this.fitsSupposed(x, supposed);
    this.taking.set(supposed.id, result);
    return result;
  }

  /**
   * Whether the first candidate, taking the cells too, may still be a block when the second,
   * an arrow cell of any arrow, is a square: the two lie apart, and on one arrow the earlier is
   * the smaller and lies, moved, within the later; with no cell between them to hold a block,
   * they are blocks one right after the other.
   */
  allows(x: Candidate, cells: readonly number[], square: Candidate): boolean {
    const taking = cells.every((c) => x.core.includes(c)) ? x : this.supposing(x, cells);
    const xs = this.given(taking, square);
    const ys = this.given(square, taking);
    if (!xs || !ys) return false;
    if (square.arrow !== x.arrow) return true;
    const [i, j] = [this.index(x), this.index(square)];
    const between = this.placedBetween(i, j);
    const [first, second] = i < j ? [xs, ys] : [ys, xs];
    if (minOf(first.sizes) + 1 + between > maxOf(second.sizes) || !this.fits(first.core, second.hull)) return false;
    return Math.abs(i - j) > 1 || this.link(i < j ? taking : square, i < j ? square : taking) !== null;
  }

  /**
   * Why the two candidates, the first before the second, cannot be blocks one right after the
   * other; "ok" when they can, null when no one reason tells.
   */
  mismatch(x: Candidate, y: Candidate): Mismatch | "ok" | null {
    const xs = this.given(x, y);
    const ys = this.given(y, x);
    if (!xs || !ys) return "touch";
    let sized = false;
    for (let s = 0; s + 1 < this.length && !sized; s++) sized = xs.sizes[s] === 1 && ys.sizes[s + 1] === 1;
    if (!sized) return "size";
    const link = this.link(x, y);
    if (!link) return "shape";
    const [ownX, ownY] = [this.own(x), this.own(y)];
    for (let s = 0; s + 1 < this.length; s++) if (link[s] && ownX[s] && ownY[s + 1]) return "ok";
    return null;
  }

  /** Why the candidate cannot be a block of its arrow, when one reason tells it; null otherwise, or when it can. */
  unfit(x: Candidate): Unfit | null {
    return any(this.feasible(x)) ? null : this.why(x);
  }

  /**
   * Why the candidate cannot take the squares of the piece, when one reason tells it; null
   * otherwise, or when it can.
   */
  unfitWith(x: Candidate, cells: readonly number[]): Unfit | null {
    if (!cells.every((c) => x.hull.has(c)) || !any(this.feasible(x)) || this.takes(x, cells)) return null;
    const supposed = this.supposing(x, cells);
    return any(supposed.sizes) ? this.why(supposed) : null;
  }

  private why(x: Candidate): Unfit | null {
    const { chain } = this;
    const index = this.index(x);
    if (!any(this.own(x))) {
      let found: Unfit | null = null;
      chain.forEach((p, i) => {
        if (!p.placed || i === index || (found?.kind === "order" && found.reason === "size")) return;
        const xs = this.given(x, p);
        const ps = this.given(p, x);
        if (!xs || !ps) return;
        const between = this.placedBetween(i, index);
        const after = i > index;
        const sized = after ? minOf(xs.sizes) <= maxOf(ps.sizes) - 1 - between : maxOf(xs.sizes) >= minOf(ps.sizes) + 1 + between;
        if (!sized) found = { kind: "order", placed: p, after, reason: "size", between, next: false };
        else if (!found && !(after ? this.fits(xs.core, ps.hull) : this.fits(ps.core, xs.hull))) found = { kind: "order", placed: p, after, reason: "shape", between, next: false };
      });
      return found;
    }
    for (const i of [index - 1, index + 1]) {
      const p = chain[i];
      if (!p?.placed) continue;
      const reason = i > index ? this.mismatch(x, p) : this.mismatch(p, x);
      if (reason === "size" || reason === "shape") return { kind: "order", placed: p, after: i > index, reason, between: 0, next: true };
    }
    const others: Partner[] = [];
    for (let i = 0; i < chain.length; i++) {
      const y = chain[i];
      if (i === index || this.placedBetween(i, index) > 0) continue;
      if (!any(this.own(y))) return null;
      const reason = i > index ? this.mismatch(x, y) : this.mismatch(y, x);
      if (reason === "ok" || reason === null) return null;
      others.push({ candidate: y, after: i > index, reason });
    }
    return { kind: "alone", others };
  }

  /**
   * The candidates that may be the block right before or right after the candidate, or null when
   * no one reason tells whether some may.
   */
  partners(x: Candidate): Candidate[] | null {
    const index = this.index(x);
    const found: Candidate[] = [];
    for (let i = 0; i < this.chain.length; i++) {
      const y = this.chain[i];
      if (i === index || this.placedBetween(i, index) > 0) continue;
      const reason = i > index ? this.mismatch(x, y) : this.mismatch(y, x);
      if (reason === null) return null;
      if (reason === "ok") found.push(y);
    }
    return found;
  }

  /**
   * The ways the second block lies over the first moved, for two blocks with nothing between them
   * on the arrow; null when they are too many to tell.
   */
  overlays(first: Candidate, second: Candidate): Overlay[] | null {
    const key = first.id * 65536 + second.id;
    const known = this.overlaysOf.get(key);
    if (known !== undefined) return known;
    const result = this.findOverlays(first, second);
    this.overlaysOf.set(key, result);
    return result;
  }

  private findOverlays(first: Candidate, second: Candidate): Overlay[] | null {
    const offsets = this.offsets(first, second);
    if (offsets.length > MOST_OFFSETS) return null;
    const found: Overlay[] = [];
    for (const [dr, dc] of offsets) {
      const images = new Set(first.core.map((c) => this.moved(c, dr, dc)));
      const off = second.core.filter((b) => !first.hull.has(this.moved(b, -dr, -dc)));
      const extras = off.length > 0 ? off : [...second.core.filter((b) => !images.has(b)), -1];
      for (const extra of extras) {
        const way = this.overlay(first, second, dr, dc, extra);
        if (way && !found.some((w) => w.dr === dr && w.dc === dc && w.extra === way.extra)) found.push(way);
      }
    }
    return found;
  }

  /** The way with the first block moved by the offset and the square added known (or -1), or null when it cannot be. */
  private overlay(first: Candidate, second: Candidate, dr: number, dc: number, extra: number): Overlay | null {
    const { grid } = this.board.problem;
    const to = (c: number) => this.moved(c, dr, dc);
    const back = (c: number) => this.moved(c, -dr, -dc);
    const room = new Set<number>();
    for (const a of first.hull) {
      const image = to(a);
      if (image !== extra && second.hull.has(image)) room.add(a);
    }
    const least = new Set(first.core);
    for (const b of second.core) if (b !== extra) least.add(back(b));
    let most = new Set<number>();
    for (let changed = true; changed; ) {
      changed = false;
      // The block and its copy lie apart, so no cell of the block is on or beside a cell of the copy.
      for (const c of least) {
        for (const image of [to(c), ...grid.cellNeighbors[to(c)]]) room.delete(image);
        for (const n of [c, ...grid.cellNeighbors[c]]) room.delete(back(n));
      }
      if (extra >= 0) for (const n of [extra, ...grid.cellNeighbors[extra]]) room.delete(n);
      if (!room.has(first.cell)) return null;
      const reached = new Reached(grid.cellNeighbors, room, first.cell);
      most = reached.cells;
      for (const c of least) {
        if (!most.has(c)) return null;
        // A square beside a cell of the block is of the block, here and under its copy.
        for (const n of grid.cellNeighbors[c]) {
          if (this.square(n) && !least.has(n)) {
            least.add(n);
            changed = true;
          }
        }
        if (extra < 0) continue;
        for (const n of grid.cellNeighbors[to(c)]) {
          if (n !== extra && this.square(n) && !least.has(back(n))) {
            least.add(back(n));
            changed = true;
          }
        }
      }
      if (changed) continue;
      // A cell the block cannot hold its cells together without is of the block.
      for (const cut of reached.cuts) {
        if (least.has(cut)) continue;
        for (const c of least) {
          if (!reached.cutsOff(cut, c)) continue;
          least.add(cut);
          changed = true;
          break;
        }
      }
    }
    const secondLeast = new Set<number>();
    const secondMost = new Set<number>();
    for (const c of least) secondLeast.add(to(c));
    for (const c of most) secondMost.add(to(c));
    if (extra >= 0) {
      if (!second.hull.has(extra) || !grid.cellNeighbors[extra].some((n) => secondMost.has(n))) return null;
      secondLeast.add(extra);
      secondMost.add(extra);
    } else {
      const core = new Set(second.core);
      const added = [...second.hull].filter((v) => !core.has(v) && !secondLeast.has(v) && grid.cellNeighbors[v].some((n) => secondMost.has(n)));
      if (added.length === 0) return null;
      if (added.length === 1) return this.overlay(first, second, dr, dc, added[0]);
      for (const v of added) secondMost.add(v);
    }
    let sized = false;
    for (let s = least.size; s <= most.size && !sized; s++) sized = first.sizes[s] === 1 && second.sizes[s + 1] === 1;
    if (!sized) return null;
    return { dr, dc, extra, firstLeast: least, firstMost: most, secondLeast, secondMost };
  }
}

/**
 * The cells of a region reached from a root, walked so that it tells what taking one cell away
 * cuts off from the root.
 */
class Reached {
  /** Per cell reached, its number in the order of the walk. */
  private readonly order = new Map<number, number>();
  /** Per number in the walk, how many cells the walk reaches from there on, and the cell of the number. */
  private readonly sizes: number[] = [];
  private readonly at: number[] = [];
  /** Per cell that cuts others off, the numbers at which the walks cut off start. */
  private readonly cutFrom = new Map<number, number[]>();

  constructor(neighbors: readonly (readonly number[])[], region: Set<number>, root: number) {
    const { order, sizes, at } = this;
    const low: number[] = [];
    const parent: number[] = [];
    const next: number[] = [];
    const stack = [root];
    order.set(root, 0);
    at.push(root);
    low.push(0);
    parent.push(-1);
    next.push(0);
    sizes.push(1);
    while (stack.length > 0) {
      const cell = stack[stack.length - 1];
      const number = order.get(cell)!;
      const around = neighbors[cell];
      if (next[number] < around.length) {
        const m = around[next[number]++];
        if (!region.has(m)) continue;
        const seen = order.get(m);
        if (seen !== undefined) {
          if (seen !== parent[number]) low[number] = Math.min(low[number], seen);
          continue;
        }
        order.set(m, at.length);
        at.push(m);
        low.push(at.length - 1);
        parent.push(number);
        next.push(0);
        sizes.push(1);
        stack.push(m);
        continue;
      }
      stack.pop();
      const above = parent[number];
      if (above < 0) continue;
      sizes[above] += sizes[number];
      low[above] = Math.min(low[above], low[number]);
      if (low[number] >= above && above > 0) this.cutFrom.set(at[above], [...(this.cutFrom.get(at[above]) ?? []), number]);
    }
  }

  get cells(): Set<number> {
    return new Set(this.at);
  }

  has(cell: number): boolean {
    return this.order.has(cell);
  }

  /** The cells that cut others off from the root. */
  get cuts(): Iterable<number> {
    return this.cutFrom.keys();
  }

  /** How many cells the root still reaches with the cell taken away. */
  sizeWithout(cell: number): number {
    let size = this.at.length - 1;
    for (const from of this.cutFrom.get(cell) ?? []) size -= this.sizes[from];
    return size;
  }

  /** Whether taking the first cell away cuts the second off from the root. */
  cutsOff(cell: number, other: number): boolean {
    const number = this.order.get(other);
    return number !== undefined && (this.cutFrom.get(cell) ?? []).some((from) => from <= number && number < from + this.sizes[from]);
  }
}
