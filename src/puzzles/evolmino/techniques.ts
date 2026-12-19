import { Grid } from "../../core/grid.ts";
import type { BoardState, Change, Deduction, Highlight, Side, Technique, TechniqueExample } from "../../core/types.ts";
import { FEW_WAYS, cellHighlights, labeled, pointTo } from "../common.ts";
import { analyze, maxOf, minOf, type Analysis, type ArrowAnalysis, type Candidate, type Partner, type Unfit } from "./analysis.ts";
import { EMPTY, MAY_SQUARE, SQUARE, UNKNOWN, blocksOf, connected, createEvolminoProblem, masksOf, type Block, type EvolminoProblem } from "./model.ts";

type EvolminoTechnique = Technique<EvolminoProblem>;

/**
 * An example board from rows of cells ("." open, "#" shaded, "S" a square given, "o" a square
 * placed, "x" marked empty) and arrows given as the cells they pass, as [row, column], from the start.
 */
export function evolminoExample(rows: string[], arrows: [number, number][][], open: Side[]): TechniqueExample<EvolminoProblem> {
  const grid = new Grid(rows[0].length, rows.length);
  const chars = rows.flatMap((row) => [...row]);
  const problem = createEvolminoProblem(
    grid,
    chars.map((ch) => ch === "#"),
    chars.map((ch) => ch === "S"),
    arrows.map((cells) => cells.map(([r, c]) => grid.cell(r, c))),
  );
  const state: BoardState = {
    cells: chars.map((ch) => (ch === "#" || ch === "x" ? EMPTY : ch === "S" || ch === "o" ? SQUARE : UNKNOWN)),
    edges: [],
    notes: [],
  };
  return { problem, state, open };
}

function setAll(cells: Iterable<number>, value: number): Change[] {
  return [...cells].map((index) => ({ layer: "cells", index, value }));
}

const undecided = (state: BoardState, c: number) => state.cells[c] === UNKNOWN;

/** The blocks of the squares placed, with the cells around each. */
function blocksOn(problem: EvolminoProblem, state: BoardState) {
  const masks = masksOf(problem, state);
  return { masks, ...blocksOf(problem, masks) };
}

function around(problem: EvolminoProblem, cells: readonly number[]): number[] {
  const inside = new Set(cells);
  return [...new Set(cells.flatMap((c) => problem.grid.cellNeighbors[c]))].filter((m) => !inside.has(m));
}

const oneAnchor: EvolminoTechnique = {
  id: "evolmino.one-anchor",
  name: "矢印のマスは 1 ブロックに 1 つ",
  kind: "rule",
  lookFor: "矢印のマスを含むブロックのまわりで、■ を置くと矢印のマスがもう 1 つつながってしまうマスを探してみましょう。",
  description:
    "1 つのブロックが含む矢印のマスはちょうど 1 つです。矢印のマスを含むブロックの隣にある矢印のマスや、矢印のマスを含む 2 つのブロックの間のマスに ■ を置くと、1 つのブロックに矢印のマスが 2 つ入ってしまうので、■ は置けません。",
  difficulty: 1,
  mergesAfterMove: true,
  madeAtOnce: true,
  *find(problem, state) {
    const { blocks, blockOf } = blocksOn(problem, state);
    const anchored = blocks.flatMap((block, b) => (block.anchors.length === 1 ? [b] : []));
    // Both kinds are told in the same words, as those following one move make one hint.
    const deduction = (anchored: number[], cells: number[]): Deduction => ({
      techniqueId: this.id,
      pointers: pointTo(this.lookFor, cellHighlights(anchored, "focus"), "枠で囲んだブロックのまわりで、■ を置くとほかの矢印のマスとつながるマスを探してみましょう。"),
      reasons: labeled("A", cellHighlights(anchored, "reason")),
      changes: setAll(cells, EMPTY),
      guide: "矢印のマスを含むブロック A の隣の ? に ■ を置くと、A に矢印のマスがもう 1 つつながらないか考えてみましょう",
      message: "? に ■ を置くと、矢印のマスを含むブロック A に矢印のマスがもう 1 つつながって、1 つのブロックに矢印のマスが 2 つ入ってしまいます",
    });
    for (const b of anchored) {
      const block = blocks[b];
      const cells = around(problem, block.cells).filter((m) => undecided(state, m) && problem.arrowOf[m] >= 0);
      if (cells.length > 0) yield deduction(block.cells, cells);
    }
    for (const b of anchored) {
      const block = blocks[b];
      const between = new Map<number, number[]>();
      for (const m of around(problem, block.cells)) {
        if (!undecided(state, m) || problem.arrowOf[m] >= 0) continue;
        for (const n of problem.grid.cellNeighbors[m]) {
          const other = blockOf[n];
          if (other <= b || !anchored.includes(other)) continue;
          between.set(other, [...new Set([...(between.get(other) ?? []), m])]);
        }
      }
      for (const [other, cells] of between) yield deduction([...block.cells, ...blocks[other].cells], cells);
    }
  },
};

/**
 * Per arrow cell that may be a square, the cells its block may spread over: through cells that may
 * be squares, taking in the squares it meets, but not another arrow cell, nor a cell beside a
 * block on another arrow cell, which would join the two.
 */
function hullsOf(problem: EvolminoProblem, state: BoardState): Map<number, Set<number>> {
  const { grid, arrowOf, arrows } = problem;
  const { masks, blocks, blockOf } = blocksOn(problem, state);
  const may = (c: number) => (masks[c] & MAY_SQUARE) !== 0;
  const otherBlock = (c: number, anchor: number) => blockOf[c] >= 0 && blocks[blockOf[c]].anchors.some((a) => a !== anchor);
  const hulls = new Map<number, Set<number>>();
  for (const anchor of arrows.flat()) {
    if (!may(anchor) || otherBlock(anchor, anchor)) continue;
    const hull = new Set([anchor]);
    const todo = [anchor];
    while (todo.length > 0) {
      for (const m of grid.cellNeighbors[todo.pop()!]) {
        if (hull.has(m) || !may(m) || (arrowOf[m] >= 0 && m !== anchor) || otherBlock(m, anchor)) continue;
        if (masks[m] !== MAY_SQUARE && grid.cellNeighbors[m].some((n) => otherBlock(n, anchor))) continue;
        hull.add(m);
        todo.push(m);
      }
    }
    hulls.set(anchor, hull);
  }
  return hulls;
}

const unreachable: EvolminoTechnique = {
  id: "evolmino.unreachable",
  principles: ["evolmino.out-of-reach"],
  name: "矢印に届かないマス",
  kind: "rule",
  lookFor: "■ を置いても、そのブロックがどの矢印のマスにも届かないマスを探してみましょう。",
  description:
    "どのブロックも矢印のマスをちょうど 1 つ含みます。ブロックは ■ を置けるマスを通って広がりますが、ほかの矢印のマスを通ったり、矢印のマスを含むほかのブロックに触れたりはできません。" +
    "そうやってどの矢印のマスからも届かないマスに ■ を置くと、そのブロックは矢印の上に乗れないので、■ は置けません。",
  difficulty: 2,
  *find(problem, state) {
    const { grid } = problem;
    const reached = new Uint8Array(grid.cellCount);
    for (const hull of hullsOf(problem, state).values()) for (const c of hull) reached[c] = 1;
    const seen = new Uint8Array(grid.cellCount);
    for (let s = 0; s < grid.cellCount; s++) {
      if (seen[s] || reached[s] || !undecided(state, s)) continue;
      const cells = [s];
      seen[s] = 1;
      for (let k = 0; k < cells.length; k++) {
        for (const m of grid.cellNeighbors[cells[k]]) {
          if (seen[m] || reached[m] || !undecided(state, m)) continue;
          seen[m] = 1;
          cells.push(m);
        }
      }
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights(cells, "focus"), "枠で囲んだマスから、■ を置けるマスを通って矢印のマスまで行けるか見てみましょう。"),
        reasons: [],
        changes: setAll(cells, EMPTY),
        guide: "? を含むブロックが、ほかの矢印のマスやブロックにぶつからずに矢印のマスまで広がれるか考えてみましょう",
        message: "? を含むブロックは、ほかの矢印のマスを通るか、矢印のマスを含むほかのブロックに触れなければ、どの矢印のマスにも届きません",
      };
    }
  },
};

const onlyAnchor: EvolminoTechnique = {
  id: "evolmino.only-anchor",
  principles: ["evolmino.fitting-anchor"],
  name: "届く矢印のマスが 1 つ",
  kind: "rule",
  lookFor: "まだ矢印のマスを含まないブロックで、届く矢印のマスが 1 つしかないものを探してみましょう。",
  description:
    "矢印のマスを含まないブロックは、いずれ矢印のマスを 1 つ含むまで広がります。ほかの矢印のマスやブロックにぶつからずに届く矢印のマスが 1 つしかなければ、そのマスに ■ を置き、そこまでの道で必ず通るマスにも ■ を置きます。",
  difficulty: 3,
  *find(problem, state) {
    const { grid } = problem;
    const { blocks } = blocksOn(problem, state);
    const hulls = hullsOf(problem, state);
    for (const block of blocks) {
      if (block.anchors.length > 0) continue;
      const reaching = [...hulls].filter(([, hull]) => hull.has(block.cells[0]));
      if (reaching.length !== 1) continue;
      const [anchor, hull] = reaching[0];
      const joins = (without: number) => {
        const seen = new Set(block.cells);
        const todo = [...block.cells];
        while (todo.length > 0) {
          for (const m of grid.cellNeighbors[todo.pop()!]) {
            if (m === without || seen.has(m) || !hull.has(m)) continue;
            if (m === anchor) return true;
            seen.add(m);
            todo.push(m);
          }
        }
        return false;
      };
      const needed = [...hull].filter((c) => undecided(state, c) && (c === anchor || !joins(c)));
      if (needed.length === 0) continue;
      // An arrow cell still to be decided is among what is decided, so it is not named apart.
      const open = undecided(state, anchor);
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights(block.cells, "focus"), "枠で囲んだブロックが、どの矢印のマスまで広がれるか見てみましょう。"),
        reasons: [...labeled("A", cellHighlights(block.cells, "reason")), ...(open ? [] : labeled("B", cellHighlights([anchor], "reason")))],
        changes: setAll(needed, SQUARE),
        guide: `まだ矢印のマスを含まないブロック A が、ほかの矢印のマスやブロックにぶつからずに届く矢印のマス${open ? "" : " B "}を見つけて、? がどうなるか考えてみましょう`,
        message: open
          ? needed.length === 1
            ? "A が、ほかの矢印のマスやブロックにぶつからずに届く矢印のマスは ? だけです"
            : "A が、ほかの矢印のマスやブロックにぶつからずに届く矢印のマスは、? の中の 1 マスだけです。A をそのマスまでつなぐには、? をすべて通るしかありません"
          : "A が、ほかの矢印のマスやブロックにぶつからずに届く矢印のマスは B だけです。A を B までつなぐには、? を通るしかありません",
      };
    }
  },
};

/**
 * Per cell among those given that may be a square, the cells its block would hold at once, itself
 * and the squares it touches, and those with the cells beside them. An undecided cell beside a
 * block that holds an arrow cell already is left out, as a square there would give the block two.
 */
function squaresAt(problem: EvolminoProblem, state: BoardState, cells: readonly number[]): { cell: number; held: number[]; near: Set<number> }[] {
  const { grid } = problem;
  const { masks, blocks, blockOf } = blocksOn(problem, state);
  return cells.flatMap((cell) => {
    if (!(masks[cell] & MAY_SQUARE)) return [];
    const joined = [...new Set((masks[cell] === MAY_SQUARE ? [cell] : grid.cellNeighbors[cell]).map((n) => blockOf[n]).filter((b) => b >= 0))];
    if (masks[cell] !== MAY_SQUARE && joined.some((b) => blocks[b].anchors.length > 0)) return [];
    const held = [cell, ...joined.flatMap((b) => blocks[b].cells)];
    return [{ cell, held, near: new Set(held.flatMap((c) => [c, ...grid.cellNeighbors[c]])) }];
  });
}

const twoOnArrow: EvolminoTechnique = {
  id: "evolmino.two-on-arrow",
  principles: ["evolmino.partner"],
  name: "矢印にはブロックが 2 つ以上",
  kind: "rule",
  lookFor: "■ を置けるマスが少なくなった矢印を探してみましょう。",
  description:
    "どの矢印の上にもブロックが 2 つ以上あります。1 つのブロックは矢印のマスを 1 つしか含まないので、矢印の上には、別々のブロックになる ■ が 2 つ以上必要です。" +
    "隣り合うマスや、同じ ■ のかたまりに接するマスは、どちらにも ■ を置くと 1 つのブロックになってしまいます。" +
    "■ を置けるマスが限られていれば、置き場所が決まります。■ を置くと、矢印の上のほかのマスがどれも同じブロックになってしまうマスには、■ を置けません。",
  difficulty: 2,
  *find(problem, state) {
    const { grid } = problem;
    for (const cells of problem.arrows) {
      const open = squaresAt(problem, state, cells);
      const apart: [number, number][] = [];
      let plain = true;
      for (let i = 0; i < open.length; i++) {
        for (let j = i + 1; j < open.length; j++) {
          if (!open[i].held.some((c) => open[j].near.has(c))) apart.push([open[i].cell, open[j].cell]);
          else if (!grid.cellNeighbors[open[i].cell].includes(open[j].cell)) plain = false;
        }
      }
      if (apart.length === 0) continue;
      const pointers = pointTo(this.lookFor, cellHighlights(cells, "focus"), "枠で囲んだ矢印で、■ を置けるマスを数えてみましょう。");
      const reasons = labeled("A", cellHighlights(cells, "reason"));
      const needed = open.filter(({ cell }) => undecided(state, cell) && apart.every((pair) => pair.includes(cell)));
      if (needed.length > 0) {
        yield {
          techniqueId: this.id,
          pointers,
          reasons,
          changes: setAll(
            needed.map(({ cell }) => cell),
            SQUARE,
          ),
          guide: `A の矢印の上で、${plain ? "隣り合わないように" : "別々のブロックになるように"} ■ を 2 つ置ける場所を探して、? がどうなるか考えてみましょう`,
          message: plain
            ? "A の矢印の上には、隣り合わないマスに ■ を 2 つ以上置く必要があります。■ を置けるマスのうち、そのように 2 つ選ぶには ? を選ぶしかありません"
            : "A の矢印の上には、別々のブロックになる ■ を 2 つ以上置く必要があります。隣り合うマスや、同じ ■ のかたまりに接するマスは 1 つのブロックになるので、■ を置けるマスのうち、そのように 2 つ選ぶには ? を選ぶしかありません",
        };
      }
      const alone = open.filter(({ cell }) => undecided(state, cell) && !apart.some((pair) => pair.includes(cell)));
      if (alone.length > 0) {
        yield {
          techniqueId: this.id,
          pointers,
          reasons,
          changes: setAll(
            alone.map(({ cell }) => cell),
            EMPTY,
          ),
          guide: "? に ■ を置いたとき、A の矢印の上にもう 1 つ、別のブロックになる ■ を置けるか考えてみましょう",
          message: "A の矢印の上には、別々のブロックになる ■ を 2 つ以上置く必要があります。? に ■ を置くと、矢印の上のほかのマスは、■ を置いても ? と同じブロックになってしまいます",
        };
      }
    }
  },
};

const onlyExit: EvolminoTechnique = {
  id: "evolmino.only-exit",
  name: "ブロックの出口が 1 つ",
  kind: "rule",
  lookFor: "まだ矢印のマスを含まないブロックで、広げられる先が 1 か所しかないものを探してみましょう。",
  description: "矢印のマスを含まないブロックは、矢印のマスに届くまで広げなければなりません。広げられる先が 1 か所しかなければ、そこに ■ を置きます。",
  difficulty: 2,
  *find(problem, state) {
    const { blocks } = blocksOn(problem, state);
    for (const block of blocks) {
      if (block.anchors.length > 0) continue;
      const exits = around(problem, block.cells).filter((m) => undecided(state, m));
      if (exits.length !== 1) continue;
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights(block.cells, "focus"), "枠で囲んだブロックを広げられる先を見てみましょう。"),
        reasons: labeled("A", cellHighlights(block.cells, "reason")),
        changes: setAll(exits, SQUARE),
        guide: "まだ矢印のマスを含まないブロック A を広げられる先を探して、? がどうなるか考えてみましょう",
        message: "A はまだ矢印のマスを含まないので、広げなければなりません。広げられる先は ? しかありません",
      };
    }
  },
};

/**
 * Where a shape may lie as a whole block holding the arrow cell and the squares known of it:
 * on cells that may be squares, on no other arrow cell, and with no square around it.
 */
function placements(problem: EvolminoProblem, masks: Uint8Array, shape: [number, number][], block: Block, anchor: number): number[][] {
  const { grid, arrowOf } = problem;
  const at = grid.cellPosition(anchor);
  const found: number[][] = [];
  for (const [dr, dc] of shape) {
    const placed: number[] = [];
    for (const [r, c] of shape) {
      const cell = grid.cell(at.r - dr + r, at.c - dc + c);
      if (cell < 0 || !(masks[cell] & MAY_SQUARE) || (arrowOf[cell] >= 0 && cell !== anchor)) break;
      placed.push(cell);
    }
    if (placed.length < shape.length) continue;
    const inside = new Set(placed);
    if (!block.cells.every((c) => inside.has(c))) continue;
    if (placed.some((c) => grid.cellNeighbors[c].some((m) => !inside.has(m) && masks[m] === MAY_SQUARE))) continue;
    found.push(placed);
  }
  return found;
}

function shapeOf(grid: Grid, cells: readonly number[]): [number, number][] {
  return cells.map((c) => {
    const { r, c: col } = grid.cellPosition(c);
    return [r, col];
  });
}

/** The shapes of the cells with one cell added beside them. */
function grownShapes(grid: Grid, cells: readonly number[]): [number, number][][] {
  const shape = shapeOf(grid, cells);
  const inside = new Set(shape.map(([r, c]) => `${r},${c}`));
  const added = new Map<string, [number, number]>();
  for (const [r, c] of shape) {
    for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      const k = `${r + dr},${c + dc}`;
      if (!inside.has(k)) added.set(k, [r + dr, c + dc]);
    }
  }
  return [...added.values()].map((cell) => [...shape, cell]);
}

/** The shapes of the cells with one taken away, still in one piece. */
function shrunkShapes(grid: Grid, cells: readonly number[]): [number, number][][] {
  return cells.flatMap((c) => {
    const rest = cells.filter((x) => x !== c);
    return rest.length > 0 && connected(grid, rest) ? [shapeOf(grid, rest)] : [];
  });
}

/** Each two blocks one right after the other on an arrow, with the arrow cells between them empty. */
function* successive(problem: EvolminoProblem, state: BoardState, blocks: Block[], blockOf: Int32Array): Generator<[Block, Block]> {
  for (const cells of problem.arrows) {
    let last = -1;
    for (const c of cells) {
      if (state.cells[c] === UNKNOWN) last = -1;
      if (state.cells[c] !== SQUARE && !problem.given[c]) continue;
      const block = blockOf[c];
      if (block < 0 || blocks[block].anchors.length !== 1) {
        last = -1;
        continue;
      }
      if (last >= 0) yield [blocks[last], blocks[block]];
      last = block;
    }
  }
}

const closedNext: EvolminoTechnique = {
  id: "evolmino.closed-next",
  principles: ["evolmino.overlay"],
  name: "閉じたブロックの前後",
  kind: "pattern",
  lookFor: "矢印の上で、まわりがすべて決まって形が確定したブロックを探してみましょう。",
  description:
    "矢印の上のブロックは、1 つ前のブロックに ■ を 1 つ加えた形です。形が確定したブロックがあれば、矢印でその次のブロックはその形に ■ を 1 つ加えた形、その前のブロックは ■ を 1 つ除いた形になります。" +
    "その形を、そのブロックの ■ を含むように置ける場所を探すと、どの置き方でも同じになるマスが決まります。",
  example: () =>
    evolminoExample(
      ["x....", "ox.x.", "oxxo.", "x....", "....."],
      [[[2, 0], [2, 1], [2, 2], [2, 3], [2, 4]]],
      ["right", "bottom"],
    ),
  difficulty: 3,
  *find(problem, state) {
    const { grid } = problem;
    const { masks, blocks, blockOf } = blocksOn(problem, state);
    const easier = decidedByEasier(problem, state, this);
    for (const [before, after] of successive(problem, state, blocks, blockOf)) {
      for (const [closed, open, forward] of [
        [before, after, true],
        [after, before, false],
      ] as const) {
        if (!closed.closed || open.closed) continue;
        const shapes = forward ? grownShapes(grid, closed.cells) : shrunkShapes(grid, closed.cells);
        const ways = [...new Map(shapes.flatMap((shape) => placements(problem, masks, shape, open, open.anchors[0])).map((w) => [[...w].sort((a, b) => a - b).join(","), w])).values()];
        if (ways.length === 0 || ways.length > FEW_WAYS) continue;
        const inAll = ways[0].filter((c) => undecided(state, c) && ways.every((w) => w.includes(c)));
        const inAny = new Set(ways.flat());
        const outside = around(problem, open.cells).filter((m) => undecided(state, m) && !inAny.has(m) && !easier.has(m));
        if (inAll.length === 0 && outside.length === 0) continue;
        const relation = forward ? "A に ■ を 1 つ加えた形" : "A から ■ を 1 つ除いた形";
        const order = forward ? "次" : "前";
        yield {
          techniqueId: this.id,
          pointers: pointTo(this.lookFor, cellHighlights(closed.cells, "focus"), `枠で囲んだブロックの形と、矢印でその${order}のブロックを見てみましょう。`),
          reasons: [...labeled("A", cellHighlights(closed.cells, "reason")), ...labeled("B", cellHighlights(open.cells, "reason"))],
          changes: [...setAll(inAll, SQUARE), ...setAll(outside, EMPTY)],
          guide: `A の形は確定しています。矢印でその${order}のブロック B が ${relation}になるように置ける場所を探して、? がどうなるか考えてみましょう`,
          message:
            ways.length === 1
              ? `矢印で A の${order}のブロック B は、${relation}です。B の ■ を含むようにその形を置ける場所は 1 通りだけです`
              : `矢印で A の${order}のブロック B は、${relation}です。B の ■ を含むようにその形を置ける場所は ${ways.length} 通りあり、? は${ways.length === 2 ? "どちらの" : "どの"}置き方でも同じになります`,
        };
      }
    }
  },
};

/**
 * Each two blocks placed on the arrow, the first before the second: how many blocks on the second
 * is from the first, counting those placed between them, and whether no cell between them may
 * hold another block.
 */
function* placedPairs(arrow: ArrowAnalysis): Generator<{ before: Candidate; after: Candidate; gap: number; exact: boolean }> {
  const placed = arrow.chain.flatMap((c, i) => (c.placed ? [i] : []));
  for (let p = 0; p < placed.length; p++) {
    for (let q = p + 1; q < placed.length; q++) {
      yield { before: arrow.chain[placed[p]], after: arrow.chain[placed[q]], gap: q - p, exact: placed[q] - placed[p] === q - p };
    }
  }
}

/**
 * The cells of the arrow between two of its cells that hold no square, as reasons of a deduction
 * relying on none of them holding one: where one is still to be marked, the mark comes first.
 */
function cellsBetween(problem: EvolminoProblem, state: BoardState, a: Candidate, b: Candidate): Highlight[] {
  const [from, to] = [Math.min(a.position, b.position), Math.max(a.position, b.position)];
  return cellHighlights(
    problem.arrows[a.arrow].slice(from + 1, to).filter((c) => state.cells[c] !== SQUARE),
    "reason",
  );
}

/** What two blocks placed on an arrow tell of the size of one of them. */
interface SizeBound {
  block: Candidate;
  before: Candidate;
  after: Candidate;
  gap: number;
  /** Whether it holds only as no cell between the two may hold a further block. */
  exactly: boolean;
  /** The fewest cells the block has, or the most, by which of the two it is told of. */
  value: number;
}

/**
 * Per block placed on the arrow, the tightest bounds on its size that another block placed on it
 * tells, each told by the nearest block telling it; null when two of the blocks cannot be on one arrow.
 */
function sizeBounds(arrow: ArrowAnalysis): { least: Map<Candidate, SizeBound>; most: Map<Candidate, SizeBound> } | null {
  const least = new Map<Candidate, SizeBound>();
  const most = new Map<Candidate, SizeBound>();
  for (const { before, after, gap, exact } of placedPairs(arrow)) {
    const [a, b] = [before.core.length, after.core.length];
    const [roomBefore, roomAfter] = [maxOf(before.sizes), maxOf(after.sizes)];
    if (roomAfter < a + gap || (exact && roomBefore + gap < b)) return null;
    const atLeast = (block: Candidate, value: number, exactly: boolean) => {
      const known = least.get(block);
      if (known ? value > known.value || (value === known.value && gap < known.gap) : value > block.core.length) least.set(block, { block, before, after, gap, exactly, value });
    };
    const atMost = (block: Candidate, value: number, exactly: boolean) => {
      const known = most.get(block);
      if (!known || value < known.value || (value === known.value && gap < known.gap)) most.set(block, { block, before, after, gap, exactly, value });
    };
    atLeast(after, a + gap, false);
    atMost(before, roomAfter - gap, false);
    if (exact) {
      atLeast(before, b - gap, true);
      atMost(after, roomBefore + gap, true);
    }
  }
  return { least, most };
}

const sizes: EvolminoTechnique = {
  id: "evolmino.sizes",
  name: "前後のブロックの大きさ",
  kind: "rule",
  lookFor: "矢印の上にある 2 つのブロックの大きさと、それぞれが広がれるマスの数を比べてみましょう。",
  description:
    "矢印の上のブロックは、先へ進むごとにちょうど 1 マスずつ大きくなるので、後にあるブロックは前にあるブロックより必ず大きくなります。間にほかのブロックがあれば、その数だけ差も大きくなります。" +
    "後のブロックが広がれるマスが少なければ、前のブロックはそれより小さいところで止まります。前のブロックがすでに大きければ、後のブロックはそれより大きくなるまで広がります。" +
    "2 つのブロックの間の矢印のマスに、もう ■ を置けるところがなければ、大きさの差はちょうど決まります。",
  difficulty: 3,
  *find(problem, state) {
    for (const arrow of analyze(problem, state).arrows) {
      const bounds = sizeBounds(arrow);
      if (!bounds) continue;
      const { least, most } = bounds;
      const deduction = ({ before, after, gap, exactly }: SizeBound, changes: Change[], message: string): Deduction => ({
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights([...before.core, ...after.core], "focus"), "枠で囲んだ 2 つのブロックの大きさと、それぞれが広がれるマスを数えてみましょう。"),
        reasons: [...labeled("A", cellHighlights(before.core, "reason")), ...labeled("B", cellHighlights(after.core, "reason")), ...(exactly ? cellsBetween(problem, state, before, after) : [])],
        changes,
        guide: exactly
          ? `${apart(gap)}。A が広がれるマスの数と B の大きさを比べて、? がどうなるか考えてみましょう`
          : `矢印で A より後にあるブロック B は、${gap > 1 ? `間のブロックの分も合わせて、A より ${gap} マス以上` : "A より"}大きくなります。A の大きさと B が広がれるマスの数を比べて、? がどうなるか考えてみましょう`,
        message,
      });
      const apart = (gap: number) =>
        gap > 1
          ? `A と B の間の矢印の上にはブロックが ${gap - 1} つあり、ほかのマスにはもう ■ を置けないので、B は A よりちょうど ${gap} マスだけ大きくなります`
          : "A と B の間の矢印のマスには ■ を置けないので、B は A のすぐ次のブロックで、A よりちょうど 1 マスだけ大きくなります";
      const between = (gap: number) => (gap > 1 ? `A と B の間にはブロックが ${gap - 1} つあるので、` : "");
      const grown = (name: string, block: Candidate, value: number) =>
        block.hull.size === value ? `${name} が広がれるのはちょうど ${value} マスなので、? をすべて使います` : `${name} がそこまで大きくなるには、? を通って広がるしかありません`;
      const stopped = (block: Candidate, value: number) => (block.core.length === value ? `もう ${value} マスあるので、これ以上大きくなれません` : "? に広がると、隣の ■ とつながってそれを超えてしまいます");

      const merged = new Set<Candidate>();
      for (const block of arrow.chain) {
        const up = least.get(block);
        const cells = up ? arrow.needed(block, block.hull, up.value) : [];
        if (!up || cells.length === 0) continue;
        const { before, after, gap, value } = up;
        const [a, b] = [before.core.length, after.core.length];
        if (block === after) {
          // The block before stops at once when the room of this one is no more than it has to take.
          const down = most.get(before);
          const closing = down?.after === after && gap === 1 && down.value === a ? around(problem, before.core).filter((m) => undecided(state, m) && before.hull.has(m)) : [];
          if (closing.length > 0) {
            merged.add(before);
            yield deduction(
              up,
              [...setAll(cells, SQUARE), ...setAll(closing, EMPTY)],
              `A はもう ${a} マスあるので、矢印でそれより後にあるブロック B は ${a + 1} マス以上になります。B が広がれるのはちょうど ${a + 1} マスなので、A はこれ以上大きくなれず、B は広がれるマスをすべて使います`,
            );
          } else {
            yield deduction(up, setAll(cells, SQUARE), `A はもう ${a} マスあります。${between(gap)}矢印で A より後にあるブロック B は ${value} マス以上になります。${grown("B", after, value)}`);
          }
        } else {
          yield deduction(up, setAll(cells, SQUARE), `${apart(gap)}。B はもう ${b} マスあるので、A は ${value} マス以上です。${grown("A", before, value)}`);
        }
      }
      for (const block of arrow.chain) {
        const down = most.get(block);
        if (!down || merged.has(block)) continue;
        const { before, after, gap, value } = down;
        const cells = around(problem, block.core).filter((m) => undecided(state, m) && block.hull.has(m) && arrow.grown(block, m) > value);
        if (cells.length === 0) continue;
        if (block === before) {
          yield deduction(down, setAll(cells, EMPTY), `矢印で A より後にあるブロック B は、広がっても ${maxOf(after.sizes)} マスまでです。${gap > 1 ? between(gap) : "A は B より小さいので、"}A は ${value} マスまでで、${stopped(before, value)}`);
        } else {
          yield deduction(down, setAll(cells, EMPTY), `${apart(gap)}。A は広がっても ${maxOf(before.sizes)} マスまでなので、B は ${value} マスまでで、${stopped(after, value)}`);
        }
      }
    }
  },
};

const outOfReach: EvolminoTechnique = {
  id: "evolmino.out-of-reach",
  name: "大きさが足りず届かないマス",
  kind: "rule",
  lookFor: "矢印の上のブロックがどこまで大きくなれるかを考えて、どのブロックも広がってこられないマスを探してみましょう。",
  description:
    "■ を置いたマスは、矢印のマスを含むブロックの一部になります。矢印の上のブロックは 1 マスずつ大きくなるので、後にあるブロックが広がれるマスが少なければ、前にあるブロックの大きさも限られます。" +
    "まわりのブロックがそれぞれ大きくなれる限度まで広がっても届かないマスには、■ を置けません。" +
    "どのブロックも広がってこられないマスに ■ を置けない「矢印に届かないマス」を、ブロックの大きさの限度まで考えに入れたものです。",
  difficulty: 4,
  *find(problem, state) {
    const analysis = analyze(problem, state);
    const reaching = new Map<number, Candidate[]>();
    for (const arrow of analysis.arrows) {
      for (const z of arrow.chain) {
        for (const c of z.hull) if (undecided(state, c) && problem.arrowOf[c] < 0) reaching.set(c, [...(reaching.get(c) ?? []), z]);
      }
    }
    const bounds = new Map(analysis.arrows.map((arrow) => [arrow, sizeBounds(arrow)]));
    const groups = new Map<string, { blocks: SizeBound[]; cells: number[] }>();
    for (const [cell, candidates] of reaching) {
      const limits = candidates.map((z) => {
        const arrow = analysis.of(z);
        const limit = z.placed ? bounds.get(arrow)?.most.get(z) : undefined;
        return limit && (arrow.costs(z).get(cell) ?? Infinity) > limit.value ? limit : null;
      });
      if (limits.includes(null) || limits.length > FEW_WAYS) continue;
      const key = candidates.map((z) => z.cell).join(",");
      const group = groups.get(key) ?? { blocks: limits as SizeBound[], cells: [] };
      group.cells.push(cell);
      groups.set(key, group);
    }
    for (const { blocks, cells } of groups.values()) {
      const [only] = blocks;
      const single = blocks.length === 1;
      const other = single ? (only.block === only.before ? only.after : only.before) : null;
      const all = blocks.length === 2 ? "どちら" : "どれ";
      const between = single && only.gap > 1 ? `ブロックが ${only.gap - 1} つあ` : "";
      const limited = single
        ? only.block === only.before
          ? `A は、矢印でそれより後にあるブロック B が広がっても ${maxOf(only.after.sizes)} マスまでで、${between ? `A と B の間には${between}るので、` : "B より小さいので、"}${only.value} マスまでです`
          : `A は、矢印でその前にあるブロック B が広がっても ${maxOf(only.before.sizes)} マスまでで、${between ? `B と A の間の矢印の上には${between}り、ほかのマスにはもう ■ を置けないので、` : "B と A の間の矢印のマスには ■ を置けないので、"}${only.value} マスまでです`
        : `A のブロックは${all}も、矢印でその前後にあるブロックより大きくなりすぎないように、大きさが限られています`;
      yield {
        techniqueId: this.id,
        pointers: pointTo(
          this.lookFor,
          cellHighlights(
            blocks.flatMap((b) => b.block.core),
            "focus",
          ),
          "枠で囲んだブロックが、矢印の前後のブロックと比べてどこまで大きくなれるか考えてみましょう。",
        ),
        reasons: [
          ...labeled(
            "A",
            cellHighlights(
              blocks.flatMap((b) => b.block.core),
              "reason",
            ),
          ),
          ...(other ? labeled("B", cellHighlights(other.core, "reason")) : []),
        ],
        changes: setAll(cells, EMPTY),
        guide: `? に ■ を置くと、そのブロックは矢印のマスを含むまで広がるので、A とつながります。A がどこまで大きくなれるかを${single ? "、矢印の上のブロック B と比べて" : ""}考えてみましょう`,
        message: `? に ■ を置くと、そのブロックは矢印のマスを含むまで広がるので、${single ? "A " : `A の${all}か`}とつながります。${limited}。? まで広がると、それを超えてしまいます`,
      };
    }
  },
};

/** The runs of sizes among those a block may have. */
function sizeRuns(sizes: Uint8Array): [number, number][] {
  const runs: [number, number][] = [];
  for (let s = 0; s < sizes.length; s++) {
    if (!sizes[s]) continue;
    let end = s;
    while (sizes[end + 1]) end++;
    runs.push([s, end]);
    s = end;
  }
  return runs;
}

/** The sizes in words; `open` tells the largest run only by where it starts, when how far it goes does not matter. */
function tellSizes(sizes: Uint8Array, open: boolean): string {
  const runs = sizeRuns(sizes);
  return runs.map(([from, to], i) => (from === to ? `${from} マス` : open && i === runs.length - 1 ? `${from} マス以上` : `${from}〜${to} マス`)).join("、または ");
}

/** Whether the sizes a block may have would go with the other block if they went on past its largest. */
function largerWouldDo(x: Candidate, other: Partner): boolean {
  return maxOf(other.candidate.sizes) >= maxOf(x.sizes) + (other.after ? 2 : 0);
}

/** What the block of an undecided arrow cell is told to be, were the cell a square. */
function tellBlock(x: Candidate, others: Partner[]): string {
  const open = !others.some((o) => o.reason === "size" && largerWouldDo(x, o));
  return `${x.core.length > 1 ? "隣の ■ とつながって、" : ""}${tellSizes(x.sizes, open)}のブロック`;
}

/** The block a block needs right beside it on its arrow, by the sides the cells that might hold it lie on. */
function tellNeed(others: Partner[]): string {
  const [before, after] = [others.some((o) => !o.after && o.reason !== "touch"), others.some((o) => o.after && o.reason !== "touch")];
  const sides = [...(before ? ["すぐ前に 1 マス小さいブロック"] : []), ...(after ? ["すぐ後に 1 マス大きいブロック"] : [])];
  return `矢印の上で続くブロックは 1 マスずつ大きくなるので、その${sides.join("か、")}が必要です`;
}

/** The undecided candidates of an arrow no block of which fits the arrow, each with why, when one reason tells it. */
function* misfits(problem: EvolminoProblem, state: BoardState): Generator<{ arrow: ArrowAnalysis; x: Candidate; why: Unfit }> {
  for (const arrow of analyze(problem, state).arrows) {
    for (const x of arrow.chain) {
      if (x.placed || !undecided(state, x.cell)) continue;
      const why = arrow.unfit(x);
      if (why) yield { arrow, x, why };
    }
  }
}

/** The misfits telling the same of the same placed block, together. */
function grouped<T extends { key: string }>(items: T[]): T[][] {
  const groups = new Map<string, T[]>();
  for (const item of items) groups.set(item.key, [...(groups.get(item.key) ?? []), item]);
  return [...groups.values()];
}

const sizeMisfit: EvolminoTechnique = {
  id: "evolmino.size-misfit",
  name: "大きさの合わない矢印のマス",
  kind: "rule",
  lookFor: "矢印のマスのうち、■ を置くと、できるブロックの大きさが矢印の上のほかのブロックと合わなくなるものを探してみましょう。",
  description:
    "矢印の上のブロックは、先へ進むごとにちょうど 1 マスずつ大きくなります。矢印のマスに ■ を置くと、隣の ■ とつながったブロックができます。" +
    "そのブロックが、矢印で前にあるブロックより大きくなれなかったり、後にあるブロックより小さくなれなかったりすれば、そのマスに ■ は置けません。" +
    "また、矢印の上にはブロックが 2 つ以上あるので、どのブロックにも、すぐ前に 1 マス小さいブロックか、すぐ後に 1 マス大きいブロックがあります。" +
    "矢印の上のほかのどのマスに ■ を置いてもそのようなブロックにならなければ、やはりそのマスに ■ は置けません。",
  difficulty: 4,
  *find(problem, state) {
    const found = [...misfits(problem, state)];
    for (const { x, why } of found) {
      if (why.kind !== "order" || why.reason !== "size" || !why.next) continue;
      const { placed, after } = why;
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights(placed.core, "focus"), `枠で囲んだブロックの大きさと、矢印でそのすぐ${after ? "前" : "後"}のマスに ■ を置いてできるブロックの大きさを比べてみましょう。`),
        reasons: [...labeled("A", cellHighlights(placed.core, "reason")), ...cellsBetween(problem, state, x, placed)],
        changes: setAll([x.cell], EMPTY),
        guide: `? に ■ を置いてできるブロックの大きさを、矢印でそのすぐ${after ? "後" : "前"}にあるブロック A と比べてみましょう`,
        message:
          `? と A の間の矢印のマスには ■ を置けないので、? に ■ を置くと、そのブロックは A のすぐ${after ? "前" : "次"}のブロックになり、A よりちょうど 1 マスだけ${after ? "小さく" : "大きく"}なるはずです。` +
          `しかし、? のブロックは${x.core.length > 1 ? "隣の ■ とつながって " : " "}${tellSizes(x.sizes, false)}になり、A は ${tellSizes(placed.sizes, false)}なので、そうなりません`,
      };
    }
    const ordered = found.flatMap(({ arrow, x, why }) => {
      if (why.kind !== "order" || why.reason !== "size" || why.next) return [];
      const { placed, after, between } = why;
      const beside = arrow.given(placed, x)!;
      const [least, most] = after ? [minOf(x.sizes), maxOf(beside.sizes)] : [minOf(beside.sizes), maxOf(x.sizes)];
      return [{ key: `${arrow.arrow}:${placed.cell}:${after}:${between}:${least}:${most}`, x, placed, after, between, least, most }];
    });
    for (const group of grouped(ordered)) {
      const [{ placed, after, between, least, most }] = group;
      const cells = group.map(({ x }) => x.cell);
      const joined = group.some(({ x }) => x.core.length > 1) ? "隣の ■ とつながって、" : "";
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights(placed.core, "focus"), `枠で囲んだブロックの大きさと、矢印でその${after ? "前" : "後"}のマスに ■ を置いてできるブロックの大きさを比べてみましょう。`),
        reasons: labeled("A", cellHighlights(placed.core, "reason")),
        changes: setAll(cells, EMPTY),
        guide: `? に ■ を置いてできるブロックの大きさを、矢印でそれより${after ? "後" : "前"}にあるブロック A と比べてみましょう`,
        message: after
          ? `? に ■ を置くと、${joined}${least} マス以上のブロックになります。そのとき、矢印でそれより後にあるブロック A は、広がっても ${most} マスまでなので、${between > 0 ? `? と A の間のブロック ${between} つの分も合わせて、? のブロックより ${between + 1} マス以上大きくはなれません` : "? のブロックより大きくなれません"}`
          : `矢印で ? より前にあるブロック A は、もう ${least} マスあります。? に ■ を置いても、そのブロックは ${most} マスまでしか広がれないので、${between > 0 ? `A と ? の間のブロック ${between} つの分も合わせて、A より ${between + 1} マス以上大きくはなれません` : "A より大きくなれません"}`,
      };
    }
    for (const { arrow, x, why } of found) {
      if (why.kind !== "alone" || why.others.some((o) => o.reason === "shape")) continue;
      const others = why.others.filter((o) => o.reason === "size");
      if (others.length === 0) continue;
      const placed = others.filter((o) => o.candidate.placed);
      const open = others.filter((o) => !o.candidate.placed).map((o) => o.candidate.cell);
      const [blocks, cells] = [placed.length > 0, open.length > 0];
      const letter = blocks ? "B" : "A";
      const told = [
        ...(blocks ? [placed.length === 1 ? `ブロック A は ${tellSizes(placed[0].candidate.sizes, false)}で、その大きさになりません` : "ブロック A はどちらもその大きさになりません"] : []),
        ...(cells ? [`ほかのマス ${letter} に ■ を置いても、その大きさのブロックにはなりません`] : []),
      ];
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights(problem.arrows[arrow.arrow], "focus"), "枠で囲んだ矢印のマスそれぞれについて、■ を置いてできるブロックの大きさを考えてみましょう。"),
        reasons: [...labeled("A", cellHighlights(placed.flatMap((o) => o.candidate.core), "reason")), ...labeled(letter, cellHighlights(open, "reason"))],
        changes: setAll([x.cell], EMPTY),
        guide: `? に ■ を置いてできるブロックの大きさを数えて、矢印の上でそのすぐ前やすぐ後に置けるブロックがあるか、${[...(blocks ? ["ブロック A "] : []), ...(cells ? [`ほかのマス ${letter} `] : [])].join("と")}で確かめてみましょう`,
        message: `? に ■ を置くと、${tellBlock(x, others)}になります。${tellNeed(others)}。しかし、${told.join("。")}`,
      };
    }
  },
};

const shapeMisfit: EvolminoTechnique = {
  id: "evolmino.shape-misfit",
  name: "形の合わない矢印のマス",
  kind: "rule",
  lookFor: "矢印のマスのうち、■ を置くと、できるブロックの形が矢印の上のほかのブロックと合わなくなるものを探してみましょう。",
  description:
    "矢印の上のブロックは、1 つ前のブロックをそのままずらして ■ を 1 つ加えた形です。そのため、後にあるブロックは、前にあるブロックの形をそのまま含みます。" +
    "矢印のマスに ■ を置いてできるブロックの形が、後にあるブロックの広がれるマスに収まらなかったり、前にあるブロックの形が、そのブロックの広がれるマスに収まらなかったりすれば、そのマスに ■ は置けません。" +
    "矢印の上にまだほかのブロックがないときも、ほかのどのマスに ■ を置いても大きさか形が合わなければ、ブロックを 2 つ以上置けないので、そのマスに ■ は置けません。",
  difficulty: 5,
  *find(problem, state) {
    const found = [...misfits(problem, state)];
    for (const { x, why } of found) {
      if (why.kind !== "order" || why.reason !== "shape" || !why.next) continue;
      const { placed, after } = why;
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights(placed.core, "focus"), `枠で囲んだブロックの形と、矢印でそのすぐ${after ? "前" : "後"}のマスに ■ を置いてできるブロックの形を比べてみましょう。`),
        reasons: [...labeled("A", cellHighlights(placed.core, "reason")), ...cellsBetween(problem, state, x, placed)],
        changes: setAll([x.cell], EMPTY),
        guide: `? に ■ を置いてできるブロックの形を、矢印でそのすぐ${after ? "後" : "前"}にあるブロック A と比べてみましょう`,
        message:
          `? と A の間の矢印のマスには ■ を置けないので、? に ■ を置くと、そのブロックは A のすぐ${after ? "前" : "次"}のブロックになり、${after ? "そのままずらして ■ を足すと A の形になる" : "A をそのままずらして ■ を足した形になる"}はずです。` +
          "しかし、大きさが合っても、片方をずらしてもう片方に重ねられる形になりません",
      };
    }
    const ordered = found.flatMap(({ arrow, x, why }) => (why.kind === "order" && why.reason === "shape" && !why.next ? [{ key: `${arrow.arrow}:${why.placed.cell}:${why.after}`, x, placed: why.placed, after: why.after }] : []));
    for (const group of grouped(ordered)) {
      const [{ placed, after }] = group;
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights(placed.core, "focus"), `枠で囲んだブロックの形と、矢印でその${after ? "前" : "後"}のマスに ■ を置いてできるブロックの形を比べてみましょう。`),
        reasons: labeled("A", cellHighlights(placed.core, "reason")),
        changes: setAll(
          group.map(({ x }) => x.cell),
          EMPTY,
        ),
        guide: `矢印で後にあるブロックは、前にあるブロックの形をそのまま含みます。? に ■ を置いてできるブロックの形を、矢印でそれより${after ? "後" : "前"}にあるブロック A と比べてみましょう`,
        message: after
          ? "矢印で後にあるブロックは、前にあるブロックの形をそのまま含みます。? に ■ を置くと隣の ■ とつながりますが、そのブロックの形は、矢印でそれより後にあるブロック A が広がれるマスに収まりません"
          : "矢印で後にあるブロックは、前にあるブロックの形をそのまま含みます。? に ■ を置いても、そのブロックが広がれるマスに、矢印でそれより前にあるブロック A の形は収まりません",
      };
    }
    for (const { arrow, x, why } of found) {
      if (why.kind !== "alone" || !why.others.some((o) => o.reason === "shape")) continue;
      const others = why.others.filter((o) => o.reason !== "touch");
      const sized = others.filter((o) => o.reason === "size").map((o) => o.candidate);
      const shaped = others.filter((o) => o.reason === "shape").map((o) => o.candidate);
      const letter = sized.length > 0 ? "B" : "A";
      const cellsOf = (candidates: Candidate[]) => candidates.flatMap((c) => (c.placed ? c.core : [c.cell]));
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights(problem.arrows[arrow.arrow], "focus"), "枠で囲んだ矢印のマスそれぞれについて、■ を置いてできるブロックの大きさと形を考えてみましょう。"),
        reasons: [...labeled("A", cellHighlights(cellsOf(sized), "reason")), ...labeled(letter, cellHighlights(cellsOf(shaped), "reason"))],
        changes: setAll([x.cell], EMPTY),
        guide: `? に ■ を置いてできるブロックの大きさと形を考えて、矢印の上でそのすぐ前やすぐ後に置けるブロックがあるか、${sized.length > 0 ? "A と B" : "A"} で確かめてみましょう`,
        message:
          `? に ■ を置くと、${tellBlock(x, others)}になります。矢印の上で続くブロックは、前のブロックをそのままずらして ■ を足した形になるので、すぐ前かすぐ後に、そのようなブロックが必要です。しかし、` +
          `${sized.length > 0 ? "A では大きさが合わず、" : ""}${letter} では、大きさが合っても、片方をずらしてもう片方に重ねられる形になりません`,
      };
    }
  },
};

/** How a block is moved, in words. */
function tellMove(dr: number, dc: number): string {
  return [...(dc !== 0 ? [`${dc > 0 ? "右" : "左"}に ${Math.abs(dc)} マス`] : []), ...(dr !== 0 ? [`${dr > 0 ? "下" : "上"}に ${Math.abs(dr)} マス`] : [])].join("・");
}

const overlay: EvolminoTechnique = {
  id: "evolmino.overlay",
  name: "前後のブロックを重ねる",
  kind: "pattern",
  lookFor: "矢印の上で続く 2 つのブロックで、どちらにも ■ がいくつか決まっているものを探してみましょう。",
  description:
    "矢印の上で続く 2 つのブロックは、前のブロックをそのままずらして ■ を 1 つ加えると、後のブロックになります。" +
    "そこで、前のブロックの ■ がすべて後のブロックの広がれるマスに重なり、後のブロックの ■ が、加えた 1 つを除いて前のブロックの広がれるマスに重なるような、ずらし方を探します。" +
    "ずらし方が限られていれば、片方の ■ に重なるマスはもう片方でも ■ になり、片方で ■ を置けないマスに重なるマスには、もう片方でも ■ を置けません。" +
    "片方のブロックの形がすでに確定していて、もう片方をその形から決める場合が「閉じたブロックの前後」です。",
  example: () =>
    evolminoExample(
      ["####.##", "oo.#..#", ".o.#.o#", ".oxxxo."],
      [[[3, 1], [3, 2], [3, 3], [3, 4], [3, 5]]],
      [],
    ),
  difficulty: 6,
  *find(problem, state) {
    const { grid } = problem;
    const { blocks, blockOf } = blocksOn(problem, state);
    const easier = decidedByEasier(problem, state, this);
    for (const arrow of analyze(problem, state).arrows) {
      for (const { before, after, gap, exact } of placedPairs(arrow)) {
        if (gap > 1 || !exact || blocks[blockOf[before.cell]].closed || blocks[blockOf[after.cell]].closed) continue;
        const ways = arrow.overlays(before, after);
        if (!ways || ways.length === 0) continue;
        const moves = [...new Map(ways.map((w) => [`${w.dr},${w.dc}`, w])).values()];
        if (moves.length > FEW_WAYS) continue;
        const changes: Change[] = [];
        for (const [block, least, most] of [
          [before, ways.map((w) => w.firstLeast), ways.map((w) => w.firstMost)],
          [after, ways.map((w) => w.secondLeast), ways.map((w) => w.secondMost)],
        ] as const) {
          const sure = [...least[0]].filter((c) => least.every((cells) => cells.has(c)));
          const inside = new Set([...block.core, ...sure]);
          const beside = [...new Set([...inside].flatMap((c) => grid.cellNeighbors[c]))].filter((m) => !inside.has(m) && block.hull.has(m) && !most.some((cells) => cells.has(m)));
          changes.push(...setAll(sure, SQUARE), ...setAll(beside, EMPTY));
        }
        const unique = [...new Map(changes.map((ch) => [ch.index, ch])).values()].filter((ch) => undecided(state, ch.index) && !easier.has(ch.index));
        if (unique.length === 0) continue;
        const same = "重なるマスどうしは、B に加えた ■ を除いて、■ があるかないかが同じにな";
        yield {
          techniqueId: this.id,
          pointers: pointTo(this.lookFor, cellHighlights([...before.core, ...after.core], "focus"), "枠で囲んだ 2 つのブロックで、前のブロックをそのままずらして後のブロックに重ねられる場所を探してみましょう。"),
          reasons: [...labeled("A", cellHighlights(before.core, "reason")), ...labeled("B", cellHighlights(after.core, "reason")), ...cellsBetween(problem, state, before, after)],
          changes: unique,
          guide: "矢印で A のすぐ次のブロック B は、A をそのままずらして ■ を足した形です。A の ■ も B の ■ もはみ出さないように重ねられるずらし方を探して、? がどうなるか考えてみましょう",
          message:
            moves.length === 1
              ? `矢印で A のすぐ次のブロック B は、A をそのままずらして ■ を足した形です。A の ■ が B の広がれるマスに収まり、B の ■ も、加えた ■ のほかは A の広がれるマスに収まるずらし方は、${tellMove(moves[0].dr, moves[0].dc)}だけです。そのとき${same}ります`
              : `矢印で A のすぐ次のブロック B は、A をそのままずらして ■ を足した形です。A の ■ が B の広がれるマスに収まり、B の ■ も、加えた ■ のほかは A の広がれるマスに収まるずらし方は、${moves.map((w) => tellMove(w.dr, w.dc)).join("と、")}の ${moves.length} 通りです。${same}るので、? は${moves.length === 2 ? "どちらの" : "どの"}ずらし方でも同じに決まります`,
        };
      }
    }
  },
};

const partner: EvolminoTechnique = {
  id: "evolmino.partner",
  name: "合うブロックを置ける矢印のマス",
  kind: "rule",
  lookFor: "矢印の上で、大きさと形の合うブロックを置けるマスが限られているものを探してみましょう。",
  description:
    "どの矢印の上にもブロックが 2 つ以上あり、続くブロックは、前のブロックをそのままずらして ■ を 1 つ加えた形です。そのため、どのブロックにも、すぐ前かすぐ後に、大きさが 1 マスだけ違って形の合うブロックがあります。" +
    "矢印の上のブロックについて、そのようなブロックを置けるマスが 1 つしかなければ、そのマスに ■ を置きます。" +
    "まだブロックのない矢印でも、隣り合わず、できるブロックの大きさと形が合うように 2 つのマスを選ぶ方法が限られていれば、どう選んでも入るマスに ■ を置きます。" +
    "大きさや形を比べるまでもなく、別々のブロックになるマスの選び方だけで決まる場合が「矢印にはブロックが 2 つ以上」です。",
  difficulty: 5,
  *find(problem, state) {
    for (const arrow of analyze(problem, state).arrows) {
      const { chain } = arrow;
      const cells = problem.arrows[arrow.arrow];
      const placed = chain.filter((c) => c.placed);
      const decided = new Set<number>();
      for (const block of placed) {
        const partners = arrow.partners(block);
        if (partners?.length !== 1 || partners[0].placed || !undecided(state, partners[0].cell) || decided.has(partners[0].cell)) continue;
        decided.add(partners[0].cell);
        yield {
          techniqueId: this.id,
          pointers: pointTo(this.lookFor, cellHighlights(block.core, "focus"), "枠で囲んだブロックのすぐ前かすぐ後に、大きさと形の合うブロックを置けるマスを探してみましょう。"),
          reasons: labeled("A", cellHighlights(block.core, "reason")),
          changes: setAll([partners[0].cell], SQUARE),
          guide: "ブロック A のすぐ前かすぐ後に、大きさが 1 マスだけ違って形の合うブロックを置ける矢印のマスを探して、? がどうなるか考えてみましょう",
          message: "矢印の上にはブロックが 2 つ以上あるので、ブロック A のすぐ前に 1 マス小さいブロックか、すぐ後に 1 マス大きいブロックがあり、片方をそのままずらすともう片方に重なります。矢印の上のマスのうち、■ を置いてそのようなブロックにできるのは ? だけです",
        };
      }
      if (placed.length > 0) continue;
      const fitting: [Candidate, Candidate][] = [];
      let told = true;
      for (let i = 0; i < chain.length && told; i++) {
        for (let j = i + 1; j < chain.length && told; j++) {
          const reason = arrow.mismatch(chain[i], chain[j]);
          if (reason === null) told = false;
          else if (reason === "ok") fitting.push([chain[i], chain[j]]);
        }
      }
      if (!told || fitting.length === 0) continue;
      const always = chain.filter((c) => undecided(state, c.cell) && fitting.every((pair) => pair.includes(c)));
      if (always.length === 0) continue;
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights(cells, "focus"), "枠で囲んだ矢印のマスそれぞれについて、■ を置いてできるブロックの大きさと形を考えてみましょう。"),
        reasons: labeled("A", cellHighlights(cells, "reason")),
        changes: setAll(
          always.map((c) => c.cell),
          SQUARE,
        ),
        guide: "A の矢印の上で、隣り合わず、できるブロックの大きさと形が合うように 2 つのマスを選ぶ方法を探して、? がどうなるか考えてみましょう",
        message:
          "A の矢印の上にはブロックが 2 つ以上あり、続くブロックは、前のブロックをそのままずらして ■ を足した形になります。" +
          (fitting.length === 1 ? "隣り合わず、できるブロックの大きさと形が合うように 2 つのマスを選ぶ方法は、? を選ぶ 1 通りだけです" : "隣り合わず、できるブロックの大きさと形が合うように 2 つのマスを選ぶと、どう選んでも ? が入ります"),
      };
    }
  },
};

const fittingAnchor: EvolminoTechnique = {
  id: "evolmino.fitting-anchor",
  name: "ブロックをつなげる矢印のマス",
  kind: "rule",
  lookFor: "まだ矢印のマスを含まないブロックについて、届く矢印のマスのうち、つないでも大きさや形が合うものがどれか調べてみましょう。",
  description:
    "矢印のマスを含まないブロックは、いずれ矢印のマスを 1 つ含むまで広がります。届く矢印のマスがいくつかあっても、そこまで広げたブロックの大きさや形が、同じ矢印の上のほかのブロックと合わなくなるなら、その矢印のマスにはつなげません。" +
    "つなげる矢印のマスが限られていれば、どれにつなぐにも必ず通るマスに ■ を置きます。" +
    "また、■ を置くと、つなげる矢印のマスがどれも使えなくなるマスには、■ を置けません。矢印のマスに ■ を置いてできるブロックが、つなげる矢印のマスのどれとも並べられない場合や、ブロックの隣に ■ を置くと大きくなりすぎる場合です。" +
    "大きさや形を比べるまでもなく、届く矢印のマスが 1 つしかない場合が「届く矢印のマスが 1 つ」です。",
  difficulty: 5,
  *find(problem, state) {
    const { grid, arrowOf } = problem;
    const analysis = analyze(problem, state);
    const { blocks, blockOf } = analysis;
    const decided = new Set<number>();
    for (const piece of analysis.pieces) {
      const [first] = piece.cells;
      const fitting: Candidate[] = [];
      const ruled: Candidate[] = [];
      let told = true;
      for (const x of analysis.reaching(piece)) {
        const arrow = analysis.of(x);
        if (arrow.takes(x, piece.cells)) fitting.push(x);
        else if (arrow.unfitWith(x, piece.cells)) ruled.push(x);
        else told = false;
      }
      if (!told || fitting.length === 0 || fitting.length > FEW_WAYS) continue;
      const cellsOf = (candidates: Candidate[]) => candidates.flatMap((x) => (x.placed ? x.core : [x.cell]));
      const one = fitting.length === 1 ? fitting[0] : null;
      const names = one && !one.placed ? { fitting: "", ruled: "B" } : { fitting: "B", ruled: "C" };
      const reasons = [
        ...labeled("A", cellHighlights(piece.cells, "reason")),
        ...(names.fitting ? labeled(names.fitting, cellHighlights(cellsOf(fitting), "reason")) : []),
        ...labeled(names.ruled, cellHighlights(cellsOf(ruled), "reason")),
      ];
      const pointers = pointTo(this.lookFor, cellHighlights(piece.cells, "focus"), "枠で囲んだブロックが届く矢印のマスそれぞれについて、そこまで広げたブロックの大きさと形を考えてみましょう。");
      const grows = "A はまだ矢印のマスを含まないので、矢印のマスまで広げます。";
      const misfit = ruled.length > 0 ? `${names.ruled} までつなぐと、できるブロックの大きさや形が、同じ矢印の上のほかのブロックと合わなくなります。` : "";
      const others = ruled.length > 0 ? "ほかに届く矢印のマス" : "届く矢印のマス";
      const allPlaced = fitting.every((z) => z.placed);
      const only = allPlaced ? "B のブロックのものだけ" : "B だけ";
      const any = fitting.length === 2 ? "どちら" : "どれ";
      const reached = [names.fitting, ruled.length > 0 ? names.ruled : ""].filter((n) => n).join(" や ");
      const checking = `まだ矢印のマスを含まないブロック A を ${reached} までつないだとき、できるブロックの大きさや形が同じ矢印の上のほかのブロックと合うか確かめて、? がどうなるか考えてみましょう`;
      const deduction = (changes: Change[], message: string): Deduction => ({ techniqueId: this.id, pointers, reasons, changes, guide: checking, message: `${grows}${misfit}${message}` });

      const needed = fitting.map((x) => new Set([...(x.placed ? [] : [x.cell]), ...analysis.of(x).needed(x, x.hull, 0, [first])]));
      const through = [...needed[0]].filter((c) => undecided(state, c) && !decided.has(c) && needed.every((cells) => cells.has(c)));
      if (through.length > 0 && (ruled.length > 0 || fitting.length > 1)) {
        for (const c of through) decided.add(c);
        yield deduction(
          setAll(through, SQUARE),
          one
            ? one.placed
              ? `${others}は ${only}で、A を B につなぐには ? を通るしかありません`
              : through.length === 1
                ? `${others}は ? だけです`
                : `${others}は ? の中の 1 マスだけで、A をそのマスまでつなぐには ? をすべて通るしかありません`
            : `${others}は ${only}で、${any}につなぐにも ? を通るしかありません`,
        );
      }
      if (!names.fitting) continue;

      const blocking = analysis.chains.flat().filter((x) => {
        if (x.placed || !undecided(state, x.cell) || decided.has(x.cell) || fitting.includes(x) || x.core.includes(first)) return false;
        return fitting.every((z) => !analysis.of(z).allows(z, piece.cells, x));
      });
      // Those beside every arrow cell the piece may be joined to are told apart, as they take no comparing.
      const beside = (x: Candidate) => fitting.every((z) => !z.placed && analysis.of(z).given(z, x) === null);
      for (const [cells, message] of [
        [blocking.filter(beside), `${others}は ${only}です。? に ■ を置くと、B には ■ を置けなくなります`],
        [blocking.filter((x) => !beside(x)), `${others}は ${only}です。? に ■ を置くと、${allPlaced ? "" : "B に ■ を置けなくなるか、"}A を B までつないだブロックの大きさや形が、? のブロックと合わなくなります`],
      ] as const) {
        if (cells.length === 0) continue;
        for (const x of cells) decided.add(x.cell);
        yield deduction(
          setAll(
            cells.map((x) => x.cell),
            EMPTY,
          ),
          message,
        );
      }

      const next = around(problem, piece.cells).filter((m) => undecided(state, m) && !decided.has(m) && arrowOf[m] < 0);
      const growing = next.filter((m) => {
        const joined = [...new Set(grid.cellNeighbors[m].map((n) => blockOf[n]).filter((b) => b >= 0))].map((b) => blocks[b]);
        if (joined.some((block) => block.anchors.length > 0)) return false;
        const cells = [...joined.flatMap((block) => block.cells), m];
        return fitting.every((z) => !analysis.of(z).takes(z, cells));
      });
      if (growing.length > 0) {
        for (const m of growing) decided.add(m);
        yield deduction(setAll(growing, EMPTY), `${others}は ${only}です。? に ■ を置くと A とつながり、それを B までつないだブロックの大きさや形が、同じ矢印の上のほかのブロックと合わなくなります`);
      }
    }
  },
};

const found = new WeakMap<Analysis, Map<string, Deduction[]>>();

/**
 * The technique finding its deductions once per board: the search asks every technique again
 * and again of the same board, and those comparing the blocks of an arrow take the longest.
 */
function once(technique: EvolminoTechnique): EvolminoTechnique {
  return {
    ...technique,
    find(problem, state) {
      const analysis = analyze(problem, state);
      let kept = found.get(analysis);
      if (!kept) found.set(analysis, (kept = new Map()));
      let deductions = kept.get(technique.id);
      if (!deductions) kept.set(technique.id, (deductions = [...technique.find(problem, state)]));
      return deductions;
    },
  };
}

/** The cells easier techniques decide on the board, which a harder one leaves to them. */
function decidedByEasier(problem: EvolminoProblem, state: BoardState, technique: EvolminoTechnique): Set<number> {
  return new Set(
    evolminoTechniques
      .filter((t) => t.difficulty < technique.difficulty)
      .flatMap((t) => [...t.find(problem, state)])
      .flatMap((d) => d.changes.map((ch) => ch.index)),
  );
}

export const evolminoTechniques: EvolminoTechnique[] = [
  oneAnchor,
  unreachable,
  twoOnArrow,
  onlyExit,
  onlyAnchor,
  once(sizes),
  once(closedNext),
  once(outOfReach),
  once(sizeMisfit),
  once(shapeMisfit),
  once(partner),
  once(fittingAnchor),
  once(overlay),
];
